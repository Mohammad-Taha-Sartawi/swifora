const mongoose = require('mongoose');

// One setting the owner changes from the dashboard (services/
// ownerSettings.js): how to pay, the lowest delivery price, the free days of
// new accounts, how many refusals freeze a customer. A setting with no
// document is at its default, which is how the app worked before it.
const ownerSettingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: mongoose.Schema.Types.Mixed, required: true },
  // Grows with every save: a form opened before another save is refused
  // instead of writing over it.
  version: { type: Number, default: 1 },
  updatedAt: { type: Date, default: Date.now },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
});

module.exports = mongoose.model('OwnerSetting', ownerSettingSchema);
