// Which staff member has a report (the owner, 2026-12-24): he takes a free
// one himself, or somebody with that permission hands it to him. It does
// not stop the others from answering; it says whose it is. Free again when
// he hands it back, outside his hours and after his last day (services/
// staffWorkTime.js), and when his account is frozen, deleted, or may no
// longer see reports. A closed report keeps the name of who had it.
const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const Report = require('../models/Report');
const { notifyAdmins } = require('./adminAlerts');
const { adminCan } = require('./adminPermissions');
const { permissionsOf } = require('./permissionVersions');
const { FREE_REPORT: FREE, OPEN_REPORTS: OPEN, freeAllOf, releaseReportsOf } = require('./staffHolds');
const { outsideWork } = require('./staffWorkTime');

const maySee = (admin) => adminCan({ isOwner: admin.isOwner === true, permissions: permissionsOf(admin) }, 'reports.view');

class HolderError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

/** Who a report can be handed to: accounts that work now and may see reports. */
async function staffToChoose() {
  const admins = await Admin.find({ role: 'admin', status: 'active', deleted: { $ne: true } })
    .select('fullName isOwner permissions permissionsVersion workHours lastWorkDay').sort({ fullName: 1, _id: 1 }).lean();
  return admins.filter((admin) => maySee(admin) && !outsideWork(admin)).map((admin) => ({ id: String(admin._id), name: admin.fullName || '', isOwner: admin.isOwner === true }));
}

async function chosen(adminId) {
  if (typeof adminId !== 'string' || !mongoose.isValidObjectId(adminId)) return null;
  return (await staffToChoose()).find((admin) => admin.id === adminId) || null;
}

const seenHolder = (seen) => (typeof seen === 'string' && mongoose.isValidObjectId(seen) ? seen : null);

/** Why the change did not happen: gone, closed, or somebody else has it now. */
async function whyNot(reportId) {
  const report = await Report.findOne({ reportId }).select('status holderName').lean();
  if (!report) return new HolderError('الإبلاغ غير موجود', 404);
  if (!OPEN.includes(report.status)) return new HolderError('البلاغ مسكّر. رجّعه مفتوح أول.');
  return new HolderError(report.holderName ? `البلاغ صار مع ${report.holderName}.` : 'البلاغ ما عاد مع حدا. حدّث وجرّب كمان مرة.');
}

/**
 * Hands the open report [reportId] to the staff member [to] and tells him,
 * unless he did it himself. [seen]: who had it on the screen ('' for nobody).
 */
async function hand(reportId, to, { seen = '', by }, now = new Date()) {
  const holder = await chosen(to);
  if (!holder) throw new HolderError('اختر موظف شغّال هلأ (بوقت دوامه) ومعه صلاحية البلاغات.', 400);
  const report = await Report.findOneAndUpdate(
    { reportId, status: { $in: OPEN }, holderId: seenHolder(seen) },
    { $set: { holderId: holder.id, holderName: holder.name, holderSince: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!report) throw await whyNot(reportId);
  // Frozen or out in the same moment: it would stay with somebody who is gone.
  if (!await chosen(holder.id)) {
    await releaseReportsOf(holder.id);
    throw new HolderError('هالموظف خلص دوامه أو انتجمد حسابه أو ما عاد معه صلاحية البلاغات.');
  }
  if (holder.id !== String(by.id)) tellHolder(report, by);
  return report;
}

/** Hands it back: free for anybody. [mine]: only when [by] has it. */
async function handBack(reportId, { seen = '', by, mine = false }) {
  const holderId = mine ? by.id : seenHolder(seen);
  const report = holderId && await Report.findOneAndUpdate(
    { reportId, status: { $in: OPEN }, holderId },
    { $set: FREE },
    { returnDocument: 'after' },
  ).lean();
  if (!report) throw await whyNot(reportId);
  return report;
}

const PAGES = Object.freeze({ driver: 'driver-reports', user: 'user-reports', store: 'store-reports' });

function tellHolder(report, by) {
  notifyAdmins('report-given', {
    adminId: String(report.holderId),
    page: PAGES[report.reportType],
    body: `${by.isOwner ? 'المدير' : by.fullName || 'زميلك'} سلّمك البلاغ ${report.reportId} (${report.category}).`,
    tag: report.reportId,
  }).catch(() => {});
}

/**
 * After a change of a staff account: everything he has is free when the
 * account is frozen or deleted, his reports when he may not see reports.
 */
async function releaseIfNeeded(io, admin) {
  if (admin.status !== 'active' || admin.deleted) await freeAllOf(io, admin._id);
  else if (!maySee(admin)) await releaseReportsOf(admin._id);
}

/** After a closed report is opened again: free, when the one who had it can no longer have reports. */
async function releaseIfGone(holderId) {
  if (holderId && !await chosen(String(holderId))) await releaseReportsOf(holderId);
}

module.exports = { HolderError, hand, handBack, releaseIfGone, releaseIfNeeded, staffToChoose };
