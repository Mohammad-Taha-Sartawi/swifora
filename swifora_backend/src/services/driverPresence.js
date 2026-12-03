// Whether a driver is really around (owner decision, 2026-12): a driver
// counts as available to customers, and is sent new orders, only with
// "receiving orders" on AND the app used in the last 24 hours. A driver who
// signs out is switched to unavailable; one who uninstalled the app, whose
// phone is off, or who stopped working without signing out drops out after
// 24 hours, and is back as soon as they open the app again.
//
// The app's requests mark the driver as seen (middleware/auth.js), written
// at most every 10 minutes per driver.
const User = require('../models/User');

const SEEN_WINDOW_MS = 24 * 60 * 60 * 1000;
const SEEN_WRITE_EVERY_MS = 10 * 60 * 1000;

/** Drivers who used the app in the last 24 hours before [now]. */
function recentlySeenFilter(now = new Date()) {
  return { lastSeenAt: { $gte: new Date(now.getTime() - SEEN_WINDOW_MS) } };
}

/**
 * Notes that [user] (a driver) is using the app now; skipped when noted in
 * the last 10 minutes. Not awaited by the caller: a failed write only means
 * the next request tries again.
 */
function noteDriverSeen(user, { UserModel = User, now = new Date() } = {}) {
  if (!user || user.role !== 'provider') return Promise.resolve(false);
  const last = user.lastSeenAt ? new Date(user.lastSeenAt).getTime() : 0;
  if (now.getTime() - last < SEEN_WRITE_EVERY_MS) return Promise.resolve(false);
  return UserModel.updateOne({ _id: user._id }, { $set: { lastSeenAt: now } })
    .then(() => true)
    .catch(() => false);
}

/**
 * Drivers from before this rule have no "last seen": they get it now, so
 * they keep receiving orders for 24 hours and stay available as long as they
 * keep using the app. Safe to run on every start.
 */
async function backfillDriverLastSeen({ now = new Date(), UserModel = User } = {}) {
  const result = await UserModel.updateMany(
    { role: 'provider', $or: [{ lastSeenAt: null }, { lastSeenAt: { $exists: false } }] },
    { $set: { lastSeenAt: now } },
  );
  return result.modifiedCount || 0;
}

module.exports = {
  SEEN_WINDOW_MS,
  SEEN_WRITE_EVERY_MS,
  recentlySeenFilter,
  noteDriverSeen,
  backfillDriverLastSeen,
};
