const mongoose = require('mongoose');

// A message between the customer and the driver of an order
// (services/orderChat.js). The conversation is the order's with that
// driver: if the order goes to another driver, the new one starts a new
// conversation and does not see the old one. Kept a year, then MongoDB
// removes it (expiresAt), like support chats.
const orderChatMessageSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  sender: { type: String, enum: ['customer', 'provider'], required: true },
  text: { type: String, default: '', maxlength: 1000 },
  // A picture sent with the message (OrderChatImage), or null.
  imageId: { type: mongoose.Schema.Types.ObjectId, ref: 'OrderChatImage', default: null },
  readAt: { type: Date, default: null },
  // Taken out of the chat by the team (services/chatRemoval.js): who, when
  // and why. Only the dashboard still reads the message.
  removedAt: { type: Date, default: null },
  removedById: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  removedByName: { type: String, default: '' },
  removedReason: { type: String, default: '', maxlength: 300 },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
});

orderChatMessageSchema.index({ orderId: 1, providerId: 1, createdAt: 1 });
orderChatMessageSchema.index({ customerId: 1, sender: 1, readAt: 1 });
orderChatMessageSchema.index({ providerId: 1, sender: 1, readAt: 1 });
orderChatMessageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('OrderChatMessage', orderChatMessageSchema);
