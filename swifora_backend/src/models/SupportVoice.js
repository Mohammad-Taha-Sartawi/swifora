const mongoose = require('mongoose');

// Who the owner speaks as in one open support conversation (the owner,
// 2026-12-21): «موظفات» (a name from the list, by turn), «المدير», or
// «ميرنا · مساعدة ذكاء اصطناعي». One per user while the conversation is open;
// removed by «تم الحل», so the next conversation gets the next name
// (services/supportVoice.js).
const supportVoiceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  mode: { type: String, enum: ['staff', 'manager', 'ai'], default: 'staff' },
  staffName: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('SupportVoice', supportVoiceSchema);
