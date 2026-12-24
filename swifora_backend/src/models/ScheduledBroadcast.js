const mongoose = require('mongoose');

// A group message waiting for its day and time (services/broadcastSchedule.js).
// waiting -> sending -> sent, or missed (with the reason), or cancelled.
// A missed one may be given a new time, and waits again.
const scheduledBroadcastSchema = new mongoose.Schema({
  target: { type: String, enum: ['drivers', 'users', 'stores'], required: true },
  audience: { type: String, enum: ['all', 'verified', 'unverified'], default: 'all' },
  governorate: { type: String, default: '' },
  areas: { type: [String], default: [] },
  title: { type: String, required: true, maxlength: 150 },
  body: { type: String, required: true, maxlength: 2000 },
  image: { type: String, default: '' },
  link: { type: String, default: '' },
  buttonLabel: { type: String, default: '' },
  sendAt: { type: Date, required: true },
  state: { type: String, enum: ['waiting', 'sending', 'sent', 'missed', 'cancelled'], default: 'waiting' },
  // Each change adds one: a screen opened before it changes nothing.
  version: { type: Number, default: 1 },
  createdByName: { type: String, default: '' },
  // Who answers for the message as it is: whoever scheduled it, then
  // whoever changed it last. Looked at again when its time comes.
  responsibleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
  responsibleName: { type: String, default: '' },
  // The owner approved this very message for a staff member who may not send
  // («طلبات الموظفين»): only his account is looked at then.
  ownerApproved: { type: Boolean, default: false },
  // The message it became (models/BroadcastMessage.js), chosen when its time
  // came, so a second try continues the same one.
  messageId: { type: mongoose.Schema.Types.ObjectId, default: null },
  // Who is sending it now, and when that server last said it is still at it.
  worker: { type: mongoose.Schema.Types.ObjectId, default: null },
  beatAt: { type: Date, default: null },
  // Why it was not sent, or was sent to a part only: a key of PROBLEMS.
  problem: { type: String, default: '' },
  closedAt: { type: Date, default: null },
  // «تمام، شفتها» on one that was not sent.
  problemSeenAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  // Set once it is over: a year, as the messages themselves.
  expireAt: { type: Date, default: null },
}, { versionKey: false });

scheduledBroadcastSchema.index({ state: 1, sendAt: 1 });
scheduledBroadcastSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('ScheduledBroadcast', scheduledBroadcastSchema);
