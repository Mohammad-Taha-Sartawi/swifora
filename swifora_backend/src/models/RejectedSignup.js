const mongoose = require('mongoose');

// A driver's or store's sign-up the team refused, kept for 30 days so the
// person is told why when they try to sign in (instead of "wrong
// password"). Only what that needs: the email, the password's hash to
// check it is them, and the reason. The request itself, its documents and
// pictures are deleted when it is refused.
const REJECTION_KEEP_DAYS = 30;

const rejectedSignupSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ['provider', 'store'], required: true },
  password: { type: String, required: true, select: false },
  reason: { type: String, required: true, maxlength: 300 },
  rejectedAt: { type: Date, default: Date.now },
});

rejectedSignupSchema.index({ email: 1, role: 1 }, { unique: true });
rejectedSignupSchema.index({ rejectedAt: 1 }, { expireAfterSeconds: REJECTION_KEEP_DAYS * 24 * 60 * 60 });

module.exports = mongoose.model('RejectedSignup', rejectedSignupSchema);
module.exports.REJECTION_KEEP_DAYS = REJECTION_KEEP_DAYS;
