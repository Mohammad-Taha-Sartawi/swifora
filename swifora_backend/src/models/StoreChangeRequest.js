const mongoose = require('mongoose');

// A store asks the team to change its details (the owner, 2026-12-17): its
// name, address, number or anything else, in its own words. A store cannot
// change these by itself; the team makes the change from the store's edit
// window (which closes the request as done) or refuses it with a reason.
// One request waits at a time per store.
const storeChangeRequestSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  message: { type: String, required: true, maxlength: 500 },
  status: { type: String, enum: ['pending', 'done', 'rejected'], default: 'pending' },
  rejectReason: { type: String, default: '', maxlength: 200 },
  decidedAt: { type: Date, default: null },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  createdAt: { type: Date, default: Date.now },
});

// The store's latest request, and the team's waiting list (oldest first).
storeChangeRequestSchema.index({ storeId: 1, createdAt: -1 });
storeChangeRequestSchema.index({ status: 1, createdAt: 1 });
// One waiting request per store.
storeChangeRequestSchema.index(
  { storeId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' }, name: 'one_pending_per_store' },
);

module.exports = mongoose.model('StoreChangeRequest', storeChangeRequestSchema);
