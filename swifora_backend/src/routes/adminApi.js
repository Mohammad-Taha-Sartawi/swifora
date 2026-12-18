const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Admin = require('../models/Admin');
const Order = require('../models/Order');
const Store = require('../models/Store');
const { overdueOrdersFilter } = require('../services/overdueOrders');
const Report = require('../models/Report');
const AccountDeletionRequest = require('../models/AccountDeletionRequest');
const Feedback = require('../models/Feedback');
const PushToken = require('../models/PushToken');
const Device = require('../models/Device');
const CommissionSetting = require('../models/CommissionSetting');
const mongoose = require('mongoose');
const LegalDocument = require('../models/LegalDocument');
const { DEFAULT_LEGAL_TEXT } = require('../services/legalDefaults');
const { adminCan } = require('../services/adminPermissions');
const { attentionSummary } = require('../services/adminAttention');
const { TITLES, signatureFor, signatureFromBody } = require('../services/supportSignature');
const SupportQuickReply = require('../models/SupportQuickReply');

const { LEGAL_DOCUMENT_KEYS, LEGAL_DOCUMENT_MAX_LENGTH } = LegalDocument;
const {
  normalizeCommissionConfig,
  getCommissionConfig,
  getPlanSettings,
  setPlanSettings,
  keepDriversRateUntilMonthEnd,
} = require('../services/commissionSettings');
const { getCompanyDetails, setCompanyDetails } = require('../services/companyDetails');
const {
  orderStatBoundaries,
  normalizeOrderTypeCounts,
} = require('../services/orderStats');
const {
  reportPeriod,
  commissionTotal,
  commissionReport,
} = require('../services/commissionReport');
const {
  commissionCsvRows,
  commissionMonthReport,
  exportFileName,
  parseReportMonth,
} = require('../services/commissionMonthExport');
const { sendCsv } = require('../services/csvExport');

