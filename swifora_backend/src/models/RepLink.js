const mongoose = require('mongoose');

// One account of a rep (models/FieldRep.js), from the moment it was approved
// or added until it left him. It is never opened again: an account that comes
// back is his only with a new link the owner makes.
const repLinkSchema = new mongoose.Schema({
  repId: { type: mongoose.Schema.Types.ObjectId, ref: 'FieldRep', required: true },
  side: { type: String, enum: ['driver', 'store'], required: true },
  // The driver's User or the Store, as services/moneyLedger.js knows it.
  accountId: { type: mongoose.Schema.Types.ObjectId, required: true },
  // Who signs in: the driver himself, or the store's owner.
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // As they were then, for an account that is gone.
  name: { type: String, default: '' },
  publicId: { type: String, default: '' },
  signedUpAt: { type: Date, default: null },
  from: { type: Date, required: true },
  // Where the rep's months are counted from when that is before [from]: the
  // end of a free month that was over by then, or his earlier link to the
  // same account (services/repLinks.js).
  countedFrom: { type: Date, default: null },
  // His code at the sign-up, or the owner by hand.
  by: { type: String, enum: ['code', 'team'], required: true },
  byName: { type: String, default: '' },
  // The account's free days as the link started, then every change of them,
  // also after it ended (services/repShares.js freeSpans).
  free: {
    type: [new mongoose.Schema({
      at: { type: Date, required: true },
      from: { type: Date, default: null },
      until: { type: Date, default: null },
    }, { _id: false })],
    default: [],
  },
  // An account has one open link at most: see the index.
  open: { type: Boolean, default: true },
  until: { type: Date, default: null },
  ended: {
    type: new mongoose.Schema({
      // 'deleted': the account was deleted for good (services/deletedAccounts.js).
      why: { type: String, enum: ['governorate', 'removed', 'deleted'], required: true },
      // The governorate it moved to.
      to: { type: String, default: '' },
      reason: { type: String, default: '' },
      byName: { type: String, default: '' },
    }, { _id: false }),
    default: null,
  },
}, { versionKey: false });

repLinkSchema.index({ repId: 1, from: -1 });
repLinkSchema.index({ accountId: 1 });
repLinkSchema.index({ userId: 1 });
repLinkSchema.index(
  { side: 1, accountId: 1 },
  { unique: true, partialFilterExpression: { open: true } },
);

module.exports = mongoose.model('RepLink', repLinkSchema);
