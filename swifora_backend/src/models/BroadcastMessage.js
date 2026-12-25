const mongoose = require('mongoose');

const broadcastMessageSchema = new mongoose.Schema({
  target: {
    type: String,
    enum: ['drivers', 'users', 'stores'],
    required: true,
  },
  // Sent to one account from its page in the dashboard (owner 2026-12-16):
  // the same message as to everyone, reaching this account only. Null for a
  // message to all of [target].
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  // Which of [target] (the owner, 2026-12-22): everyone, or only the
  // accounts with the blue «موثّق» badge, or only those without it.
  audience: { type: String, enum: ['all', 'verified', 'unverified'], default: 'all' },
  // Where (the owner, 2026-12-24): '' is everywhere (every message from
  // before); a governorate alone is all of it, else only [areas], its
  // villages and cities by the keys of services/registrationLocation.js townKey.
  governorate: { type: String, default: '' },
  areas: { type: [String], default: [] },
  title: { type: String, required: true, maxlength: 150 },
  body: { type: String, required: true, maxlength: 2000 },
  // One picture (kept with the ads' pictures) and one button, for the apps
  // that know them; the others show the text alone (2026-12-24). link: as
  // an ad's (services/adPayload.js), or ''.
  image: { type: String, default: '' },
  link: { type: String, default: '' },
  buttonLabel: { type: String, default: '' },
  recipientCount: { type: Number, default: 0 },
  // Who got it is kept (models/BroadcastRecipient.js), so who read it is
  // counted. Not for messages from before.
  readsCounted: { type: Boolean },
  sentAt: { type: Date, default: Date.now },
  // Changed or taken back after it was sent (services/broadcastDelivery.js).
  // Messages from before 2026-12-24 have no textVersion: their copies in the
  // apps do not know which message they are of, so they stay as they were.
  textVersion: { type: Number },
  editedAt: { type: Date, default: null },
  editedByName: { type: String, default: '' },
  withdrawnAt: { type: Date, default: null },
  withdrawnByName: { type: String, default: '' },
  // The archive keeps broadcast history for one year (services/dataRetention.js).
  expireAt: {
    type: Date,
    default: () => new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
  },
});

broadcastMessageSchema.index({ target: 1, sentAt: -1 });
broadcastMessageSchema.index({ recipientId: 1, sentAt: -1 }, { partialFilterExpression: { recipientId: { $type: 'objectId' } } });
broadcastMessageSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('BroadcastMessage', broadcastMessageSchema);
