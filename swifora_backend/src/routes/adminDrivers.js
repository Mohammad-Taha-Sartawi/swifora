const fs = require('fs/promises');
const mongoose = require('mongoose');
const multer = require('multer');
const {
  MAX_PROVIDER_DOCUMENT_SIZE,
  MAX_PROVIDER_DOCUMENTS,
  PROVIDER_DOCUMENT_KINDS,
  inspectStaffProviderDocument,
  persistProviderDocumentFiles,
  isProviderDocumentId,
  findProviderDocumentById,
  providerDocumentLabel,
  deleteProviderDocuments,
  requiredProviderDocumentsPresent,
  findProviderDocument,
  providerDocumentMetadata,
  providerDocumentPath,
  providerDocumentDownloadName,
} = require('../services/providerDocumentStorage');
const { executeTransaction } = require('../services/transaction');
const { adjustmentForDue, splitCommission } = require('../services/commissionLedger');
const { notAcceptedOrderIds } = require('../services/driverOrderStats');
const {
  resolveRegistrationLocation,
  canonicalArea,
  canonicalGovernorate,
  isValidAreaForGovernorate,
} = require('../services/registrationLocation');
const { sendInternalServerError, sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { requireApproval } = require('../services/staffRequests');
const { denyOrAsk } = require('../services/permissionRequests');
const { NEEDS_YES_MESSAGE, onList } = require('../services/approvalRules');

const router = express.Router();
const { postponementView } = require('../services/postponement');
const { newAccountFreeDays } = require('../services/newAccountFreeDays');
// «أجّل التجميد» (services/freezePostponement.js).
router.use(require('../services/freezePostponementRoutes')('drivers'));
// Licence, ratings, new names and changed numbers.
router.use(require('./adminDriverFile'));
// The names and phones he had before.
router.get('/:id/changes', require('../services/accountChangeRoutes').accountChangesRoute());
// Team notes on this kind of file (services/accountNotes.js).
router.use(require('../services/accountNotes').accountNotesRoutes('driver'));
// «غيّر المحافظة» and its record.
router.use(require('../services/governorateRoutes').governorateRoutes('driver'));
// The file's phones and blocks (services/accountBans.js).
router.use(require('../services/accountDeviceRoutes').accountDeviceRoutes('driver'));
// How he reaches his account, what is stopped for him, signing him out.
router.use(require('../services/accountAccessRoutes').accountAccessRoutes('driver'));
// The file's other parts: the blue badge's conditions.
router.use(require('../services/accountFileParts').driverFileParts());
const { recordActivity, accountStatusLabel } = require('../services/accountActivity');
const { applyAccountBlocks, matchView } = require('../services/accountBans');
const { driverOrderRooms } = require('../services/driverRooms');
const { identityHold, identityProblem, newPhonesFor } = require('../services/accountIdentity');
const { rejectionReasonFrom, recordRejection, tellApproved } = require('../services/signupRejections');
const { signupContact } = require('../services/signupContact');
const { tellApprovedByPush, tellRejectedByPush } = require('../services/signupPush');
const { recordSignUp } = require('../services/legalConsent');
const { approvedAccountVerificationFields, messageLinkForAccount } = require('../services/emailVerification');
const { pageRequest, pageInfo } = require('../services/listPage');
const { adminCan } = require('../services/adminPermissions');
rejectInvalidObjectIdParams(router, ['id']);
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const RejectedOrder = require('../models/RejectedOrder');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const {
  freezeFields,
  freezeView,
  notifyAccountStatus,
  settleFreezeNotices,
} = require('../services/accountFreeze');
const { recordAccountChanges, snapshotOf } = require('../services/accountChanges');
const { closeByTeam, waitingNameOf } = require('../services/driverNameRequests');
const { licenceView } = require('../services/driverLicence');
const { settleDue } = require('../services/papersDue');
const { dropFiles, noteLoose } = require('../services/looseFiles');
const { accountFieldsOf, approvalProblem, signupPapersView } = require('../services/signupPapers');
const { arabicAreaName } = require('../services/locationCatalog');
const { VEHICLE, missingFromFile, owedLabels } = require('../services/vehiclePapers');
const { REACH_FIELDS, reasonsOf } = require('../services/driverReach');
const { ListFilterError, WRONG_VALUE, driverListConditions } = require('../services/accountListFilters');
const { TimedFreezeError, backSentences, freezeInput, freezeOpenly } = require('../services/timedFreeze');
const { daysRefusal, freezeEndRoute, statusReason } = require('../services/freezeEndRoute');
const PendingProvider = require('../models/PendingProvider');
const {
  findActiveAccountByPublicId,
} = require('../services/accountRelease');
const {
  deleteAccount,
  AccountDeletionBlockedError,
} = require('../services/accountDeletion');
const CommissionPayment = require('../models/CommissionPayment');
const {
  normalizePhoneNumber,
  isValidPhoneNumber,
  primaryPhoneOf,
  replacePrimaryPhone,
  INVALID_PHONE_MESSAGE,
  otherPhonesFrom,
  otherPhonesOf,
  phoneListOf,
} = require('../services/phoneNumbers');
const { normalizeHours, publicHours } = require('../services/storeHours');
const { applyDriverHours, resumeWorkHours } = require('../services/workHours');
const { deletedBefore } = require('../services/deletedBefore');
const { approvedNote, linkApproved, repsOfRequests } = require('../services/repLinks');
const { leftRepDetails, plannedChange, saveChange } = require('../services/governorateChanges');
const { actorOf } = require('../services/orderEvents');
const { sendMoneyFailure } = require('../services/moneyFailure');
const { generatePublicId, isValidAdminPublicId } = require('../utils/publicId');
const { profileReportStatus, clearProfileReports } = require('../services/profileReports');
const { latestUndoableAction, actionSummary, commissionStateFilter, snapshot } = require('../services/commissionActions');
const { afterEmailChange, emailChangeAllowed, emailChangeUpdate } = require('../services/accountEmailChange');
const { forgetOtherPhones } = require('../services/pushDevices');
const {
  MIN_MOBILE_PASSWORD_LENGTH,
  MAX_MOBILE_PASSWORD_LENGTH,
  MIN_PROVIDER_BOOTSTRAP_PASSWORD_LENGTH,
  isValidMobilePassword,
  isValidProviderBootstrapPassword,
  PASSWORD_HASH_ROUNDS,
} = require('../security/passwordPolicy');
const {
  mobileSessionRotationFilter,
  publicMobileUser,
} = require('../services/mobileSession');
const {
  normalizeMobileEmail,
  isValidMobileEmail,
} = require('../security/mobileEmail');
const { findAccounts, accountSummary } = require('../services/accountSearch');
const { markElsewhere, onlyHere, readWhole } = require('../services/placeScope');
const {
  approvedPlanFields,
  billingState,
  chargeSubscription,
  configureBilling,
  setDriverPlanByAdmin,
} = require('../services/commissionBilling');
const { planOf } = require('../services/commissionSettings');
const { ownCommissionView } = require('../services/ownCommission');
const { codeLockView } = require('../services/paymentCodeHours');
const { newAccountEmailProblem } = require('../services/emailCheck');
const { accountVerifiedRoute } = require('../services/accountVerification');
const { emailStateOf } = require('../services/oldAccountsEmail');
const { driverAnswerForAdmin, canSeeMoney, reasonForStaff, reasonTextsForAdmin } = require('../services/moneyVisibility');
const { normalizeVehiclePlate, MAX_VEHICLE_PLATE_LENGTH } = require('../services/driverIdentity');
const { VEHICLE_TYPES, normalizeVehicleType } = require('../services/vehicleMatch');
const freeMonth = require('../services/freeMonth');

router.put('/:id/availability', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'السائق غير موجود' });
    }

    const available = req.body?.available;

    if (typeof available !== 'boolean') {
      return res.status(400).json({ success: false, message: 'حالة التوفر غير صالحة' });
    }

    const driver = await User.findOneAndUpdate(
      {
        _id: req.params.id,
        role: 'provider',
        deleted: { $ne: true },
      },
      { $set: { isAvailable: available } },
      { returnDocument: 'after' },
    ).select('isAvailable').lean();

    if (!driver) {
      return res.status(404).json({ success: false, message: 'السائق غير موجود' });
    }

    res.json({
      success: true,
      isAvailable: driver.isAvailable !== false,
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// Periodic commission collection: { enabled, cycleDays }.
router.put('/:id/commission-billing', async (req, res) => {
  try {
    // The team may set the plan too (now, whatever is owed).
    if (req.body?.plan !== undefined) {
      const planResult = await setDriverPlanByAdmin(req.params.id, req.body.plan);
      if (!planResult.ok) return res.status(planResult.status).json({ error: planResult.error });
    }
    const result = await configureBilling(req.params.id, {
      enabled: req.body?.enabled === true,
      cycleDays: req.body?.cycleDays,
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({ success: true, billing: result.billing });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// Extends the driver's free month by { days } (the owner only,
// services/freeMonth.js): from its end, or from today if it is over.
// Every driver at once (the owner): each from its own end, or from today.
router.put('/free-month', async (req, res) => {
  try {
    const days = freeMonth.extendDaysOf(req.body?.days);
    if (!days) return res.status(400).json({ success: false, message: freeMonth.EXTEND_DAYS_ERROR });
    const count = await freeMonth.extendAllFreeMonths('drivers', days, { io: req.app.get('io'), tell: req.body.tell !== false });
    return res.json({ success: true, count, days, notified: req.body.tell !== false });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/:id/free-month', async (req, res) => {
  try {
    // { mode: 'extend' | 'shorten' | 'end', days, tell } (no mode: extend;
    // tell false: the driver gets no notice of it).
    const input = freeMonth.changeInput(req.body || {});
    if (input.error) return res.status(400).json({ success: false, message: input.error });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'السائق غير موجود' });
    const driver = await User.findOne({ _id: req.params.id, role: 'provider', deleted: { $ne: true } })
      .select('freeUntil createdAt commissionPlan commissionBilling').lean();
    if (!driver) return res.status(404).json({ success: false, message: 'السائق غير موجود' });
    const now = new Date();
    const charged = await freeMonth.chargedUntilOf('drivers', [driver], now);
    const change = freeMonth.changeFreeMonth(driver, input.mode, input.days, now, charged.get(String(driver._id)));
    if (change.error) return res.status(400).json({ success: false, message: change.error });
    await freeMonth.saveFreeMonth('drivers', driver._id, change, now);
    if (input.tell) await freeMonth.notifyChanged(req.app.get('io'), driver._id, change.told, change.freeUntil, 'provider', change.freeFrom);
    // [freeFrom]: the added days start then, after the month already charged.
    res.json({ success: true, told: change.told, notified: input.tell, freeFrom: change.freeFrom || null, freeMonth: freeMonth.freeMonthView(driver.createdAt, change.freeUntil) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// The blue "verified account" badge: { verified: true|false }.
router.put('/:id/account-verified', accountVerifiedRoute({
  role: 'provider',
  notFoundMessage: 'السائق غير موجود',
  sendFailure: sendInternalServerFailure,
}));

// The driver's "تقرير رفض وتسليم الطلبات": the newest orders they turned
// down (or let expire) and delivered. Only what the window shows, the
// customer's number with its end hidden, and the platform's commission
// only for an account with "رؤية أرباح المنصة" (the driver's earning and
// the price are not hidden).
const DRIVER_REPORT_LIMIT = 200;
const DRIVER_REPORT_ORDER_FIELDS = 'type description phone area governorate price providerEarning platformCommission customerId byStore completedAt createdAt';

router.get('/:id/reports', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'السائق غير موجود' });
    }

    const provider = await User.findOne({
      _id: req.params.id,
      role: 'provider',
    }).select('fullName publicId').lean();

    if (!provider) {
      return res.status(404).json({ error: 'السائق غير موجود' });
    }

    const now = new Date();
    const [rejections, deliveredOrders] = await Promise.all([
      RejectedOrder.find({
        providerId: provider._id,
        createdAt: { $lte: now },
        reason: { $ne: 'released_by_team' },
      }).sort({ createdAt: -1 }).limit(DRIVER_REPORT_LIMIT).lean(),
      Order.find({
        providerId: provider._id,
        status: 'completed',
      })
        .sort({ completedAt: -1, createdAt: -1 })
        .limit(DRIVER_REPORT_LIMIT)
        .select(DRIVER_REPORT_ORDER_FIELDS)
        .populate('customerId', 'fullName publicId')
        .lean(),
    ]);

    const orderIds = rejections.map((rejection) => rejection.orderId);
    const orders = await Order.find({
      _id: { $in: orderIds },
    })
      .select(DRIVER_REPORT_ORDER_FIELDS)
      .populate('customerId', 'fullName publicId')
      .lean();
    const orderMap = new Map(orders.map((order) => [order._id.toString(), order]));
    await markElsewhere([...orders, ...deliveredOrders].map((order) => order.customerId));

    const maskPhone = (phone) => (
      phone ? `${String(phone).slice(0, -3)}***` : ''
    );
    const showPlatformMoney = canSeeMoney(req.adminUser);
    const entry = (order, extra) => ({
      _id: order._id,
      type: order.type,
      description: order.description || '',
      area: order.area || '',
      governorate: order.governorate || '',
      phone: maskPhone(order.phone),
      price: Number(order.price) || 0,
      providerEarning: Number(order.providerEarning) || 0,
      ...(showPlatformMoney ? { platformCommission: Number(order.platformCommission) || 0 } : {}),
      customerId: order.customerId && typeof order.customerId === 'object'
        ? {
          fullName: order.customerId.fullName || '', publicId: order.customerId.publicId || '', ...(order.customerId.elsewhere ? { elsewhere: true } : {}),
        }
        : null,
      // An order the store asked for itself.
      byStore: order.byStore ? { storeId: order.byStore.storeId, name: order.byStore.name } : null,
      ...extra,
    });

    const rejected = rejections
      .map((rejection) => {
        const order = orderMap.get(rejection.orderId.toString());
        if (!order) return null;
        return entry(order, {
          recordType: 'rejected',
          reason: rejection.reason || 'driver_rejected',
          reportAt: rejection.createdAt,
        });
      })
      .filter(Boolean);

    const delivered = deliveredOrders.map((order) => entry(order, {
      recordType: 'delivered',
      reportAt: order.completedAt || order.createdAt,
    }));

    const report = [...rejected, ...delivered]
      .sort((a, b) => new Date(b.reportAt) - new Date(a.reportAt));
    res.json({
      provider: {
        name: provider.fullName,
        publicId: provider.publicId,
      },
      report: report.slice(0, DRIVER_REPORT_LIMIT),
      // Older records are left out (the window says so).
      limited: report.length > DRIVER_REPORT_LIMIT
        || rejections.length === DRIVER_REPORT_LIMIT
        || deliveredOrders.length === DRIVER_REPORT_LIMIT,
      limit: DRIVER_REPORT_LIMIT,
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.get('/', async (req, res) => {
  try {
    const filter = {
      role: 'provider',
      deleted: { $ne: true },
    };
    // The home page counters of active / inactive drivers open this list
    // filtered as they count (adminApi.js /stats): active accounts that keep
    // receiving orders, or that switched themselves unavailable.
    const availability = String(
      (Array.isArray(req.query.availability) ? req.query.availability[0] : req.query.availability) || '',
    );
    if (availability === 'available') {
      filter.status = 'active';
      filter.isAvailable = { $ne: false };
    } else if (availability === 'unavailable') {
      filter.status = 'active';
      filter.isAvailable = false;
    } else if (availability) {
      throw new ListFilterError(WRONG_VALUE);
    }
    // «بالشهر المجاني»: drivers whose free month is still on.
    if (String(req.query.free || '') === 'on') filter.freeUntil = { $gt: new Date() };
    const conditions = await driverListConditions(req.query, { ...filter });
    if (conditions.length > 0) filter.$and = conditions;
    const paging = pageRequest(req.query);
    const [drivers, total] = await Promise.all([
      User.find(filter)
        .select(`fullName publicId email phoneNumbers phone licenseNotAvailable offerCooldownUntil createdAt accountVerified freeUntil ${REACH_FIELDS}`)
        .sort({ createdAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      User.countDocuments(filter),
    ]);
    // Who gets no new orders, and why: one query for the whole page.
    const reasons = await reasonsOf(drivers);

    res.json({ ...pageInfo(total, paging), drivers: drivers.map((driver) => {
      const location = resolveRegistrationLocation(driver);
      return {
        _id: driver._id.toString(),
        fullName: driver.fullName,
        publicId: driver.publicId || '',
        email: driver.email || '',
        phone: primaryPhoneOf(driver),
        area: driver.area || '',
        governorate: location.governorate,
        city: location.city,
        status: driver.status || '',
        isAvailable: driver.isAvailable !== false,
        licenseNotAvailable: driver.licenseNotAvailable === true,
        blockedUntil: driver.blockedUntil || null,
        offerCooldownUntil: driver.offerCooldownUntil || null,
        createdAt: driver.createdAt,
        deleted: driver.deleted === true,
        accountVerified: driver.accountVerified === true,
        // «بلّش · صرله» and the free month (services/freeMonth.js).
        freeMonth: freeMonth.freeMonthView(driver.createdAt, driver.freeUntil),
        // Why no new orders reach them ([] when they do), when they last
        // used the app, and their licence's day.
        stopped: reasonTextsForAdmin(req.adminUser, reasons.get(String(driver._id))),
        lastSeenAt: driver.lastSeenAt || null,
        licence: licenceView(driver),
      };
    }) });
  } catch (err) {
    if (err instanceof ListFilterError) return res.status(400).json({ error: err.message });
    sendInternalServerError(res, err);
  }
});

router.get('/search', async (req, res) => {
  try {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    if (!id.trim()) {
      return res.json({ error: 'الرجاء إدخال ID السائق أو رقم الهاتف أو البريد الإلكتروني أو الاسم' });
    }

    // ID, email, any phone number of the account, or part of the name.
    const found = await findAccounts(
      User,
      { role: 'provider', deleted: { $ne: true } },
      id,
    );
    if (found.accounts.length === 0) return res.json({ error: 'لم يتم العثور على سائق' });
    if (found.accounts.length > 1) {
      return res.json({ matches: found.accounts.map(accountSummary), more: found.more });
    }
    const match = found.accounts[0];

    // His money is over all his orders; of those listed below, a staff
    // member of some governorates gets theirs only.
    const orders = await readWhole(['Order'], () => Order.find({
      providerId: match._id,
      status: { $in: ['accepted', 'fulfilling', 'completed'] },
    }).lean());
    const listed = onlyHere(orders);
    const orderCount = orders.length;
    const acceptedOrdersCount = orders.length;
    const [rejectedOrderIds, driverOffers] = await Promise.all([
      RejectedOrder.find({ providerId: match._id, reason: { $ne: 'released_by_team' } }).distinct('orderId'),
      Offer.find({ providerId: match._id })
        .select('orderId status expiresAt')
        .lean(),
    ]);
    const candidateNotAcceptedIds = notAcceptedOrderIds({
      acceptedOrderIds: orders.map((order) => order._id),
      offers: driverOffers,
      rejectedOrderIds,
    });
    const notAcceptedOrdersCount =
      candidateNotAcceptedIds.length > 0
        ? await Order.countDocuments({
            _id: { $in: candidateNotAcceptedIds },
          })
        : 0;
    const netProfit = orders.reduce((s, o) => s + (o.providerEarning || 0), 0);
    const { unpaid: unpaidCommission, paid: paidCommission } = splitCommission(
      orders,
      match,
    );
    const totalCommission = unpaidCommission + paidCommission;
    const paidAt = match.commissionPaidAt
      ? new Date(match.commissionPaidAt)
      : null;
    const resetAt = match.commissionResetAt
      ? new Date(match.commissionResetAt)
      : null;
    let paymentStatus = 'unpaid';
    if (unpaidCommission > 0) {
      paymentStatus = 'unpaid';
    } else if (resetAt && (!paidAt || resetAt >= paidAt)) {
      paymentStatus = 'reset';
    } else if (paidCommission > 0 || paidAt) {
      paymentStatus = 'paid';
    }

    const thirtyDaysAgo = new Date(); thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const recentOrders = orders.filter(o => new Date(o.createdAt) >= thirtyDaysAgo);
    const last30Profit = recentOrders.reduce((s, o) => s + (o.providerEarning || 0), 0);
    const location = resolveRegistrationLocation(match);
    const commissionPayments = await CommissionPayment.find({
      driverId: match._id,
    })
      .sort({ paidAt: -1 })
      .limit(10)
      .lean();

    const driver = {
      _id: match._id.toString(),
      driverId: match.publicId || match._id.toString().slice(-8),
      name: match.fullName || match.name,
      email: match.email,
      phone: primaryPhoneOf(match),
      // Its other numbers, and its «مواعيد دوامي» (the team may change both).
      otherPhones: otherPhonesOf(match),
      workHours: {
        hours: publicHours(match.workHours?.hours),
        auto: match.workHours?.auto === true && publicHours(match.workHours?.hours) !== null,
      },
      licenseNotAvailable: match.licenseNotAvailable === true,
      // { day, daysLeft, state } of his licence, or null while none is written.
      licence: licenceView(match),
      // Why no new orders reach him, in words ([] when they do), and when he
      // last used the app.
      stopped: reasonTextsForAdmin(req.adminUser, (await reasonsOf([match])).get(String(match._id))),
      lastSeenAt: match.lastSeenAt || null,
      // A new name of his waiting for the team, or null.
      nameRequest: await waitingNameOf(match),
      vehiclePlate: match.vehiclePlate || '',
      vehicleType: match.vehicleType || '',
      isAvailable: match.isAvailable !== false,
      blockedUntil: match.blockedUntil || null,
      offerCooldownUntil: match.offerCooldownUntil || null,
      area: match.area || 'غير محدد',
      governorate: location.governorate,
      city: location.city,
      governorateLevel: match.governorateLevel === true,
      publicId: match.publicId || '',
      joinDate: match.createdAt || null,
      accountVerified: match.accountVerified === true,
      // 'confirmed', 'waiting' or 'old' (services/oldAccountsEmail.js).
      emailState: emailStateOf(match),
      commissionDue: unpaidCommission,
      commissionAdjustment: match.commissionAdjustment || 0,
      status: match.status || '',
      freezeReason: match.status === 'active' ? '' : reasonForStaff(match.freezeReason || '', canSeeMoney(req.adminUser)),
      // Since when, until when and by whom, or null.
      freeze: freezeView(match),
      // Reports filed against the driver (profile status).
      profileStatus: await profileReportStatus(match),
      // The latest "paid"/"reset" that can be undone.
      lastCommissionAction: actionSummary(await latestUndoableAction(match._id)),
      // Periodic commission collection (cycle, grace, freeze).
      commissionBilling: {
        ...billingState(match),
        // «أجّل التجميد»: { until, at, by }, or null.
        postponed: postponementView(match.commissionBilling),
        // The plan picked by the driver (per order with VAT, or monthly).
        plan: planOf(match),
        pendingPlan: match.pendingCommissionPlan || null,
      },
      // «عمولة خاصة»: his own amount and the common one.
      ownCommission: await ownCommissionView(match),
      codeLock: codeLockView(match.commissionBilling),
      financial: {
        paymentStatus,
        payments: commissionPayments.map((payment) => ({
          amount: payment.amount || 0,
          method: payment.method || 'manual_admin',
          payVia: payment.payVia || '',
          note: payment.note || '',
          paidAt: payment.paidAt || payment.createdAt,
        })),
        transactions: listed.map(o => ({
          id: o._id.toString(),
          desc: `طلب #${o._id.toString().slice(-8)}`,
          amount: o.providerEarning || 0,
          date: o.createdAt.toISOString().split('T')[0],
          at: o.createdAt,
        }))
      }
    };

    // Without "رؤية أرباح المنصة" the amounts are left out.
    res.json(driverAnswerForAdmin(req.adminUser, {
      driver,
      orderCount,
      acceptedOrdersCount,
      notAcceptedOrdersCount,
      commission: unpaidCommission,
      paidCommission,
      netProfit,
      last30Profit,
      totalCommission,
      // His totals count these, and the list is without them.
      ...(listed.length < orders.length ? { ordersElsewhere: orders.length - listed.length } : {}),
    }));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Profile status: clear the reports filed against this driver from the
// profile (the reports themselves stay in the reports pages).
router.post('/:id/profile-reports/clear', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'السائق غير موجود' });
    }
    const person = await User.findOne({
      _id: req.params.id,
      role: 'provider',
      deleted: { $ne: true },
    }).select('_id role publicId').lean();
    if (!person) {
      return res.status(404).json({ success: false, message: 'السائق غير موجود' });
    }
    const adminId = req.session?.admin?.id;
    const cleared = await clearProfileReports(
      person,
      mongoose.isValidObjectId(adminId) ? adminId : null,
    );
    return res.json({
      success: true,
      cleared,
      profileStatus: await profileReportStatus(person),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/', async (req, res) => {
  const hold = identityHold();
  try {
    const {
      driverName,
      driverEmail,
      driverPhone,
      driverGovernorate,
      driverArea,
      driverCustomId,
      driverPassword,
      driverPasswordConfirm,
    } = req.body;

    const password =
      typeof driverPassword === 'string'
        ? driverPassword
        : '';

    const passwordConfirm =
      typeof driverPasswordConfirm === 'string'
        ? driverPasswordConfirm
        : '';

    // Names each field left empty (the owner, 2026-12-13).
    const missing = [
      [driverName, 'الاسم الكامل'],
      [driverEmail, 'البريد الإلكتروني'],
      [driverPhone, 'رقم الجوال'],
      [password, 'كلمة المرور الأولية'],
      [passwordConfirm, 'تأكيد كلمة المرور'],
    ].filter(([value]) => !value).map(([, label]) => `«${label}»`);
    if (missing.length) {
      return res.json({
        success: false,
        message: missing.length === 1
          ? `أكمل حقل ${missing[0]}.`
          : `أكمل هذه الحقول: ${missing.join('، ')}.`,
      });
    }

    if (password !== passwordConfirm) {
      return res.json({
        success: false,
        message: 'كلمتا المرور غير متطابقتين',
      });
    }

    // A complete, real email and a valid mobile number.
    const newDriverEmail = normalizeMobileEmail(driverEmail);
    const newDriverPhone = normalizePhoneNumber(driverPhone);
    const driverEmailProblem = await newAccountEmailProblem(newDriverEmail);
    if (driverEmailProblem) {
      return res.json({ success: false, message: driverEmailProblem.error });
    }
    if (!isValidPhoneNumber(newDriverPhone)) {
      return res.json({ success: false, message: INVALID_PHONE_MESSAGE });
    }

    if (!isValidProviderBootstrapPassword(password)) {
      return res.json({
        success: false,
        message: `كلمة المرور الأولية يجب أن تكون بين ${MIN_PROVIDER_BOOTSTRAP_PASSWORD_LENGTH} و128 حرفاً وألا تكون كلمة افتراضية واضحة`,
      });
    }

    const requestedGovernorate =
      typeof driverGovernorate === 'string'
        ? driverGovernorate.trim()
        : '';
    const requestedArea = canonicalArea(requestedGovernorate, driverArea);
    const governorate =
      canonicalGovernorate(requestedGovernorate)
      || canonicalGovernorate(requestedArea);

    if (
      !governorate
      || !requestedArea
      || !isValidAreaForGovernorate(governorate, requestedArea)
    ) {
      return res.json({
        success: false,
        message: 'المحافظة أو القرية/المدينة غير صالحة.',
      });
    }

    // "No driving licence" is the one thing left of the driver's type
    // (the owner, 2026-12-10: a driver is a driver, whatever he carries).
    const licenseNotAvailable =
      req.body.driverNoLicense === true
      || req.body.driverNoLicense === 'true'
      || req.body.driverNoLicense === 'on';

    // One email and one number, one account (services/accountIdentity.js).
    await hold.take({ email: newDriverEmail, phones: [newDriverPhone] });
    const taken = await identityProblem({ email: newDriverEmail, phones: [newDriverPhone] });
    if (taken) return res.json({ success: false, message: taken });

    const requestedPublicId = String(driverCustomId || '').trim();

    if (
      requestedPublicId
      && !isValidAdminPublicId(requestedPublicId)
    ) {
      return res.json({
        success: false,
        message: 'ID السائق يجب أن يتكون من أرقام فقط.',
      });
    }

    if (requestedPublicId) {
      const idExists = await findActiveAccountByPublicId(
        requestedPublicId,
      );

      if (idExists) {
        return res.json({
          success: false,
          message: 'ID السائق مستخدم بالفعل.',
        });
      }
    }

    const hashedPassword =
      await bcrypt.hash(
        password,
        PASSWORD_HASH_ROUNDS,
      );

    const publicId =
      requestedPublicId || await generatePublicId();
    const freeDays = await newAccountFreeDays('drivers');

    const user =
      new User({
        fullName: driverName,
        name: driverName,
        email: newDriverEmail,
        phoneNumbers: [
          {
            number: newDriverPhone,
            primary: true,
          },
        ],
        password: hashedPassword,
        mustChangePassword: true,
        role: 'provider',
        area: requestedArea,
        governorate,
        governorateLevel: false,
        licenseNotAvailable,
        status: 'active',
        publicId,
        // The free days from today (services/freeMonth.js).
        ...freeMonth.newAccountFreeFields(new Date(), freeDays),
      });

    await user.save();

    res.json({
      success: true,
      // The staff log names the new driver from it.
      id: String(user._id),
      message: `تم إضافة السائق (${driverName}) بنجاح! سيُطلب منه تغيير كلمة المرور عند أول تسجيل دخول.`,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.json({
        success: false,
        message: 'ID السائق أو البريد الإلكتروني مستخدم بالفعل.',
      });
    }
    sendInternalServerFailure(res, err);
  } finally {
    await hold.release();
  }
});

const STATUS_CHANGED = 'تغيّر حساب السائق (تجمّد أو رجع يشتغل) والصفحة مفتوحة عندك. حدّث الصفحة وعدّل من جديد.';

router.put('/:id/profile', async (req, res) => {
  const hold = identityHold();
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({
        success: false,
        message: 'السائق غير موجود',
      });
    }

    const driver = await User.findById(req.params.id);

    if (!driver || driver.role !== 'provider' || driver.deleted === true) {
      return res.status(404).json({
        success: false,
        message: 'السائق غير موجود',
      });
    }

    const body = req.body || {};
    const fullName = String(body.fullName || body.name || '').trim();
    const email = normalizeMobileEmail(body.email);
    const phone = normalizePhoneNumber(body.phone);
    const requestedGovernorate = String(body.governorate || '').trim();
    const requestedArea = canonicalArea(requestedGovernorate, body.area);
    const governorate =
      canonicalGovernorate(requestedGovernorate)
      || canonicalGovernorate(requestedArea);

    if (fullName.length < 2 || fullName.length > 120) {
      return res.json({
        success: false,
        message: 'اسم السائق يجب أن يكون بين حرفين و120 حرفاً.',
      });
    }

    if (!isValidMobileEmail(email)) {
      return res.json({
        success: false,
        message: 'البريد الإلكتروني غير صالح.',
      });
    }
    // A changed email must be complete and real; the current one is kept
    // as it is.
    if (email !== driver.email) {
      const emailProblem = await newAccountEmailProblem(email);
      if (emailProblem) return res.json({ success: false, message: emailProblem.error });
    }

    if (!isValidPhoneNumber(phone) && phone !== primaryPhoneOf(driver)) {
      return res.json({
        success: false,
        message: INVALID_PHONE_MESSAGE,
      });
    }

    if (
      !governorate
      || !requestedArea
      || !isValidAreaForGovernorate(governorate, requestedArea)
    ) {
      return res.json({
        success: false,
        message: 'المحافظة أو القرية/المدينة غير صالحة.',
      });
    }

    const licenseNotAvailable =
      body.licenseNotAvailable === true
      || body.licenseNotAvailable === 'true';

    const isAvailableRequested =
      body.isAvailable === undefined
        ? driver.isAvailable !== false
        : body.isAvailable === true || body.isAvailable === 'true';

    const requestedStatus =
      ['active', 'blocked', 'inactive'].includes(body.status)
        ? body.status
        : driver.status;
    // "مجمّد" is 'blocked' in the form and 'inactive' on older accounts: the
    // same state, kept as it is.
    const frozenState = (value) => value === 'blocked' || value === 'inactive';
    const status = frozenState(requestedStatus) && frozenState(driver.status)
      ? driver.status
      : requestedStatus;
    // The form sends the status it was opened with: a freeze that ended (or
    // was made) meanwhile is not undone by a save of something else.
    if (body.seenStatus !== undefined && frozenState(body.seenStatus) !== frozenState(driver.status)) {
      return res.status(409).json({ success: false, code: 'DRIVER_CHANGED', message: STATUS_CHANGED });
    }

    const governorateLevel =
      body.governorateLevel === undefined
        ? driver.governorateLevel === true
        : body.governorateLevel === true
          || body.governorateLevel === 'true';

    // The vehicle plate the customer sees (services/driverIdentity.js);
    // kept as it is when the form does not send it.
    const vehiclePlate =
      body.vehiclePlate === undefined
        ? (driver.vehiclePlate || '')
        : normalizeVehiclePlate(body.vehiclePlate);

    if (vehiclePlate === null) {
      return res.json({
        success: false,
        message: `رقم المركبة يجب ألا يزيد عن ${MAX_VEHICLE_PLATE_LENGTH} حرفاً.`,
      });
    }

    // نوع المركبة (services/vehicleMatch.js): kept when the form does not
    // send it; '' clears it.
    const vehicleType =
      body.vehicleType === undefined
        ? (driver.vehicleType || '')
        : normalizeVehicleType(body.vehicleType);
    if (body.vehicleType !== undefined && body.vehicleType !== '' && !VEHICLE_TYPES.includes(body.vehicleType)) {
      return res.json({ success: false, message: 'نوع المركبة غير صالح.' });
    }
    // The type the form was opened with: his papers were accepted meanwhile
    // (services/paperReviews.js), and saving a name must not undo that.
    if (body.seenVehicleType !== undefined && normalizeVehicleType(body.seenVehicleType) !== (driver.vehicleType || '')) {
      return res.status(409).json({ success: false, code: 'DRIVER_CHANGED', message: 'تغيّر نوع مركبة السائق وهالشاشة مفتوحة. سكّرها وافتح ملفه من جديد.' });
    }

    const publicId =
      body.publicId === undefined
        ? driver.publicId
        : String(body.publicId || '').trim();

    if (!publicId) {
      return res.json({
        success: false,
        message: 'ID السائق مطلوب.',
      });
    }

    if (!isValidAdminPublicId(publicId)) {
      return res.json({
        success: false,
        message: 'ID السائق يجب أن يتكون من أرقام فقط.',
      });
    }

    // Its other numbers (kept as they are when not sent).
    const { others, error: othersError } = otherPhonesFrom(body.otherPhones, phone);
    if (othersError) return res.json({ success: false, message: othersError });
    // One email and one number, one account (services/accountIdentity.js);
    // what it has already stays.
    const newIdentity = {
      ...(email !== driver.email ? { email } : {}),
      phones: newPhonesFor(driver, [phone, ...(others || [])]),
    };
    await hold.take(newIdentity);
    const taken = await identityProblem(newIdentity, { exceptUserId: driver._id });
    if (taken) return res.json({ success: false, message: taken });

    // Its «مواعيد دوامي»: { hours (7 days, Saturday first; null clears
    // them), auto }; kept as they are when not sent.
    let workHours;
    if (body.workHours !== undefined) {
      const checked = normalizeHours(body.workHours?.hours ?? null);
      if (checked.error) return res.json({ success: false, message: checked.error });
      const auto = body.workHours?.auto === true && checked.hours !== null;
      workHours = { hours: checked.hours, auto };
    }

    // Written only when the due was really changed, on the state read here
    // (null: left alone, whatever orders or payments do meanwhile).
    let commissionAdjustment = null;
    const dueState = snapshot(driver);
    // The due amount before and after a manual change (statement line).
    let dueChange = null;

    if (body.commissionDue !== undefined) {
      const targetDue = Number(body.commissionDue);

      if (!Number.isFinite(targetDue) || targetDue < 0) {
        return res.json({
          success: false,
          message: 'عمولة المنصة المستحقة يجب أن تكون رقماً غير سالب.',
        });
      }

      const commissionOrders = await Order.find({
        providerId: driver._id,
        status: { $in: ['accepted', 'fulfilling', 'completed'] },
      }).lean();
      const { unpaid } = splitCommission(commissionOrders, driver);
      if (Math.round(targetDue * 100) !== Math.round(unpaid * 100)) {
        commissionAdjustment = adjustmentForDue(commissionOrders, driver, targetDue);
        // [by]: the change itself; [from] is shown as 0 when he had credit.
        const by = Math.round((commissionAdjustment - (Number(driver.commissionAdjustment) || 0)) * 100) / 100;
        dueChange = { from: unpaid, to: Math.max(0, targetDue), by };
      }
    }

    // The profile form also changes the status, the availability and the
    // amount due: each of those needs its own permission.
    // (req.adminPermission: the permission check ran for this request.)
    const availabilityChanged = status === 'active'
      && body.isAvailable !== undefined
      && isAvailableRequested !== (driver.isAvailable !== false);
    const needed = [
      status !== driver.status && 'drivers.status',
      availabilityChanged && 'drivers.availability',
    ].filter(Boolean);
    const missing = req.adminPermission
      ? needed.find((permission) => !adminCan(req.adminUser, permission))
      : null;
    if (missing) {
      const what = {
        'drivers.status': 'تجميد السائق أو تفعيله',
        'drivers.availability': 'تغيير توفر السائق',
      }[missing];
      // The staff member may send it to the owner instead
      // (services/permissionRequests.js).
      return denyOrAsk(req, res, {
        matched: req.adminPermission.matched,
        permission: missing,
        message: `ليس لديك صلاحية ${what}.`,
      });
    }
    // The same two on their own buttons may be on the owner's list
    // (services/approvalRules.js): here they need his yes as well.
    const listed = req.adminPermission && !req.staffRun
      ? [
        status !== driver.status && 'PUT /admin/drivers/:id/status',
        availabilityChanged && 'PUT /admin/drivers/:id/availability',
      ].filter(Boolean)
      : [];
    for (const key of listed) {
      if (await onList(req.adminUser, key)) {
        return denyOrAsk(req, res, { ...req.adminPermission, message: NEEDS_YES_MESSAGE, byRule: true });
      }
    }
    // Another governorate: with a reason, and the rep it leaves
    // (services/governorateChanges.js).
    const moved = await plannedChange({
      side: 'driver', account: driver, userId: driver._id, next: { governorate, area: requestedArea }, body,
    });
    // Changing what the driver owes by hand: the owner, or a staff member
    // with the owner's approval of this exact new amount.
    if (dueChange && req.adminPermission
      && !await requireApproval(req, res, 'driverDueAdjust', { targetId: driver._id, to: dueChange.to })) {
      return undefined;
    }
    // So is the email, which opens the account.
    const emailChanged = email !== driver.email;
    if (emailChanged && !await emailChangeAllowed(req, res, { role: 'provider', targetId: driver._id, email })) {
      return undefined;
    }

    const updates = {
      fullName,
      name: fullName,
      email,
      phoneNumbers: others
        ? phoneListOf(phone, others)
        : replacePrimaryPhone(driver.phoneNumbers, phone),
      area: requestedArea,
      governorate,
      governorateLevel,
      licenseNotAvailable,
      vehiclePlate,
      vehicleType,
      // Frozen before and after: his switch waits as he left it.
      isAvailable: status === 'active'
        ? isAvailableRequested
        : frozenState(driver.status) && driver.isAvailable !== false,
      status,
      ...(commissionAdjustment === null ? {} : { commissionAdjustment }),
    };
    const emailUpdate = emailChanged ? emailChangeUpdate(driver) : null;
    if (emailUpdate) Object.assign(updates, emailUpdate.set);

    if (publicId) {
      updates.publicId = publicId;
    }

    if (workHours) {
      updates['workHours.hours'] = workHours.hours;
      updates['workHours.auto'] = workHours.auto;
      updates['workHours.lastAuto'] = null;
    }

    // Frozen or activated from the profile form: no reason given here.
    const statusMoved =
      accountStatusLabel(driver.status) !== accountStatusLabel(status);
    if (statusMoved) {
      Object.assign(updates, freezeFields(status === 'active' ? 'active' : 'blocked', '', { admin: req.adminUser }));
    }

    const shouldRevokeSession =
      status !== 'active'
      && driver.status === 'active';

    const save = (session) => User.findOneAndUpdate(
      {
        _id: driver._id,
        // Where he was as this was opened: a form about something else would
        // put him back where another one has just moved him from.
        governorate: driver.governorate || { $in: ['', null] },
        // Still as it was read (null: an old account without the field): a
        // freeze may end by itself at any moment.
        status: { $in: [driver.status, null] },
        vehicleType: driver.vehicleType || { $in: ['', null] },
        $and: [emailUpdate?.filter || {}, commissionAdjustment === null ? {} : commissionStateFilter(dueState)],
      },
      {
        $set: updates,
        ...(shouldRevokeSession || emailUpdate ? { $inc: { sessionVersion: 1 } } : {}),
      },
      {
        returnDocument: 'after',
        runValidators: true,
        session,
      },
    ).lean();
    const updated = moved ? await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const saved = await save(session);
        if (saved) req.activityMore = leftRepDetails(await saveChange(moved, { admin: actorOf(req), session }));
        return saved;
      },
    }) : await save(null);

    if (!updated) {
      return res.status(409).json({
        success: false,
        code: 'DRIVER_CHANGED',
        message: 'تغيّر حساب السائق للتو (دفعة أو تعديل). حدّث الصفحة وأعد المحاولة.',
      });
    }
    await hold.release();
    if (emailChanged) await afterEmailChange(req, driver, email);
    await recordAccountChanges({ user: updated, before: snapshotOf(driver), admin: req.adminUser });
    // His vehicle may be what he still owed (services/papersDue.js).
    await settleDue({ io: req.app.get('io'), id: driver._id });
    if (updated.fullName !== driver.fullName) {
      await closeByTeam({ driverId: driver._id, name: updated.fullName, admin: req.adminUser });
    }

    await recordActivity([
      dueChange && {
        type: 'commission_adjusted',
        by: 'admin',
        adminId: req.session?.admin?.id,
        providerId: driver._id,
        amount: dueChange.to,
        meta: dueChange,
      },
      accountStatusLabel(driver.status) !== accountStatusLabel(status) && {
        type: 'account_status_changed',
        by: 'admin',
        adminId: req.session?.admin?.id,
        providerId: driver._id,
        meta: { from: accountStatusLabel(driver.status), to: accountStatusLabel(status) },
      },
    ]);

    if (statusMoved && status === 'active') {
      await settleFreezeNotices(driver._id);
    }

    // Hours saved with auto on apply at once (as from the driver's app).
    if (workHours?.auto && status === 'active') {
      await applyDriverHours(updated);
      Object.assign(updated, await User.findById(driver._id).select('isAvailable workHours').lean());
    }

    const io = req.app.get('io');

    if (io && status === 'active') {
      const payload = {
        user: publicMobileUser(updated),
        licenseNotAvailable: updated.licenseNotAvailable === true,
        isAvailable: updated.isAvailable !== false,
        status: updated.status,
      };

      const sockets = await io
        .in(`user:${driver._id}`)
        .fetchSockets();

      for (const socket of sockets) {
        for (const room of [...socket.rooms]) {
          if (
            room.startsWith('area:')
            || room.startsWith('governorate:')
          ) {
            socket.leave(room);
          }
        }

        for (const room of driverOrderRooms(updated)) socket.join(room);

        socket.emit('provider_profile_updated', payload);
      }
    } else if (io && shouldRevokeSession) {
      io.in(`user:${driver._id}`).disconnectSockets(true);
    }

    res.json({
      success: true,
      message: 'تم تحديث بيانات السائق بنجاح.',
      driver: {
        _id: updated._id.toString(),
        fullName: updated.fullName,
        email: updated.email,
        phone,
        area: updated.area,
        governorate: updated.governorate,
        licenseNotAvailable: updated.licenseNotAvailable === true,
        isAvailable: updated.isAvailable !== false,
        governorateLevel: updated.governorateLevel === true,
        status: updated.status,
        publicId: updated.publicId || '',
        vehiclePlate: updated.vehiclePlate || '',
        vehicleType: updated.vehicleType || '',
      },
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.json({
        success: false,
        message: 'البريد الإلكتروني أو المعرف العام مستخدم بالفعل.',
      });
    }
    sendMoneyFailure(res, err);
  } finally {
    await hold.release();
  }
});

// Another end for a freeze (services/timedFreeze.js).
router.put('/:id/freeze-end', freezeEndRoute('provider'));

router.put('/:id/status', async (req, res) => {
  try {
    const driver = await User.findById(req.params.id);
    if (!driver || driver.role !== 'provider') return res.json({ success: false, message: 'السائق غير موجود' });

    const newStatus = req.body.status === 'active' ? 'active' : 'blocked';
    // Optional, typed or picked from the suggestions in the dashboard.
    const freeze = newStatus === 'blocked'
      ? freezeInput(req.body)
      : { reason: '', until: null };
    if (freeze.error) {
      return res.status(400).json({ success: false, message: freeze.error });
    }
    const statusChanged =
      driver.status !== newStatus;
    const refusedDays = daysRefusal(driver.status, freeze);
    if (refusedDays) {
      return res.status(409).json({ success: false, message: refusedDays });
    }
    // Before any block is added: those of a freeze for some days are lifted with it.
    const openedUp = newStatus === 'blocked'
      && await freezeOpenly({ io: req.app.get('io'), user: driver, reason: freeze.reason, admin: req.adminUser });

    if (statusChanged) {
      const rotationFilter =
        mobileSessionRotationFilter(driver);

      if (!rotationFilter) {
        throw new Error(
          'Invalid mobile session version',
        );
      }

      const rotation =
        await User.updateOne(
          {
            _id: driver._id,
            role: 'provider',
            ...rotationFilter,
          },
          {
            $set: {
              status: newStatus,
              ...freezeFields(newStatus, freeze.reason, { until: freeze.until, admin: req.adminUser }),
            },
            $inc: {
              sessionVersion: 1,
            },
          },
          {
            runValidators: true,
          },
        );

      if (rotation.matchedCount !== 1) {
        throw new Error(
          'Concurrent account-state rotation',
        );
      }
      await recordActivity({
        type: 'account_status_changed',
        by: 'admin',
        adminId: req.session?.admin?.id,
        providerId: driver._id,
        meta: {
          from: accountStatusLabel(driver.status),
          to: accountStatusLabel(newStatus),
          ...statusReason(freeze),
        },
      });
    }

    if (statusChanged && newStatus === 'active') await resumeWorkHours(driver, { frozenAt: driver.frozenByStaffAt });

    const blocks = await applyAccountBlocks(driver, newStatus, req.body, freeze.reason, req.adminUser);

    const io = req.app.get('io');
    const shouldDisconnect =
      Boolean(io)
      && (statusChanged || newStatus === 'blocked');

    try {
      // The notice waits in the notifications list and reaches the phone
      // as a push; it never pops up.
      if (statusChanged) {
        await notifyAccountStatus({
          io,
          userId: driver._id,
          status: newStatus,
          reason: freeze.reason,
          until: freeze.until,
          ...(newStatus === 'active' ? { back: await backSentences({ ...driver.toObject(), status: newStatus }) } : {}),
        });
      }
    } finally {
      if (shouldDisconnect) {
        io.in(`user:${driver._id}`)
          .disconnectSockets(true);
      }
    }

    res.json({
      success: true,
      status: newStatus,
      freezeReason: statusChanged || openedUp ? freeze.reason : (driver.freezeReason || ''),
      blocks,
    });
  } catch (err) {
    if (err instanceof TimedFreezeError) return res.status(err.status).json({ success: false, message: err.message });
    sendInternalServerFailure(res, err);
  }
});

router.put('/:id/password', async (req, res) => {
  try {
    const driver = await User.findById(req.params.id);
    if (!driver || driver.role !== 'provider' || driver.deleted === true) {
      return res.json({ success: false, message: 'السائق غير موجود' });
    }

    const password =
      typeof req.body?.password === 'string'
        ? req.body.password
        : '';

    const confirmPassword =
      typeof req.body?.confirmPassword === 'string'
        ? req.body.confirmPassword
        : '';

    if (!password || !confirmPassword) {
      return res.json({
        success: false,
        message: 'كلمة المرور الجديدة وتأكيدها مطلوبان',
        code: 'PASSWORD_FIELDS_REQUIRED',
      });
    }

    if (!isValidMobilePassword(password)) {
      return res.json({
        success: false,
        message:
          `كلمة المرور الجديدة يجب أن تكون بين ${MIN_MOBILE_PASSWORD_LENGTH} و${MAX_MOBILE_PASSWORD_LENGTH} حرفاً وألا تكون كلمة افتراضية واضحة`,
        code: 'PASSWORD_POLICY',
      });
    }

    if (password !== confirmPassword) {
      return res.json({
        success: false,
        message: 'كلمة المرور وتأكيدها غير متطابقين',
        code: 'PASSWORD_CONFIRMATION_MISMATCH',
      });
    }

    const hashedPassword =
      await bcrypt.hash(
        password,
        PASSWORD_HASH_ROUNDS,
      );

    const rotationFilter =
      mobileSessionRotationFilter(driver);

    if (!rotationFilter) {
      throw new Error(
        'Invalid mobile session version',
      );
    }

    const rotation =
      await User.updateOne(
        {
          _id: driver._id,
          role: 'provider',
          ...rotationFilter,
        },
        {
          $set: {
            password: hashedPassword,
            mustChangePassword: true,
          },
          $inc: {
            sessionVersion: 1,
          },
        },
        {
          runValidators: true,
        },
      );

    if (rotation.matchedCount !== 1) {
      throw new Error(
        'Concurrent credential rotation',
      );
    }
    await forgetOtherPhones(driver._id);

    const io = req.app.get('io');

    if (io) {
      io.in(`user:${driver._id}`)
        .disconnectSockets(true);
    }

    res.json({
      success: true,
      message:
        'تم تغيير كلمة المرور بنجاح. سيُطلب من السائق تغييرها عند أول تسجيل دخول.',
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.json({ success: false, message: 'السائق غير موجود' });
    }
    const account = await User.findById(req.params.id);
    if (!account || account.role !== 'provider') {
      return res.json({ success: false, message: 'السائق غير موجود' });
    }

    // Moves the account to "حسابات محذوفة" for three months; the same
    // email, phone and ID can be used again (see accountDeletion.js).
    await deleteAccount(account, {
      io: req.app.get('io'),
      deletedBy: req.adminUser,
      source: 'drivers_page',
    });

    res.json({
      success: true,
      message: `تم حذف السائق (${account.fullName}) ونُقل إلى «حسابات محذوفة» لمدة 3 أشهر`,
    });
  } catch (err) {
    if (err instanceof AccountDeletionBlockedError) {
      return res.json({ success: false, code: err.code, message: err.message });
    }
    sendInternalServerFailure(res, err);
  }
});


async function sendStoredProviderDocument(
  res,
  documents,
  kind,
) {
  if (
    !PROVIDER_DOCUMENT_KINDS
      .includes(kind)
  ) {
    return res.status(404).json({
      error:
        'Provider document not found',
    });
  }

  const document =
    findProviderDocument(
      documents,
      kind,
    );

  if (!document) {
    return res.status(404).json({
      error:
        'Provider document not found',
    });
  }

  let filePath;

  try {
    filePath =
      providerDocumentPath(
        document.storageKey,
      );

    await fs.access(filePath);
  } catch (_) {
    return res.status(404).json({
      error:
        'Provider document not found',
    });
  }

  res.set({
    'Cache-Control':
      'private, no-store, max-age=0',
    Pragma:
      'no-cache',
    'X-Content-Type-Options':
      'nosniff',
    'Content-Security-Policy':
      "default-src 'none'; sandbox",
    'Content-Type':
      document.contentType,
    'Content-Disposition':
      `attachment; filename="${providerDocumentDownloadName(
        document.kind,
        document.contentType,
      )}"`,
  });

  return res.sendFile(filePath);
}

router.get(
  '/pending/:id/documents',
  async (req, res) => {
    try {
      const pending =
        await PendingProvider
          .findById(req.params.id)
          .select(
            '+providerDocuments',
          )
          .lean();

      if (!pending) {
        return res.status(404).json({
          error:
            'Pending provider not found',
        });
      }

      return res.json({
        // The vehicle he chose with them (services/signupPapers.js).
        papers: signupPapersView(pending),
        // Who he says he is, beside the pictures.
        applicant: {
          name: pending.fullName || '',
          governorate: pending.governorate || '',
          area: await arabicAreaName(pending.area || '', { governorate: pending.governorate || '' }),
        },
        documents:
          (pending.providerDocuments || [])
            .map(
              providerDocumentMetadata,
            ),
        licenseNotAvailable:
          pending.licenseNotAvailable === true,
        // What came with his vehicle was checked whole when he sent it.
        complete:
          pending.licenseNotAvailable === true
          || Boolean(pending.papers)
          || requiredProviderDocumentsPresent(
            pending.providerDocuments,
          ),
      });
    } catch (_) {
      return sendInternalServerError(res, _);
    }
  },
);

router.get(
  '/pending/:id/documents/:kind',
  async (req, res) => {
    try {
      const pending =
        await PendingProvider
          .findById(req.params.id)
          .select(
            '+providerDocuments',
          )
          .lean();

      if (!pending) {
        return res.status(404).json({
          error:
            'Pending provider not found',
        });
      }

      return sendStoredProviderDocument(
        res,
        pending.providerDocuments,
        req.params.kind,
      );
    } catch (_) {
      return sendInternalServerError(res, _);
    }
  },
);

// One picture that came with a join request, by its id (two sides of a card
// are of one kind): shown in the window, private and never cached.
router.get('/pending/:id/documents/files/:documentId', async (req, res) => {
  try {
    const pending = await PendingProvider.findById(req.params.id).select('+providerDocuments').lean();
    const document = findProviderDocumentById(pending?.providerDocuments, req.params.documentId);
    if (!document) return documentNotFound(res);
    const filePath = providerDocumentPath(document.storageKey);
    if (!await fs.access(filePath).then(() => true, () => false)) return documentNotFound(res);
    res.set({
      'Cache-Control': 'private, no-store, max-age=0',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Type': document.contentType,
      'Content-Disposition': `inline; filename="${providerDocumentDownloadName(document.kind, document.contentType)}"`,
    });
    return res.sendFile(filePath);
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get(
  '/documents/:id',
  async (req, res) => {
    try {
      const provider =
        await User
          .findOne({
            _id: req.params.id,
            role: 'provider',
          })
          .select(
            '+providerDocuments',
          )
          .lean();

      if (!provider) {
        return res.status(404).json({
          error:
            'Provider not found',
        });
      }

      const missing = missingFromFile(provider);
      return res.json({
        documents:
          (provider.providerDocuments || [])
            .map(
              providerDocumentMetadata,
            ),
        licenseNotAvailable:
          provider.licenseNotAvailable === true,
        // By his vehicle, as everywhere (services/vehiclePapers.js): the
        // papers alone, and then in words, the vehicle too when it is not known.
        complete: missing.every((key) => key === VEHICLE),
        missing: owedLabels(missing),
      });
    } catch (_) {
      return sendInternalServerError(res, _);
    }
  },
);

router.get(
  '/documents/:id/:kind',
  async (req, res) => {
    try {
      const provider =
        await User
          .findOne({
            _id: req.params.id,
            role: 'provider',
          })
          .select(
            '+providerDocuments',
          )
          .lean();

      if (!provider) {
        return res.status(404).json({
          error:
            'Provider not found',
        });
      }

      return sendStoredProviderDocument(
        res,
        provider.providerDocuments,
        req.params.kind,
      );
    } catch (_) {
      return sendInternalServerError(res, _);
    }
  },
);

// ------------------------------------------------------------------
// Documents a staff member adds to a driver from the dashboard: pictures
// (JPG, PNG) or PDF up to 5 MB, a kind and a short description. Each file
// is addressed by its random id (the stored file name without extension).
// Adding and deleting need drivers.documentsManage; both are written to the
// staff activity log (services/adminPermissions.js).
// ------------------------------------------------------------------
const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_PROVIDER_DOCUMENT_SIZE,
    files: 1,
    fields: 4,
    fieldSize: 4096,
    parts: 6,
  },
}).single('file');

router.param('documentId', (req, res, next, value) => {
  if (isProviderDocumentId(String(value))) return next();
  return res.status(404).json({
    success: false,
    message: 'الوثيقة غير موجودة',
    code: 'DOCUMENT_NOT_FOUND',
  });
});

function documentNotFound(res) {
  return res.status(404).json({
    success: false,
    message: 'الوثيقة غير موجودة',
    code: 'DOCUMENT_NOT_FOUND',
  });
}

function driverNotFound(res) {
  return res.status(404).json({
    success: false,
    message: 'السائق غير موجود',
    code: 'DRIVER_NOT_FOUND',
  });
}

async function findDriverDocument(driverId, documentId) {
  const provider =
    await User
      .findOne({ _id: driverId, role: 'provider' })
      .select('+providerDocuments')
      .lean();

  if (!provider) return { provider: null, document: null };

  return {
    provider,
    document: findProviderDocumentById(
      provider.providerDocuments,
      documentId,
    ),
  };
}

// Opens a picture in the browser (or downloads it, ?download=1). Pictures
// are shown sandboxed; a PDF is shown by the browser's own PDF viewer.
async function sendDriverDocumentFile(req, res, { imagesOnly = false } = {}) {
  try {
    const { provider, document } =
      await findDriverDocument(req.params.id, req.params.documentId);

    if (!provider || !document) return documentNotFound(res);

    const isPdf = document.contentType === 'application/pdf';
    if (imagesOnly && isPdf) return documentNotFound(res);

    let filePath;
    try {
      filePath = providerDocumentPath(document.storageKey);
      await fs.access(filePath);
    } catch (_) {
      return documentNotFound(res);
    }

    const download = req.query.download === '1';
    const name = providerDocumentDownloadName(document.kind, document.contentType);

    res.set({
      'Cache-Control': 'private, no-store, max-age=0',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Type': document.contentType,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}"`,
      // The browser's PDF viewer does not open a sandboxed PDF, nor one
      // whose policy forbids plugins: a PDF shown in the tab keeps only
      // the no-framing rule (its type is checked and never sniffed).
      'Content-Security-Policy': isPdf && !download
        ? "frame-ancestors 'none'"
        : "default-src 'none'; sandbox",
    });

    return res.sendFile(filePath);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
}

router.get('/documents/:id/files/:documentId', (req, res) => sendDriverDocumentFile(req, res));

// The small picture in the documents window (not logged: opening the list
// already is).
router.get('/documents/:id/files/:documentId/preview', (req, res) => sendDriverDocumentFile(req, res, { imagesOnly: true }));

router.post('/documents/:id', (req, res) => {
  documentUpload(req, res, async (uploadError) => {
    if (uploadError) {
      if (uploadError.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          code: 'DOCUMENT_TOO_LARGE',
          message: 'الملف كبير: الحد 5 ميغابايت.',
        });
      }
      return res.status(400).json({
        success: false,
        code: 'DOCUMENT_UNREADABLE',
        message: 'تعذر قراءة الملف. حاول مرة أخرى.',
      });
    }

    try {
      let inspected;
      try {
        inspected = inspectStaffProviderDocument(req.file, req.body);
      } catch (error) {
        if (error && error.status) {
          return res.status(error.status).json({
            success: false,
            code: error.code,
            message: error.message,
          });
        }
        throw error;
      }

      const exists = await User.exists({
        _id: req.params.id,
        role: 'provider',
        deleted: { $ne: true },
      });
      if (!exists) return driverNotFound(res);

      const [stored] = await persistProviderDocumentFiles([inspected]);
      const document = {
        ...stored,
        description: inspected.description,
        uploadedBy: {
          id: mongoose.isValidObjectId(req.adminUser?.id) ? req.adminUser.id : null,
          name: String(req.adminUser?.fullName || '').slice(0, 100),
        },
      };

      // At most MAX_PROVIDER_DOCUMENTS, checked in the same write. A failed
      // write must not leave the file on disk with no record of it.
      let pushed;
      try {
        pushed = await User.updateOne(
          {
            _id: req.params.id,
            role: 'provider',
            deleted: { $ne: true },
            [`providerDocuments.${MAX_PROVIDER_DOCUMENTS - 1}`]: { $exists: false },
          },
          { $push: { providerDocuments: document } },
        );
      } catch (error) {
        await deleteProviderDocuments([stored]).catch(() => {});
        throw error;
      }

      if (pushed.modifiedCount !== 1) {
        await deleteProviderDocuments([stored]).catch(() => {});
        // The driver may have been deleted while the file was uploading.
        const stillThere = await User.exists({
          _id: req.params.id,
          role: 'provider',
          deleted: { $ne: true },
        });
        if (!stillThere) return driverNotFound(res);
        return res.status(409).json({
          success: false,
          code: 'DOCUMENT_LIMIT',
          message: `لا يمكن إضافة أكثر من ${MAX_PROVIDER_DOCUMENTS} وثيقة للسائق. احذف وثيقة قديمة أولاً.`,
        });
      }

      // The paper he still owed ends the owner's day (services/papersDue.js).
      await settleDue({ io: req.app.get('io'), id: req.params.id });

      return res.status(201).json({
        success: true,
        message: `تم رفع الوثيقة: ${providerDocumentLabel(document)}`,
        document: providerDocumentMetadata(document),
      });
    } catch (err) {
      return sendInternalServerFailure(res, err);
    }
  });
});

router.delete('/documents/:id/files/:documentId', async (req, res) => {
  try {
    const { provider, document } =
      await findDriverDocument(req.params.id, req.params.documentId);

    if (!provider) return driverNotFound(res);
    if (!document) return documentNotFound(res);

    const pulled = await User.updateOne(
      { _id: provider._id, role: 'provider' },
      { $pull: { providerDocuments: { storageKey: document.storageKey } } },
    );

    if (pulled.modifiedCount !== 1) return documentNotFound(res);

    // The record no longer points at the file; a file that cannot be
    // removed now is only an orphan on disk, not a visible document.
    await deleteProviderDocuments([document]).catch((error) => {
      console.error('Driver document file removal failed:', String(error?.message || error).split('\n')[0]);
    });

    return res.json({
      success: true,
      message: `تم حذف الوثيقة: ${providerDocumentLabel(document)}`,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// A personal photo the driver sent himself: customers of his orders see it
// from here on (services/driverIdentity.js), not before.
router.post('/documents/:id/files/:documentId/show', async (req, res) => {
  try {
    const { provider, document } = await findDriverDocument(req.params.id, req.params.documentId);
    if (!provider) return driverNotFound(res);
    if (!document) return documentNotFound(res);
    const shown = document.kind === 'personal_photo' && document.byDriver === true && await User.updateOne(
      { _id: provider._id, providerDocuments: { $elemMatch: { storageKey: document.storageKey, shown: false } } },
      { $set: { 'providerDocuments.$.shown': true } },
    );
    if (!shown || shown.modifiedCount !== 1) {
      return res.status(409).json({ success: false, message: 'هالصورة ظاهرة للزبون أصلاً، أو مش صورة شخصية رفعها السائق.' });
    }
    return res.json({ success: true, message: 'صارت صورته ظاهرة لزبون الطلب اللي معه.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// Pending Provider Signups
router.get('/pending', async (req, res) => {
  try {
    const pending = await PendingProvider.find().sort({ createdAt: -1 }).lean();
    // The rep whose code it came with, and why it would not be his, if so.
    const [reps, before] = await Promise.all([repsOfRequests(pending), deletedBefore(pending)]);
    for (const request of pending) {
      request.rep = reps.get(String(request._id)) || null;
      request.deletedBefore = before.get(String(request._id)) || null;
      delete request.repId;
      if (request.banMatch) request.banMatch = matchView(request.banMatch);
      request.papers = signupPapersView(request);
    }
    res.json(pending);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Historical fake document route intentionally disabled.
router.post(
  '/pending/:id',
  (req, res) => {
    return res.status(410).json({
      success: false,
      message:
        'تم إيقاف مسار إدخال الوثائق القديم. يجب مراجعة وثائق التسجيل المرفوعة من تطبيق السائق.',
      code:
        'LEGACY_PROVIDER_DOCUMENT_FLOW_DISABLED',
    });
  },
);

router.post('/pending/:id/approve', async (req, res) => {
  const hold = identityHold();
  try {
    // Its email or number taken by another account since it was sent: it
    // cannot become one (services/accountIdentity.js). A deleted account's
    // email is freed.
    const waiting = await PendingProvider
      .findById(req.params.id)
      .select('email phone')
      .lean();
    if (waiting) {
      const identity = { email: waiting.email, phones: [waiting.phone] };
      await hold.take(identity);
      const taken = await identityProblem(identity, { exceptPendingId: waiting._id });
      if (taken) {
        return res.status(409).json({
          success: false,
          message: `لا يمكن قبول الطلب: ${taken} ارفض الطلب واكتب السبب.`,
        });
      }
    }

    // Public-ID discovery is read-only. The unique User.publicId
    // index remains the final concurrency boundary.
    const publicId =
      await generatePublicId();
    const freeDays = await newAccountFreeDays('drivers');

    const approvalResult =
      await executeTransaction({
        startSession:
          () => mongoose.startSession(),

        work:
          async (session) => {
            const pending =
              await PendingProvider
                .findById(req.params.id)
                .select(
                  '+password +providerDocuments +signupPush +legalAccepted',
                )
                .session(session);

            if (!pending) {
              return {
                outcome:
                  'not_found',
              };
            }

            const problem = approvalProblem(pending);
            if (problem) return { outcome: 'refused', problem };

            const [approved] = await User.create(
              [{
                fullName:
                  pending.fullName,
                email:
                  pending.email,
                phoneNumbers: [{
                  number:
                    pending.phone,
                  primary:
                    true,
                }],
                password:
                  pending.password,
                ...(pending.googleId ? { googleId: pending.googleId } : {}),
                ...(pending.appleId ? { appleId: pending.appleId } : {}),
                // Whether the email was confirmed (services/emailVerification.js).
                ...approvedAccountVerificationFields(pending),
                role:
                  'provider',
                area:
                  pending.area,
                governorate:
                  pending.governorate || '',
                governorateLevel:
                  false,
                licenseNotAvailable:
                  pending.licenseNotAvailable === true,
                // The vehicle he chose and his licence's day; accepting the
                // request accepts them (services/signupPapers.js).
                ...accountFieldsOf(pending),
                publicId,
                // The plan picked at sign-up, collection on.
                ...approvedPlanFields(pending.commissionPlan, new Date(), freeDays),
                // The free days from today (services/freeMonth.js).
                ...freeMonth.newAccountFreeFields(new Date(), freeDays),
                primaryPhone:
                  pending.phone,
                status:
                  'active',
                providerDocuments:
                  (pending.providerDocuments || [])
                    .map(
                      (document) =>
                        typeof document.toObject
                          === 'function'
                          ? document.toObject()
                          : document,
                    ),
              }],
              {
                session,
              },
            );
            await recordSignUp(approved._id, pending.legalAccepted, session);
            const linked = await linkApproved({ pending, side: 'driver', account: approved, user: approved, session });

            const deletion =
              await PendingProvider
                .deleteOne(
                  {
                    _id:
                      pending._id,
                  },
                  {
                    session,
                  },
                );

            if (
              deletion.deletedCount !== 1
            ) {
              throw new Error(
                'Pending provider approval conflict',
              );
            }

            return {
              outcome:
                'approved',
              fullName:
                pending.fullName,
              email:
                pending.email,
              phone:
                pending.phone,
              signupPush:
                pending.signupPush,
              driverId:
                approved._id,
              linked,
            };
          },
      });

    if (
      approvalResult.outcome
      === 'not_found'
    ) {
      return res.status(404).json({
        success: false,
        message:
          'طلب التسجيل غير موجود',
      });
    }

    if (approvalResult.outcome === 'refused') {
      return res.status(409).json({ success: false, ...approvalResult.problem });
    }

    await hold.release();
    // A driver who picked the subscription: its first month is charged now.
    await chargeSubscription(approvalResult.driverId);
    // They learn they can sign in (not awaited: mail must not slow this).
    tellApproved({ email: approvalResult.email, name: approvalResult.fullName, role: 'provider' });
    // And in the app, when it sent its device with the sign-up (services/signupPush.js).
    tellApprovedByPush({ userId: approvalResult.driverId, signupPush: approvalResult.signupPush, role: 'provider' });

    // Its email not confirmed yet: a link to send in the message too.
    const confirmLink = await messageLinkForAccount(approvalResult.driverId, { req }).catch(() => '');
    return res.json({
      success: true,
      message:
        `تم قبول السائق (${approvalResult.fullName}) بنجاح${approvedNote(approvalResult.linked)}`,
      // For the message the owner sends from their phone (services/signupContact.js).
      contact: {
        ...signupContact({ name: approvalResult.fullName, phone: approvalResult.phone, role: 'provider', outcome: 'approved' }),
        ...(confirmLink ? { confirmLink } : {}),
      },
    });
  } catch (_) {
    return sendInternalServerFailure(res, _);
  } finally {
    await hold.release();
  }
});

router.delete('/pending/:id/reject', async (req, res) => {
    try {
      // The reason reaches the driver (signing in and email).
      const { reason, error } = rejectionReasonFrom(req.body);
      if (error) {
        return res.status(400).json({ success: false, message: error, code: 'REJECTION_REASON_REQUIRED' });
      }
      // Written down before the request lets go of them, so that none stays
      // on the disk if the server stops here (services/looseFiles.js).
      const holding = await PendingProvider.findById(req.params.id).select('+providerDocuments').lean();
      await noteLoose(holding?.providerDocuments);
      const pending =
        await PendingProvider
          .findOneAndDelete({
            _id: req.params.id,
          })
          .select(
            '+providerDocuments +password +signupPush +legalAccepted',
          );

      if (!pending) {
        return res.status(404).json({
          success: false,
          message:
            'طلب التسجيل غير موجود',
        });
      }

      await dropFiles(pending.providerDocuments);

      const { emailed } = await recordRejection({ pending, role: 'provider', reason, admin: req.adminUser });
      tellRejectedByPush({ signupPush: pending.signupPush, role: 'provider' });
      return res.json({
        success: true,
        emailed,
        message:
          `تم رفض طلب السائق (${pending.fullName})${emailed ? '، وأُرسل السبب إلى بريده' : ''}. يرى السبب عند تسجيل الدخول.`,
        contact: signupContact({ name: pending.fullName, phone: pending.phone, role: 'provider', outcome: 'rejected', reason }),
      });
    } catch (_) {
      return sendInternalServerFailure(res, _);
    }
  },
);

module.exports = router;
