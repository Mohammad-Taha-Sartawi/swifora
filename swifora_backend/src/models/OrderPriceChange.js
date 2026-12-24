// Each price change a driver or a store asked for, kept from 2026-12-24 on:
// the order itself holds the last one only (Order.pendingPrice,
// StoreOrder.pendingGoodsPrice), and a newer one writes over it. For the
// dashboard's order window; the apps never read it.
const mongoose = require('mongoose');

// offer: a driver's offer the customer had not answered yet; order: after
// the customer accepted it; goods: a store's goods price.
const PRICE_CHANGE_STAGES = Object.freeze(['offer', 'order', 'goods']);
// direct: it replaced the old price at once, nobody had to agree.
// replaced: a newer one came before the customer answered.
// cancelled: the customer cancelled the order over it.
// closed: the customer said yes, but the price could not change any more;
// or the order ended, or left its driver, before the answer.
const PRICE_CHANGE_ANSWERS = Object.freeze(['waiting', 'direct', 'agreed', 'refused', 'replaced', 'cancelled', 'closed']);

const orderPriceChangeSchema = new mongoose.Schema({
  kind: { type: String, enum: ['order', 'storeOrder'], required: true },
  subject: { type: mongoose.Schema.Types.ObjectId, required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  stage: { type: String, enum: PRICE_CHANGE_STAGES, required: true },
  // The driver, or the store's account.
  askedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  oldPrice: { type: Number, required: true },
  newPrice: { type: Number, required: true },
  note: { type: String, default: '', maxlength: 200 },
  askedAt: { type: Date, default: Date.now },
  // How many minutes the customer had to answer; null: 30, as every driver's
  // change (a store's follows the owner's setting, storeOrderTimes.js).
  answerMinutes: { type: Number, default: null },
  answer: { type: String, enum: PRICE_CHANGE_ANSWERS, required: true },
  answeredAt: { type: Date, default: null },
});

orderPriceChangeSchema.index({ kind: 1, subject: 1, askedAt: 1 });
orderPriceChangeSchema.index({ customerId: 1 });

module.exports = mongoose.model('OrderPriceChange', orderPriceChangeSchema);
