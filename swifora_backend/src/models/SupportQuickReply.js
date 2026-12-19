const mongoose = require('mongoose');

// A ready reply for support chats (the owner, 2026-12-17): the owner writes
// it once (the app's Google Play and App Store links, say) and anyone who
// answers support picks it instead of typing it again.
const supportQuickReplySchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 40 },
  text: { type: String, required: true, trim: true, maxlength: 2000 },
}, { timestamps: true });

supportQuickReplySchema.index({ title: 1 });

module.exports = mongoose.model('SupportQuickReply', supportQuickReplySchema);
