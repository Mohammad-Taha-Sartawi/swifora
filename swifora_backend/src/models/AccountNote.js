// A note the dashboard team wrote on a driver, a customer, a store, an order
// (a delivery or a store's) or a report, for colleagues who open the same
// file later. Internal only: never sent to the apps.
const mongoose = require('mongoose');

const NOTE_KINDS = Object.freeze(['driver', 'user', 'store', 'order', 'storeOrder', 'report']);
const NOTE_MAX_LENGTH = 1000;

const accountNoteSchema = new mongoose.Schema({
  kind: { type: String, enum: NOTE_KINDS, required: true },
  // The User (driver or customer), the Store, the Order, the StoreOrder or
  // the Report the note is about.
  subject: { type: mongoose.Schema.Types.ObjectId, required: true },
  text: { type: String, required: true, trim: true, maxlength: NOTE_MAX_LENGTH },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  // Kept as written, so the note still says who wrote it after the staff
  // account is renamed or removed.
  authorName: { type: String, default: '' },
  authorIsOwner: { type: Boolean, default: false },
  // Removing a note moves it to the file's notes archive, so the team can
  // look back at what was written. Null while the note is shown.
  removedAt: { type: Date, default: null },
  removedById: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  removedByName: { type: String, default: '' },
}, { timestamps: { createdAt: true, updatedAt: false } });

accountNoteSchema.index({ kind: 1, subject: 1, createdAt: -1 });

const AccountNote = mongoose.model('AccountNote', accountNoteSchema);
AccountNote.NOTE_KINDS = NOTE_KINDS;
AccountNote.NOTE_MAX_LENGTH = NOTE_MAX_LENGTH;

module.exports = AccountNote;
