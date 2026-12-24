// Where a dashboard account is signed in now (the owner, 2026-12-24): each
// browser, since when, when it was last used and whether it was saved at
// sign-in; and signing out one of them, or all, at once without a new
// password.
//
// Kept on the account itself (Admin.signedIn), so that the check costs no
// second read: middleware/requireAdminSession.js and the live connection
// (src/index.js) already load the account every time. A session is known by
// a hash of its id: the list can open nothing.
//
// A session from before this list joins it at its next request. One that was
// in the list and is no longer there was signed out.
const crypto = require('node:crypto');
const Admin = require('../models/Admin');
const AdminPushSubscription = require('../models/AdminPushSubscription');
const { adminCookieName } = require('../middleware/adminSession');
const { deviceName } = require('./staffActivity');

const DEVICE_COOKIE = adminCookieName('swifora_admin.device');
const DEVICE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
// More than any account uses at once; the oldest go first.
const MAX_LISTED = 40;

const digest = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

/** The hash of this browser's own cookie (routes/adminAuth.js), or ''. */
function deviceHashOf(req) {
  const token = req.cookies?.[DEVICE_COOKIE];
  return typeof token === 'string' && DEVICE_TOKEN.test(token) ? digest(token) : '';
}

/** The name of a session in the list; '' for a request without one. */
const sessionKey = (sessionId) => (sessionId ? digest(`dashboard:${sessionId}`).slice(0, 32) : '');
const roomOf = (key) => `admin-session:${key}`;

function entryOf(req, sessionAdmin, device) {
  return {
    id: sessionKey(req.sessionID),
    device,
    browser: String(req.get?.('user-agent') || '').slice(0, 300),
    since: new Date(Number(sessionAdmin.loginAt) || Date.now()),
    lastUseAt: new Date(Number(sessionAdmin.lastActiveAt) || Date.now()),
    remembered: sessionAdmin.remembered === true,
    version: Number(sessionAdmin.sessionVersion) || 0,
  };
}

/**
 * Puts this request's session on the list, once however many requests come
 * together, and not when it was signed out while the request was on its way.
 */
async function listSession(req, sessionAdmin, device = deviceHashOf(req)) {
  const entry = entryOf(req, sessionAdmin, device);
  await Admin.updateOne(
    {
      _id: sessionAdmin.id,
      'signedIn.id': { $ne: entry.id },
      $or: [{ signedOutBefore: null }, { signedOutBefore: { $lt: entry.since } }],
    },
    { $push: { signedIn: { $each: [entry], $slice: -MAX_LISTED } } },
    { timestamps: false },
  );
  sessionAdmin.listed = true;
}

/**
 * A new sign-in on the browser [device]: it holds one session at a time, so
 * the one it had (the browser was closed and opened) leaves the list.
 */
async function startSession(req, sessionAdmin, device) {
  if (device) await Admin.updateOne({ _id: sessionAdmin.id }, { $pull: { signedIn: { device } } }, { timestamps: false });
  await listSession(req, sessionAdmin, device);
}

/** Whether the session [sessionAdmin] of [admin] was signed out from the list. */
function wasSignedOut(admin, sessionAdmin, sessionId) {
  const key = sessionKey(sessionId);
  if (!key || (admin.signedIn || []).some((entry) => entry.id === key)) return false;
  const all = admin.signedOutBefore ? new Date(admin.signedOutBefore).getTime() : 0;
  return sessionAdmin.listed === true || (Number(sessionAdmin.loginAt) || 0) <= all;
}

/**
 * For each request of a live session: a session from before the list joins
 * it, and [used] (the person did something) is written on its line.
 */
async function noteSession(req, admin, { used = false } = {}) {
  const sessionAdmin = req.session.admin;
  const key = sessionKey(req.sessionID);
  if (!key) return;
  if (!(admin.signedIn || []).some((entry) => entry.id === key)) {
    await listSession(req, sessionAdmin);
    return;
  }
  // Said again by the later of two first requests, whose copy is saved last.
  if (sessionAdmin.listed !== true) sessionAdmin.listed = true;
  if (used) {
    await Admin.updateOne(
      { _id: admin._id, 'signedIn.id': key },
      { $set: { 'signedIn.$.lastUseAt': new Date(sessionAdmin.lastActiveAt) } },
      { timestamps: false },
    );
  }
}

/** After this session's version went up with a new password: it stays, the others are over. */
async function keepVersion(req, version) {
  await Admin.updateOne(
    { _id: req.session.admin.id, 'signedIn.id': sessionKey(req.sessionID) },
    { $set: { 'signedIn.$.version': version } },
    { timestamps: false },
  );
}

