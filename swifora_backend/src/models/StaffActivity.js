const mongoose = require('mongoose');

// What every dashboard account did: one line per action, readable by the
// owner only (routes/adminStaff.js). Written by services/staffActivity.js.
const changeSchema = new mongoose.Schema(
  {
    field: { type: String, default: '' },
    label: { type: String, default: '' },
    from: { type: String, default: '' },
    to: { type: String, default: '' },
  },
  { _id: false },
);

const detailSchema = new mongoose.Schema(
  {
    key: { type: String, default: '' },
    label: { type: String, default: '' },
    value: { type: String, default: '' },
  },
  { _id: false },
);

const staffActivitySchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    actorName: { type: String, default: '' },
    actorEmail: { type: String, default: '' },
    actorIsOwner: { type: Boolean, default: false },
    // Readable action ("تجميد أو تفعيل سائق") and the permission it used.
    action: { type: String, default: '' },
    permission: { type: String, default: '' },
    method: { type: String, default: '' },
    path: { type: String, default: '' },
    target: {
      kind: { type: String, default: '' },
      id: { type: String, default: '' },
      label: { type: String, default: '' },
    },
    // Fields of the record before and after the action.
    changes: { type: [changeSchema], default: [] },
    // What was sent with the action (no passwords or codes).
    details: { type: [detailSchema], default: [] },
    statusCode: { type: Number, default: null },
    success: { type: Boolean, default: true },
    // Refused because the account lacks the permission.
    denied: { type: Boolean, default: false },
    // Opening a page or a record: shown in the log, no alert to the owner.
    view: { type: Boolean, default: false },
    message: { type: String, default: '' },
    // The same opening (or refused attempt) again within a few minutes is
    // counted on this line instead of a new one (the owner, 2026-12-21: no
    // action may be lost): how many more times, and when the last one was.
    repeatKey: { type: String, default: '' },
    repeats: { type: Number, default: 0 },
    lastAt: { type: Date, default: null },
    ip: { type: String, default: '' },
    userAgent: { type: String, default: '' },
  },
  { versionKey: false },
);

// Kept for 60 days, then deleted (owner, 2026-12-12; it was two years). An
// existing database gets the new time at start-up (services/staffActivity.js
// applyStaffActivityRetention).
staffActivitySchema.index({ at: -1 }, { expireAfterSeconds: 60 * 24 * 60 * 60 });
staffActivitySchema.index({ actorId: 1, at: -1 });
// Finding the line a repeat is counted on.
staffActivitySchema.index({ actorId: 1, repeatKey: 1, at: -1 });
// Everything done on one record ("سجل الحركات على هذا الحساب").
staffActivitySchema.index({ 'target.id': 1, at: -1 });

module.exports = mongoose.model('StaffActivity', staffActivitySchema);
