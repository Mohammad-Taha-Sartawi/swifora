const mongoose = require('mongoose');
const POSTPONEMENT_FIELDS = require('./postponementFields');

// The driver's collection cycle (User.commissionBilling) before the
// operation: a payment or reset starts a new cycle and lifts a freeze, so
// undo puts the old cycle (and freeze) back.
const billingSnapshotSchema = new mongoose.Schema({
  cycleStartedAt: { type: Date, default: null },
  cycleEndsAt: { type: Date, default: null },
  clearedEndsAt: { type: Date, default: null },
  // The per-order amount kept for that month (services/billingMonth.js).
  lockedRateType: { type: String, default: null },
  lockedRateValue: { type: Number, default: null },
  lockedRateUntil: { type: Date, default: null },
  graceEndsAt: { type: Date, default: null },
  frozenAt: { type: Date, default: null },
  lastReminderAt: { type: Date, default: null },
  availableAtFreeze: { type: Boolean, default: false },
  // The freeze was put off then (services/freezePostponement.js).
  ...POSTPONEMENT_FIELDS,
}, { _id: false });

// The commission state the operation left the driver in. Undo is refused
// once it changed (a manual change of the amount due, for example), so a
// later change is never silently overwritten. Missing on older operations.
const commissionStateSchema = new mongoose.Schema({
  commissionPaid: { type: Boolean, default: false },
  commissionPaidAt: { type: Date, default: null },
  commissionResetAt: { type: Date, default: null },
  commissionAdjustment: { type: Number, default: 0 },
  insuranceDue: { type: Number, default: 0 },
}, { _id: false });

// A commission operation done from the dashboard ("paid" or "reset"), kept
// so it can be undone: it remembers the driver's commission state before
// the operation and, for a reset, which orders had their commission
// returned to the driver.
const commissionActionSchema = new mongoose.Schema({
  driverId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  type: { type: String, enum: ['payment', 'reset'], required: true },
  // Shared by every driver of one "reset all".
  batchId: { type: String, default: null },
  at: { type: Date, required: true },
  amount: { type: Number, default: 0 },
  previous: {
    commissionPaid: { type: Boolean, default: false },
    commissionPaidAt: { type: Date, default: null },
    commissionResetAt: { type: Date, default: null },
    commissionAdjustment: { type: Number, default: 0 },
    insuranceDue: { type: Number, default: 0 },
    billing: { type: billingSnapshotSchema, default: null },
  },
  after: { type: commissionStateSchema, default: null },
  // Reset: the commission moved back to the driver, per order.
  orders: [{
    _id: false,
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    amount: { type: Number, default: 0 },
  }],
  // Payment: the payment record it created (removed when undone).
  paymentId: { type: mongoose.Schema.Types.ObjectId, default: null },
  // How it was paid and the note with it, for the undo button.
  payVia: { type: String, enum: ['', 'cash', 'transfer', 'wallet'], default: '' },
  note: { type: String, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  undoneAt: { type: Date, default: null },
  undoneBy: { type: mongoose.Schema.Types.ObjectId, default: null },
});

commissionActionSchema.index({ driverId: 1, at: -1 });
commissionActionSchema.index({ batchId: 1 });

module.exports = mongoose.model('CommissionAction', commissionActionSchema);
