const mongoose = require('mongoose');

// Which months of «حساب المصاري» are closed, in their order, and the closing
// that holds each one's figures. One document: 'platform'. Every change goes
// through its version, so two screens never close or open over each other.
const moneyMonthsSchema = new mongoose.Schema({
  _id: { type: String },
  version: { type: Number, default: 0 },
  closed: {
    type: [new mongoose.Schema({
      month: { type: String, required: true },
      closingId: { type: mongoose.Schema.Types.ObjectId, required: true },
    }, { _id: false })],
    default: [],
  },
}, { versionKey: false });

module.exports = mongoose.model('MoneyMonths', moneyMonthsSchema);
