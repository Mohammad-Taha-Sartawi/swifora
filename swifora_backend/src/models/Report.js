const mongoose = require('mongoose');

const replySchema = new mongoose.Schema({
  sender: { type: String, enum: ['admin', 'reporter'], required: true },
  text: { type: String, required: true },
  time: { type: String, default: () => new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }) },
  at: { type: Date, default: Date.now },
  // A team reply: whom it reached (names, as the dashboard shows them).
  to: { type: [String], default: undefined },
  // A picture sent with it (services/supportImages.js), what was written
  // with it, and whether the reporter was one of those it was sent to.
  imageId: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportImage', default: undefined },
  caption: { type: String, default: undefined },
  imageForReporter: { type: Boolean, default: undefined },
}, { _id: false });

const reportSchema = new mongoose.Schema({
  reportId: { type: String, required: true, unique: true },
  // About whom: a driver, a customer ('user') or a store.
  reportType: { type: String, enum: ['driver', 'user', 'store'], required: true },
  reporterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reporter: { type: String, required: true },
  reportedPublicId: { type: String, required: true, maxlength: 50 },
  reportedUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  category: { type: String, required: true },
  date: { type: String, default: () => new Date().toISOString().split('T')[0] },
  status: { type: String, enum: ['in-review', 'in-progress', 'resolved', 'rejected'], default: 'in-review' },
  content: { type: String, required: true, maxlength: 2000 },
  // One picture of the problem, from the reporter (services/supportImages.js).
  imageId: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportImage', default: null },
  // The order it is about (services/reportContext.js).
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  // «بلّغ» from where it happened (services/reportContext.js): the store
  // order, or the item (its name then) it was sent from.
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', default: null },
  itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreItem', default: null },
  itemName: { type: String, default: '', maxlength: 80 },
  // Opened by the team for a complaint that came another way
  // (services/teamReports.js): by whom, how it came, and the pictures after
  // the first. Never sent to an app.
  madeByTeam: { type: Boolean, default: undefined },
  openedById: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: undefined },
  openedByName: { type: String, default: undefined },
  cameBy: { type: String, enum: ['phone', 'whatsapp', 'other'], default: undefined },
  moreImageIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
  // The staff member who has it (services/reportHolders.js); null: nobody.
  holderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: undefined },
  holderName: { type: String, default: undefined },
  holderSince: { type: Date, default: undefined },
  replies: [replySchema],
  // Cleared from the reported person's profile in the dashboard: the report
  // stays (reports pages, reporter's history) but no longer counts against
  // the profile.
  clearedFromProfileAt: { type: Date, default: null },
  clearedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  // Closed ("تم الحل" or "مرفوض"): kept a year from closing, then removed
  // by MongoDB (services/dataRetention.js). Reopening clears both.
  closedAt: { type: Date, default: null },
  expiresAt: { type: Date, default: null },
}, { timestamps: true });

reportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

reportSchema.index({ reportType: 1, status: 1 });
reportSchema.index({ orderId: 1, category: 1 }, { partialFilterExpression: { orderId: { $type: 'objectId' } } });
reportSchema.index({ reportedUserId: 1, clearedFromProfileAt: 1 });
reportSchema.index({ holderId: 1 });

module.exports = mongoose.model('Report', reportSchema);
