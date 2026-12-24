const mongoose = require('mongoose');

// A change the owner made to the places list from the dashboard: a place
// added, or the name of one fixed (services/placeChanges.js). Kept apart from
// LocationGovernorate, which the server fills again from its own file: a new
// version of that file never undoes a change here.
const placeChangeSchema = new mongoose.Schema({
  // The governorate's canonical key ("نابلس").
  governorate: { type: String, required: true },
  // The place of the shipped list it fixes; null for an added place.
  seedKey: { type: String, default: null },
  // The value stored on accounts, stores and orders, and the Arabic name shown.
  key: { type: String, required: true },
  native: { type: String, required: true },
  // [native] with the spellings people write either way folded.
  nativeFold: { type: String, required: true },
  // Its old names (keys and Arabic names): still understood.
  aliases: { type: [String], default: [] },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  // Old keys whose stored references are being moved to [key]: looked for
  // again for a few minutes, for what was being saved at that moment.
  moving: {
    type: [new mongoose.Schema({ from: String, since: Date }, { _id: false })],
    default: [],
  },
  byName: { type: String, default: '' },
}, { timestamps: true });

// Two presses, or two people, never make the same place twice.
placeChangeSchema.index({ governorate: 1, key: 1 }, { unique: true });
placeChangeSchema.index({ governorate: 1, nativeFold: 1 }, { unique: true });
placeChangeSchema.index(
  { governorate: 1, seedKey: 1 },
  { unique: true, partialFilterExpression: { seedKey: { $type: 'string' } } },
);

module.exports = mongoose.model('PlaceChange', placeChangeSchema);
