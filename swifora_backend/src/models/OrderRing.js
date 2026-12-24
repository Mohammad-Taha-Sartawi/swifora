const mongoose = require('mongoose');

/**
 * A new order ringing again for one driver or store (services/orderRings.js,
 * the owner 2026-12-24: «كل 15 ثانية ترن كمان مرة لحد ما ينفتح الطلب»).
 * One row per person and order; it ends when they open the order, when the
 * order is no longer theirs to answer, or when it is answered elsewhere.
 */
const orderRingSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // 'order': a delivery order for a driver; 'store_order': a store's new order.
  kind: { type: String, enum: ['order', 'store_order'], required: true },
  refId: { type: mongoose.Schema.Types.ObjectId, required: true },
  title: { type: String, default: '' },
  body: { type: String, default: '' },
  // When it rings next; null once it stopped.
  nextAt: { type: Date, default: null },
  rings: { type: Number, default: 0 },
  // Why it stopped: 'seen' (opened), 'gone' (taken, answered, cancelled...).
  endedAt: { type: Date, default: null },
  endReason: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
});

orderRingSchema.index({ userId: 1, kind: 1, refId: 1 }, { unique: true });
orderRingSchema.index({ nextAt: 1 }, { partialFilterExpression: { nextAt: { $type: 'date' } } });
// Old rows go away by themselves after two days.
orderRingSchema.index({ createdAt: 1 }, { expireAfterSeconds: 2 * 24 * 60 * 60 });

module.exports = mongoose.model('OrderRing', orderRingSchema);
