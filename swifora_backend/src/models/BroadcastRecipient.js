const mongoose = require('mongoose');

// One account a group message was sent to (services/broadcastDelivery.js).
// Its _id is also the _id of the copy in that account's notifications, so
// no one can get the same message twice, whatever stopped or ran twice; and
// it stays after the copy is gone (72 hours), to say who read the message.
const broadcastRecipientSchema = new mongoose.Schema({
  broadcastId: { type: mongoose.Schema.Types.ObjectId, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  // The copy is in the account's notifications.
  copied: { type: Boolean, default: false },
  // Which round of pushing took this phone: each is pushed to once at most.
  pushedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  // «تم» on the message's window, or opened from the notifications list.
  readAt: { type: Date, default: null },
  // As long as the message itself (models/BroadcastMessage.js).
  expireAt: { type: Date, required: true },
}, { versionKey: false });

broadcastRecipientSchema.index({ broadcastId: 1, userId: 1 }, { unique: true });
broadcastRecipientSchema.index({ broadcastId: 1, readAt: 1 });
// An account that is deleted takes its lines with it.
broadcastRecipientSchema.index({ userId: 1 });
broadcastRecipientSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('BroadcastRecipient', broadcastRecipientSchema);
