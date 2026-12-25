const mongoose = require('mongoose');

// A staff member's request to the owner.
//
// Sensitive actions (owner, 2026-12-12): resetting a driver's commission,
// undoing a payment or a reset, changing what a driver or a store owes by
// hand, or recording a driver's payment without a code. Only the owner does
// these directly; an approval lets the staff member do that exact action once.
//
// Any other permission the account lacks (owner, 2026-12-14):
//   action -> a change the staff member tried (the exact request is kept in
//             `call`); the owner's approval runs it right away, as the staff
//             member asked it (services/staffRequestRunner.js).
//   view   -> opening a page or a list; the owner's approval lets the staff
//             member see it until approvedUntil (reading only).
//
// pending   -> the owner sees it under «طلبات الموظفين» (approve / reject)
// approved  -> sensitive: may do that exact action once, until approvedUntil;
//              view: may see it until approvedUntil
// using     -> the action is running now (claimed, not yet done)
// used      -> done with this approval
// failed    -> approved, but running it did not work (result.message says why)
// rejected  -> refused by the owner (with the owner's note, if any)
// cancelled -> withdrawn by the staff member before a decision
const staffRequestSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
  adminName: { type: String, default: '' },
  adminEmail: { type: String, default: '' },
  kind: {
    type: String,
    enum: [
      'commissionReset', 'commissionPay', 'commissionUndo', 'driverDueAdjust', 'storeAdjust',
      // Money the owner approves too (2026-12-18 audit).
      'insuranceCompensate', 'insuranceRefund', 'storePay', 'storeCode', 'driverCode',
      // The free month waives the platform's money (2026-12-19).
      'driverFreeMonth', 'storeFreeMonth', 'driversFreeMonthAll', 'storesFreeMonthAll',
      // «أجّل التجميد» on one account (2026-12-24).
      'driverPostpone', 'storePostpone',
      // An account's email opens it (2026-12-23).
      'customerEmail', 'driverEmail', 'storeEmail',
      // An order's end taken back, with its money (2026-12-24).
      'orderUndo', 'storeOrderUndo',
      // services/moneyApprovals.js (2026-12-24).
      'storePayUndo', 'commissionExempt', 'commissionExemptUndo', 'customerRefund', 'customerRefundCancel',
      'action', 'view',
    ],
    required: true,
  },
  // The permission the staff member does not have (action and view).
  permission: { type: String, default: '' },
  // Its version, as an account's ticks (services/permissionVersions.js).
  permissionsVersion: { type: Number },
  target: {
    kind: { type: String, default: '' },
    id: { type: mongoose.Schema.Types.ObjectId, default: null },
    label: { type: String, default: '' },
  },
  // What exactly, as the server counted it when the request was made:
  // { amount } for a reset or a payment, { actionId, actionType, amount }
  // for an undo, { from, to } for a driver's due or an account's email,
  // { amount, graceDays, note } for a store;
  // { action, fields: [{ label, value }] } for any other action, { page } for a view.
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  // An action: the request the staff member sent, run once the owner
  // approves (body: its JSON). The body is removed once it ran or was refused.
  call: {
    method: { type: String, default: '' },
    path: { type: String, default: '' },
    body: { type: String, default: '' },
  },
  // The staff member has the permission, but the owner wants to approve this
  // action each time (services/approvalRules.js), and what it was asked over,
  // so a stale one is not run (services/staleRequests.js).
  byRule: { type: Boolean },
  seen: { type: mongoose.Schema.Types.Mixed },
  // The governorates of what it asks for (services/routePlaces.js placesOfRequest).
  places: { type: [String], default: undefined },
  // One readable sentence of what is asked.
  summary: { type: String, default: '' },
  // Why the staff member needs it, in their words (optional for action/view).
  reason: { type: String, default: '' },
  status: {
    type: String,
    enum: ['pending', 'approved', 'using', 'used', 'failed', 'rejected', 'cancelled'],
    default: 'pending',
  },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  decidedByName: { type: String, default: '' },
  decidedAt: { type: Date, default: null },
  decisionNote: { type: String, default: '' },
  approvedUntil: { type: Date, default: null },
  usedAt: { type: Date, default: null },
  // What running an approved action answered: { ok, statusCode, message }.
  result: { type: mongoose.Schema.Types.Mixed, default: null },
}, { timestamps: true, versionKey: false });

staffRequestSchema.index({ status: 1, createdAt: -1 });
staffRequestSchema.index({ adminId: 1, kind: 1, 'target.id': 1, status: 1 });
staffRequestSchema.index({ adminId: 1, kind: 1, status: 1, approvedUntil: 1 });

module.exports = mongoose.model('StaffRequest', staffRequestSchema);
