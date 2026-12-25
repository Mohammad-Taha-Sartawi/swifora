const mongoose = require('mongoose');

// «مصاريف كل شهر» (services/moneyRules.js): an expense the owner ticked
// «بيتكرر كل شهر». Its _id is its first entry's, so one press makes one rule.
// Each month's own entry (models/MoneyEntry.js ruleId, ruleMonth) lives alone:
// a change here counts from the next one.
const written = {
  amount: { type: Number, required: true },
  purpose: { type: String, default: '' },
  purposeText: { type: String, default: '' },
  payVia: { type: String, enum: ['', 'cash', 'transfer', 'wallet'], default: '' },
  note: { type: String, default: '' },
  // 1 to 31; a shorter month has it on its last day.
  dayOfMonth: { type: Number, required: true, min: 1, max: 31 },
};

const moneyRuleSchema = new mongoose.Schema({
  ...written,
  // The first month it writes by itself: "2027-01".
  fromMonth: { type: String, required: true },
  at: { type: Date, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  adminName: { type: String, default: '' },
  version: { type: Number, default: 1 },
  history: {
    type: [new mongoose.Schema({
      at: { type: Date, required: true },
      adminName: { type: String, default: '' },
      before: { type: new mongoose.Schema(written, { _id: false }), required: true },
    }, { _id: false })],
    default: [],
  },
  stoppedAt: { type: Date, default: null },
  stoppedByName: { type: String, default: '' },
}, { versionKey: false });

module.exports = mongoose.model('MoneyRule', moneyRuleSchema);
