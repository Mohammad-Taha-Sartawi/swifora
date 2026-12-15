const mongoose = require('mongoose');

// A section inside one store's list of items («قائمتي», the official store,
// owner 2026-12-15): «معجنات»، «كعك»... The store orders them itself.
const storeCategorySchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  name: { type: String, required: true, maxlength: 40 },
  sortOrder: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

storeCategorySchema.index({ storeId: 1, sortOrder: 1 });

module.exports = mongoose.model('StoreCategory', storeCategorySchema);
