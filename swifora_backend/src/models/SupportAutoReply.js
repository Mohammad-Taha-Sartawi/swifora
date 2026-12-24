const mongoose = require('mongoose');

// Who already got the automatic message of the hours support is closed
// (services/supportHours.js), so it is sent once in a closed period however
// many messages come at the same time. The key is the conversation's: the
// user's id, or `contact:<id>` for a guest.
const supportAutoReplySchema = new mongoose.Schema({
  _id: { type: String, required: true },
  toldAt: { type: Date, required: true },
  // A closed period lasts days at most; the row is not needed after it.
  expireAt: { type: Date, required: true },
}, { versionKey: false });

supportAutoReplySchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('SupportAutoReply', supportAutoReplySchema);
