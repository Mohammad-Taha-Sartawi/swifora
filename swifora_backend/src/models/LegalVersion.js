// Every saved text of the terms of use and the privacy policy (the owner,
// 2026-12-24), numbered from 1: what was in force when this began is the first.
// The newest is the text in force, the same as models/LegalDocument.js.
// Never edited or deleted.
const mongoose = require('mongoose');
const { LEGAL_DOCUMENT_KEYS, LEGAL_DOCUMENT_MAX_LENGTH } = require('./LegalDocument');

// «اطلب موافقة الكل من جديد» on this version, for one role, and how far its
// notice went (services/legalNotices.js).
const askSchema = new mongoose.Schema({
  role: { type: String, enum: ['customer', 'provider', 'store'], required: true },
  at: { type: Date, required: true },
  byName: { type: String, default: '', maxlength: 120 },
  noticeAfter: { type: mongoose.Schema.Types.ObjectId, default: null },
  noticeClaimedAt: { type: Date, default: null },
  noticeDoneAt: { type: Date, default: null },
}, { _id: false });

const legalVersionSchema = new mongoose.Schema({
  key: { type: String, enum: LEGAL_DOCUMENT_KEYS, required: true },
  number: { type: Number, required: true, min: 1 },
  content: { type: String, default: '', maxlength: LEGAL_DOCUMENT_MAX_LENGTH },
  // Null for the text that came with the app.
  savedAt: { type: Date, default: null },
  savedByName: { type: String, default: '', maxlength: 120 },
  asks: { type: [askSchema], default: [] },
});

legalVersionSchema.index({ key: 1, number: -1 }, { unique: true });

module.exports = mongoose.model('LegalVersion', legalVersionSchema);