router.get('/stats', async (req, res) => {
  try {
    const [totalDrivers, activeDrivers, inactiveDrivers, totalUsers, activeUsers] = await Promise.all([
      User.countDocuments({ role: 'provider', deleted: { $ne: true }, demoKitId: null }),
      // Drivers who kept receiving orders enabled.
      User.countDocuments({
        role: 'provider',
        status: 'active',
        deleted: { $ne: true }, demoKitId: null,
        isAvailable: { $ne: false },
      }),
      // Drivers who switched themselves unavailable for new orders.
      User.countDocuments({
        role: 'provider',
        status: 'active',
        deleted: { $ne: true }, demoKitId: null,
        isAvailable: false,
      }),
      User.countDocuments({ role: 'customer', deleted: { $ne: true }, demoKitId: null }),
      User.countDocuments({
        role: 'customer',
        status: 'active',
        deleted: { $ne: true }, demoKitId: null,
      }),
    ]);

    const { startOfToday, startOfMonth } = orderStatBoundaries();

    // Platform commission booked today and this month (Palestine time),
    // see services/commissionReport.js.
    const commissionToday = reportPeriod('today');
    const [todayCommission, monthCommission] = await Promise.all([
      commissionTotal(commissionToday),
      commissionTotal(reportPeriod('month')),
    ]);
    const totalCommission = todayCommission.total;

    // Drivers who still have unpaid platform commission and the amount due.
    // Commission accrued after the driver's last payment timestamp is unpaid;
    // legacy commissionPaid accounts without a timestamp are fully settled.
    const legacyPaidCutoff = new Date('9999-12-31T23:59:59.999Z');
    const noPaymentCutoff = new Date(0);
    const unpaidCommissionAgg = await Order.aggregate([
      {
        $match: {
          status: { $in: ['accepted', 'fulfilling', 'completed'] },
          providerId: { $ne: null },
        },
      },
      {
        $lookup: {
          from: 'users',
          localField: 'providerId',
          foreignField: '_id',
          as: 'provider',
        },
      },
      { $unwind: '$provider' },
      { $match: { 'provider.role': 'provider' } },
      {
        $addFields: {
          dueAt: { $ifNull: ['$acceptedAt', '$createdAt'] },
          cutoff: {
            $cond: [
              {
                $ne: [
                  { $ifNull: ['$provider.commissionPaidAt', null] },
                  null,
                ],
              },
              '$provider.commissionPaidAt',
              {
                $cond: [
                  { $eq: ['$provider.commissionPaid', true] },
                  legacyPaidCutoff,
                  noPaymentCutoff,
                ],
              },
            ],
          },
        },
      },
      { $match: { $expr: { $gt: ['$dueAt', '$cutoff'] } } },
      {
        $group: {
          _id: '$providerId',
          unpaid: { $sum: '$platformCommission' },
        },
      },
      { $match: { unpaid: { $gt: 0 } } },
      {
        $group: {
          _id: null,
          pendingAmount: { $sum: '$unpaid' },
          pendingDrivers: { $sum: 1 },
        },
      },
    ]);
    const adjustmentAgg = await User.aggregate([
      {
        $match: {
          role: 'provider',
          $or: [{ commissionAdjustment: { $ne: 0 } }, { insuranceDue: { $nin: [0, null] } }],
        },
      },
      {
        $group: {
          _id: null,
          // With the insurance drivers collected for the platform.
          total: { $sum: { $add: [{ $ifNull: ['$commissionAdjustment', 0] }, { $ifNull: ['$insuranceDue', 0] }] } },
        },
      },
    ]);
    const pendingAmount = Math.max(
      0,
      (unpaidCommissionAgg[0]?.pendingAmount || 0)
        + (adjustmentAgg[0]?.total || 0),
    );
    const pendingDrivers = unpaidCommissionAgg[0]?.pendingDrivers || 0;

    const inactiveUsers = totalUsers - activeUsers;

    // The approved stores, and how many have opened themselves for orders.
    const demoStoreOwners = await User.distinct('_id', { role: 'store', demoKitId: { $ne: null } });
    const canSeeStores = adminCan(req.adminUser, 'dashboard.view')
      && adminCan(req.adminUser, 'stores.view');
    const [totalStores, openStores] = canSeeStores
      // Not a «حساب عرض» kit's store (services/demoKits.js).
      ? await Promise.all([
        Store.countDocuments({ userId: { $nin: demoStoreOwners } }),
        Store.countDocuments({ open: true, userId: { $nin: demoStoreOwners } }),
      ])
      : [0, 0];

    // The phones the accounts use (only to show: the owner, 2026-12-18):
    // an account counts once per kind of phone, known from where the app
    // registered for notifications or from the phone id it sends
    // (models/Device.js); a deleted account is left out.
    const phoneUsers = {};
    await Promise.all(['android', 'ios', 'web'].map(async (platform) => {
      const [fromPush, fromDevice] = await Promise.all([
        PushToken.distinct('userId', { platform }),
        Device.distinct('users.userId', { platform }),
      ]);
      const ids = [...new Set([...fromPush, ...fromDevice].map(String))];
      phoneUsers[platform] = ids.length
        ? await User.countDocuments({ _id: { $in: ids }, deleted: { $ne: true }, demoKitId: null })
        : 0;
    }));

    const orderTypeRows = await Order.aggregate([
      { $match: { createdAt: { $gte: startOfMonth }, demoKitId: null } },
      {
        $group: {
          _id: '$type',
          month: { $sum: 1 },
          today: {
            $sum: {
              $cond: [{ $gte: ['$createdAt', startOfToday] }, 1, 0],
            },
          },
          accepted: {
            $sum: {
              $cond: [
                {
                  $in: [
                    '$status',
                    ['accepted', 'fulfilling', 'completed'],
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);
    const orderTypeCounts = normalizeOrderTypeCounts(orderTypeRows);

    const driverReportsPending = await Report.countDocuments({ reportType: 'driver', status: { $in: ['in-review', 'in-progress'] }, hiddenAt: null });
    const userReportsPending = await Report.countDocuments({ reportType: 'user', status: { $in: ['in-review', 'in-progress'] }, hiddenAt: null });
    const storeReportsPending = await Report.countDocuments({ reportType: 'store', status: { $in: ['in-review', 'in-progress'] }, hiddenAt: null });
    const deletionRequestsPending = await AccountDeletionRequest.countDocuments({ status: 'pending' });
    const feedbackNew = await Feedback.countDocuments({ status: 'new' });
    const overdueOrders = await Order.countDocuments(overdueOrdersFilter(new Date()));

    // Each part only for an account allowed to see it.
    const can = (permission) => adminCan(req.adminUser, permission);
    res.json({
      ...(can('dashboard.view') ? {
        totalDrivers, activeDrivers, inactiveDrivers,
        totalUsers, activeUsers, inactiveUsers,
        orderTypeCounts, phoneUsers,
      } : {}),
      ...(canSeeStores ? {
        totalStores, openStores, closedStores: totalStores - openStores,
      } : {}),
      ...(can('dashboard.money') ? {
        totalCommission, pendingAmount, pendingDrivers,
        monthCommission: monthCommission.total,
        commissionOrdersToday: todayCommission.orders,
        commissionOrdersMonth: monthCommission.orders,
        commissionDate: {
          year: commissionToday.year,
          month: commissionToday.month,
          day: commissionToday.day,
          timeZone: commissionToday.timeZone,
        },
      } : {}),
      ...(can('reports.view') ? { driverReportsPending, userReportsPending, storeReportsPending } : {}),
      ...(can('deletionRequests.view') ? { deletionRequestsPending } : {}),
      ...(can('feedback.view') ? { feedbackNew } : {}),
      ...(can('orders.view') ? { overdueOrders } : {}),
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The "تحتاج متابعة" page: what waits for an admin's action, grouped by
// kind, each counted as its sidebar badge counts and only for an account
// allowed to see it (services/adminAttention.js).
router.get('/attention', async (req, res) => {
  try {
    const summary = await attentionSummary(req.adminUser);
    res.set('Cache-Control', 'no-store');
    res.json(summary);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Which drivers today's / this month's platform commission came from.
router.get('/commission-report', async (req, res) => {
  try {
    const period = req.query.period === 'month' ? 'month' : 'today';
    res.json(await commissionReport(period));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// A month's commission per driver and per store, for the accountant: a CSV
// for Excel (services/commissionMonthExport.js says what each column is).
router.get('/commission-report/export.csv', async (req, res) => {
  try {
    const month = parseReportMonth(req.query.month);
    if (!month) {
      return res.status(400).json({ success: false, message: 'اختر شهراً صحيحاً (هذا الشهر أو شهراً قبله).' });
    }
    const report = await commissionMonthReport(month);
    return sendCsv(res, exportFileName(report), commissionCsvRows(report));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.get('/top-driver', async (req, res) => {
  try {
    const topDriver = await Order.aggregate([
      { $match: { status: { $in: ['accepted', 'fulfilling', 'completed'] }, providerId: { $exists: true, $ne: null } } },
      { $group: { _id: '$providerId', earnings: { $sum: '$providerEarning' }, count: { $sum: 1 } } },
      { $sort: { earnings: -1 } },
      { $limit: 1 }
    ]);

    if (topDriver.length > 0) {
      const driver = await User.findById(topDriver[0]._id, 'fullName').lean();
      res.json({ name: driver ? (driver.fullName) : '---', earnings: topDriver[0].earnings || 0 });
    } else {
      res.json({ name: '---', earnings: 0 });
    }
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The owner's name in support chats (services/supportSignature.js).
router.get('/support-signature', async (req, res) => {
  try {
    if (!req.adminUser?.isOwner) return res.status(403).json({ success: false, message: 'لصاحب المنصة فقط.' });
    const signature = await signatureFor({ ...req.adminUser, isOwner: true });
    return res.json({ success: true, signature, titles: TITLES });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.put('/support-signature', async (req, res) => {
  try {
    if (!req.adminUser?.isOwner) return res.status(403).json({ success: false, message: 'لصاحب المنصة فقط.' });
    const { signature, error } = signatureFromBody(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    await Admin.updateOne({ _id: req.adminUser.id }, { $set: { supportSignature: signature } });
    return res.json({
      success: true,
      signature,
      message: signature
        ? `تم. ردودك بالدعم رح تظهر باسم «${signature.name} · ${signature.title} دعم».`
        : 'تم. ردودك بالدعم رح تظهر بدون اسم.',
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// Ready replies for support chats (the owner, 2026-12-17): everyone who
// answers support picks from them; only the owner adds, changes or removes.
const QUICK_REPLIES_MAX = 50;

function quickReplyFromBody(body) {
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!title) return { error: 'اكتب اسمًا قصيرًا للرد (مثلاً: رابط التطبيق).' };
  if (title.length > 40) return { error: 'اسم الرد طويل. 40 حرفًا على الأكثر.' };
  if (!text) return { error: 'اكتب نص الرد.' };
  if (text.length > 2000) return { error: 'نص الرد طويل. 2000 حرف على الأكثر.' };
  return { title, text };
}

const quickReplyView = (reply) => ({ id: String(reply._id), title: reply.title, text: reply.text });
const ownerOnly = (req, res) => {
  if (req.adminUser?.isOwner) return false;
  res.status(403).json({ success: false, message: 'لصاحب المنصة فقط.' });
  return true;
};

router.get('/quick-replies', async (req, res) => {
  try {
    const replies = await SupportQuickReply.find().sort({ title: 1 }).lean();
    return res.json({ success: true, replies: replies.map(quickReplyView), canManage: req.adminUser?.isOwner === true });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/quick-replies', async (req, res) => {
  try {
    if (ownerOnly(req, res)) return undefined;
    const { title, text, error } = quickReplyFromBody(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    if (await SupportQuickReply.countDocuments() >= QUICK_REPLIES_MAX) {
      return res.status(400).json({ success: false, message: `وصلت للحد (${QUICK_REPLIES_MAX} ردًا). احذف ردًا قديمًا أولاً.` });
    }
    const reply = await SupportQuickReply.create({ title, text });
    return res.status(201).json({ success: true, reply: quickReplyView(reply) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.put('/quick-replies/:id', async (req, res) => {
  try {
    if (ownerOnly(req, res)) return undefined;
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الرد غير موجود.' });
    const { title, text, error } = quickReplyFromBody(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    const reply = await SupportQuickReply.findByIdAndUpdate(req.params.id, { $set: { title, text } }, { new: true });
    if (!reply) return res.status(404).json({ success: false, message: 'الرد غير موجود.' });
    return res.json({ success: true, reply: quickReplyView(reply) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.delete('/quick-replies/:id', async (req, res) => {
  try {
    if (ownerOnly(req, res)) return undefined;
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الرد غير موجود.' });
    const result = await SupportQuickReply.deleteOne({ _id: req.params.id });
    if (!result.deletedCount) return res.status(404).json({ success: false, message: 'الرد غير موجود.' });
    return res.json({ success: true });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// This admin's own display choice (the time format). The dashboard page is
// rendered with it, so it is only ever changed here, never read.
router.put('/preferences', async (req, res) => {
  try {
    const timeFormat = req.body?.timeFormat;
    if (timeFormat !== '12h' && timeFormat !== '24h') {
      return res.status(400).json({ success: false, message: 'اختر نظام 12 ساعة أو 24 ساعة.' });
    }
    await Admin.updateOne({ _id: req.adminUser.id }, { $set: { timeFormat } });
    return res.json({ success: true, timeFormat });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

function commissionText(config) {
  const value = Number(config?.value) || 0;
  return config?.type === 'percent' ? `${value}%` : `${value} شيكل`;
}

router.get('/commission-settings', async (req, res) => {
  try {
    // Shown with the platform settings, and to whoever may change it.
    if (!adminCan(req.adminUser, 'settings.view') && !adminCan(req.adminUser, 'commissions.settings')) {
      return res.status(403).json({ success: false, message: 'ليس لديك صلاحية لهذا الإجراء.', code: 'ADMIN_PERMISSION_DENIED' });
    }
    // With the VAT on it, set in the same card (the owner, 2026-12-18).
    const { vatPercent } = await getPlanSettings();
    res.json({ ...(await getCommissionConfig()), vatPercent });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The per-order commission: a fixed amount in shekels, the same for every
// driver and store on «عمولة على كل طلب», with the VAT added on it
// (the owner, 2026-12-18: no percent).
router.put('/commission-settings', async (req, res) => {
  try {
    const type = req.body?.type === undefined ? 'fixed' : req.body.type;
    const value = Number(req.body?.value);

    if (type !== 'fixed') {
      return res.status(400).json({
        success: false,
        message: 'العمولة لكل طلب مبلغ ثابت بالشيكل.',
      });
    }

    if (!Number.isFinite(value) || value < 0) {
      return res.status(400).json({
        success: false,
        message: 'قيمة العمولة يجب أن تكون رقماً غير سالب.',
      });
    }

    const vatGiven = req.body?.vatPercent !== undefined && req.body?.vatPercent !== null && req.body?.vatPercent !== '';
    const vat = Number(req.body?.vatPercent);
    if (vatGiven && (!Number.isFinite(vat) || vat < 0 || vat > 100)) {
      return res.status(400).json({
        success: false,
        message: 'نسبة ضريبة القيمة المضافة من 0 إلى 100.',
      });
    }

    if (value > 100000) {
      return res.status(400).json({
        success: false,
        message: 'مبلغ العمولة الثابت كبير جداً.',
      });
    }

    const previous = await getCommissionConfig();
    const previousVat = (await getPlanSettings()).vatPercent;
    // Stores on the general amount move to the new one when their month
    // ends (services/storeBilling.js); those from before are sorted first.
    if (previous.type !== type || previous.value !== value) {
      await require('../services/storeBilling').sortStoresBeforeRateChange(previous);
      // Drivers too: the old amount until their month ends.
      await keepDriversRateUntilMonthEnd(previous);
    }
    const setting = await CommissionSetting.findOneAndUpdate(
      { key: 'platform' },
      {
        $set: {
          type,
          value,
          ...(vatGiven ? { vatPercent: Math.round(vat * 100) / 100 } : {}),
          updatedAt: new Date(),
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        setDefaultsOnInsert: true,
      },
    ).lean();

    const config = normalizeCommissionConfig(setting);
    const { vatPercent } = await getPlanSettings();
    res.json({
      success: true,
      config: { ...config, vatPercent },
      // For the staff log: the value before and after.
      message: `عمولة المنصة: من ${commissionText(previous)} إلى ${commissionText(config)}`
        + (vatGiven && previousVat !== vatPercent ? `، الضريبة من ${previousVat}% إلى ${vatPercent}%` : ''),
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The commission plans' values: the monthly subscription and the VAT on
// the per-order commission (the per-order fee is the setting above).
router.get('/commission-plan-settings', async (req, res) => {
  try {
    if (!adminCan(req.adminUser, 'settings.view') && !adminCan(req.adminUser, 'commissions.settings')) {
      return res.status(403).json({ success: false, message: 'ليس لديك صلاحية لهذا الإجراء.', code: 'ADMIN_PERMISSION_DENIED' });
    }
    res.json(await getPlanSettings());
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/commission-plan-settings', async (req, res) => {
  try {
    const previous = await getPlanSettings();
    // The VAT is set with the per-order commission now; kept when not sent.
    const result = await setPlanSettings({
      subscriptionAmount: req.body?.subscriptionAmount,
      vatPercent: req.body?.vatPercent ?? previous.vatPercent,
    });
    if (!result.ok) return res.status(400).json({ success: false, message: result.error });
    res.json({
      success: true,
      settings: result.settings,
      message: `خطط العمولة: الاشتراك من ${previous.subscriptionAmount} إلى ${result.settings.subscriptionAmount} شيكل`
        + (previous.vatPercent !== result.settings.vatPercent ? `، الضريبة من ${previous.vatPercent}% إلى ${result.settings.vatPercent}%` : ''),
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The company's tax details on every invoice (services/companyDetails.js):
// name, licensed dealer number and address. Seen with the commission
// settings; changed with commissions.settings, like the VAT beside them.
router.get('/company-details', async (req, res) => {
  try {
    if (!adminCan(req.adminUser, 'settings.view') && !adminCan(req.adminUser, 'commissions.settings')) {
      return res.status(403).json({ success: false, message: 'ليس لديك صلاحية لهذا الإجراء.', code: 'ADMIN_PERMISSION_DENIED' });
    }
    res.json({ success: true, details: await getCompanyDetails() });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

const COMPANY_DETAIL_LABELS = [
  ['name', 'اسم الشركة'],
  ['dealerNumber', 'رقم المشتغل المرخص'],
  ['address', 'العنوان'],
];

router.put('/company-details', async (req, res) => {
  try {
    const previous = await getCompanyDetails();
    const result = await setCompanyDetails(req.body || {});
    if (!result.ok) return res.status(400).json({ success: false, message: result.error, field: result.field });
    // For the staff log: each detail that changed, before and after.
    const changed = COMPANY_DETAIL_LABELS
      .filter(([key]) => previous[key] !== result.details[key])
      .map(([key, label]) => `${label} من «${previous[key] || '—'}» إلى «${result.details[key] || '—'}»`);
    res.json({
      success: true,
      details: result.details,
      message: `بيانات الشركة على الفواتير: ${changed.length ? changed.join('، ') : 'بدون تغيير'}`,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Privacy policy and terms of use, written in the settings page. The saved
// text is returned as is, so the editor opens with it every time.
// Until a text is saved, the editor opens with the one that shipped with
// the app (isDefault), ready to edit.
function legalDocumentPayload(key, doc) {
  if (!doc) {
    return { key, content: DEFAULT_LEGAL_TEXT[key], updatedAt: null, isDefault: true };
  }
  return {
    key,
    content: doc.content || '',
    updatedAt: doc.updatedAt || null,
    isDefault: false,
  };
}

router.get('/legal/:key', async (req, res) => {
  try {
    const { key } = req.params;
    if (!LEGAL_DOCUMENT_KEYS.includes(key)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    const doc = await LegalDocument.findOne({ key }).lean();
    return res.json(legalDocumentPayload(key, doc));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.put('/legal/:key', async (req, res) => {
  try {
    const { key } = req.params;
    if (!LEGAL_DOCUMENT_KEYS.includes(key)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    const raw = req.body?.content;
    if (typeof raw !== 'string') {
      return res.status(400).json({ success: false, message: 'النص غير صالح.' });
    }
    // Kept exactly as written (only Windows line breaks are unified); an
    // empty text clears the document.
    const content = raw.replace(/\r\n/g, '\n');
    if (content.length > LEGAL_DOCUMENT_MAX_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `النص طويل جداً (الحد الأقصى ${LEGAL_DOCUMENT_MAX_LENGTH} حرف).`,
      });
    }
    const adminId = req.session?.admin?.id;
    const doc = await LegalDocument.findOneAndUpdate(
      { key },
      {
        $set: {
          content,
          updatedAt: new Date(),
          updatedBy: mongoose.isValidObjectId(adminId) ? adminId : null,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean();
    return res.json({ success: true, ...legalDocumentPayload(key, doc) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// An order by its number (the last characters of its id, as the dashboard
// shows it), from the search in the top bar (the owner, 2026-12-18: every
// thing one step away). Delivery orders, and the stores' orders for an
// account that may see them.
const ORDER_NUMBER = /^#?([0-9a-f]{4,24})$/i;
router.get('/order-lookup', async (req, res) => {
  try {
    const match = ORDER_NUMBER.exec(String(req.query.q || '').trim());
    if (!match) return res.json({ success: true, orders: [], storeOrders: [] });
    const tail = match[1].toLowerCase();
    const endsWith = { $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${tail}$` } } };
    const StoreOrder = require('../models/StoreOrder');
    const [orders, storeOrders] = await Promise.all([
      Order.find(endsWith).sort({ createdAt: -1 }).limit(8)
        .select('status type area customerId createdAt').populate('customerId', 'fullName').lean(),
      adminCan(req.adminUser, 'stores.view')
        ? StoreOrder.find(endsWith).sort({ createdAt: -1 }).limit(8).select('status storeId customerId createdAt').lean()
        : [],
    ]);
    const [stores, customers] = await Promise.all([
      Store.find({ _id: { $in: storeOrders.map((row) => row.storeId) } }).select('name').lean(),
      User.find({ _id: { $in: storeOrders.map((row) => row.customerId) } }).select('fullName').lean(),
    ]);
    const nameOf = (list, key) => new Map(list.map((item) => [String(item._id), item[key] || '']));
    const storeName = nameOf(stores, 'name');
    const customerName = nameOf(customers, 'fullName');
    res.json({
      success: true,
      orders: orders.map((order) => ({
        _id: String(order._id),
        status: order.status,
        type: order.type,
        area: order.area || '',
        customerName: order.customerId?.fullName || '',
        createdAt: order.createdAt,
      })),
      storeOrders: storeOrders.map((order) => ({
        _id: String(order._id),
        status: order.status,
        storeName: storeName.get(String(order.storeId)) || '',
        customerName: customerName.get(String(order.customerId)) || '',
        createdAt: order.createdAt,
      })),
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

module.exports = router;
