const mongoose = require('mongoose');

const pushTokenSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  token: {
    type: String,
    required: true,
    unique: true,
  },
  platform: {
    type: String,
    enum: ['android', 'ios', 'web', 'unknown'],
    default: 'unknown',
  },
  // The app's build number (Android versionCode) on this device, so an
  // update notice reaches only older versions. Null: a version from before
  // the app reported it, older than any notice.
  appBuild: {
    type: Number,
    default: null,
  },
  // The notification sounds in this device's app (pushNotifications.js):
  // 2 from the build with «توقيع سويفورا»; 1 for apps that do not say.
  soundSet: {
    type: Number,
    default: 1,
  },
  // The app on it can show the window of the new terms (services/legalConsent.js).
  legalWindow: { type: Boolean, default: false },
  // The app tells the server when a new order is opened, so a new order
  // may ring again until then (services/orderRings.js, 2026-12-24); false
  // for older apps, which ring once.
  ringRepeat: {
    type: Boolean,
    default: false,
  },
  // The phone it belongs to (services/pushDevices.js), hashed; empty for
  // an app that does not send it.
  device: {
    type: String,
    default: '',
  },
  // The last notification Google or Apple took for this phone, and the last
  // one that failed since (services/pushResults.js).
  lastSentAt: { type: Date, default: null },
  lastFailedAt: { type: Date, default: null },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

pushTokenSchema.index({ userId: 1 });

module.exports = mongoose.model('PushToken', pushTokenSchema);
