const mongoose = require('mongoose');

// Dashboard administrators, kept in their own collection ("admins"),
// separate from customers and drivers in "users". User searches, deletes
// and bulk operations on "users" can therefore never reach an admin.
//
// `role`, `status` and `deleted` mirror the old User fields so the session
// checks (services/adminAccounts.js) stay the same.
const adminSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ['admin'], default: 'admin', immutable: true },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    deleted: { type: Boolean, default: false },
    sessionVersion: { type: Number, default: 0, min: 0 },
    adminTotpSecret: { type: String, default: '', select: false },
    adminTotpEnabled: { type: Boolean, default: false },
    adminTotpRecoveryCodeHashes: {
      type: [String],
      default: [],
      select: false,
    },
    adminTotpEnabledAt: { type: Date, default: null },
    // The governorates he works on; none is all of them
    // (services/staffPlaces.js).
    governorates: { type: [String], default: [] },
    // Last accepted authenticator time step: each code works only once.
    adminTotpLastStep: { type: Number, default: null, select: false },
    lastLoginAt: { type: Date, default: null },
    // Last time a dashboard of this account was open (services/adminPresence.js).
    lastSeenAt: { type: Date, default: null },
    // The owner: staff activity after this time counts as new (the badge
    // on "سجل الحركات"). Set when the owner opens the log.
    staffActivitySeenAt: { type: Date, default: null },
    // Browsers this account signed in from (a hash of a random cookie):
    // a sign-in from any other one alerts the owner.
    knownDevices: {
      type: [{
        _id: false,
        hash: { type: String, required: true },
        firstSeenAt: { type: Date, default: null },
        lastSeenAt: { type: Date, default: null },
      }],
      default: [],
      select: false,
    },
    // Where the account is signed in now, one line for each session
    // (services/adminDevices.js), and the time everything before it was
    // signed out at once.
    signedIn: {
      type: [{
        _id: false,
        id: { type: String, required: true },
        device: { type: String, default: '' },
        browser: { type: String, default: '' },
        since: { type: Date, required: true },
        lastUseAt: { type: Date, required: true },
        remembered: { type: Boolean, default: false },
        version: { type: Number, default: 0 },
      }],
      default: [],
      select: false,
    },
    signedOutBefore: { type: Date, default: null },
    // How this admin reads times in the dashboard: 12-hour with AM/PM, or
    // 24-hour. Always in Palestine time.
    timeFormat: { type: String, enum: ['12h', '24h'], default: '12h' },
    // The owner can do everything, and is the only one who manages staff
    // accounts and reads their activity log. Every other account can do
    // what [permissions] lists (services/adminPermissions.js).
    isOwner: { type: Boolean, default: false },
    permissions: { type: [String], default: [] },
    // Which split of the permissions the ticks were written under; none:
    // before the first one (services/permissionVersions.js).
    permissionsVersion: { type: Number },
    // A staff account starts with a temporary password it must replace.
    mustChangePassword: { type: Boolean, default: false },
    // When the owner gave the current temporary password. It signs in for
    // TEMPORARY_PASSWORD_TTL_MS only (routes/adminAuth.js); null once the
    // member chose their own (and for accounts from before this field).
    temporaryPasswordSetAt: { type: Date, default: null },
    // «نسيت كلمة المرور؟» for the owner (services/adminPasswordReset.js): a
    // hash of the emailed link, when it stops working, and when the last
    // one was sent.
    passwordResetTokenHash: { type: String, default: null, select: false },
    passwordResetExpiresAt: { type: Date, default: null },
    passwordResetRequestedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    // When a staff account may use the dashboard, and its last day
    // ("2026-12-31", in Palestine); null and '': always
    // (services/staffWorkTime.js; the shape of services/storeHours.js).
    workHours: { type: mongoose.Schema.Types.Mixed, default: null },
    lastWorkDay: { type: String, default: '' },
    // The kinds of alerts the owner turned off for the account, and the hours
    // in which nothing rings { from, to, critical }: services/alertRecipients.js.
    alertsOff: { type: [String], default: [] },
    quietHours: { type: mongoose.Schema.Types.Mixed, default: null },
    // The actions the owner lets this staff member do without asking him each
    // time (services/approvalRules.js).
    approvalExempt: { type: [String], default: [] },
    // Frozen by the owner (status "inactive"): sign-in is refused with a
    // message saying so.
    frozenAt: { type: Date, default: null },
    frozenBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    // Deleted staff stay as records (their name stays in the activity log);
    // the email is freed for a new account and kept here.
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    originalEmail: { type: String, default: '' },
  },
  {
    collection: 'admins',
    timestamps: true,
  },
);

module.exports = mongoose.model('Admin', adminSchema);
