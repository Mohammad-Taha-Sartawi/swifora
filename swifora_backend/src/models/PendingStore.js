const mongoose = require('mongoose');

// A store's sign-up from the app, waiting for staff approval (as
// PendingProvider is for drivers). Approving it makes a User with role
// 'store' and its Store; refusing it deletes it.
const pendingStoreSchema = new mongoose.Schema({
  // The owner, who signs in.
  ownerName: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false },
  // The store.
  storeName: { type: String, required: true, maxlength: 60 },
  // Its section when it found it in the list; without one (none fits, or
  // none exists yet) it says what it sells and the team picks or adds the
  // section on approval (the owner, 2026-12-17).
  sectionId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreSection', default: null },
  sectionNote: { type: String, default: '', maxlength: 80 },
  // Stores have no picture any more (the owner, 2026-12-08); only requests
  // sent before that have one, deleted with the request.
  logoUrl: { type: String, default: '' },
  description: { type: String, default: '', maxlength: 300 },
  phone: { type: String, required: true },
  governorate: { type: String, required: true },
  area: { type: String, required: true },
  location: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  // The commission plan picked at sign-up, applied on approval.
  commissionPlan: { type: String, enum: ['per_order', 'subscription'], default: 'per_order' },
  // The rep whose code came with the sign-up (services/repLinks.js): asked
  // again on approval, and the account is his from then.
  repId: { type: mongoose.Schema.Types.ObjectId, ref: 'FieldRep', default: null },
  // The device that sent the sign-up (services/signupPush.js): told when
  // the team answers, and the new account's on approval. Never shown.
  signupPush: {
    type: new mongoose.Schema({
      token: { type: String, required: true },
      platform: { type: String, default: 'unknown' },
      appBuild: { type: Number, default: null },
    }, { _id: false }),
    default: null,
    select: false,
  },
  // The versions of the terms and the privacy policy accepted at sign-up,
  // kept for the account once it is approved (services/legalConsent.js).
  legalAccepted: {
    type: new mongoose.Schema({ terms: Number, privacy: Number, at: Date }, { _id: false }),
    default: null,
    select: false,
  },
  // The sign-up came from a blocked phone or with a blocked number
  // (services/accountBans.js): shown to the team reviewing it. Null if not.
  banMatch: {
    type: new mongoose.Schema({
      at: { type: Date, required: true },
      device: { type: Boolean, default: false },
      phone: { type: Boolean, default: false },
      sourceUserIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    }, { _id: false }),
    default: null,
  },
  // Email confirmation (services/emailVerification.js), carried to the
  // account on approval.
  emailVerificationRequired: { type: Boolean, default: false },
  emailVerified: { type: Boolean, default: false },
  emailVerifiedAt: { type: Date, default: null },
  // Refused before, and put back by the team (services/refusedSignups.js).
  returned: {
    type: new mongoose.Schema({
      at: { type: Date, required: true },
      byName: { type: String, default: '' },
      reason: { type: String, default: '' },
      // Pictures and papers it came with, deleted when it was refused.
      lostFiles: { type: Number, default: 0 },
    }, { _id: false }),
    default: null,
  },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('PendingStore', pendingStoreSchema);
