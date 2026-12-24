const mongoose = require('mongoose');

// «أجّل التجميد» on one account (services/freezePostponement.js): kept in a
// driver's commissionBilling, a store's billing, and the state a payment's
// undo puts back.
module.exports = {
  // Until when the freeze is put off (null: it is not).
  postponedUntil: { type: Date, default: null },
  // The deadline the account would have without it (null: not told yet).
  postponedFrom: { type: Date, default: null },
  postponedAt: { type: Date, default: null },
  postponedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  postponedByName: { type: String, default: '' },
};
