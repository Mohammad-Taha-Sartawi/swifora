const mongoose = require('mongoose');

// An order the customer did not take, for the team to review (services/
// insurance.js; the owner, 2026-12-13). Opened when the driver says, after
// starting the delivery, that the customer refused it or did not answer.
// The team either drops it or decides the customer owes [total], shared by
// the driver and the store it harmed; each gets their share as the customer
// pays (their credit first, then parts of later orders).
const insuranceCaseSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', default: null },
  deliveryReturnId: { type: mongoose.Schema.Types.ObjectId, ref: 'DeliveryReturn', default: null },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
  storeUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reason: { type: String, default: '' },
  // The driver said the store would not take the goods back: the driver
  // paid for goods he still has.
  goodsKeptByDriver: { type: Boolean, default: false },
  goodsKeptAt: { type: Date, default: null },
  // 'forgiven': a debt whose rest the team struck off (forgiveDebt).
  status: { type: String, enum: ['open', 'waived', 'debt', 'paid', 'forgiven'], default: 'open' },
  // The order as it was, for the review.
  order: {
    type: { type: String, default: '' },
    description: { type: String, default: '' },
    storeName: { type: String, default: '' },
    createdAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    price: { type: Number, default: 0 },
    insuranceFee: { type: Number, default: 0 },
    debtCharge: { type: Number, default: 0 },
    goodsPrice: { type: Number, default: null },
    storeInsuranceFee: { type: Number, default: 0 },
    pickup: { type: String, default: '' },
    dropoff: { type: String, default: '' },
  },
  reportedAt: { type: Date, default: Date.now },
  beneficiaries: [{
    _id: false,
    role: { type: String, enum: ['provider', 'store'], required: true },
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
    amount: { type: Number, required: true },
    paid: { type: Number, default: 0 },
  }],
  total: { type: Number, default: 0 },
  paid: { type: Number, default: 0 },
  suspended: { type: Boolean, default: false },
  decisionReason: { type: String, default: '', maxlength: 300 },
  decidedAt: { type: Date, default: null },
  decidedBy: {
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    name: { type: String, default: '' },
  },
  createdAt: { type: Date, default: Date.now },
  // The rest of the debt struck off, and what the platform paid those harmed.
  forgiven: { type: Number, default: 0 },
  forgivenAt: { type: Date, default: null },
  forgivenReason: { type: String, default: '', maxlength: 300 },
  forgivenBy: { type: String, default: '' },
  platformPaid: { type: Number, default: 0 },
});

insuranceCaseSchema.index({ customerId: 1, status: 1, createdAt: 1 });
insuranceCaseSchema.index({ providerId: 1, createdAt: -1 });
insuranceCaseSchema.index({ storeUserId: 1, createdAt: -1 });
insuranceCaseSchema.index({ status: 1, createdAt: -1 });
insuranceCaseSchema.index({ orderId: 1 }, { unique: true });
// Checked on every store commission void (services/storeBilling.js).
insuranceCaseSchema.index({ storeOrderId: 1 }, { partialFilterExpression: { goodsKeptByDriver: true } });

module.exports = mongoose.model('InsuranceCase', insuranceCaseSchema);
