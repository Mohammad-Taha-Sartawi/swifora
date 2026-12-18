const mongoose = require('mongoose');

// «حساب عرض» (the owner, 2026-12-18): three accounts, a customer, a driver
// and a store, for someone showing the app (an influencer). One username
// and password; inside the app a bar switches between the three. Closed
// on itself: its orders reach only its driver and its store, its store is
// seen only by its customer, and real accounts never see any of it
// (services/demoKits.js). The team stops it, or it stops by itself.
const demoKitSchema = new mongoose.Schema({
  // Who it is for, as the team wrote it.
  name: { type: String, required: true, trim: true, maxlength: 60 },
  // The username: <login>@demo.swifora.com. Its accounts are
  // <login>+customer@…, <login>+provider@… and <login>+store@….
  login: { type: String, required: true, unique: true, lowercase: true, trim: true },
  status: { type: String, enum: ['active', 'stopped'], default: 'active' },
  expiresAt: { type: Date, required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  storeUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  governorate: { type: String, default: '' },
  area: { type: String, default: '' },
  createdBy: { id: { type: String, default: '' }, name: { type: String, default: '' } },
  stoppedAt: { type: Date, default: null },
  stopReason: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

demoKitSchema.index({ status: 1, expiresAt: 1 });

module.exports = mongoose.model('DemoKit', demoKitSchema);
