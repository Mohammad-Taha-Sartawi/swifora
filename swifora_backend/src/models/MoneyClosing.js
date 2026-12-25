const mongoose = require('mongoose');

// A month of «حساب المصاري» as it stood when the owner closed it
// (services/moneyMonths.js). Never changed after: opening the month only
// takes it off the list of models/MoneyMonths.js. Amounts are in agorot.
const { Mixed } = mongoose.Schema.Types;

const moneyClosingSchema = new mongoose.Schema({
  month: { type: String, required: true }, // "2026-11"
  at: { type: Date, required: true },
  adminId: { type: mongoose.Schema.Types.ObjectId, default: null },
  adminName: { type: String, default: '' },
  // Its own amounts, day by day: { day, col, row, side, net, vat }.
  own: { type: [Mixed], default: [] },
  // What changed in months closed before it, counted in it: { from, cells }.
  carried: { type: [Mixed], default: [] },
  // The owner's percent in it: { fromDay, percent }.
  steps: { type: [Mixed], default: [] },
  // What was owed and in the wallets at that moment.
  stood: { type: Mixed, required: true },
  // The expenses, withdrawals and additions, as the page lists them.
  entries: { type: [Mixed], default: [] },
  openedAt: { type: Date, default: null },
  openedByName: { type: String, default: '' },
}, { versionKey: false, minimize: false });

module.exports = mongoose.model('MoneyClosing', moneyClosingSchema);
