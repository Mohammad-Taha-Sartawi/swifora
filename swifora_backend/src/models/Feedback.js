const mongoose = require('mongoose');

// Suggestions, improvement ideas and general feedback about the app, sent by
// customers and drivers from the app and read by the admins in the
// dashboard ("الاقتراحات"). The sender's name and ID are copied at sending
// time, so the dashboard still shows them if the account changes later.
const FEEDBACK_CATEGORIES = Object.freeze(['suggestion', 'improvement', 'feedback']);
const FEEDBACK_STATUSES = Object.freeze(['new', 'read']);
const FEEDBACK_MAX_LENGTH = 2000;
const FEEDBACK_MIN_LENGTH = 5;

const feedbackSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['customer', 'provider', 'store'], required: true },
  fullName: { type: String, default: '' },
  publicId: { type: String, default: '' },
  category: { type: String, enum: FEEDBACK_CATEGORIES, required: true },
  message: { type: String, required: true, maxlength: FEEDBACK_MAX_LENGTH },
  status: { type: String, enum: FEEDBACK_STATUSES, default: 'new' },
  readAt: { type: Date, default: null },
  // Ticked in the dashboard once the suggestion has been carried out.
  implemented: { type: Boolean, default: false },
  implementedAt: { type: Date, default: null },
  // The team's answer (services/feedbackReplies.js), and the notice it
  // reached the writer with.
  reply: {
    type: new mongoose.Schema({
      text: { type: String, required: true },
      byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
      byName: { type: String, default: '' },
      at: { type: Date, required: true },
      firstAt: { type: Date, required: true },
      version: { type: Number, required: true },
      noticeId: { type: mongoose.Schema.Types.ObjectId, default: null },
    }, { _id: false }),
    default: undefined,
  },
  createdAt: { type: Date, default: Date.now },
});

feedbackSchema.index({ status: 1, createdAt: -1 });
feedbackSchema.index({ createdAt: -1 });

const Feedback = mongoose.model('Feedback', feedbackSchema);

module.exports = Feedback;
module.exports.FEEDBACK_CATEGORIES = FEEDBACK_CATEGORIES;
module.exports.FEEDBACK_STATUSES = FEEDBACK_STATUSES;
module.exports.FEEDBACK_MAX_LENGTH = FEEDBACK_MAX_LENGTH;
module.exports.FEEDBACK_MIN_LENGTH = FEEDBACK_MIN_LENGTH;
