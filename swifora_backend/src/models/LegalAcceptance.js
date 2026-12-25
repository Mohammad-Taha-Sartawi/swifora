// Who accepted which version of the terms or the privacy policy, and when
// (services/legalConsent.js). It goes with the account when that is deleted
// for good (services/deletedAccounts.js).
const mongoose = require('mongoose');

const legalAcceptanceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  key: { type: String, enum: ['privacy', 'terms'], required: true },
  number: { type: Number, required: true },
  at: { type: Date, required: true },
  // At sign-up, or in the window of the app after a change.
  via: { type: String, enum: ['signup', 'app'], required: true },
});

legalAcceptanceSchema.index({ userId: 1, key: 1, number: 1 }, { unique: true });
legalAcceptanceSchema.index({ key: 1, number: 1 });

module.exports = mongoose.model('LegalAcceptance', legalAcceptanceSchema);
