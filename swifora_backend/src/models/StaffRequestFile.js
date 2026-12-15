const mongoose = require('mongoose');

// A file a staff member attached to a change they asked the owner for
// (services/permissionRequests.js): kept with the request so the owner can
// open it before deciding, and so the approved change runs with exactly
// this file (services/staffRequestRunner.js). Removed once the request ran,
// was refused or withdrawn.
const staffRequestFileSchema = new mongoose.Schema({
  requestId: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffRequest', required: true, index: true },
  // The form field it was sent in, its name, type and size as sent.
  field: { type: String, default: '' },
  name: { type: String, default: '' },
  type: { type: String, default: 'application/octet-stream' },
  size: { type: Number, default: 0 },
  // Checked again before it runs: the file is the one the owner saw.
  sha256: { type: String, required: true },
  data: { type: Buffer, required: true },
}, { timestamps: true, versionKey: false });

module.exports = mongoose.model('StaffRequestFile', staffRequestFileSchema);
