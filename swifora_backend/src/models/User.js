const mongoose = require('mongoose');
const POSTPONEMENT_FIELDS = require('./postponementFields');

const messageSchema = new mongoose.Schema({
  sender: { type: String, enum: ['admin', 'other'], required: true },
  text: { type: String, required: true },
  time: { type: String, default: () => new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) }
}, { _id: false });

const providerDocumentSchema = new mongoose.Schema({
  kind: {
    type: String,
    enum: [
      'identity_document',
      'driver_license',
      'vehicle_license',
      'personal_photo',
      'other',
    ],
    required: true,
  },
  storageKey: {
    type: String,
    required: true,
  },
  contentType: {
    type: String,
    enum: [
      'image/jpeg',
      'image/png',
      'application/pdf',
    ],
    required: true,
  },
  // Of a card with two sides, sent from the app (services/vehiclePapers.js).
  side: { type: String, enum: ['front', 'back'], default: undefined },
  // Added by a staff member from the dashboard (routes/adminDrivers.js).
  description: {
    type: String,
    default: '',
    maxlength: 100,
  },
  uploadedBy: {
    id: { type: mongoose.Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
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
  // Sent by the driver himself from the app (services/driverPapers.js), and
  // whether the team lets customers see it (his personal photo).
  byDriver: { type: Boolean, default: undefined },
  shown: { type: Boolean, default: undefined },
}, {
  _id: false,
});

// One thing the team stopped for the account (services/partialStops.js).
const partialStopSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  until: { type: Date, default: null },
  reason: { type: String, default: '', maxlength: 300 },
  byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  byName: { type: String, default: '', maxlength: 120 },
}, { _id: false });

// Forbidden to work outside his governorate (services/outsideGovernorate.js).
const outsideBanSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  reason: { type: String, default: '', maxlength: 300 },
  byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  byName: { type: String, default: '', maxlength: 120 },
  // When his switch last told him why (an older app does not say it itself).
  toldAt: { type: Date, default: null },
}, { _id: false });

// The last day for papers he misses: which, what he was told, and since when
// new orders are kept from him for it (services/papersDue.js).
const papersDueSchema = new mongoose.Schema({
  day: { type: String, required: true },
  kinds: [{ type: String }],
  // Set since the vehicle is asked for too (services/vehiclePapers.js).
  byVehicle: { type: Boolean, default: undefined },
  setAt: { type: Date, required: true },
  byName: { type: String, default: '', maxlength: 120 },
  toldAt: { type: Date, default: null },
  soonAt: { type: Date, default: null },
  frozenAt: { type: Date, default: null },
}, { _id: false });

// The vehicle a driver chose with its papers, in one submission, and what the
// team decided about it (services/paperReviews.js). [id] is new with each one,
// so nobody decides one he did not see. The pictures are here only while it
// waits: accepted, they are among providerDocuments; refused, deleted.
const papersSentSchema = new mongoose.Schema({
  id: { type: String, required: true },
  status: { type: String, enum: ['waiting', 'accepted', 'refused'], required: true },
  vehicleType: { type: String, required: true },
  way: { type: String, enum: ['licence', 'identity'], required: true },
  licenceDay: { type: String, default: '' },
  documents: { type: [providerDocumentSchema], default: [] },
  sentAt: { type: Date, required: true },
  // The team asked for the vehicle's licence beside his own.
  vehicleLicenceToo: { type: Boolean, default: false },
  decidedAt: { type: Date, default: null },
  decidedByName: { type: String, default: '', maxlength: 120 },
  reason: { type: String, default: '', maxlength: 300 },
}, { _id: false });

// A condition of the blue badge ticked by a staff member (services/badgeConditions.js).
const badgeTickSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  byName: { type: String, default: '', maxlength: 120 },
}, { _id: false });

const userSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phoneNumbers: [{
    number: { type: String, required: true },
    primary: { type: Boolean, default: false },
  }],
  password: { type: String, required: true, select: false },
  // Google account id (the token's "sub") for "Sign in with Google".
  googleId: { type: String },
  // Apple account id (the token's "sub") for "Sign in with Apple".
  appleId: { type: String },
  sessionVersion: { type: Number, default: 0, min: 0 },
  mustChangePassword: { type: Boolean, default: false },
  adminTotpSecret: { type: String, default: '', select: false },
  adminTotpEnabled: { type: Boolean, default: false },
  adminTotpRecoveryCodeHashes: {
    type: [String],
    default: [],
    select: false,
  },
  adminTotpEnabledAt: { type: Date, default: null },
  providerDocuments: {
    type: [providerDocumentSchema],
    default: [],
    select: false,
  },
  role: { type: String, enum: ['customer', 'provider', 'store', 'admin'], required: true },
  area: { type: String, default: '' },
  governorate: { type: String, default: '' },
  governorateLevel: { type: Boolean, default: false },
  licenseNotAvailable: { type: Boolean, default: false },
  publicId: { type: String, unique: true, sparse: true },
  status: { type: String, enum: ['active', 'blocked', 'pending', 'inactive'], default: 'active' },
  // Frozen from the dashboard: the reason the staff member gave (optional)
  // and when. Cleared on activation (services/accountFreeze.js).
  freezeReason: { type: String, default: '', maxlength: 300 },
  frozenByStaffAt: { type: Date, default: null },
  // A freeze for some days: when the account comes back by itself
  // (services/timedFreeze.js). Null: frozen until the team activates it.
  frozenUntil: { type: Date, default: null },
  // Who froze it, for its file.
  frozenByName: { type: String, default: '', maxlength: 120 },
  // One thing stopped for him while the account works: the chats of his
  // orders, or giving ratings (services/partialStops.js). [until] null: until
  // the team gives it back; past: over, with nothing to run.
  partialStops: {
    chat: { type: partialStopSchema, default: undefined },
    rating: { type: partialStopSchema, default: undefined },
  },
  // What only a person can check for the blue badge (services/badgeConditions.js).
  badgeTicks: {
    page: { type: badgeTickSchema, default: undefined },
    rated: { type: badgeTickSchema, default: undefined },
    said: { type: badgeTickSchema, default: undefined },
  },
  // The owner's day for the required papers he misses (services/papersDue.js).
  papersDue: { type: papersDueSchema, default: undefined },
  // Papers he sent that nobody of the team looked at yet, since when; and
  // since when his app has the page «وثائقي» (services/driverPapers.js).
  papersNewAt: { type: Date, default: undefined },
  papersAppAt: { type: Date, default: undefined },
  // Since when his app can send a vehicle with its papers, and the last he
  // sent (services/paperReviews.js).
  papersFormAt: { type: Date, default: undefined },
  papersSent: { type: papersSentSchema, default: undefined, select: false },
  // The team signed him out of every phone: the last time, and who
  // (services/accountAccess.js).
  signedOutAt: { type: Date, default: null },
  signedOutByName: { type: String, default: '', maxlength: 120 },
  // His phone's notifications address turned out dead and was dropped; null
  // again once a phone reports itself (services/pushResults.js).
  pushDroppedAt: { type: Date, default: null },
  // A customer who signed up from a blocked phone or with a blocked number
  // (services/accountBans.js): the account waits as 'pending' until the team
  // approves it. Which blocks matched, and the frozen accounts they came from.
  reviewHold: {
    type: new mongoose.Schema({
      at: { type: Date, required: true },
      device: { type: Boolean, default: false },
      phone: { type: Boolean, default: false },
      sourceUserIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    }, { _id: false }),
    default: null,
  },
  serviceTypes: [{ type: String, enum: ['product', 'people', 'goods'] }],
  licenseType: { type: String, default: '' },
  // The last day a driver's licence is good, "2027-01-31" ('' until the team
  // writes it: services/driverLicence.js), the last notice sent about it, and
  // whether the team's bell still shows that notice.
  licenseExpiresOn: { type: String, default: '', match: /^(\d{4}-\d{2}-\d{2})?$/ },
  licenseNoticeStage: { type: String, enum: ['', 'month', 'week', 'day', 'expired'], default: '' },
  licenseNoticeOpen: { type: Boolean, default: false },
  // The driver's vehicle plate, entered by the team in the dashboard; the
  // customer sees it with the driver's photo (services/driverIdentity.js).
  vehiclePlate: { type: String, default: '', trim: true, maxlength: 20 },
  // The driver's vehicle, set by the team in the dashboard (the owner,
  // 2026-12-21); '' until set. It decides which people orders reach the
  // driver (services/vehicleMatch.js).
  vehicleType: {
    type: String,
    enum: ['', 'ebike', 'motorcycle', 'private_car', 'public_car', 'delivery'],
    default: '',
  },
  isAvailable: { type: Boolean, default: true },
  // A driver's working hours (مواعيد دوامي), the shape of a store's
  // (services/storeHours.js). With auto on, services/workHours.js turns
  // isAvailable on when a range starts and off when it ends; the driver's
  // own switch still works in between. lastAuto: what the hours last said
  // (null: not applied yet), so each start or end acts once.
  workHours: {
    hours: { type: mongoose.Schema.Types.Mixed, default: null },
    auto: { type: Boolean, default: false },
    lastAuto: { type: Boolean, default: null },
  },
  // When the driver last used the app (services/driverPresence.js): with
  // isAvailable, a driver counts as available only if seen in 24 hours.
  lastSeenAt: { type: Date, default: null },
  // When the driver was warned that the 24 hours are running out; cleared
  // when they are seen again, so each absence warns once.
  seenReminderAt: { type: Date, default: null },
  commissionPaid: { type: Boolean, default: false },
  commissionPaidAt: { type: Date, default: null },
  commissionResetAt: { type: Date, default: null },
  commissionAdjustment: { type: Number, default: 0 },
  // Goes up each time one of his orders is let off its commission or put
  // back (services/commissionExemptions.js), or its end is taken back
  // (services/orderUndo.js), so a payment decided on the dues before that is
  // not written.
  commissionExemptions: { type: Number, default: undefined },
  // His own per-order commission instead of the common one, in shekels before
  // the VAT; absent: the common one (services/ownCommission.js).
  ownCommission: {
    type: new mongoose.Schema({
      value: { type: Number, required: true, min: 0 },
      setAt: { type: Date, default: null },
      by: { type: mongoose.Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
    }, { _id: false }),
    default: undefined,
  },
  // Left out of the order insurance by the owner: a customer, or a store's
  // account; absent: insured like everyone (services/insurance.js).
  insuranceExempt: {
    type: new mongoose.Schema({
      at: { type: Date, required: true },
      by: { type: mongoose.Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
    }, { _id: false }),
    default: undefined,
  },
  // The order insurance (services/insurance.js): what the driver collected
  // for the platform (+) less what customers' debts paid back to him (-).
  // Owed with the commission and paid with it; a reset waives the
  // commission only, and a payment keeps a credit (below zero) for later.
  insuranceDue: { type: Number, default: 0 },
  // A customer's insurance credit refunded by the team: written with the
  // refund, so two refunds at once cannot both pay (2026-12-18 audit).
  insuranceRefundedAt: { type: Date, default: null },
  // The commission plan (services/commissionSettings.js): per order (with
  // VAT) or a monthly subscription. Picked at sign-up; changed from the
  // account only when nothing is owed. Leaving the subscription waits for
  // the end of the paid cycle (pendingCommissionPlan).
  commissionPlan: { type: String, enum: ['per_order', 'subscription'], default: 'per_order' },
  pendingCommissionPlan: { type: String, enum: ['per_order', 'subscription', null], default: null },
  commissionPlanChangedAt: { type: Date, default: null },
  // Periodic commission collection, set per driver from the dashboard
  // (services/commissionBilling.js). In the last days of a cycle with
  // commission due the driver is told to pay; at its end the service is frozen
  // (no availability, offers or new orders) until the payment is confirmed
  // with a code generated for this driver.
  commissionBilling: {
    enabled: { type: Boolean, default: false },
    cycleDays: { type: Number, default: 30, min: 1, max: 365 },
    cycleStartedAt: { type: Date, default: null },
    cycleEndsAt: { type: Date, default: null },
    // The cycle end at which what is owed waits for the next one: nothing
    // was due when its warning started (services/billingMonth.js).
    clearedEndsAt: { type: Date, default: null },
    graceEndsAt: { type: Date, default: null },
    frozenAt: { type: Date, default: null },
    lastReminderAt: { type: Date, default: null },
    // The freeze put off for this account (services/freezePostponement.js).
    ...POSTPONEMENT_FIELDS,
    // Whether the driver was available when frozen (restored on unfreeze).
    availableAtFreeze: { type: Boolean, default: false },
    // Wrong payment codes in a row; the code box locks after too many.
    codeFailures: { type: Number, default: 0 },
    codeLockedUntil: { type: Date, default: null },
    // The team opened the lock early (services/paymentCodeHours.js).
    codeUnlockedAt: { type: Date, default: undefined },
    codeUnlockedByName: { type: String, default: undefined },
    // The general per-order amount changed during the driver's month: the
    // old one until that month ends (the owner, 2026-12-18).
    lockedRateType: { type: String, default: null },
    lockedRateValue: { type: Number, default: null },
    lockedRateUntil: { type: Date, default: null },
  },
  blockedUntil: { type: Date, default: null },
  // Store orders this customer left at the door (services/customerRefusals.js):
  // the first is a warning, the second freezes the account.
  storeRefusals: {
    type: [{
      _id: false,
      at: { type: Date, required: true },
      orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
      storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', default: null },
      reason: { type: String, default: '' },
    }],
    default: [],
  },
  // «ابدأ العدّ من صفر»: only the refusals after it count; the older ones
  // stay in the list. Null: all of them count.
  storeRefusalsCountFrom: { type: Date, default: null },
  // The same for a driver's «لا أستطيع التوصيل» (services/deliveryReturns.js).
  cannotDeliverCountFrom: { type: Date, default: null },
  offerCooldownUntil: { type: Date, default: null },
  offerSequence: { type: Number, default: 0 },
  deleted: { type: Boolean, default: false },
  privacyPolicy: { type: Boolean, default: false },
  // Email ownership (password recovery, email change). Not the blue badge.
  verified: { type: Boolean, default: false },
  emailVerifiedAt: { type: Date, default: null },
  // How the confirmation link reached the account: 'email', or 'message'
  // (SMS or WhatsApp from the team, services/emailVerification.js). A
  // message proves the phone, not the inbox. Null for earlier confirmations.
  emailVerifiedVia: { type: String, enum: ['email', 'message', null], default: null },
  // Signed up after email confirmation began (services/emailVerification.js):
  // until `verified`, the account may only browse. Older accounts and
  // accounts made in the dashboard keep false and are never asked.
  emailVerificationRequired: { type: Boolean, default: false },
  // The blue "verified account" badge, granted and removed by an admin and
  // shown next to the user's name in the app and the dashboard.
  accountVerified: { type: Boolean, default: false },
  accountVerifiedAt: { type: Date, default: null },
  // A driver who agreed to receive orders while in another governorate
  // (sharing GPS every 10 minutes while the app runs, which uses battery).
  crossGovernorateOptIn: { type: Boolean, default: false },
  crossGovernorateConsentAt: { type: Date, default: null },
  // The team forbids it for him: his switch stays off (services/outsideRule.js).
  outsideBan: { type: outsideBanSchema, default: undefined },
  // The app's tour of its buttons (the owner, 2026-12-17): when this account
  // finished or skipped it. Kept on the account so a new phone does not show
  // it again; «دليل الاستخدام» in the account menu replays it at any time.
  appTourSeenAt: { type: Date, default: null },
  // A driver whose app has the box for the customer's delivery code, since
  // when; and when an older one was told to update (services/codeRequired.js).
  codeAppAt: { type: Date, default: null },
  codeUpdateNoticeAt: { type: Date, default: null },
  // Where the driver's last GPS fix is (canonical governorate key) and when.
  currentGovernorate: { type: String, default: '' },
  currentGovernorateAt: { type: Date, default: null },
  frequentItems: [{ type: String }],
  // The customer's favourite stores (the owner, 2026-12-18): newest first,
  // at most MAX_FAVORITE_STORES (routes/stores.js).
  favoriteStores: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Store' }],
  // One of a «حساب عرض» kit's three accounts (models/DemoKit.js): it sees
  // and reaches only its kit's accounts, and real accounts never see it.
  demoKitId: { type: mongoose.Schema.Types.ObjectId, ref: 'DemoKit', default: null, index: true },
  lastLatitude: { type: Number },
  lastLongitude: { type: Number },
  lastLocationUpdate: { type: Date },
  lastLocationMocked: { type: Boolean, default: false },
  // Made-up places his phone sent, all refused: how many times, the first and
  // the last, never where; and the day the team was told (services/fakePlace.js).
  fakePlace: {
    count: { type: Number, default: undefined },
    first: { type: Date, default: undefined },
    last: { type: Date, default: undefined },
    alertDay: { type: String, default: undefined },
  },
  // The free month of a driver (services/freeMonth.js): no commission or
  // subscription before it. Null: none (accounts from before 2026-12-19).
  freeUntil: { type: Date, default: null },
  freeSoonNoticeAt: { type: Date, default: null },
  freeEndedNoticeAt: { type: Date, default: null },
  // Moves when the account is given to a rep, so that never crosses a change
  // of its governorate (services/repLinks.js addAccount).
  repGivenCount: { type: Number, select: false },
  createdAt: { type: Date, default: Date.now },
  // Set when an admin deletes the account. The email and publicId are then
  // released for reuse (see services/accountRelease.js) and kept here.
  deletedAt: { type: Date, default: null },
  deletedEmail: { type: String, default: '' },
  deletedPublicId: { type: String, default: '' },
  // Admin panel fields
  name: { type: String },
  governorate: { type: String },
  messages: [messageSchema]
});

