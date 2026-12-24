const mongoose = require('mongoose');

// A driver said they cannot deliver an order they had (services/
// deliveryReturns.js). Before the delivery started the order went back to
// the customer for new offers; after the start it became a report for the
// team. Kept so the weekly limit can be counted, and so the customer can say
// whether the order arrived after all (which completes it on that driver).
const deliveryReturnSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  stage: { type: String, enum: ['before_start', 'after_start'], required: true },
  reason: {
    type: String,
    enum: ['customer_unreachable', 'customer_refused', 'item_unavailable', 'vehicle_breakdown', 'other'],
    required: true,
  },
  // «سبب آخر»: what the driver wrote (2026-12-18); for the team only.
  reasonNote: { type: String, default: '', maxlength: 200 },
  // The order as the driver had it, to complete it on them if the customer
  // says it arrived.
  price: { type: Number, default: 0 },
  providerEarning: { type: Number, default: 0 },
  platformCommission: { type: Number, default: 0 },
  estimatedTime: { type: Number, default: 0 },
  acceptedAt: { type: Date, default: null },
  // The customer's answer to "did the order arrive?" (before the start only).
  customerAnswer: { type: String, enum: ['received', 'not_received', null], default: null },
  answeredAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  // The new flow (services/storeReturns.js): until when the driver waits
  // for a customer who does not answer, and whether a store order's goods
  // go back with a return code. Both unset for an older app.
  waitUntil: { type: Date, default: null },
  withReturnCode: { type: Boolean, default: false },
});

deliveryReturnSchema.index({ providerId: 1, createdAt: -1 });
deliveryReturnSchema.index({ orderId: 1, createdAt: -1 });
// Every return of a period (services/platformReport.js).
deliveryReturnSchema.index({ createdAt: 1 });

module.exports = mongoose.model('DeliveryReturn', deliveryReturnSchema);
