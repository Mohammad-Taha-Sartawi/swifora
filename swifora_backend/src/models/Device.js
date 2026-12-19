// A phone the app was used on, known only by a keyed hash of one of its ids
// (services/deviceIdentity.js), and the accounts used on it. The dashboard
// shows an account's phones and the other accounts on them, and a frozen
// account's phones can be blocked (models/AccountBan.js).
const mongoose = require('mongoose');

// The accounts kept per phone: the latest ones.
const MAX_USERS = 20;

const deviceUserSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, default: '' },
  firstSeenAt: { type: Date, required: true },
  lastSeenAt: { type: Date, required: true },
}, { _id: false });

const deviceSchema = new mongoose.Schema({
  hash: { type: String, required: true, unique: true },
  // install: the app's own id (outlives deleting the app on an iPhone);
  // android: ANDROID_ID (outlives deleting the app on Android).
  kind: { type: String, enum: ['install', 'android'], required: true },
  platform: { type: String, enum: ['ios', 'android', 'web', ''], default: '' },
  users: { type: [deviceUserSchema], default: [] },
  firstSeenAt: { type: Date, required: true },
  lastSeenAt: { type: Date, required: true },
});

deviceSchema.index({ 'users.userId': 1 });

const Device = mongoose.model('Device', deviceSchema);
Device.MAX_USERS = MAX_USERS;

module.exports = Device;
