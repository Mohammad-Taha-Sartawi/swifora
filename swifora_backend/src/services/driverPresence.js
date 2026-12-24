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
const { licenceValidFilter } = require('./driverLicence');
const { noteProblem } = require('./serverProblems');

const SEEN_WINDOW_MS = 24 * 60 * 60 * 1000;
const SEEN_WRITE_EVERY_MS = 10 * 60 * 1000;
// Owner decision 2026-12-12: a driver is warned 2 hours before the rule
// stops their orders, once per absence; checked every 10 minutes.
const REMINDER_BEFORE_MS = 2 * 60 * 60 * 1000;
const REMINDER_SWEEP_MS = 10 * 60 * 1000;
const REMINDER_LIFE_MS = 24 * 60 * 60 * 1000;
const REMINDER_TITLE = 'افتح التطبيق لتستمر الطلبات';
const REMINDER_BODY = 'لم تستخدم التطبيق منذ قرابة 22 ساعة. إن لم تفتحه خلال ساعتين تقريباً، تتوقف الطلبات الجديدة عن الوصول إليك حتى تفتحه.';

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
  // Seen again: a later absence is warned again.
  return UserModel.updateOne({ _id: user._id }, { $set: { lastSeenAt: now, seenReminderAt: null } })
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

/**
 * Drivers who still receive orders, were last seen 22 to 24 hours before
 * [now] and were not warned since.
 */
function reminderDueFilter(now = new Date()) {
  return {
    role: 'provider',
    status: 'active',
    deleted: { $ne: true },
    isAvailable: { $ne: false },
    'commissionBilling.frozenAt': null,
    // Opening the app would not bring his orders back.
    ...licenceValidFilter(now),
    seenReminderAt: null,
    lastSeenAt: {
      $gt: new Date(now.getTime() - SEEN_WINDOW_MS),
      $lte: new Date(now.getTime() - (SEEN_WINDOW_MS - REMINDER_BEFORE_MS)),
    },
  };
}

/**
 * Warns every driver due (see [reminderDueFilter]) with a notification and a
 * push. Each one is claimed first, so two servers never warn twice. Returns
 * how many were warned.
 */
async function sendSeenReminders({ now = new Date(), io = null, UserModel = User, notify = null } = {}) {
  // Loaded here: mobileNotifications reaches modules that load this one.
  const send = notify || require('./mobileNotifications').createUserNotification;
  const due = await UserModel.find(reminderDueFilter(now)).select('_id').limit(500).lean();
  let warned = 0;
  for (const driver of due) {
    const claim = await UserModel.updateOne(
      { _id: driver._id, ...reminderDueFilter(now) },
      { $set: { seenReminderAt: now } },
    );
    if (claim.modifiedCount !== 1) continue;
    try {
      await send({
        io,
        userId: driver._id,
        type: 'availability_expiring',
        title: REMINDER_TITLE,
        body: REMINDER_BODY,
        expireAt: new Date(now.getTime() + REMINDER_LIFE_MS),
      });
      warned += 1;
    } catch (_) {
      // Not retried: the driver still sees the rule when orders stop.
    }
  }
  return warned;
}

let reminderTimer = null;

/** Starts the warnings round (server start). */
function startSeenReminders({ isConnected = () => true, getIo = () => null } = {}) {
  if (reminderTimer) return;
  reminderTimer = setInterval(async () => {
    if (!isConnected()) return;
    try {
      await sendSeenReminders({ io: getIo() });
    } catch (error) {
      noteProblem(error, { source: 'driver reminders' });
      console.error('Driver reminders failed:', error.message);
    }
  }, REMINDER_SWEEP_MS);
  reminderTimer.unref?.();
}

/** Stops the round (server shutdown). */
function stopSeenReminders() {
  clearInterval(reminderTimer);
  reminderTimer = null;
}

module.exports = {
  SEEN_WINDOW_MS,
  SEEN_WRITE_EVERY_MS,
  recentlySeenFilter,
  noteDriverSeen,
  backfillDriverLastSeen,
  REMINDER_BEFORE_MS,
  reminderDueFilter,
  sendSeenReminders,
  startSeenReminders,
  stopSeenReminders,
};
