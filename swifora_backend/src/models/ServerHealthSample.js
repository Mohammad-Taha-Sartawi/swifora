const mongoose = require('mongoose');

// One reading of the server's disk a day (services/serverHealth.js): how
// fast it fills, and how long the space will last. Kept for a year.
const serverHealthSampleSchema = new mongoose.Schema({
  // The day in UTC, 2026-12-22: a later reading of the day replaces it.
  day: { type: String, required: true, unique: true },
  at: { type: Date, required: true },
  diskUsed: { type: Number, required: true },
  diskTotal: { type: Number, required: true },
  databaseBytes: { type: Number, default: null },
  filesBytes: { type: Number, default: null },
});

serverHealthSampleSchema.index({ at: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });

module.exports = mongoose.model('ServerHealthSample', serverHealthSampleSchema);
