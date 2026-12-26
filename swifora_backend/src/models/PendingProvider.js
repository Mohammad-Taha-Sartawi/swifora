const mongoose = require('mongoose');

const providerDocumentSchema = new mongoose.Schema({
  kind: {
    type: String,
    enum: [
      'identity_document',
      'driver_license',
      'vehicle_license',
    ],
    required: true,
  },
  // Of a card with two sides, and its words for the team's file
  // (services/vehiclePapers.js).
  side: { type: String, enum: ['front', 'back'], default: undefined },
  description: { type: String, default: undefined, maxlength: 100 },
  byDriver: { type: Boolean, default: undefined },
  shown: { type: Boolean, default: undefined },
  storageKey: {
    type: String,
    required: true,
  },
  contentType: {
    type: String,
    enum: [
      'image/jpeg',
      'image/png',
    ],
    required: true,
  },
  size: {
    type: Number,
    required: true,
    min: 1,
    max: 5 * 1024 * 1024,
  },
  sha256: {
    type: String,
    required: true,
    match: /^[a-f0-9]{64}$/,
  },
  uploadedAt: {
    type: Date,
    default: Date.now,
  },
}, {
  _id: false,
});

const pendingProviderSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true },
  password: { type: String, required: true, select: false },
  // Google account id (the token's "sub") for "Sign in with Google".
  googleId: { type: String },
  // Apple account id for "Sign in with Apple".
  appleId: { type: String },
  area: { type: String, default: '' },
  governorate: { type: String, default: '' },
  licenseNotAvailable: { type: Boolean, default: false },
  serviceTypes: [{ type: String, enum: ['product', 'people', 'goods'] }],
  licenseType: { type: String, default: '' },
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
  // The vehicle he chose and the papers he sent with the sign-up
  // (services/signupPapers.js); null: an app from before it had the step.
  papers: {
    type: new mongoose.Schema({
      vehicleType: { type: String, required: true },
      way: { type: String, enum: ['licence', 'identity'], required: true },
      licenceDay: { type: String, default: '' },
      sentAt: { type: Date, required: true },
    }, { _id: false }),
    default: null,
  },
  // He sent them, but the room for the pictures of waiting sign-ups was full.
  papersNotKept: { type: Boolean, default: undefined },
  providerDocuments: {
    type: [providerDocumentSchema],
    default: [],
    select: false,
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

module.exports = mongoose.model('PendingProvider', pendingProviderSchema);