const dropSession = (adminId, key) => Admin.updateOne(
  { _id: adminId },
  { $pull: { signedIn: { id: key } } },
  { timestamps: false },
);

/** The browsers [admin] is signed in on now, the last used first. [here]: this request's own. */
async function signedInNow(adminId, { here = '', now = Date.now() } = {}) {
  // Read at the time of use: that file reads this one.
  // eslint-disable-next-line global-require
  const { adminSessionProblem } = require('../socket/adminSocketSession');
  const [admin, alerts] = await Promise.all([
    Admin.findById(adminId).select('signedIn sessionVersion').lean(),
    AdminPushSubscription.find({ adminId }).select('device').lean(),
  ]);
  const ringing = new Set(alerts.map((row) => row.device).filter(Boolean));
  return (admin?.signedIn || [])
    .filter((entry) => entry.version === (Number(admin.sessionVersion) || 0) && !adminSessionProblem({
      id: adminId, role: 'admin', remembered: entry.remembered, loginAt: new Date(entry.since).getTime(), lastActiveAt: new Date(entry.lastUseAt).getTime(),
    }, now))
    .sort((a, b) => b.lastUseAt - a.lastUseAt)
    .map((entry) => ({
      id: entry.id,
      name: deviceName(entry.browser) || 'جهاز مش معروف',
      since: entry.since,
      lastUseAt: entry.lastUseAt,
      remembered: entry.remembered === true,
      alerts: ringing.has(entry.device),
      here: entry.id === here,
    }));
}

/**
 * Signs one browser out: its session, its live connection, its alerts, and
 * its place among the known devices (its next sign-in is a new device's).
 * Its line, or null when it is not signed in any more. [keep]: the owner's
 * own request { key, device }, which stays in whatever he presses.
 */
async function signOutDevice(io, adminId, key, { keep = null } = {}) {
  const before = await Admin.findOneAndUpdate(
    { _id: adminId, 'signedIn.id': key },
    { $pull: { signedIn: { id: key } } },
    { returnDocument: 'before', timestamps: false },
  ).select('signedIn').lean();
  const entry = before?.signedIn.find((one) => one.id === key);
  if (!entry) return null;
  // An older line of the browser he is on: only that line goes.
  if (!keep?.device || entry.device !== keep.device) {
    // The same browser may have an older line of its own.
    const twins = before.signedIn.filter((one) => entry.device && one.device === entry.device && one.id !== key && one.id !== keep?.key).map((one) => one.id);
    await Promise.all([
      entry.device && Admin.updateOne({ _id: adminId }, { $pull: { knownDevices: { hash: entry.device }, signedIn: { id: { $in: twins } } } }, { timestamps: false }),
      // Alerts turned on before the list do not say on which browser: they
      // may be this one's, and come back when another opens its dashboard.
      AdminPushSubscription.deleteMany({ adminId, device: { $in: [entry.device, '', null] } }),
    ]);
    twins.forEach((id) => io?.in(roomOf(id)).disconnectSockets(true));
  }
  io?.in(roomOf(key)).disconnectSockets(true);
  return { name: deviceName(entry.browser) || 'جهاز مش معروف' };
}

/**
 * Signs [adminId] out of every browser but [keep] (the owner's own request:
 * { key, device }). [forget]: their alerts and their place among the known
 * devices go too; without it (the end of a working day) the phone still
 * rings in the next one.
 */
async function signOutEverywhere(io, adminId, { keep = null, forget = true, now = new Date() } = {}) {
  const kept = keep ? { id: keep.key } : null;
  const before = await Admin.findOneAndUpdate(
    { _id: adminId },
    {
      $set: { signedOutBefore: now, ...(kept ? {} : { signedIn: [] }), ...(forget && !keep ? { knownDevices: [] } : {}) },
      ...(kept ? { $pull: { signedIn: { id: { $ne: kept.id } }, ...(forget ? { knownDevices: { hash: { $ne: keep.device } } } : {}) } } : {}),
    },
    { returnDocument: 'before', timestamps: false },
  ).select('signedIn').lean();
  if (forget) await AdminPushSubscription.deleteMany({ adminId, ...(keep?.device ? { device: { $ne: keep.device } } : {}) });
  const others = (before?.signedIn || []).filter((entry) => entry.id !== keep?.key);
  if (kept) others.forEach((entry) => io?.in(roomOf(entry.id)).disconnectSockets(true));
  else io?.in(`admin:${adminId}`).disconnectSockets(true);
  return others.length;
}

module.exports = {
  DEVICE_COOKIE, deviceHashOf, dropSession, keepVersion, noteSession, roomOf, sessionKey, startSession,
  signOutDevice, signOutEverywhere, signedInNow, wasSignedOut,
};
