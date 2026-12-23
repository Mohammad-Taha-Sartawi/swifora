const mongoose = require('mongoose');

// A phone number or an email being given to an account right now
// (services/accountIdentity.js). _id is a hash of it, so only one request
// at a time can hold it; held for seconds, and never the number itself.
const identityLockSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  token: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });

identityLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 });

module.exports = mongoose.model('IdentityLock', identityLockSchema);
