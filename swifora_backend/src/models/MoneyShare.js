const mongoose = require('mongoose');

// How the platform's net is shared between the owner and his partner
// (services/moneyShare.js). One document: 'platform'.
const moneyShareSchema = new mongoose.Schema({
  _id: { type: String },
  // Changes with every save, so two screens never write over each other.
  version: { type: Number, default: 0 },
  ownerName: { type: String, default: '' },
  partnerName: { type: String, default: '' },
  // Every change of the owner's percent, in the order written: each counts
  // from its day on, and the days before it keep what they had.
  changes: {
    type: [new mongoose.Schema({
      fromDay: { type: String, required: true },
      percent: { type: Number, required: true },
      at: { type: Date, required: true },
      adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
    }, { _id: false })],
    default: [],
  },
}, { versionKey: false });

module.exports = mongoose.model('MoneyShare', moneyShareSchema);
