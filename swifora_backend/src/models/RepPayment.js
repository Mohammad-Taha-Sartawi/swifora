const mongoose = require('mongoose');

// «دفعتله»: money the owner handed to a rep (services/repPayments.js). Its
// expense in «حساب المصاري» is written with it (models/MoneyEntry.js
// repPaymentId). Undone, it stays, marked, and is not counted.
const repPaymentSchema = new mongoose.Schema({
  repId: { type: mongoose.Schema.Types.ObjectId, ref: 'FieldRep', required: true },
  amount: { type: Number, required: true },
  // The calendar day in Palestine: "2026-12-24".
  day: { type: String, required: true },
  payVia: { type: String, enum: ['', 'cash', 'transfer', 'wallet'], default: '' },
  note: { type: String, default: '' },
  at: { type: Date, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  adminName: { type: String, default: '' },
  // The page's number for one press: sent twice, saved once.
  requestId: { type: String, default: null },
  undoneAt: { type: Date, default: null },
  undoneByName: { type: String, default: '' },
}, { versionKey: false });

repPaymentSchema.index({ repId: 1, day: -1 });
repPaymentSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);

module.exports = mongoose.model('RepPayment', repPaymentSchema);
