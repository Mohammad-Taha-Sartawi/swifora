const mongoose = require('mongoose');

// The governorate of a driver or a store, changed by the team (the owner,
// 2026-12-25: they cannot change it themselves). services/governorateChanges.js
// writes it, with the rep the account left because of it.
const governorateChangeSchema = new mongoose.Schema({
  side: { type: String, enum: ['driver', 'store'], required: true },
  // The driver's User or the Store.
  accountId: { type: mongoose.Schema.Types.ObjectId, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  from: { type: String, default: '' },
  fromArea: { type: String, default: '' },
  to: { type: String, required: true },
  toArea: { type: String, default: '' },
  reason: { type: String, required: true },
  at: { type: Date, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  adminName: { type: String, default: '' },
  // The rep it stopped belonging to, if it had one.
  repId: { type: mongoose.Schema.Types.ObjectId, ref: 'FieldRep', default: null },
  repName: { type: String, default: '' },
}, { versionKey: false });

governorateChangeSchema.index({ accountId: 1, at: -1 });
governorateChangeSchema.index({ userId: 1 });

module.exports = mongoose.model('GovernorateChange', governorateChangeSchema);
