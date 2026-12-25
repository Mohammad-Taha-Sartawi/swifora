const mongoose = require('mongoose');

// A paper's file on the disk that nothing in the database may point at yet, or
// any more: written down before the file is saved, and before the account that
// holds it lets go of it. Its line goes when the work is done; one that stays
// is of a server that stopped in between, and its file is removed later if
// nobody holds it by then (services/looseFiles.js).
const looseFileSchema = new mongoose.Schema({
  storageKey: { type: String, required: true, unique: true },
  at: { type: Date, required: true },
}, { versionKey: false });

looseFileSchema.index({ at: 1 });

module.exports = mongoose.model('LooseFile', looseFileSchema);
