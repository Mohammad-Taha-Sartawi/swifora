const mongoose = require('mongoose');

// A new name a driver wrote in the app (services/driverNameRequests.js):
// customers keep seeing the old one until the team approves. One waits at a
// time per driver; a newer one takes its place.
const driverNameRequestSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, maxlength: 120 },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'replaced'], default: 'pending' },
  rejectReason: { type: String, default: '', maxlength: 200 },
  createdAt: { type: Date, default: Date.now },
  decidedAt: { type: Date, default: null },
  decidedByName: { type: String, default: '', maxlength: 120 },
});

driverNameRequestSchema.index({ status: 1, createdAt: 1 });
driverNameRequestSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_pending_per_driver' },
);
driverNameRequestSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('DriverNameRequest', driverNameRequestSchema);
