// What staff asked the owner about an account whose archive is purged
// (services/deletedAccounts.js), on the account, its shop, its orders, its
// archive or its deletion request: the request stays as asked and decided,
// with its figures (amounts, days), without the name, the words, the email
// addresses, what was sent and the attached files. The staff log keeps the
// same words beside each request, so they go there too.
const StaffActivity = require('../models/StaffActivity');
const StaffRequest = require('../models/StaffRequest');
const StaffRequestFile = require('../models/StaffRequestFile');
const { phoneForms, phoneKey } = require('./accountIdentity');
const { normalizePhoneNumber } = require('./phoneNumbers');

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
  // Sending it does not name the request in its address: found by what it said.
  // (A long summary is cut in the log, so its beginning is enough.) The same
  // address may be about others too: «إضافة زبون» is one for all of them.
  if (request.summary) {
    said.push({
      path: request.kind === 'action' && request.call?.path ? request.call.path.split('?')[0] : '/admin/staff-requests',
      actorId: request.adminId,
      message: { $regex: escapeRegex(request.summary.slice(0, 240)) },
    });
  }
  await StaffActivity.updateMany({ $or: said }, { $set: { message: '', details: [] } });
}

/** What a form about the person holds of him, whichever way it was typed. */
const typed = (value) => {
  const text = String(value ?? '').trim().toLowerCase();
  return phoneKey(normalizePhoneNumber(text)) || text;
};

/**
 * [targets]: the ids of the records the requests were about. [reach]: his
 * email and numbers, for the forms that name no record.
 */
async function forgetStaffRequestsAbout(targets, reach = []) {
  // An action whose rule names no record says it in its address (deleting the
  // archive for good) or in what it sends (adding him, a report about him).
  const ids = new Set(targets.map(String));
  const his = new Set([...ids, ...reach.map(typed)].filter(Boolean));
  const nameless = await StaffRequest.find({ kind: 'action', 'target.id': null }).select('call.path details.fields').lean();
  const found = nameless.filter((request) => String(request.call?.path).split(/[/?]/).some((part) => ids.has(part))
    || (request.details?.fields || []).some((field) => his.has(typed(field.value))));
  const about = { $or: [{ 'target.id': { $in: targets } }, { _id: { $in: found.map((request) => request._id) } }] };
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

/**
 * The staff log's lines of forms that name the person and no record: adding
 * him, refused at first or for a number that was taken, and a report about him.
 * So do the lines about his shop that hold his number.
 */
async function forgetFormLines(userId, { email = '', phones = [] } = {}) {
  const values = [String(userId), email, ...phones, ...phones.flatMap((phone) => phoneForms(phoneKey(phone)))].filter(Boolean);
  await StaffActivity.updateMany(
    { $or: ['details.value', 'changes.from', 'changes.to'].map((field) => ({ [field]: { $in: values } })) },
    { $set: { message: '', changes: [], details: [] } },
  );
}

module.exports = { forgetFormLines, forgetStaffRequestsAbout };
