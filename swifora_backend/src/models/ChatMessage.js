const mongoose = require('mongoose');

const chatMessageSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  sender: { type: String, enum: ['user', 'admin'], required: true },
  // Up to 2000 written; with a picture, the words an app that cannot show
  // it reads instead are added (services/supportImages.js).
  text: { type: String, required: true, maxlength: 2200 },
  // A picture (models/SupportImage.js) and what was written with it.
  imageId: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportImage', default: undefined },
  caption: { type: String, maxlength: 2000, default: undefined },
  // A reply from the owner: the name they set, shown in the app inside the
  // bubble («سارة · موظفة دعم»), as it was when sent (services/supportSignature.js).
  signature: {
    type: new mongoose.Schema({
      title: { type: String, required: true },
      name: { type: String, required: true },
    }, { _id: false }),
    default: undefined,
  },
  // Seen by the other side (the user for a support line, the support team
  // for a user's line): the ticks in the app and the dashboard, like
  // WhatsApp (one tick sent, two blue ticks seen). readAt: when.
  // 'end': the line sent when the dashboard closes the conversation («تم الحل»,
  // the owner, 2026-12-21). The app shows it as a support line; the
  // dashboard as a grey line in the middle.
  // 'auto': the message that goes by itself outside support's hours
  // (services/supportHours.js); not an answer from anybody.
  kind: { type: String, enum: ['end', 'auto'], default: undefined },
  read: { type: Boolean, default: false },
  readAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  // "حل المشكلة" in the dashboard: the conversation leaves the open list
  // and the user's app, and is kept in the archive until expiresAt (a year,
  // services/dataRetention.js), when MongoDB removes it.
  resolvedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
});

chatMessageSchema.index({ userId: 1, createdAt: 1 });
chatMessageSchema.index({ resolvedAt: -1, userId: 1 });
chatMessageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
chatMessageSchema.index({ read: 1, sender: 1 });

module.exports = mongoose.model('ChatMessage', chatMessageSchema);
