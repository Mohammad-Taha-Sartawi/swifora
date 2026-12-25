const mongoose = require('mongoose');

// An email the server could not send (المزيد ← الأعطال,
// services/failedMails.js): one line for each address and kind, however many
// times it failed. Never what the email said, nor its code or link. The
// address is needed to send it again; the page shows it masked. The line
// goes when a later email of the kind arrives (an answer of support: only when
// it is sent again), when the account is deleted,
// or two weeks after the last failure.
const KEEP_DAYS = 14;

const failedMailSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254, select: false },
  kind: { type: String, required: true },
  reason: { type: String, required: true },
  count: { type: Number, default: 0 },
  firstAt: { type: Date, required: true },
  lastAt: { type: Date, required: true },
  // «ابعته مرة ثانية» pressed: two presses together send one email.
  retriedAt: { type: Date, default: null },
});

failedMailSchema.index({ email: 1, kind: 1 }, { unique: true });
failedMailSchema.index({ lastAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 60 * 60 });

module.exports = mongoose.model('FailedMail', failedMailSchema);
module.exports.KEEP_DAYS = KEEP_DAYS;
