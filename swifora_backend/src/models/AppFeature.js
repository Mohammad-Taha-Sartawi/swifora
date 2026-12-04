const mongoose = require('mongoose');

// A feature the owner switches on or off from the dashboard (first: the
// stores, key 'stores'). A feature with no document is off.
const appFeatureSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  enabled: { type: Boolean, default: false },
  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('AppFeature', appFeatureSchema);
