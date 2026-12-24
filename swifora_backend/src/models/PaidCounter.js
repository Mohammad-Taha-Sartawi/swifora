const mongoose = require('mongoose');

// «ابدأ العدّ من صفر» on the commissions page (owner, 2026-12-23): from
// where «إجمالي العمولات المدفوعة» counts. Only that number starts over: no
// order, payment or invoice is touched, so undoing is dropping the last start.
const startSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  // What the number was, for the note and the undo.
  amount: { type: Number, default: 0 },
  drivers: { type: Number, default: 0 },
  // What each driver had already paid at that moment: only what is paid after
  // it counts. A driver who had paid nothing has no line.
  settled: {
    type: [new mongoose.Schema({
      driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      // His commission was paid up to here,
      until: { type: Date, required: true },
      // and his commissionAdjustment: below zero is money already received
      // (a partial payment, a credit) for orders that were still due.
      adjustment: { type: Number, default: 0 },
    }, { _id: false })],
    default: [],
  },
}, { _id: false });

const paidCounterSchema = new mongoose.Schema({
  // One document: 'drivers'.
  _id: { type: String },
  // Changes with every start and undo, so two clicks do one of them.
  version: { type: Number, default: 0 },
  starts: { type: [startSchema], default: [] },
  // Commission already paid and given back since, as the order was cancelled
  // or taken off its driver (services/commissionCredit.js).
  credits: {
    type: [new mongoose.Schema({
      driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      amount: { type: Number, required: true },
      at: { type: Date, required: true },
      // When the order's commission was booked.
      bookedAt: { type: Date, required: true },
    }, { _id: false })],
    default: [],
  },
});

module.exports = mongoose.model('PaidCounter', paidCounterSchema);
