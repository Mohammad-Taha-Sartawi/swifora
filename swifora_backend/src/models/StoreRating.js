const mongoose = require('mongoose');
const hiddenRatingFields = require('./hiddenRatingFields');

// A customer's rating of a store for one store order
// (docs/stores/requirements.md, item 7): 1-5 stars and an optional comment,
// once the store pressed "جاهز للتسليم" (also after delivery); one per order.
// The store's average and count are kept on the Store (services/storeRatings.js).
const storeRatingSchema = new mongoose.Schema({
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', required: true, unique: true },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  storeUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  rating: { type: Number, min: 1, max: 5, required: true },
  comment: { type: String, default: '', maxlength: 500 },
  createdAt: { type: Date, default: Date.now },
  ...hiddenRatingFields,
});

storeRatingSchema.index({ storeId: 1, createdAt: -1 });

module.exports = mongoose.model('StoreRating', storeRatingSchema);
