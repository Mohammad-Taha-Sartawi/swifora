const mongoose = require('mongoose');

// A message between the customer and the store about a store order
// (services/storeOrderChat.js): from the order until the store presses
// "جاهز للتسليم"; after that it can be read, not written, and the customer
// talks with the driver in the delivery order's chat. Kept a year, then
// MongoDB removes it (expiresAt), like the order chat.
const storeOrderChatMessageSchema = new mongoose.Schema({
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  storeUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  sender: { type: String, enum: ['customer', 'store'], required: true },
  text: { type: String, default: '', maxlength: 1000 },
  // A picture sent with the message (StoreOrderChatImage), or null.
  imageId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrderChatImage', default: null },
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

storeOrderChatMessageSchema.index({ storeOrderId: 1, createdAt: 1 });
storeOrderChatMessageSchema.index({ customerId: 1, sender: 1, readAt: 1 });
storeOrderChatMessageSchema.index({ storeUserId: 1, sender: 1, readAt: 1 });
storeOrderChatMessageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('StoreOrderChatMessage', storeOrderChatMessageSchema);
