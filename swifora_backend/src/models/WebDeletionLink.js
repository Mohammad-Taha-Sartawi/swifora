const mongoose = require('mongoose');

// The emailed link that confirms an account deletion request sent from the
// web page /delete-account (services/webDeletion.js). One record per
// account: a new email replaces the token, so only the latest link works.
// Only the token's SHA-256 is kept. `sends` are the times emails went out in
// the last 24 hours (the limits). The record goes away by itself two days
// after the last email.
const webDeletionLinkSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  tokenHash: { type: String, required: true, index: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  sends: { type: [Date], default: [] },
  purgeAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

module.exports = mongoose.model('WebDeletionLink', webDeletionLinkSchema);
