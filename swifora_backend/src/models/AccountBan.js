// A phone (device) or a phone number blocked when an account was frozen
// (services/accountBans.js). A new account from a blocked phone or with a
// blocked number waits for the team's review instead of opening at once.
// Lifting a block keeps it here, no longer active, for the record.
const mongoose = require('mongoose');

const KINDS = Object.freeze(['device', 'phone']);

const accountBanSchema = new mongoose.Schema({
  kind: { type: String, enum: KINDS, required: true },
  // device: the Device's hash; phone: the number in its local form
  // (0599123456).
  key: { type: String, required: true },
  // For a device: its platform, shown in the dashboard.
  platform: { type: String, default: '' },
  // The frozen account the block came from.
  sourceUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  sourceRole: { type: String, default: '' },
  reason: { type: String, default: '', maxlength: 300 },
  byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  byName: { type: String, default: '' },
  active: { type: Boolean, default: true },
  liftedAt: { type: Date, default: null },
  liftedById: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  liftedByName: { type: String, default: '' },
}, { timestamps: { createdAt: true, updatedAt: false } });

// One active block per phone or number.
accountBanSchema.index(
  { kind: 1, key: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);
accountBanSchema.index({ sourceUserId: 1, active: 1 });

const AccountBan = mongoose.model('AccountBan', accountBanSchema);
AccountBan.KINDS = KINDS;

module.exports = AccountBan;
