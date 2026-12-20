const mongoose = require('mongoose');

// One item a store sells, in one of its sections (StoreCategory): the
// official store (owner 2026-12-15). Customers order it at this price;
// services/storeCatalog.js checks every field.
const optionSchema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 40 },
  // Added to the item's price when chosen (0 for none).
  price: { type: Number, default: 0, min: 0 },
});

// «الحجم» (choose 1), «إضافات» (up to 3)...: the customer chooses at
// least [min] and at most [max] of its options; min 0 = optional. Since
// 2026-12-17 every question is optional (min is no longer kept or used).
const optionGroupSchema = new mongoose.Schema({
  name: { type: String, required: true, maxlength: 40 },
  min: { type: Number, default: 0, min: 0 },
  max: { type: Number, default: 1, min: 1 },
  options: { type: [optionSchema], default: [] },
});

// A picture the team checks before customers see it (owner 2026-12-15):
// [url] is the one customers see, [pendingUrl] the one waiting.
const reviewedImageSchema = new mongoose.Schema({
  url: { type: String, default: '' },
  pendingUrl: { type: String, default: '' },
  pendingAt: { type: Date, default: null },
  // Why the team refused the last one (shown to the store).
  rejectReason: { type: String, default: '' },
}, { _id: false });

// «خصومات وعروض المتاجر» (the owner, 2026-12-17): a lower price for a
// number of days the store chose. Customers pay [price] until [endsAt];
// then the item is at its own price again (nothing to switch off).
const dealSchema = new mongoose.Schema({
  price: { type: Number, required: true, min: 0 },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
}, { _id: false });

const storeItemSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreCategory', required: true },
  name: { type: String, required: true, maxlength: 60 },
  description: { type: String, default: '', maxlength: 300 },
  // In shekels, agorot at most.
  price: { type: Number, required: true, min: 0 },
  // How it is sold, free text: «حبة»، «كيلو»، «علبة» (optional).
  unit: { type: String, default: '', maxlength: 20 },
  // 'weight' (the owner, 2026-12-18): [price] is for one kilo and the
  // customer orders kilos in quarters (0.25، 0.5، 1.5…), the price worked
  // out; 'piece': whole pieces, as before.
  sellBy: { type: String, enum: ['piece', 'weight'], default: 'piece' },
  // available: customers order it; sold_out («نفد»): shown faded, not
  // orderable, until the store makes it available again (it does not come
  // back by itself, owner 2026-12-15); hidden: customers do not see it.
  status: { type: String, enum: ['available', 'sold_out', 'hidden'], default: 'available' },
  optionGroups: { type: [optionGroupSchema], default: [] },
  image: { type: reviewedImageSchema, default: () => ({}) },
  // Up to 2 more pictures (the owner, 2026-12-20: «3 صور كحد أقصى»), each
  // checked by the team like [image]; [image] stays the main one (the
  // list's picture, and the one older apps know).
  moreImages: {
    type: [reviewedImageSchema],
    default: [],
    validate: { validator: (list) => list.length <= 2, message: 'ثلاث صور على الأكثر للصنف.' },
  },
  // Hidden by the team (a forbidden or wrong item): the store cannot show it.
  adminHidden: { type: Boolean, default: false },
  adminHiddenReason: { type: String, default: '' },
  sortOrder: { type: Number, default: 0 },
  deal: { type: dealSchema, default: null },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

storeItemSchema.index({ storeId: 1, categoryId: 1, sortOrder: 1 });
// The customers' «خصومات وعروض المتاجر» and the team's list.
storeItemSchema.index({ 'deal.endsAt': 1 }, { partialFilterExpression: { 'deal.endsAt': { $type: 'date' } } });
// The team's «مراجعة الصور».
storeItemSchema.index({ 'image.pendingAt': 1 }, { partialFilterExpression: { 'image.pendingAt': { $type: 'date' } } });
storeItemSchema.index({ 'moreImages.pendingAt': 1 }, { partialFilterExpression: { 'moreImages.pendingAt': { $type: 'date' } } });

module.exports = mongoose.model('StoreItem', storeItemSchema);
module.exports.reviewedImageSchema = reviewedImageSchema;
