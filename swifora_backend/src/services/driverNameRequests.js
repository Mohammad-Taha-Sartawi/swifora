// A driver's new name waits for the team before customers see it (the owner,
// 2026-12-24): a name is what a customer trusts at the door. The app's save
// still answers success, with the old name kept and a message that says so
// (routes/users.js), so an app from before this shows nothing wrong. The team
// approves or refuses with a reason, and the driver is told. A name the team
// writes itself needs no approval.
const mongoose = require('mongoose');
const DriverNameRequest = require('../models/DriverNameRequest');
const User = require('../models/User');
const { recordAccountChanges, snapshotOf } = require('./accountChanges');
const { createUserNotification } = require('./mobileNotifications');
const { storeText } = require('./storeFields');
const { executeTransaction } = require('./transaction');

const REASON_MIN = 3;
const REASON_MAX = 200;
const WAITS_MESSAGE = 'وصلنا اسمك الجديد. بيظهر للزبائن بعد ما يوافق عليه فريق سويفورا، ولحد وقتها بيضل اسمك القديم.';

class NameRequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const answered = () => new NameRequestError(409, 'تم الرد على هالطلب، أو بعت السائق اسم ثاني. حدّث الصفحة.');

function tell(io, userId, notice) {
  return createUserNotification({ io, userId, type: 'account_status', ...notice })
    .catch((error) => console.error('Name notice failed:', error.message));
}

/** Closes the driver's waiting name with [set]; null when none waits. */
function closeWaiting(userId, set, { session = null } = {}) {
  return DriverNameRequest.findOneAndUpdate(
    { userId, status: 'pending' },
    { $set: { decidedAt: new Date(), ...set } },
    { returnDocument: 'after', session },
  ).lean();
}

/**
 * [driver] (his name read now) asks to be called [name]. A name that waits
 * already is replaced; writing his present name again takes the waiting one
 * back. Returns whether a name waits now.
 */
async function requestName({ io = null, driver, name }) {
  // An old account's name may have spaces the app's save drops.
  if (name === String(driver.fullName || '').replace(/\s+/g, ' ').trim()) {
    await closeWaiting(driver._id, { status: 'replaced' });
    return false;
  }
  for (let tries = 0; ; tries += 1) {
    const waiting = await DriverNameRequest.findOne({ userId: driver._id, status: 'pending' }).lean();
    if (waiting?.name === name) return true;
    if (waiting) await closeWaiting(driver._id, { status: 'replaced' });
    try {
      await DriverNameRequest.create({ userId: driver._id, name });
      break;
    } catch (error) {
      // Two saves at once: the other one's name waits; ours takes its place.
      if (error?.code !== 11000 || tries >= 3) throw error;
    }
  }
  require('./adminAlerts').alertAdmins('driver-name-change');
  await tell(io, driver._id, { title: 'اسمك الجديد بيستنى الموافقة', body: `طلبت يصير اسمك «${name}». ${WAITS_MESSAGE}` });
  return true;
}

function requestView(request, driver) {
  return {
    id: String(request._id),
    driverId: String(request.userId),
    currentName: driver?.fullName || '',
    publicId: driver?.publicId || '',
    name: request.name,
    status: request.status,
    rejectReason: request.rejectReason || '',
    createdAt: request.createdAt,
    decidedAt: request.decidedAt || null,
    decidedByName: request.decidedByName || '',
  };
}

/** The names waiting for the team, the oldest first. */
async function waitingNames() {
  const requests = await DriverNameRequest.find({ status: 'pending' }).sort({ createdAt: 1 }).limit(500).lean();
  const drivers = await User.find({ _id: { $in: requests.map((request) => request.userId) }, deleted: { $ne: true } })
    .select('fullName publicId').lean();
  const byId = new Map(drivers.map((driver) => [String(driver._id), driver]));
  return requests.filter((request) => byId.has(String(request.userId)))
    .map((request) => requestView(request, byId.get(String(request.userId))));
}

/** The driver's waiting name for his file, or null. */
async function waitingNameOf(driver) {
  const request = await DriverNameRequest.findOne({ userId: driver._id, status: 'pending' }).lean();
  return request ? requestView(request, driver) : null;
}

/** [requestId] becomes the driver's name; he is told, and his app reads it. */
async function approveName({ io = null, driverId, requestId, admin = null }) {
  if (!mongoose.isValidObjectId(requestId)) throw new NameRequestError(404, 'الطلب غير موجود.');
  const by = String(admin?.fullName || admin?.email || '').slice(0, 120);
  const done = await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const request = await DriverNameRequest.findOneAndUpdate(
        { _id: requestId, userId: driverId, status: 'pending' },
        { $set: { status: 'approved', decidedAt: new Date(), decidedByName: by } },
        { returnDocument: 'after', session },
      ).lean();
      if (!request) return null;
      const before = await User.findOneAndUpdate(
        { _id: driverId, role: 'provider', deleted: { $ne: true } },
        { $set: { fullName: request.name, name: request.name } },
        { returnDocument: 'before', session },
      ).lean();
      if (!before) throw new NameRequestError(404, 'السائق غير موجود.');
      return { request, before };
    },
  });
  if (!done) throw answered();
  const { request, before } = done;
  const user = { ...before, fullName: request.name, name: request.name };
  await recordAccountChanges({ user, before: snapshotOf(before), admin, self: true });
  if (io) io.to(`user:${driverId}`).emit('account_changed', {});
  await tell(io, driverId, { title: 'تغيّر اسمك', body: `وافق فريق سويفورا، وصار اسمك «${request.name}» عند الزبائن.` });
  return { name: request.name };
}

/** Refused, for [reasonText]: his name stays and he is told why. */
async function rejectName({ io = null, driverId, requestId, reason: reasonText, admin = null }) {
  const reason = storeText(reasonText, REASON_MAX + 1);
  if (!reason || reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new NameRequestError(400, `اكتب سبب الرفض (من ${REASON_MIN} إلى ${REASON_MAX} حرف).`);
  }
  const request = mongoose.isValidObjectId(requestId) && await DriverNameRequest.findOneAndUpdate(
    { _id: requestId, userId: driverId, status: 'pending' },
    {
      $set: {
        status: 'rejected',
        rejectReason: reason,
        decidedAt: new Date(),
        decidedByName: String(admin?.fullName || admin?.email || '').slice(0, 120),
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!request) throw answered();
  await tell(io, driverId, {
    title: 'ما انقبل اسمك الجديد',
    body: `بيضل اسمك مثل ما هو. السبب: ${reason.replace(/[.。]+$/, '')}. بتقدر تبعث اسم ثاني من حسابك.`,
  });
  return { name: request.name };
}

/** The team wrote the driver's name itself: a name that waits is answered by it. */
async function closeByTeam({ driverId, name, admin = null }) {
  const waiting = await DriverNameRequest.findOne({ userId: driverId, status: 'pending' }).select('name').lean();
  if (!waiting) return;
  await closeWaiting(driverId, {
    status: waiting.name === name ? 'approved' : 'replaced',
    decidedByName: String(admin?.fullName || admin?.email || '').slice(0, 120),
  });
}

module.exports = {
  NameRequestError,
  WAITS_MESSAGE,
  approveName,
  closeByTeam,
  rejectName,
  requestName,
  waitingNameOf,
  waitingNames,
};
