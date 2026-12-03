const mongoose = require('mongoose');

// A picture sent in an order's chat. Kept in the database (not a public
// folder): only the customer, that driver and the team can see it, it is
// part of the database backups, and MongoDB removes it with its message a
// year later (expiresAt).
const orderChatImageSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  contentType: { type: String, enum: ['image/jpeg', 'image/png'], required: true },
  data: { type: Buffer, required: true, select: false },
  size: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
});

orderChatImageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('OrderChatImage', orderChatImageSchema);
