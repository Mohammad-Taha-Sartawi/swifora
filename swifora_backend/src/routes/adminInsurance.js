// The insurance in the dashboard (services/insurance.js; the owner,
// 2026-12-13). Mounted at /admin/insurance behind the admin session, CSRF
// and permission checks; every change is in the staff activity log.
//   GET  /settings                 on or off, and the fee     (insurance.view)
//   PUT  /settings                 switch it, change the fee  (insurance.settings)
//   GET  /cases?status=            the orders customers did not take
//   GET  /accounts/:id             an account card's insurance: what it has,
//                                  owes, its lines and its cases
//   PUT  /accounts/:id/exemption   leave a customer or a store out   (owner)
//   POST /cases/:id/decide         drop it, or a debt (and suspend) (insurance.decide)
//   POST /customers/:id/credit     credit for a customer, taken from the
//                                  driver or store that let them down (insurance.credit)
//   POST /customers/:id/refund     a deleted account's credit paid back  (insurance.credit)
//   GET  /wallets                  every wallet with something in it, totals (insurance.view)
//   POST /cases/:id/forgive        strike off the rest of a debt, the platform
//                                  paying those harmed or not        (insurance.decide)
//   POST /accounts/:id/compensate  the platform pays a driver or store (insurance.credit)
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { recordActivity, accountStatusLabel } = require('../services/accountActivity');
const { notifyAccountStatus } = require('../services/accountFreeze');
const { keepFrozen } = require('../services/timedFreeze');
const { mobileSessionRotationFilter } = require('../services/mobileSession');
const { createUserNotification } = require('../services/mobileNotifications');
const { hisHere } = require('../services/placeScope');
const {
  InsuranceError,
  accountInsurance,
  compensateAccount,
  creditCustomer,
  forgiveDebt,
  walletsOverview,
  decideCase,
  insuranceSettings,
  listCases,
  refundCustomer,
  setInsuranceExempt,
  setInsuranceSettings,
  settingsInput,
} = require('../services/insurance');

const router = express.Router();
const SUSPEND_REASON = 'إساءة استخدام التطبيق: عدم استلام الطلبات بعد الموافقة على دفع دين التأمين';

function adminOf(req) {
  return { id: req.adminUser?.id, name: req.adminUser?.fullName || req.adminUser?.name || '' };
}

function sendError(res, err) {
  if (err instanceof InsuranceError) return res.status(err.status).json({ success: false, message: err.message, code: err.code });
  return sendInternalServerFailure(res, err);
}

function settingsView(settings, message) {
  return { enabled: settings.enabled, fee: settings.fee, updatedAt: settings.updatedAt, ...(message ? { message } : {}) };
}

router.get('/settings', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(settingsView(await insuranceSettings({ fresh: true })));
  } catch (err) {
    return sendError(res, err);
  }
});

router.put('/settings', async (req, res) => {
  try {
    const { value, error } = settingsInput(req.body);
    if (error) return res.status(400).json({ success: false, message: error });
    const saved = await setInsuranceSettings(value);
    return res.json(settingsView(saved, saved.enabled
      ? `التأمين مفعّل: ${saved.fee} ₪ على كل سعر جديد.`
      : 'التأمين مطفي: ما بينضاف إشي على الأسعار الجديدة.'));
  } catch (err) {
    return sendError(res, err);
  }
});

router.get('/cases', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const status = ['open', 'waived', 'debt', 'paid', 'forgiven', 'all'].includes(req.query.status) ? req.query.status : 'open';
    return res.json({ cases: await listCases({ status }) });
  } catch (err) {
    return sendError(res, err);
  }
});

router.get('/accounts/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الحساب مش موجود.' });
    res.set('Cache-Control', 'no-store');
    const view = await accountInsurance(req.params.id);
    if (!view) return res.status(404).json({ success: false, message: 'الحساب مش موجود.' });
    return res.json(view);
  } catch (err) {
    return sendError(res, err);
  }
});

// Leaves a customer or a store out of the insurance, or brings it back:
// { exempt }. The owner only.
router.put('/accounts/:id/exemption', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الحساب مش موجود.' });
    const account = await setInsuranceExempt({ accountId: req.params.id, exempt: req.body?.exempt, admin: adminOf(req) });
    const who = account.role === 'store' ? 'طلبات زبائن المتجر' : 'طلبات الزبون';
    return res.json({
      success: true,
      exempt: req.body.exempt,
      message: req.body.exempt
        ? `انشال التأمين عن ${who} الجديدة. اللي ماشي هلأ بيضل زي ما هو.`
        : `رجع التأمين على ${who} الجديدة.`,
    });
  } catch (err) {
    return sendError(res, err);
  }
});

