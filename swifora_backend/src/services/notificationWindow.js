const Notification = require('../models/Notification');

/**
 * What the apps show in the notifications screen: the latest
 * NOTIFICATION_LIST_LIMIT notifications from the last
 * NOTIFICATION_MAX_AGE_DAYS days, and the group messages whose 7 days are not
 * over (the owner, 2026-12-25), however many newer ones came. Older ones and
 * others past the limit are hidden, and the unread badge counts only what is
 * shown.
 */
const NOTIFICATION_MAX_AGE_DAYS = 30;
const NOTIFICATION_LIST_LIMIT = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a notification is deleted from the database: as soon as it can no
 * longer be shown (the database's TTL index on expireAt does the deleting).
 */
function notificationExpiry(now = new Date()) {
  return new Date(now.getTime() + NOTIFICATION_MAX_AGE_DAYS * DAY_MS);
}

function notificationCutoff(now = new Date()) {
  return new Date(now.getTime() - NOTIFICATION_MAX_AGE_DAYS * DAY_MS);
}

/** A group message that is still pinned. */
const pinnedMessage = (now) => ({ type: 'broadcast', pinned: true, expireAt: { $gt: now } });

/** The shown notifications, newest first. [fields]: only those of each. */
async function shownNotifications(userId, now, fields = '') {
  const recent = { userId, createdAt: { $gte: notificationCutoff(now) } };
  const newestFirst = { createdAt: -1, _id: -1 };
  const [latest, messages] = await Promise.all([
    Notification.find(recent).sort(newestFirst).limit(NOTIFICATION_LIST_LIMIT).select(fields).lean(),
    Notification.find({ ...recent, ...pinnedMessage(now) }).sort(newestFirst).select(fields).lean(),
  ]);
  const there = new Set(latest.map((notification) => String(notification._id)));
  return [...latest, ...messages.filter((message) => !there.has(String(message._id)))];
}

/** The shown notifications, newest first; pinned ones on top of those. */
async function visibleNotifications(userId, { now = new Date() } = {}) {
  const shown = await shownNotifications(userId, now, '+noticeKey');

  // Same order as before inside the shown set: pinned messages first.
  return shown
    .map((notification, index) => ({ notification, index }))
    .sort((a, b) => (Number(b.notification.pinned === true) - Number(a.notification.pinned === true))
      || (a.index - b.index))
    // `notice`: which one it is, to open its page by it and not by its title.
    .map(({ notification: { noticeKey, ...notification } }) => (noticeKey ? { ...notification, notice: noticeKey } : notification));
}

/** Unread notifications among the shown ones (the badge number). */
async function visibleUnreadCount(userId, { now = new Date() } = {}) {
  const shown = await shownNotifications(userId, now, 'read');
  return shown.filter((notification) => notification.read !== true).length;
}

/**
 * visibleUnreadCount for many users in one query: a Map of userId (string)
 * to the badge number. Users with no notifications are 0.
 */
async function visibleUnreadCounts(userIds, { now = new Date() } = {}) {
  const counts = new Map(userIds.map((id) => [String(id), 0]));
  if (userIds.length === 0) return counts;
  const recent = { userId: { $in: userIds }, createdAt: { $gte: notificationCutoff(now) } };
  const [rows, messages] = await Promise.all([
    Notification.aggregate([
      { $match: recent },
      {
        $group: {
          _id: '$userId',
          shown: {
            $topN: {
              n: NOTIFICATION_LIST_LIMIT,
              sortBy: { createdAt: -1, _id: -1 },
              output: { id: '$_id', read: '$read' },
            },
          },
        },
      },
    ]),
    Notification.find({ ...recent, ...pinnedMessage(now), read: { $ne: true } }).select('userId').lean(),
  ]);
  const shownOf = new Map(rows.map((row) => [String(row._id), new Set(row.shown.map(({ id }) => String(id)))]));
  for (const row of rows) {
    counts.set(String(row._id), row.shown.filter(({ read }) => read !== true).length);
  }
  for (const { _id: id, userId } of messages) {
    const key = String(userId);
    if (!shownOf.get(key)?.has(String(id))) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

module.exports = {
  NOTIFICATION_MAX_AGE_DAYS,
  NOTIFICATION_LIST_LIMIT,
  notificationCutoff,
  notificationExpiry,
  visibleNotifications,
  visibleUnreadCount,
  visibleUnreadCounts,
};
