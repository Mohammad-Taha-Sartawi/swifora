const mongoose = require('mongoose');

// A section of the "تسوّق" page (مطاعم، سوبرماركت، مخابز…), managed by
// staff in the dashboard. A store belongs to one section.
const storeSectionSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 40 },
  // /uploads/stores/<file>, or '' (the app then shows the section's
  // initial).
  imageUrl: { type: String, default: '' },
  // Lower first.
  sortOrder: { type: Number, default: 0 },
  // A hidden section is not offered to new stores nor shown to customers.
  active: { type: Boolean, default: true },
  // The add-item form its stores get (services/sectionKinds.js: «مطاعم»،
  // «لحوم ودواجن»، «عطور وتجميل»… or 'general'); '' = guessed from the name.
  formKind: { type: String, default: '', maxlength: 30 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

storeSectionSchema.index({ active: 1, sortOrder: 1 });

module.exports = mongoose.model('StoreSection', storeSectionSchema);
