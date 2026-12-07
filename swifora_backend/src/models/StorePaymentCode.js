const mongoose = require('mongoose');

// A one-time code the dashboard makes for one store to confirm a payment in
// the app (services/storeBilling.js), as drivers have. Only its hash is
// kept; the code is shown once, to the staff member who made it.
const storePaymentCodeSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  codeHash: { type: String, required: true },
  // full: settles everything owed; partial: [amount] of it, and the store
  // gets [graceDays] more for the rest when it was due or frozen.
  kind: { type: String, enum: ['full', 'partial'], default: 'full' },
  amount: { type: Number, required: true },
  graceDays: { type: Number, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
  usedAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
});

storePaymentCodeSchema.index({ storeId: 1, createdAt: -1 });

module.exports = mongoose.model('StorePaymentCode', storePaymentCodeSchema);
