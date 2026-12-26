const mongoose = require('mongoose');

// What the owner writes by hand on «حساب المصاري» (2026-12-24): an expense,
// a withdrawal or money added (services/moneyEntries.js KINDS). Only his page
// counts it: no account, wallet or invoice changes. An edit keeps what it was
// before; a cancelled one stays, marked, and is not counted.
const written = {
  amount: { type: Number, required: true },
  // One of the ready purposes of its kind, or '' with a text of its own.
  purpose: { type: String, default: '' },
  purposeText: { type: String, default: '' },
  // The calendar day in Palestine it counts on: "2026-12-24".
  day: { type: String, required: true },
  payVia: { type: String, enum: ['', 'cash', 'transfer', 'wallet'], default: '' },
  note: { type: String, default: '' },
};

const moneyEntrySchema = new mongoose.Schema({
  kind: { type: String, required: true },
  ...written,
  at: { type: Date, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  adminName: { type: String, default: '' },
  // Written by itself for its month ("2027-01") of a rule of «مصاريف كل شهر»
  // (services/moneyRules.js), once: see the index.
  ruleId: { type: mongoose.Schema.Types.ObjectId, default: null },
  ruleMonth: { type: String, default: null },
  // Written with a payment to a rep (services/repPayments.js), and changed or
  // cancelled only with it.
  repPaymentId: { type: mongoose.Schema.Types.ObjectId, default: null },
  // The page's number for one press: sent twice, saved once.
  requestId: { type: String, default: null },
  // Changes with every edit: two screens never write over each other.
  version: { type: Number, default: 1 },
  history: {
    type: [new mongoose.Schema({
      at: { type: Date, required: true },
      adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
      adminName: { type: String, default: '' },
      before: { type: new mongoose.Schema(written, { _id: false }), required: true },
    }, { _id: false })],
    default: [],
  },
  cancelledAt: { type: Date, default: null },
  cancelledByName: { type: String, default: '' },
}, { versionKey: false });

moneyEntrySchema.index({ day: 1 });
moneyEntrySchema.index(
  { ruleId: 1, ruleMonth: 1 },
  { unique: true, partialFilterExpression: { ruleId: { $type: 'objectId' } } },
);
moneyEntrySchema.index(
  { repPaymentId: 1 },
  { unique: true, partialFilterExpression: { repPaymentId: { $type: 'objectId' } } },
);
moneyEntrySchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);

module.exports = mongoose.model('MoneyEntry', moneyEntrySchema);
