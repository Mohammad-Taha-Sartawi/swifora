const mongoose = require('mongoose');

// One line of an account's insurance wallet (services/insurance.js; the
// owner, 2026-12-13). Shekels, rounded to the agora.
//
// A customer's lines (amount + is theirs, - is owed by them):
//   fee            + the insurance added to an accepted price: pending until
//                    the order is delivered (then settled), voided if it is
//                    not delivered; [source] says which price it was on
//                    ('delivery' the driver's, 'store' the store's);
//   debt           - what the team decided the customer owes for an order
//                    they did not take (their InsuranceCase);
//   debt_payment   + a part of the debt paid with a later order, settled when
//                    that order was delivered;
//   team_credit    + given by the team when a driver or a store let the
//                    customer down (taken from that account);
//   refund         - the credit paid back to the customer (a deleted account);
//   debt_waived    + what was left of a debt, struck off by the team.
// A driver's or store's lines (amount + is theirs, - is owed by them):
//   compensation   + their share of a customer's debt, paid to them by taking
//                    it off what they owe the platform ([byPlatform]: paid by
//                    the platform itself, a debt struck off or by hand);
//   charged        - what they were charged for letting a customer down;
//   collected      + insurance or debt they took in cash for the platform
//                    (added to what they owe it): shown, not counted.
const KINDS = Object.freeze(['fee', 'debt', 'debt_payment', 'team_credit', 'refund', 'debt_waived', 'compensation', 'charged', 'collected']);
const STATES = Object.freeze(['pending', 'settled', 'voided']);

const insuranceEntrySchema = new mongoose.Schema({
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['customer', 'provider', 'store'], required: true },
  kind: { type: String, enum: KINDS, required: true },
  amount: { type: Number, required: true },
  state: { type: String, enum: STATES, default: 'settled' },
  source: { type: String, enum: ['delivery', 'store', null], default: null },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', default: null },
  caseId: { type: mongoose.Schema.Types.ObjectId, ref: 'InsuranceCase', default: null },
  // A fee: the acceptance it belongs to (a returned order accepted again
  // gets a new one).
  acceptedAt: { type: Date, default: null },
  note: { type: String, default: '', maxlength: 300 },
  byPlatform: { type: Boolean, default: false },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  adminName: { type: String, default: '' },
  at: { type: Date, default: Date.now },
  settledAt: { type: Date, default: null },
});

insuranceEntrySchema.index({ accountId: 1, at: -1 });
// One fee per price of an order.
insuranceEntrySchema.index(
  { orderId: 1, source: 1 },
  { unique: true, partialFilterExpression: { kind: 'fee', source: 'delivery' } },
);
insuranceEntrySchema.index(
  { storeOrderId: 1, source: 1 },
  { unique: true, partialFilterExpression: { kind: 'fee', source: 'store' } },
);

module.exports = mongoose.model('InsuranceEntry', insuranceEntrySchema);
module.exports.KINDS = KINDS;
module.exports.STATES = STATES;
