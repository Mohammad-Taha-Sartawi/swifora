// How a person reaches his account, for his file in the dashboard (the owner,
// 2026-12-24): which app he has, how he signs in, whether notifications reach
// him, and signing him out of every phone (a lost or stolen one).
const Device = require('../models/Device');
const Order = require('../models/Order');
const PushToken = require('../models/PushToken');
const User = require('../models/User');
const { PLATFORMS } = require('./appUpdates');
const { mobileSessionRotationFilter } = require('./mobileSession');
const { personConsent } = require('./legalConsent');
const { appState, newestBuilds } = require('./oldApps');
const { stopsView } = require('./partialStops');
const { forgetOtherPhones } = require('./pushDevices');

// An order a driver has with him: the customer is waiting for it.
const RUNNING = Object.freeze(['accepted', 'fulfilling']);

const time = (value) => (value ? new Date(value).getTime() : 0);
const latest = (...values) => {
  const last = Math.max(0, ...values.map(time));
  return last ? new Date(last) : null;
};

/** 'ok', 'registered' (nothing sent yet), 'failed', 'dropped' or 'none', and since when. */
function pushStateOf(tokens, droppedAt) {
  if (tokens.length === 0) return droppedAt ? { state: 'dropped', at: droppedAt } : { state: 'none', at: null };
  const sent = latest(...tokens.map((token) => token.lastSentAt));
  const failed = latest(...tokens.map((token) => token.lastFailedAt));
  if (failed && time(failed) > time(sent)) return { state: 'failed', at: failed };
  return sent ? { state: 'ok', at: sent } : { state: 'registered', at: null };
}

/** The app of the phone he used last, against the newest one: [token] may be missing. */
function appView(token, builds) {
  return {
    state: appState(token, builds),
    platform: token?.platform || '',
    build: token?.appBuild || null,
    newest: builds[token?.platform] || null,
  };
}

/** Everything the file shows of it. Null when there is no such account. */
async function accountAccessView(userId, { seesMoney, now = new Date() }) {
  const user = await User.findById(userId)
    .select('role email googleId appleId lastSeenAt pushDroppedAt partialStops signedOutAt signedOutByName demoKitId').lean();
  if (!user) return null;
  const [tokens, devices, builds, runningOrders, legal] = await Promise.all([
    PushToken.find({ userId: user._id }).sort({ updatedAt: -1, _id: -1 }).select('platform appBuild updatedAt lastSentAt lastFailedAt').lean(),
    Device.find({ 'users.userId': user._id }).select('platform users').lean(),
    newestBuilds(),
    user.role === 'provider' ? Order.countDocuments({ providerId: user._id, status: { $in: RUNNING } }) : 0,
    personConsent(user),
  ]);
  const seenOn = devices.map((device) => ({
    platform: device.platform,
    at: device.users.find((entry) => String(entry.userId) === String(user._id))?.lastSeenAt,
  })).sort((a, b) => time(b.at) - time(a.at));
  const phone = tokens.find((token) => PLATFORMS.includes(token.platform));
  return {
    app: appView(phone, builds),
    // He opened the web link after any phone, or has no phone at all.
    onWeb: seenOn[0]?.platform === 'web' && time(seenOn[0].at) > time(phone?.updatedAt),
    lastSeenAt: latest(user.lastSeenAt, tokens[0]?.updatedAt, seenOn[0]?.at),
    signIn: { password: true, google: Boolean(user.googleId), apple: Boolean(user.appleId), demo: Boolean(user.demoKitId) },
    push: pushStateOf(tokens, user.pushDroppedAt),
    stops: stopsView(user, { now, seesMoney }),
    signedOut: user.signedOutAt ? { at: user.signedOutAt, by: user.signedOutByName || '' } : null,
    runningOrders,
    legal,
  };
}

class SignOutError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Ends every session of the account at once (requests by the session's
 * version, the open connection by closing it) and stops the notifications of
 * its phones. Nothing else changes: not its password, its state, a driver's
 * «متاح», nor an order. [seen]: the last time it was done, as on the screen
 * (a Date or null), so a double press does it once. [force]: the staff member
 * read that the driver has an order with him.
 */
async function signOutEverywhere({ io = null, userId, role, seen = null, force = false, admin = null, now = new Date() }) {
  const user = await User.findOne({ _id: userId, role, deleted: { $ne: true } }).select('sessionVersion').lean();
  if (!user) throw new SignOutError(404, 'الحساب غير موجود.');
  if (role === 'provider' && !force && await Order.exists({ providerId: user._id, status: { $in: RUNNING } })) {
    throw new SignOutError(409, 'السائق معه طلب هلأ. حدّث الصفحة واقرأ التنبيه قبل ما تخرّجه.', 'DRIVER_HAS_ORDER');
  }
  const rotation = mobileSessionRotationFilter(user);
  const done = rotation && await User.updateOne(
    { _id: user._id, role, signedOutAt: seen, ...rotation },
    {
      $set: { signedOutAt: now, pushDroppedAt: null, signedOutByName: String(admin?.fullName || admin?.email || '').slice(0, 120) },
      $inc: { sessionVersion: 1 },
    },
  );
  if (!done || done.modifiedCount !== 1) {
    throw new SignOutError(409, 'انعمل هالإشي قبل شوي، أو تغيّر الحساب. حدّث الصفحة.');
  }
  // After the sessions: a phone cannot register itself again meanwhile.
  try {
    await forgetOtherPhones(user._id);
  } finally {
    if (io) io.in(`user:${user._id}`).disconnectSockets(true);
  }
  return { at: now };
}

module.exports = { SignOutError, accountAccessView, appView, pushStateOf, signOutEverywhere };
