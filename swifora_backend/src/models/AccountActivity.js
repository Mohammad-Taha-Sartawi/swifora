const mongoose = require('mongoose');

// One movement on a customer's or driver's account: an order step, a price
// offer and what became of it, a commission payment, a freeze... Written
// when it happens (services/accountActivity.js) and never edited, so the
// account statement and the driver invoices can say exactly what happened,
// when, by whom and for how much.
const ACTIVITY_TYPES = [
  // Orders (customer side, the driver too once one is assigned).
  'order_created',
  'order_received', // the order reached this driver (notification)
  'order_resent',
  'order_cancelled',
  'order_expired',
  // Price offers.
  'offer_sent',
  'offer_withdrawn',
  'offer_expired',
  'offer_accepted',
  'offer_not_selected', // the customer chose another driver
  'offer_cancelled', // the order was cancelled/resent, or the driver took another order
  'offer_rejected_by_admin',
  'order_rejected_by_driver',
  'acceptance_revoked', // the customer took back an accepted offer
  'driver_removed_by_team', // the dashboard took the driver off it before pick-up
  'delivery_returned', // the driver cannot deliver: the order is open again
  'delivery_issue_reported', // the driver reported a problem after starting
  // Delivery.
  'delivery_started',
  'completion_requested',
  'delivery_confirmed',
  'delivery_rejected',
  'order_completed',
  'order_undone', // a cancellation or a completion the team took back
  // Driver money and account.
  'commission_paid',
  'commission_reset',
  'commission_undone',
  'commission_adjusted',
  // One order let off its commission (services/commissionExemptions.js).
  'commission_exempted',
  'commission_exempt_undone',
  // His own commission (services/ownCommission.js).
  'commission_rate_changed',
  // Money given back to a customer (services/customerRefunds.js).
  'customer_refund',
  'customer_refund_cancelled',
  'payment_code_generated',
  'billing_frozen',
  'billing_unfrozen',
  // «أجّل التجميد» (services/freezePostponement.js).
  'billing_postponed',
  'billing_postpone_cancelled',
  'account_status_changed',
  // His papers: one he sent, and the stop for those he did not (services/papersDue.js).
  'paper_sent',
  'papers_accepted',
  'papers_refused',
  'papers_stopped',
  'papers_stop_ended',
  // The customer left a store order at the door (services/customerRefusals.js).
  'store_order_refused',
];

const ACTORS = ['customer', 'driver', 'admin', 'system'];

const accountActivitySchema = new mongoose.Schema({
  type: { type: String, enum: ACTIVITY_TYPES, required: true },
  at: { type: Date, default: Date.now },
  by: { type: String, enum: ACTORS, default: 'system' },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  offerId: { type: mongoose.Schema.Types.ObjectId, default: null },
  // A price (offer, order) or a money amount (payment, adjustment).
  amount: { type: Number, default: null },
  commission: { type: Number, default: null },
  estimatedTime: { type: Number, default: null },
  // A short machine reason (e.g. "another_driver_selected") or detail.
  reason: { type: String, default: '', maxlength: 100 },
  note: { type: String, default: '', maxlength: 500 },
  // Ids of related records: payment, commission action, invoice, code.
  refId: { type: mongoose.Schema.Types.ObjectId, default: null },
  meta: { type: mongoose.Schema.Types.Mixed, default: undefined },
  // An order's end the team took back since (services/orderUndo.js): still
  // told in the statements, no longer counted in them.
  undoneAt: { type: Date, default: undefined },
});

accountActivitySchema.index({ providerId: 1, at: 1 });
accountActivitySchema.index({ customerId: 1, at: 1 });
accountActivitySchema.index({ orderId: 1, at: 1 });
// A driver's due typed by hand: read for all the drivers at once
// (services/moneyLedgerReader.js).
accountActivitySchema.index(
  { type: 1, at: 1 },
  { partialFilterExpression: { type: 'commission_adjusted' } },
);

module.exports = mongoose.model('AccountActivity', accountActivitySchema);
module.exports.ACTIVITY_TYPES = ACTIVITY_TYPES;
module.exports.ACTORS = ACTORS;
