// What a staff member has in his hands: support conversations
// (services/supportLock.js) and open reports (services/reportHolders.js).
// Outside his hours, after his last day, and when his account is frozen or
// deleted, all of it is free for the others. It needs the models only, so
// the hours, the alerts and the reports can all use it.
const Report = require('../models/Report');
const { freeLocksOf } = require('./supportLock');

const OPEN_REPORTS = Object.freeze(['in-review', 'in-progress']);
const FREE_REPORT = Object.freeze({ holderId: null, holderName: null, holderSince: null });

/** His open reports are free again; how many. A closed one keeps his name. */
async function releaseReportsOf(adminId) {
  const { modifiedCount } = await Report.updateMany({ holderId: adminId, status: { $in: OPEN_REPORTS } }, { $set: FREE_REPORT });
  return modifiedCount;
}

/** Everything he has is free. */
async function freeAllOf(io, adminId) {
  await Promise.all([freeLocksOf(io, adminId), releaseReportsOf(adminId)]);
}

module.exports = { FREE_REPORT, OPEN_REPORTS, freeAllOf, releaseReportsOf };
