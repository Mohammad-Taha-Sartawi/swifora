const mongoose = require('mongoose');

// A driver's or store's sign-up the team refused, kept for 30 days so the
// person is told why when they try to sign in (instead of "wrong
// password"), and so the team can look at it again and put it back
// (services/refusedSignups.js). [application] is the request as it was sent,
// without its password (above it) and its pictures and documents: those are
// deleted when it is refused, and [lostFiles] says how many there were.
// Refusals from before 2026-12-24 have no application and no name.
const REJECTION_KEEP_DAYS = 30;

const rejectedSignupSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  role: { type: String, enum: ['provider', 'store'], required: true },
  password: { type: String, required: true, select: false },
  reason: { type: String, required: true, maxlength: 300 },
  rejectedAt: { type: Date, default: Date.now },
  rejectedById: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  rejectedByName: { type: String, default: '' },
  // For the list and its search.
  name: { type: String, default: '' },
  storeName: { type: String, default: '' },
  phone: { type: String, default: '' },
  governorate: { type: String, default: '' },
  area: { type: String, default: '' },
  lostFiles: { type: Number, default: 0 },
  kept: { type: Boolean, default: false },
  application: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
});

rejectedSignupSchema.index({ email: 1, role: 1 }, { unique: true });
rejectedSignupSchema.index({ rejectedAt: 1 }, { expireAfterSeconds: REJECTION_KEEP_DAYS * 24 * 60 * 60 });

module.exports = mongoose.model('RejectedSignup', rejectedSignupSchema);
module.exports.REJECTION_KEEP_DAYS = REJECTION_KEEP_DAYS;
