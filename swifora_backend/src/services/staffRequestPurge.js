// What staff asked the owner about an account whose archive is purged
// (services/deletedAccounts.js), on the account, its shop, its orders, its
// archive or its deletion request: the request stays as asked and decided,
// with its figures (amounts, days), without the name, the words, the email
// addresses, what was sent and the attached files. The staff log keeps the
// same words beside each request, so they go there too.
const StaffActivity = require('../models/StaffActivity');
const StaffRequest = require('../models/StaffRequest');
const StaffRequestFile = require('../models/StaffRequestFile');

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Clears the words from [details] and keeps the figures: a due changed from 10 to 12 stays. */
function figuresOnly(details = {}) {
  const kept = { ...details };
  if (kept.note) kept.note = '';
  for (const side of ['from', 'to']) if (typeof kept[side] === 'string') kept[side] = '';
  if (kept.fields) kept.fields = [];
  if (kept.files) kept.files = [];
  return kept;
}

/** The staff log's lines about [request]: sending it, and what became of it. */
async function forgetLogLines(request) {
  const said = [{ path: { $regex: `^/admin/staff-requests/${request._id}(/|$)` } }];
  // Sending it has no id in its address: found by what it said. (A long
  // summary is cut in the log, so its beginning is enough.)
  if (request.kind === 'action' && request.call?.path) {
    said.push({ path: request.call.path.split('?')[0], actorId: request.adminId, statusCode: 202 });
  }
  if (request.summary) {
    said.push({ path: '/admin/staff-requests', actorId: request.adminId, message: { $regex: escapeRegex(request.summary.slice(0, 80)) } });
  }
  await StaffActivity.updateMany({ $or: said }, { $set: { message: '', details: [] } });
}

/** [targets]: the ids of the records the requests were about. */
async function forgetStaffRequestsAbout(targets) {
  // An action whose rule names no record (deleting the archive for good) says it in its address.
  const ids = new Set(targets.map(String));
  const nameless = await StaffRequest.find({ kind: 'action', 'target.id': null }).select('call.path').lean();
  const byAddress = nameless.filter((request) => String(request.call?.path).split(/[/?]/).some((part) => ids.has(part)));
  const about = { $or: [{ 'target.id': { $in: targets } }, { _id: { $in: byAddress.map((request) => request._id) } }] };
  // One still waiting has nothing left to change: withdrawn.
  await StaffRequest.updateMany({ ...about, status: 'pending' }, { $set: { status: 'cancelled' } });
  const requests = await StaffRequest.find(about).select('adminId kind summary details call.path').lean();
  await StaffRequestFile.deleteMany({ requestId: { $in: requests.map((request) => request._id) } });
  for (const request of requests) {
    // eslint-disable-next-line no-await-in-loop
    await forgetLogLines(request);
    // eslint-disable-next-line no-await-in-loop
    await StaffRequest.updateOne({ _id: request._id }, {
      $set: {
        reason: '', summary: '', decisionNote: '', 'target.label': '', 'call.body': '', result: null, details: figuresOnly(request.details),
      },
      $unset: { seen: 1 },
    });
  }
}

module.exports = { forgetStaffRequestsAbout };
