const mongoose = require('mongoose');

// A governorate, or one village or city of it, where new orders are stopped
// (services/placeStops.js). No document = open.
const placeStopSchema = new mongoose.Schema({
  // The governorate's canonical key ("نابلس").
  governorate: { type: String, required: true },
  // The place's stored value; '' = the whole governorate.
  area: { type: String, default: '' },
  // The owner's words to the people there ('' = the usual ones).
  message: { type: String, default: '', maxlength: 300 },
  since: { type: Date, default: Date.now },
  byName: { type: String, default: '' },
});

placeStopSchema.index({ governorate: 1, area: 1 }, { unique: true });

module.exports = mongoose.model('PlaceStop', placeStopSchema);
