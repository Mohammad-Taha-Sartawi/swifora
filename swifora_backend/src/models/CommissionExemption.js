const mongoose = require('mongoose');

// One delivered order the platform takes no commission on, though it was
// booked (the owner, 2026-12-24): the driver's commission on a delivery
// order, or a store's on a store order. services/commissionExemptions.js
// writes it. Undone, it stays here with who undid it.
const commissionExemptionSchema = new mongoose.Schema({
  side: { type: String, enum: ['driver', 'store'], required: true },
  // The delivery order (driver) or the store order (store).
  subject: { type: mongoose.Schema.Types.ObjectId, required: true },
  orderNumber: { type: String, default: '' },
  driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
  // What came off, with the VAT inside it.
  amount: { type: Number, required: true },
  vat: { type: Number, default: 0 },
  // It was paid already: the driver got it back as a credit.
  credited: { type: Boolean, default: false },
  // The store's credit line, and what it answers: the commission line, and
  // the one of an order the store delivered itself («بوصّلها أنا»).
  entryId: { type: mongoose.Schema.Types.ObjectId, default: null },
  ownEntryId: { type: mongoose.Schema.Types.ObjectId, default: undefined },
  creditId: { type: mongoose.Schema.Types.ObjectId, default: null },
  // When the commission was booked: the reports' period it left.
  bookedAt: { type: Date, required: true },
  at: { type: Date, required: true },
  reason: { type: String, default: '' },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  adminName: { type: String, default: '' },
  active: { type: Boolean, default: true },
  undoneAt: { type: Date, default: null },
  undoneBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  undoneByName: { type: String, default: '' },
}, { versionKey: false });

// Never twice for the same order.
commissionExemptionSchema.index(
  { side: 1, subject: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);
commissionExemptionSchema.index({ subject: 1, at: -1 });
commissionExemptionSchema.index({ driverId: 1, at: -1 });
commissionExemptionSchema.index({ storeId: 1, at: -1 });
commissionExemptionSchema.index({ bookedAt: 1 });

module.exports = mongoose.model('CommissionExemption', commissionExemptionSchema);
