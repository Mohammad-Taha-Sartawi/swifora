const mongoose = require('mongoose');

// An approved store. Its account (email, password, owner's name, status)
// is the User with role 'store' in userId; this holds what the store shows.
const storeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  name: { type: String, required: true, maxlength: 60 },
  sectionId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreSection', required: true },
  logoUrl: { type: String, default: '' },
  description: { type: String, default: '', maxlength: 300 },
  phone: { type: String, required: true },
  governorate: { type: String, required: true },
  area: { type: String, required: true },
  location: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  // Open for orders: the store's own switch. A newly approved store starts
  // closed until it opens itself.
  open: { type: Boolean, default: false },
  // Its customers' ratings (StoreRating), kept here for the lists:
  // the average is ratingSum / ratingCount (services/storeRatings.js).
  ratingSum: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },
  approvedAt: { type: Date, default: Date.now },
  createdAt: { type: Date, default: Date.now },
});

storeSchema.index({ sectionId: 1, governorate: 1 });

module.exports = mongoose.model('Store', storeSchema);
