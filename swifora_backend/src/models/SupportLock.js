const mongoose = require('mongoose');

// Who is answering an open support conversation (the owner, 2026-12-23): the
// first employee who replies holds it, and the others see it without writing
// (services/supportLock.js). One per conversation, by its key: the user's id,
// or `contact:<id>` for a guest. The key is the _id, so two employees who
// answer at the same moment cannot both hold it.
const supportLockSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
  adminName: { type: String, default: '' },
  isOwner: { type: Boolean, default: false },
  claimedAt: { type: Date, default: Date.now },
  // The customer's first line with no answer after it; null once answered.
  // An hour of waiting frees the conversation.
  waitingSince: { type: Date, default: null },
  touchedAt: { type: Date, default: Date.now },
}, { versionKey: false });

// A forgotten conversation does not keep its lock for ever.
supportLockSchema.index({ touchedAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });

module.exports = mongoose.model('SupportLock', supportLockSchema);
