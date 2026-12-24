// A driver's commission on an order that was then cancelled or taken off him
// (the customer cancelled, revoked or the team cancelled; the driver
// returned it; the goods went back to the store). Not paid yet: it simply
// stops counting (the order is no longer accepted). Already paid in a
// payment: it is given back as a credit, taken off what he owes next, the
// same as a store's commission (2026-12-18 audit, the owner's choice).
const PaidCounter = require('../models/PaidCounter');
const User = require('../models/User');
const { commissionDueAt, isCommissionDue } = require('./commissionLedger');

const COMMISSION_STATUSES = ['accepted', 'fulfilling', 'completed'];

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/**
 * [order]: the order as it was before it was cancelled or taken off the
 * driver (its providerId, platformCommission, status and acceptance time).
 * Returns the credit given (0 when none). Inside the same transaction.
 */
async function creditPaidCommission(order, { session = null } = {}) {
  const amount = round2(order?.platformCommission);
  if (!order?.providerId || !(amount > 0)) return 0;
  if (order.status && !COMMISSION_STATUSES.includes(order.status)) return 0;
  const driver = await User.findOne({ _id: order.providerId, role: 'provider' })
    .select('commissionPaid commissionPaidAt')
    .session(session)
    .lean();
  if (!driver || isCommissionDue(order, driver)) return 0;
  await User.updateOne({ _id: driver._id }, { $inc: { commissionAdjustment: -amount } }, { session });
  // «ابدأ العدّ من صفر»: what this credit pays later did not come in then
  // (services/paidCounter.js).
  await PaidCounter.updateOne(
    { 'starts.0': { $exists: true } },
    { $push: { credits: { driverId: driver._id, amount, at: new Date(), bookedAt: commissionDueAt(order) } } },
    { session },
  );
  return amount;
}

module.exports = { creditPaidCommission };
