const mongoose = require('mongoose');

// A staff member's request to the owner for a sensitive action (owner,
// 2026-12-12): resetting a driver's commission, undoing a payment or a
// reset, changing what a driver or a store owes by hand, or recording a
// driver's payment without a code. Only the owner does these directly.
//
// pending   -> the owner sees it under «طلبات الموظفين» (approve / reject)
// approved  -> the staff member may do that exact action once, until
//              approvedUntil (services/staffRequests.js)
// using     -> the action is running now (claimed, not yet done)
// used      -> done with this approval
// rejected  -> refused by the owner (with the owner's note, if any)
// cancelled -> withdrawn by the staff member before a decision
const staffRequestSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
  adminName: { type: String, default: '' },
  adminEmail: { type: String, default: '' },
  kind: {
    type: String,
    enum: ['commissionReset', 'commissionPay', 'commissionUndo', 'driverDueAdjust', 'storeAdjust'],
    required: true,
  },
  target: {
    kind: { type: String, enum: ['driver', 'store'], required: true },
    id: { type: mongoose.Schema.Types.ObjectId, required: true },
    label: { type: String, default: '' },
  },
  // What exactly, as the server counted it when the request was made:
  // { amount } for a reset or a payment, { actionId, actionType, amount }
  // for an undo, { from, to } for a driver's due, { amount, note } for a store.
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  // One readable sentence of what is asked.
  summary: { type: String, default: '' },
  // Why the staff member needs it, in their words.
  reason: { type: String, required: true },
  status: {
    type: String,
    enum: ['pending', 'approved', 'using', 'used', 'rejected', 'cancelled'],
    default: 'pending',
  },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  decidedByName: { type: String, default: '' },
  decidedAt: { type: Date, default: null },
  decisionNote: { type: String, default: '' },
  approvedUntil: { type: Date, default: null },
  usedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

staffRequestSchema.index({ status: 1, createdAt: -1 });
staffRequestSchema.index({ adminId: 1, kind: 1, 'target.id': 1, status: 1 });

module.exports = mongoose.model('StaffRequest', staffRequestSchema);
