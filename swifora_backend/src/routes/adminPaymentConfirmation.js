// Dashboard page "payment confirmation": find a driver by ID, see their
// details and dues, and generate the 8-digit code that confirms their
// commission payment in the app (valid for that driver only).
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const User = require('../models/User');
const Order = require('../models/Order');
const { splitCommission } = require('../services/commissionLedger');
const { payableOf } = require('../services/wholeShekels');
const { findAccounts, accountSummary } = require('../services/accountSearch');
const {
  billingState,
  generatePaymentCode,
  activeCodeSummary,
  recentCodes,
} = require('../services/commissionBilling');
const { actorOf } = require('../services/orderEvents');
const { codeHours, codeLockView, unlockPaymentCode } = require('../services/paymentCodeHours');
const { primaryPhoneOf } = require('../services/phoneNumbers');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

function adminIdOf(req) {
  return req.session?.admin?.id || null;
}

async function driverDetails(driver, now = new Date()) {
  const orders = await Order.find({
    providerId: driver._id,
    status: { $in: ['accepted', 'fulfilling', 'completed'] },
  })
    .select('platformCommission acceptedAt commissionBookedAt completedAt createdAt')
    .lean();
  const { unpaid } = splitCommission(orders, driver);
  return {
    _id: driver._id.toString(),
    publicId: driver.publicId || '',
    name: driver.fullName || driver.name || '',
    phone: primaryPhoneOf(driver),
    email: driver.email || '',
    governorate: driver.governorate || '',
    area: driver.area || '',
    status: driver.status || '',
    isAvailable: driver.isAvailable !== false,
    accountVerified: driver.accountVerified === true,
    commissionDue: unpaid,
    // What «سداد كامل» is now: whole shekels, the agorot stay owed.
    payable: payableOf(unpaid),
    commissionPaidAt: driver.commissionPaidAt || null,
    billing: billingState(driver, now),
    codeLock: codeLockView(driver.commissionBilling, now),
    codeHours: await codeHours(),
    activeCode: await activeCodeSummary(driver._id, now),
    codes: await recentCodes(driver._id),
  };
}

// ?id= the driver's ID (also a phone number, email or name).
router.get('/driver', async (req, res) => {
  try {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!id) return res.json({ error: 'اكتب رقم حساب السائق (ID).' });

    const found = await findAccounts(
      User,
      { role: 'provider', deleted: { $ne: true } },
      id,
    );
    if (found.accounts.length === 0) return res.json({ error: 'ما لقينا سائق بهالرقم (ID).' });
    if (found.accounts.length > 1) {
      return res.json({ matches: found.accounts.map(accountSummary), more: found.more });
    }
    res.json({ driver: await driverDetails(found.accounts[0]) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// One driver by account id: the "confirm payment" window of a driver card.
router.get('/:id', async (req, res) => {
  try {
    const driver = await User.findOne({ _id: req.params.id, role: 'provider', deleted: { $ne: true } });
    if (!driver) return res.status(404).json({ error: 'السائق مش موجود' });
    res.json({ driver: await driverDetails(driver) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// Generates a new code for the driver, for the amount they paid:
// { kind: 'full' | 'partial', amount, graceDays }. Their older codes stop
// working.
router.post('/:id/code', async (req, res) => {
  try {
    const body = req.body || {};
    const result = await generatePaymentCode(req.params.id, {
      adminId: adminIdOf(req),
      kind: body.kind,
      amount: body.amount,
      graceDays: body.graceDays,
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({
      success: true,
      code: result.code,
      kind: result.kind,
      amount: result.amount,
      graceDays: result.graceDays,
      remaining: result.remaining,
      expiresAt: result.expiresAt,
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// The hour's lock after wrong payment codes, opened at once.
router.post('/:id/unlock-code', async (req, res) => {
  try {
    if (!await unlockPaymentCode('driver', req.params.id, { byName: actorOf(req).adminName })) {
      return res.status(409).json({ success: false, message: 'رمز الدفع مش مقفول عند هالسائق.' });
    }
    return res.json({ success: true, message: 'انفك القفل. السائق بيقدر يكتب الرمز هلأ.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
