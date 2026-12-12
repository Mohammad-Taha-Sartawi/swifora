const mongoose = require('mongoose');

// A deleted customer, driver or store account, kept for DELETED_ACCOUNT_RETENTION_MS
// (services/deletedAccounts.js) so staff can still see everything about it,
// restore it or delete it for good; then it is purged with its files.
//
// The account itself is no longer in `users`, so the same email and phone
// can sign up again meanwhile. [account] is the users document as it was,
// password hash included (needed to restore it); it never leaves the server
// as is: the dashboard gets a chosen set of fields.
const deletedAccountSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    role: { type: String, enum: ['customer', 'provider', 'store'], required: true },

    // Copied out of [account] for the list and its search.
    fullName: { type: String, default: '' },
    email: { type: String, default: '' },
    phones: { type: [String], default: [] },
    publicId: { type: String, default: '' },

    account: { type: mongoose.Schema.Types.Mixed, required: true, select: false },
    // A store: its stores document as it was (put back on restore), and its
    // id and name for the list, its orders and its ratings.
    store: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
    storeId: { type: mongoose.Schema.Types.ObjectId, default: null },
    storeName: { type: String, default: '' },
    // The driver's documents, and those of a leftover sign-up request with
    // the same email; the files stay on disk until the purge.
    documents: { type: [mongoose.Schema.Types.Mixed], default: [] },
    // The support chat with the team, as it was.
    supportMessages: { type: [mongoose.Schema.Types.Mixed], default: [] },
    // Commission the driver still owed when the account was deleted.
    commissionDue: { type: Number, default: null },

    deletedAt: { type: Date, required: true },
    purgeAt: { type: Date, required: true },
    source: {
      type: String,
      enum: ['drivers_page', 'users_page', 'stores_page', 'deletion_request', 'other'],
      default: 'other',
    },
    // The owner's reason when they asked for the deletion themselves.
    deletionReason: {
      label: { type: String, default: '' },
      text: { type: String, default: '' },
    },
    deletedBy: {
      id: { type: mongoose.Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      isOwner: { type: Boolean, default: false },
    },
  },
  { versionKey: false },
);

deletedAccountSchema.index({ role: 1, deletedAt: -1 });
deletedAccountSchema.index({ purgeAt: 1 });
deletedAccountSchema.index({ userId: 1 });

module.exports = mongoose.model('DeletedAccount', deletedAccountSchema);
