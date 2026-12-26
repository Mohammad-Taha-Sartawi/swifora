const mongoose = require('mongoose');

// A rep of one governorate («المندوبين», the owner, 2026-12-25): drivers and
// stores who sign up with his code are his, and he has a share of what the
// platform receives from them (services/repShares.js). Never deleted: a
// stopped one keeps his accounts and what is left for him.
const fieldRepSchema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 60 },
  // The canonical Arabic name (services/registrationLocation.js).
  governorate: { type: String, required: true },
  // 16 characters made by the system, never typed or used again (services/repCodes.js).
  code: { type: String, required: true, immutable: true },
  // The unguessable part of his private link; the owner may renew it.
  linkToken: { type: String, required: true },
  linkRenewedAt: { type: Date, default: null },
  // What he was promised and from when, the oldest first: a change is a new
  // line and never touches what was before it.
  terms: {
    type: [new mongoose.Schema({
      at: { type: Date, required: true },
      driverPercent: { type: Number, required: true, min: 0, max: 100 },
      storePercent: { type: Number, required: true, min: 0, max: 100 },
      months: { type: Number, required: true, min: 1 },
      byName: { type: String, default: '' },
    }, { _id: false })],
    required: true,
  },
  // His code takes nobody while this is set.
  stoppedAt: { type: Date, default: null },
  stoppedByName: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
  createdByName: { type: String, default: '' },
  // Moves with every change: two screens never write over each other.
  version: { type: Number, default: 1 },
  // Moves with every payment, undo, invoice and account given to him, so two
  // at once go one after the other (services/repLinks.js holdRep).
  moneyVersion: { type: Number, default: 0 },
}, { versionKey: false });

fieldRepSchema.index({ code: 1 }, { unique: true });
fieldRepSchema.index({ linkToken: 1 }, { unique: true });
fieldRepSchema.index({ governorate: 1 });

module.exports = mongoose.model('FieldRep', fieldRepSchema);
