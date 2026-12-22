const mongoose = require('mongoose');

// The alert level of each server resource (services/serverHealth.js), kept
// so that a restart neither repeats an alert nor forgets one.
const serverHealthAlertSchema = new mongoose.Schema({
  resource: { type: String, enum: ['disk', 'memory', 'cpu'], required: true, unique: true },
  level: { type: String, enum: ['ok', 'warning', 'critical'], default: 'ok' },
  percent: { type: Number, default: 0 },
  // When the owner's devices last got it; null until one did.
  notifiedAt: { type: Date, default: null },
});

module.exports = mongoose.model('ServerHealthAlert', serverHealthAlertSchema);
