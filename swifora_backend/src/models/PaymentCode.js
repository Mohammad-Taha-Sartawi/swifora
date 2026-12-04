const mongoose = require('mongoose');

// An 8-digit code that confirms one driver's commission payment. Generated
// from the dashboard's "payment confirmation" page for one driver, valid for
// that driver only, once, until it expires. Only a keyed hash of the code is
// stored; the dashboard shows the code once, when it is generated.
const paymentCodeSchema = new mongoose.Schema({
  driverId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  codeHash: { type: String, required: true },
  // 'full': [amount] is the commission due when the code was generated, and
  // using the code settles the commission up to [cutoffAt] only (later
  // commission stays due). 'partial': the driver paid [amount], less than
  // was due; using the code takes it off what is due, and a frozen (or
  // notified) driver gets [graceDays] days to pay the rest before the
  // freeze comes back.
  kind: { type: String, enum: ['full', 'partial'], default: 'full' },
  amount: { type: Number, required: true, min: 0 },
  graceDays: { type: Number, default: null },
  cutoffAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  // Replaced by a newer code, or made pointless by a payment recorded from
  // the dashboard.
  cancelledAt: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  createdAt: { type: Date, default: Date.now },
  // The payment it recorded (undoable from the commissions page).
  actionId: { type: mongoose.Schema.Types.ObjectId, default: null },
  paidAmount: { type: Number, default: 0 },
});

paymentCodeSchema.index({ driverId: 1, createdAt: -1 });

module.exports = mongoose.model('PaymentCode', paymentCodeSchema);
