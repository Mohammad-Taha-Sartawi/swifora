const mongoose = require('mongoose');

// An invoice issued for a rep (services/repInvoices.js): a copy of the
// figures as they were, which nothing changes later. Only the name of a
// driver who was deleted for good is taken out of it (services/deletedAccounts.js).
const repInvoiceSchema = new mongoose.Schema({
  repId: { type: mongoose.Schema.Types.ObjectId, ref: 'FieldRep', required: true },
  number: { type: Number, required: true },
  fromDay: { type: String, required: true },
  toDay: { type: String, required: true },
  // "2026-11" when it is of one calendar month, or ''.
  month: { type: String, default: '' },
  issuedAt: { type: Date, required: true },
  adminName: { type: String, default: '' },
  rep: {
    name: { type: String, required: true },
    governorate: { type: String, required: true },
    driverPercent: { type: Number, required: true },
    storePercent: { type: Number, required: true },
  },
  rows: {
    type: [new mongoose.Schema({
      accountId: { type: mongoose.Schema.Types.ObjectId, required: true },
      side: { type: String, required: true },
      name: { type: String, default: '' },
      publicId: { type: String, default: '' },
      signedUpDay: { type: String, default: '' },
      received: { type: Number, required: true },
      share: { type: Number, required: true },
      // More than one when his percentage changed.
      percents: { type: [new mongoose.Schema({ percent: Number, received: Number, share: Number }, { _id: false })], default: [] },
      state: { type: String, required: true },
      leftTo: { type: String, default: '' },
      leftDay: { type: String, default: '' },
      leftWhy: { type: String, default: '' },
    }, { _id: false })],
    default: [],
  },
  totals: {
    received: { type: Number, required: true },
    earned: { type: Number, required: true },
    before: { type: Number, required: true },
    taken: { type: Number, required: true },
    left: { type: Number, required: true },
  },
  requestId: { type: String, default: null },
}, { versionKey: false });

repInvoiceSchema.index({ number: 1 }, { unique: true });
repInvoiceSchema.index({ repId: 1, issuedAt: -1 });
repInvoiceSchema.index({ 'rows.accountId': 1 });
repInvoiceSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);

module.exports = mongoose.model('RepInvoice', repInvoiceSchema);
