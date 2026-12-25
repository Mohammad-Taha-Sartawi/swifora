const mongoose = require('mongoose');

// One line of a store's account with the platform (services/storeBilling.js,
// docs/stores/requirements.md items 13 and 14). What the store owes is the
// sum of the lines that are not voided:
//   commission   + the platform's share of one order, booked when the
//                  customer agreed to the store's price (voided if the
//                  delivery was then cancelled or the goods came back);
//   subscription + the fixed subscription of one cycle, when it ends;
//   adjustment   ± a change written by the team, with its reason;
//   payment      - what the store paid (a code in the app, or recorded in
//                  the dashboard).
//   insurance    + the insurance added to the goods price of one order: the
//                  driver pays it to the store with the goods, and the store
//                  owes it to the platform (voided with the commission);
//   insurance_debt + a part of a customer's insurance debt the store took in
//                  cash with a pickup order («استلام من المحل»): it owes it
//                  to the platform.
//   own_delivery + «بوصّلها أنا» (the owner, 2026-12-25): the store delivered
//                  one order itself, and owes the platform what a driver
//                  would have (the per-order commission and its VAT), for
//                  every plan; 0 in the store's free month. Booked and
//                  voided with the commission.
const KINDS = Object.freeze(['commission', 'subscription', 'adjustment', 'payment', 'insurance', 'insurance_debt', 'own_delivery']);
const PAYMENT_METHODS = Object.freeze(['manual_admin', 'store_code', 'store_code_partial']);

const storeBillingEntrySchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  kind: { type: String, enum: KINDS, required: true },
  // Shekels: positive is owed, negative was paid.
  amount: { type: Number, required: true },
  at: { type: Date, default: Date.now },
  // A commission: its order, the goods price and the rate applied.
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', default: null },
  goodsPrice: { type: Number, default: null },
  rateType: { type: String, enum: ['percent', 'fixed', null], default: null },
  rateValue: { type: Number, default: null },
  // A commission: the VAT inside [amount] and its percent.
  vat: { type: Number, default: 0 },
  vatPercent: { type: Number, default: 0 },
  // A subscription: the cycle it is for.
  periodFrom: { type: Date, default: null },
  periodTo: { type: Date, default: null },
  // A payment: how, and by whom in the dashboard.
  method: { type: String, enum: [...PAYMENT_METHODS, null], default: null },
  // Recorded by hand: how the money came (services/paymentMethods.js).
  payVia: { type: String, enum: ['', 'cash', 'transfer', 'wallet'], default: '' },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  note: { type: String, default: '', maxlength: 300 },
  // The invoice it was settled on.
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreInvoice', default: null },
  voidedAt: { type: Date, default: null },
  voidReason: { type: String, default: '', maxlength: 100 },
  voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: undefined },
  // A payment: the store's month and freeze before it, and the credit line
  // it came with, for its undo (services/storePaymentUndo.js).
  before: { type: mongoose.Schema.Types.Mixed, default: undefined },
  creditId: { type: mongoose.Schema.Types.ObjectId, default: undefined },
  // Closed by an invoice whose payment was undone: owed again, but what
  // changed on its order meanwhile is in lines of its own.
  reopenedAt: { type: Date, default: undefined },
  // A commission already paid on an invoice when its order was not sold
  // after all: when it was given back, as a credit adjustment line.
  creditedAt: { type: Date, default: null },
});

storeBillingEntrySchema.index({ storeId: 1, at: 1 });
// One commission per order, one subscription per cycle.
storeBillingEntrySchema.index(
  { storeOrderId: 1 },
  { unique: true, partialFilterExpression: { kind: 'commission' } },
);
storeBillingEntrySchema.index(
  { storeOrderId: 1, kind: 1 },
  { unique: true, partialFilterExpression: { kind: 'insurance' } },
);
// One debt line per pickup order. The keys are in another order than the
// index above: an index's filter cannot be changed in place.
storeBillingEntrySchema.index(
  { kind: 1, storeOrderId: 1 },
  { unique: true, partialFilterExpression: { kind: 'insurance_debt' } },
);
// One own-delivery line per order. Keys of their own, as above.
storeBillingEntrySchema.index(
  { storeOrderId: 1, kind: 1, storeId: 1 },
  { unique: true, partialFilterExpression: { kind: 'own_delivery' } },
);
storeBillingEntrySchema.index(
  { storeId: 1, periodFrom: 1 },
  { unique: true, partialFilterExpression: { kind: 'subscription' } },
);

module.exports = mongoose.model('StoreBillingEntry', storeBillingEntrySchema);
module.exports.KINDS = KINDS;
module.exports.PAYMENT_METHODS = PAYMENT_METHODS;
