const mongoose = require('mongoose');

// A picture in a support conversation or with a report (services/
// supportImages.js). Kept in the database like the order chat's pictures
// (models/OrderChatImage.js): no public link, part of the backups, removed
// by MongoDB with the line or the report it belongs to (expiresAt).
const supportImageSchema = new mongoose.Schema({
  // Whose app may open it; null for the team's own copy on a report whose
  // reply did not go to the reporter.
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  // Set for a report's picture or a reply's; null in a support conversation.
  reportId: { type: mongoose.Schema.Types.ObjectId, ref: 'Report', default: null },
  uploadedBy: { type: String, enum: ['user', 'admin'], required: true },
  contentType: { type: String, enum: ['image/jpeg', 'image/png'], required: true },
  data: { type: Buffer, required: true, select: false },
  size: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now },
  // Null while the conversation or the report is open.
  expiresAt: { type: Date, default: null },
});

supportImageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
supportImageSchema.index({ userId: 1 });
supportImageSchema.index({ reportId: 1 });

module.exports = mongoose.model('SupportImage', supportImageSchema);
