const mongoose = require('mongoose');
const POSTPONEMENT_FIELDS = require('./postponementFields');
const { reviewedImageSchema } = require('./StoreItem');

// An approved store. Its account (email, password, owner's name, status)
// is the User with role 'store' in userId; this holds what the store shows.
const storeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  name: { type: String, required: true, maxlength: 60 },
  sectionId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreSection', required: true },
  // A store has no picture (the owner, 2026-12-08): kept only so the logo
  // of a store approved before is deleted with it. Never sent out.
  logoUrl: { type: String, default: '' },
  // The official store's logo and cover (owner 2026-12-15): customers see
  // each only once the team approved it (models/StoreItem.js).
  logo: { type: reviewedImageSchema, default: () => ({}) },
  cover: { type: reviewedImageSchema, default: () => ({}) },
  // How many of its items customers see (available or «نفد»): above 0 it
  // is an official store and customers order from its list
  // (services/storeCatalog.js keeps it).
  catalogCount: { type: Number, default: 0 },
  description: { type: String, default: '', maxlength: 300 },
  phone: { type: String, required: true },
  governorate: { type: String, required: true },
  area: { type: String, required: true },
  location: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  // Open for orders: the store's own switch. A newly approved store starts
  // closed until it opens itself.
  open: { type: Boolean, default: false },
  // Its working hours, shown to customers. Null until the store sets them;
  // else 7 days, Saturday first, each [] (closed) or one or two { from, to }
  // 'HH:MM' ranges, checked by services/storeHours.js, which documents the
  // shape.
  hours: { type: mongoose.Schema.Types.Mixed, default: null },
  // Opens and closes by its hours (the store's choice, off by default):
  // services/workHours.js opens it when a range starts and closes it when
  // it ends; its own switch still works in between. lastAuto: what the
  // hours last said (null: not applied yet), so each start or end acts once.
  autoOpen: {
    enabled: { type: Boolean, default: false },
    lastAuto: { type: Boolean, default: null },
  },
  // Its customers' ratings (StoreRating), kept here for the lists:
  // the average is ratingSum / ratingCount (services/storeRatings.js).
  ratingSum: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },
  // Goes up with every recount (services/ratingVisibility.js).
  ratingChanges: { type: Number, default: 0 },
  // What the store pays the platform and its collection
  // (services/storeBilling.js): the plan chosen in the dashboard, then the
  // cycle, the grace after a notice and the freeze, as for drivers.
  billing: {
    plan: { type: String, enum: ['none', 'subscription', 'commission'], default: 'none' },
    subscriptionAmount: { type: Number, default: 0 },
    commissionType: { type: String, enum: ['percent', 'fixed'], default: 'percent' },
    commissionValue: { type: Number, default: 0 },
    // A per-order amount of the store's own, set by the team (true), or the
    // general one in Settings, which it follows from its next month
    // (false). Unset: a store from before 2026-12-18, sorted when the
    // general amount first changes (storeBilling.sortStoresBeforeRateChange).
    ownRate: { type: Boolean },
    // As a driver's (models/User.js): the general per-order amount from
    // before it changed, until this month ends, for «بوصّلها أنا».
    lockedRateType: { type: String, default: null },
    lockedRateValue: { type: Number, default: null },
    lockedRateUntil: { type: Date, default: null },
    enabled: { type: Boolean, default: false },
    cycleDays: { type: Number, default: 30 },
    cycleStartedAt: { type: Date, default: null },
    cycleEndsAt: { type: Date, default: null },
    // As a driver's (models/User.js): what is owed at this end waits for
    // the next one.
    clearedEndsAt: { type: Date, default: null },
    graceEndsAt: { type: Date, default: null },
    // A payment being recorded (2026-12-18 audit): a second one at the same
    // moment (a double click) is refused instead of counted twice.
    paymentInFlightUntil: { type: Date, default: null },
    frozenAt: { type: Date, default: null },
    // Whether it was open when frozen: it opens again once it pays.
    openAtFreeze: { type: Boolean, default: null },
    lastReminderAt: { type: Date, default: null },
    // The freeze put off for this store (services/freezePostponement.js).
    ...POSTPONEMENT_FIELDS,
    codeFailures: { type: Number, default: 0 },
    codeLockedUntil: { type: Date, default: null },
    // The team opened the lock early (services/paymentCodeHours.js).
    codeUnlockedAt: { type: Date, default: undefined },
    codeUnlockedByName: { type: String, default: undefined },
    // Leaving the subscription for the per-order plan waits for the end of
    // the paid cycle (services/storeBilling.js).
    pendingPlan: { type: String, enum: ['commission', null], default: null },
  },
  // On top of the customers' lists until this moment (services/storePin.js).
  pin: {
    until: { type: Date, default: null },
    at: { type: Date, default: null },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    byName: { type: String, default: '' },
  },
  // May not order a driver for itself, since `at` (services/storeDirectOrders.js).
  directOrdersBlock: {
    at: { type: Date, default: null },
    reason: { type: String, default: '', maxlength: 300 },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    byName: { type: String, default: '' },
  },
  approvedAt: { type: Date, default: Date.now },
  // The free month (services/freeMonth.js): no commission or subscription
  // before it. Null: none (stores from before 2026-12-19).
  freeUntil: { type: Date, default: null },
  freeSoonNoticeAt: { type: Date, default: null },
  freeEndedNoticeAt: { type: Date, default: null },
  // Moves when the store is given to a rep, so that never crosses a change
  // of its governorate (services/repLinks.js addAccount).
  repGivenCount: { type: Number, select: false },
  // Which store app this store runs (services/storePickup.js, noteStoreApp):
  // when an app that knows «استلام من المحل» last asked for its orders, and
  // every phone seen running an app that does not: its keyed hash (as in
  // services/deviceIdentity.js; '' for a build that sent no id) and when it
  // was last seen. At most 10, the latest.
  pickupApp: {
    capableAt: { type: Date, default: null },
    legacyDevices: {
      type: [{
        _id: false,
        device: { type: String, default: '' },
        at: { type: Date, required: true },
      }],
      default: [],
    },
  },
  // The same for an app that knows «بوصّلها أنا» (the owner, 2026-12-25).
  ownDeliveryApp: {
    capableAt: { type: Date, default: null },
    legacyDevices: {
      type: [{
        _id: false,
        device: { type: String, default: '' },
        at: { type: Date, required: true },
      }],
      default: [],
    },
  },
  createdAt: { type: Date, default: Date.now },
});

storeSchema.index({ sectionId: 1, governorate: 1 });
// The billing sweep.
storeSchema.index({ 'billing.enabled': 1, 'billing.cycleEndsAt': 1 });
storeSchema.index({ 'billing.frozenAt': 1 });
// The free month notices.
storeSchema.index({ freeUntil: 1 }, { partialFilterExpression: { freeUntil: { $type: 'date' } } });

module.exports = mongoose.model('Store', storeSchema);