// «المجمّدين والمحظورين» (services/stoppedAccounts.js) reads only the accounts
// that are stopped, however many there are in all. In the alphabet, 'blocked'
// and 'inactive' lie between 'active' and 'pending'.
userSchema.index({ status: 1 }, { partialFilterExpression: { status: { $gt: 'active' } } });
userSchema.index({ 'commissionBilling.frozenAt': 1 }, { partialFilterExpression: { 'commissionBilling.frozenAt': { $gt: new Date(0) } } });
userSchema.index({ 'partialStops.chat.at': 1 }, { partialFilterExpression: { 'partialStops.chat.at': { $exists: true } } });
userSchema.index({ 'papersDue.day': 1 }, { partialFilterExpression: { 'papersDue.day': { $gt: '' } } });
userSchema.index({ 'papersDue.frozenAt': 1 }, { partialFilterExpression: { 'papersDue.frozenAt': { $gt: new Date(0) } } });
userSchema.index({ papersNewAt: 1 }, { partialFilterExpression: { papersNewAt: { $gt: new Date(0) } } });
userSchema.index({ 'papersSent.sentAt': 1 }, { partialFilterExpression: { 'papersSent.status': 'waiting' } });
userSchema.index({ 'fakePlace.last': -1 }, { partialFilterExpression: { 'fakePlace.last': { $exists: true } } });
userSchema.index({ 'outsideBan.at': 1 }, { partialFilterExpression: { 'outsideBan.at': { $exists: true } } });
userSchema.index({ 'partialStops.rating.at': 1 }, { partialFilterExpression: { 'partialStops.rating.at': { $exists: true } } });
// The accounts frozen for some days (services/timedFreeze.js) and the drivers
// whose licence day is written (services/driverLicence.js): few of them each.
// A query must ask for the same $gt, or MongoDB leaves the index aside.
userSchema.index({ frozenUntil: 1 }, { partialFilterExpression: { frozenUntil: { $gt: new Date(0) } } });
userSchema.index({ licenseExpiresOn: 1 }, { partialFilterExpression: { licenseExpiresOn: { $gt: '' } } });
// Who signed up in a period (services/platformReport.js).
userSchema.index({ role: 1, createdAt: 1 });
// The free month notices (services/freeMonth.js).
userSchema.index({ freeUntil: 1 }, { partialFilterExpression: { freeUntil: { $type: 'date' } } });
// One account per Google account (only accounts that have one).
userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } },
);
// And per Apple account.
userSchema.index(
  { appleId: 1 },
  { unique: true, partialFilterExpression: { appleId: { $type: 'string' } } },
);

module.exports = mongoose.model('User', userSchema);
