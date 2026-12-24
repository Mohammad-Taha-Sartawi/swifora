const mongoose = require('mongoose');

// Money given back to a customer on Swifora's account (the owner,
// 2026-12-24): a record of what was already handed over, nothing is moved
// by it. services/customerRefunds.js writes it. Cancelled, it stays marked.
const customerRefundSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // The order it is about, when it is about one: a delivery order or a store's.
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', default: null },
  amount: { type: Number, required: true },
  reason: { type: String, default: '' },
  // How it was handed over (services/paymentMethods.js).
  payVia: { type: String, enum: ['cash', 'transfer', 'wallet'], required: true },
  // The customer was told in the app.
  told: { type: Boolean, default: false },
  at: { type: Date, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  adminName: { type: String, default: '' },
  // The page's own number for one press: sent twice, it is saved once.
  requestId: { type: String, default: null },
  cancelledAt: { type: Date, default: null },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  cancelledByName: { type: String, default: '' },
}, { versionKey: false });

customerRefundSchema.index({ customerId: 1, at: -1 });
customerRefundSchema.index({ at: 1 });
customerRefundSchema.index({ orderId: 1 });
customerRefundSchema.index({ storeOrderId: 1 });
customerRefundSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);

module.exports = mongoose.model('CustomerRefund', customerRefundSchema);