/** The customer's account is frozen for abuse until the team reviews it. */
async function suspendCustomer({ io, customerId, now = new Date() }) {
  const customer = await User.findOne({ _id: customerId, role: 'customer' }).select('status sessionVersion');
  if (!customer) return false;
  // Frozen for some days already: now for this, and it does not end by itself.
  const kept = await keepFrozen(customer._id, { freezeReason: SUSPEND_REASON, frozenByStaffAt: now });
  if (!kept) {
    if (customer.status !== 'active') return false;
    const rotation = mobileSessionRotationFilter(customer);
    const frozen = rotation && await User.updateOne(
      { _id: customer._id, status: 'active', ...rotation },
      {
        $set: { status: 'blocked', freezeReason: SUSPEND_REASON, frozenByStaffAt: now, frozenUntil: null, frozenByName: '' },
        $inc: { sessionVersion: 1 },
      },
    );
    if (!frozen || frozen.modifiedCount !== 1) return false;
  }
  await recordActivity({
    type: 'account_status_changed',
    at: now,
    by: 'admin',
    customerId: customer._id,
    meta: { from: accountStatusLabel(customer.status), to: accountStatusLabel('blocked'), reason: SUSPEND_REASON },
  });
  try {
    await notifyAccountStatus({ io, userId: customer._id, status: 'blocked', reason: SUSPEND_REASON });
  } finally {
    if (io) io.in(`user:${customer._id}`).disconnectSockets(true);
  }
  return true;
}

router.post('/cases/:id/decide', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الشكوى مش موجودة.' });
    const body = req.body || {};
    const decided = await decideCase({
      caseId: req.params.id,
      decision: body.decision,
      providerAmount: body.providerAmount,
      storeAmount: body.storeAmount,
      reason: body.reason,
      suspend: body.suspend === true,
      admin: adminOf(req),
    });
    const io = req.app.get('io');
    let suspended = false;
    if (decided.status !== 'waived') {
      await createUserNotification({
        io,
        userId: decided.customerId,
        orderId: decided.orderId,
        type: 'account_status',
        notice: 'insurance_charged',
        parts: { المبلغ: decided.total, السبب: decided.decisionReason },
      }).catch(() => {});
      if (decided.suspended) suspended = await suspendCustomer({ io, customerId: decided.customerId });
    }
    return res.json({
      success: true,
      case: decided,
      suspended,
      message: decided.status === 'waived'
        ? 'انشطبت الشكوى: ما على الزبون إشي.'
        : `انكتب على الزبون ${decided.total} ₪${suspended ? '، ووقف حسابه' : ''}. اندفع منها ${decided.paid} ₪ من رصيده.`,
    });
  } catch (err) {
    return sendError(res, err);
  }
});

router.post('/customers/:id/credit', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الحساب مش موجود.' });
    const body = req.body || {};
    // The driver or store by its id in the database, or the ID the team sees.
    let fromAccountId = mongoose.isValidObjectId(body.fromAccountId) ? body.fromAccountId : null;
    const publicId = String(body.fromPublicId || '').trim();
    if (!fromAccountId && /^\d{1,12}$/.test(publicId)) {
      const from = await User.findOne({ publicId, role: { $in: ['provider', 'store'] }, deleted: { $ne: true } }).select('_id').lean();
      fromAccountId = from?._id || null;
    }
    // Of another governorate: as if it is not there (services/placeScope.js).
    if (fromAccountId && !(await hisHere('account', [fromAccountId]))(fromAccountId)) fromAccountId = null;
    if (!fromAccountId) return res.status(400).json({ success: false, message: 'اكتب ID السائق أو المتجر.' });
    const orderId = mongoose.isValidObjectId(body.orderId) ? body.orderId : null;
    const wallet = await creditCustomer({
      customerId: req.params.id,
      fromAccountId,
      amount: body.amount,
      reason: body.reason,
      orderId,
      admin: adminOf(req),
    });
    return res.json({ success: true, wallet, message: 'انضاف الرصيد للزبون، وانكتب المبلغ على السائق أو المتجر.' });
  } catch (err) {
    return sendError(res, err);
  }
});

router.post('/customers/:id/refund', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الحساب مش موجود.' });
    const { refunded } = await refundCustomer({ customerId: req.params.id, admin: adminOf(req) });
    return res.json({ success: true, refunded, message: `انسجّل إنه بيرجع للزبون ${refunded} ₪. سلّمه المبلغ.` });
  } catch (err) {
    return sendError(res, err);
  }
});

router.get('/wallets', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await walletsOverview());
  } catch (err) {
    return sendError(res, err);
  }
});

router.post('/cases/:id/forgive', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الشكوى مش موجودة.' });
    const body = req.body || {};
    const done = await forgiveDebt({
      caseId: req.params.id,
      payHarmed: body.payHarmed === true,
      reason: body.reason,
      admin: adminOf(req),
    });
    await createUserNotification({
      io: req.app.get('io'),
      userId: done.case.customerId,
      orderId: done.case.orderId,
      type: 'account_status',
      notice: 'insurance_forgiven',
      parts: { المبلغ: done.forgiven, السبب: done.case.forgivenReason },
    }).catch(() => {});
    return res.json({
      success: true,
      case: done.case,
      message: `انشطب ${done.forgiven} ₪ عن الزبون${done.platformPaid > 0 ? `، ودفعت سويفورا ${done.platformPaid} ₪ للي تضرّر` : ''}.`,
    });
  } catch (err) {
    return sendError(res, err);
  }
});

router.post('/accounts/:id/compensate', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'الحساب مش موجود.' });
    const body = req.body || {};
    const view = await compensateAccount({
      accountId: req.params.id,
      amount: body.amount,
      reason: body.reason,
      orderId: mongoose.isValidObjectId(body.orderId) ? body.orderId : null,
      admin: adminOf(req),
    });
    return res.json({ success: true, view, message: 'انخصم التعويض من اللي عليه للمنصة.' });
  } catch (err) {
    return sendError(res, err);
  }
});

module.exports = router;
