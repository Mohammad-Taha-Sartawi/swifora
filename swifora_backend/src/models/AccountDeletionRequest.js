const mongoose = require('mongoose');

/**
 * A customer's, driver's or store's request to delete their account, reviewed in the
 * dashboard. The name, email and public ID are copied so the request still
 * reads correctly after the account itself is deleted.
 *
 * pending   - waiting for the admins (the user can still withdraw it)
 * cancelled - withdrawn by the user
 * approved  - accepted by an admin; the account was deleted
 * declined  - refused by an admin, with a reason the user is told; the
 *             account stays and a new request can be sent
 */
const accountDeletionRequestSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['customer', 'provider', 'store'], required: true },
  // Sent from the app, or from the web page /delete-account after the
  // owner confirmed it from their email (services/webDeletion.js).
  via: { type: String, enum: ['app', 'web'], default: 'app' },
  fullName: { type: String, default: '' },
  email: { type: String, default: '' },
  publicId: { type: String, default: '' },
  // Why, as picked in the app (services/deletionReasons.js); empty from an
  // app version that did not ask.
  reason: { type: String, default: '' },
  reasonText: { type: String, default: '' },
  status: {
    type: String,
    enum: ['pending', 'cancelled', 'approved', 'declined'],
    default: 'pending',
  },
  requestedAt: { type: Date, default: Date.now },
  cancelledAt: { type: Date, default: null },
  approvedAt: { type: Date, default: null },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  declinedAt: { type: Date, default: null },
  declinedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  declineReason: { type: String, default: '', maxlength: 300 },
});

// At most one open request per account.
accountDeletionRequestSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
accountDeletionRequestSchema.index({ status: 1, requestedAt: -1 });

module.exports = mongoose.model('AccountDeletionRequest', accountDeletionRequestSchema);
