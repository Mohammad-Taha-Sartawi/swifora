const mongoose = require('mongoose');

// A picture sent in a store order's chat. Kept in the database (not a
// public folder): only the customer, the store and the team can see it, and
// MongoDB removes it with its message a year later (expiresAt).
const storeOrderChatImageSchema = new mongoose.Schema({
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  storeUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  contentType: { type: String, enum: ['image/jpeg', 'image/png'], required: true },
  data: { type: Buffer, required: true, select: false },
  size: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
});

storeOrderChatImageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('StoreOrderChatImage', storeOrderChatImageSchema);
