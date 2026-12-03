// Dashboard page "payment confirmation": find a driver by ID, see their
// details and dues, and generate the 8-digit code that confirms their
// commission payment in the app (valid for that driver only).
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const User = require('../models/User');
const Order = require('../models/Order');
const { splitCommission } = require('../services/commissionLedger');
const { serviceTypesLabel } = require('../services/providerServiceTypes');
const { findAccounts, accountSummary } = require('../services/accountSearch');
const {
  billingState,
  generatePaymentCode,
  activeCodeSummary,
  recentCodes,
} = require('../services/commissionBilling');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

function adminIdOf(req) {
  return req.session?.admin?.id || null;
}

function primaryPhone(user) {
  const phones = Array.isArray(user.phoneNumbers) ? user.phoneNumbers : [];
  return phones.find((phone) => phone.primary)?.number || phones[0]?.number || user.phone || '';
}

async function driverDetails(driver, now = new Date()) {
  const orders = await Order.find({
    providerId: driver._id,
    status: { $in: ['accepted', 'fulfilling', 'completed'] },
  })
    .select('platformCommission acceptedAt completedAt createdAt')
    .lean();
  const { unpaid } = splitCommission(orders, driver);
  return {
    _id: driver._id.toString(),
    publicId: driver.publicId || '',
    name: driver.fullName || driver.name || '',
    phone: primaryPhone(driver),
    email: driver.email || '',
    governorate: driver.governorate || '',
    area: driver.area || '',
    status: driver.status || '',
    serviceType: serviceTypesLabel(driver.serviceTypes),
    isAvailable: driver.isAvailable !== false,
    accountVerified: driver.accountVerified === true,
    commissionDue: unpaid,
    commissionPaidAt: driver.commissionPaidAt || null,
    billing: billingState(driver, now),
    activeCode: await activeCodeSummary(driver._id, now),
    codes: await recentCodes(driver._id),
  };
}

// ?id= the driver's ID (also a phone number, email or name).
router.get('/driver', async (req, res) => {
  try {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!id) return res.json({ error: 'أدخل ID السائق.' });

    const found = await findAccounts(
      User,
      { role: 'provider', deleted: { $ne: true } },
      id,
    );
    if (found.accounts.length === 0) return res.json({ error: 'لم يتم العثور على سائق بهذا الـ ID.' });
    if (found.accounts.length > 1) {
      return res.json({ matches: found.accounts.map(accountSummary), more: found.more });
    }
    res.json({ driver: await driverDetails(found.accounts[0]) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// Generates a new code for the driver; their older codes stop working.
router.post('/:id/code', async (req, res) => {
  try {
    const result = await generatePaymentCode(req.params.id, { adminId: adminIdOf(req) });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({
      success: true,
      code: result.code,
      amount: result.amount,
      expiresAt: result.expiresAt,
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
