// On each kind of rating (StoreRating, Rating, CustomerRating): hidden by the
// team, when, by whom and why (services/ratingVisibility.js). A rating
// without them is shown, as every rating was before.
const mongoose = require('mongoose');

module.exports = {
  hiddenAt: { type: Date, default: null },
  hiddenBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  hiddenByName: { type: String, default: '' },
  hiddenReason: { type: String, default: '', maxlength: 200 },
};
