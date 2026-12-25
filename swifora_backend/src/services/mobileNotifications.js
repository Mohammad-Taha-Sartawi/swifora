const Notification = require('../models/Notification');
const { sendPushToUser } = require('./pushNotifications');
const { notificationExpiry, visibleUnreadCount } = require('./notificationWindow');
const { noticeWords } = require('./noticeTexts');

async function emitUnreadNotificationCount(io, userId) {
  if (!io || !userId) return;

  const unreadCount = await visibleUnreadCount(userId);
  io.to(`user:${userId}`).emit('notification_count', { unreadCount });
}

/**
 * One automatic notice: a line in the app's notifications, and the phone's
 * ring. [notice]: its key in services/noticeRegistry.js, [parts]: what its
 * text names. The words are the owner's, or the usual ones (noticeTexts.js);
 * a notice he switched off keeps its line and does not ring.
 */
async function createUserNotification({
  io,
  userId,
  orderId = null,
  type,
  notice,
  parts = {},
  pinned = false,
  expireAt = null,
  push = true,
  // { key, facts }: later changes of the same thing are added to this
  // notification (services/storeItemNotices.js).
  group = null,
}) {
  if (!userId) return null;

  const { title, body, silent } = await noticeWords(notice, parts);
  const notification = await Notification.create({
    userId,
    ...(orderId ? { orderId } : {}),
    type,
    title,
    body,
    noticeKey: notice,
    pinned,
    // Deleted once it can no longer be shown (30 days), unless the caller
    // gives a shorter life (pinned messages, account notices).
    expireAt: expireAt || notificationExpiry(),
    ...(group ? { groupKey: group.key, groupFacts: group.facts } : {}),
  });

  await emitUnreadNotificationCount(io, userId).catch(() => {});
  // The open app hears it at once and may open its screen (as a new offer
  // opens the offers): a store's new price, a new store order...
  if (io) {
    io.to(`user:${userId}`).emit('notification_new', {
      id: String(notification._id),
      type,
      // Which one it is, for an app that opens a page by it: the title is the
      // owner's to change.
      notice,
      orderId: orderId ? orderId.toString() : null,
      title,
      body,
    });
  }
  if (push && !silent) {
    // 'wait': the caller needs it sent before it goes on.
    const sent = sendPushToUser(userId, {
      title,
      body,
      data: {
        type,
        notice,
        ...(orderId ? { orderId: orderId.toString() } : {}),
      },
    }).catch(() => {});
    if (push === 'wait') await sent;
  }
  return notification;
}

module.exports = {
  createUserNotification,
  emitUnreadNotificationCount,
};
