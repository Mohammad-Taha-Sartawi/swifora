// The last time an account opened an app that can show the window of the new
// terms (services/legalConsent.js): also a browser, or a phone without
// notifications, which PushToken does not know.
const mongoose = require('mongoose');

const legalAppSeenSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  seenAt: { type: Date, required: true },
});

module.exports = mongoose.model('LegalAppSeen', legalAppSeenSchema);
