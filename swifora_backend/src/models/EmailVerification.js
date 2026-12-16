const mongoose = require('mongoose');

// The email-confirmation link of one address (services/emailVerification.js).
// One record per address: a new email replaces the token, so only the latest
// link works. Only the token's SHA-256 is kept. `sends` are the times emails
// went out in the last 24 hours (the resend limits). The record goes away by
// itself two days after the last email.
const emailVerificationSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  tokenHash: { type: String, required: true, index: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  sends: { type: [Date], default: [] },
  // The link the team sends by SMS or WhatsApp when the email does not
  // arrive (the owner, 2026-12-16): its own token, so the emailed link keeps
  // working too. Made only in the dashboard; the server sends nothing.
  messageTokenHash: { type: String, default: null, index: true },
  messageExpiresAt: { type: Date, default: null },
  messageUsedAt: { type: Date, default: null },
  purgeAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: true });

module.exports = mongoose.model('EmailVerification', emailVerificationSchema);
