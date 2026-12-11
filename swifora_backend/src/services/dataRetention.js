// How long the dashboard keeps support conversations and broadcast messages:
// one year, then MongoDB removes them (an expiry index on each collection,
// expireAfterSeconds: 0 on the date stored in the record).
//
// - Support chats with registered users: kept while open; "حل المشكلة"
//   moves the conversation to the archive and it is removed a year later
//   (ChatMessage.resolvedAt / expiresAt).
// - Guest conversations: the same, a year after they are resolved
//   (ContactRequest.expiresAt); a guest's new message reopens one.
// - Broadcasts to drivers / users: a year after they were sent
//   (BroadcastMessage.expireAt).
// - Reports on drivers and users: a year after they were closed as
//   resolved or rejected (Report.expiresAt); open reports are kept.
const ContactRequest = require('../models/ContactRequest');
const BroadcastMessage = require('../models/BroadcastMessage');
const Report = require('../models/Report');

const RETENTION_DAYS = 365;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
const CLOSED_REPORT_STATUSES = Object.freeze(['resolved', 'rejected']);

/** The date a record kept from [from] is removed. */
function retentionEnd(from = new Date()) {
  return new Date(new Date(from).getTime() + RETENTION_MS);
}

/**
 * Brings records kept under the older rules to the one-year rule:
 * broadcasts that were set to go after 30 days, and guest conversations
 * resolved before they had an expiry date, reports closed before they had
 * one (dated from their last change). Safe to run on every start.
 */
async function applyRetentionPolicies({
  BroadcastModel = BroadcastMessage,
  ContactModel = ContactRequest,
  ReportModel = Report,
} = {}) {
  // These updates are pipelines (they read other fields of the same
  // record); Mongoose 9 runs those only with updatePipeline.
  const broadcasts = await BroadcastModel.updateMany(
    { $expr: { $lt: ['$expireAt', { $add: ['$sentAt', RETENTION_MS] }] } },
    [{ $set: { expireAt: { $add: ['$sentAt', RETENTION_MS] } } }],
    { updatePipeline: true },
  );
  const contacts = await ContactModel.updateMany(
    { resolved: true, $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }] },
    [{
      $set: {
        expiresAt: {
          $add: [{ $ifNull: ['$resolvedAt', { $ifNull: ['$lastMessageAt', '$createdAt'] }] }, RETENTION_MS],
        },
      },
    }],
    { updatePipeline: true },
  );
  const reports = await ReportModel.updateMany(
    { status: { $in: CLOSED_REPORT_STATUSES }, $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }] },
    [{
      $set: {
        closedAt: { $ifNull: ['$closedAt', { $ifNull: ['$updatedAt', '$createdAt'] }] },
        expiresAt: {
          $add: [{ $ifNull: ['$closedAt', { $ifNull: ['$updatedAt', '$createdAt'] }] }, RETENTION_MS],
        },
      },
    }],
    { updatePipeline: true },
  );
  return {
    broadcasts: broadcasts.modifiedCount || 0,
    contacts: contacts.modifiedCount || 0,
    reports: reports.modifiedCount || 0,
  };
}

module.exports = {
  RETENTION_DAYS,
  RETENTION_MS,
  CLOSED_REPORT_STATUSES,
  retentionEnd,
  applyRetentionPolicies,
};
