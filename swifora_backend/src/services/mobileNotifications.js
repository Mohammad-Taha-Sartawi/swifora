const Notification = require('../models/Notification');
const { sendPushToUser } = require('./pushNotifications');
const { notificationExpiry, visibleUnreadCount } = require('./notificationWindow');

async function emitUnreadNotificationCount(io, userId) {
  if (!io || !userId) return;

  const unreadCount = await visibleUnreadCount(userId);
  io.to(`user:${userId}`).emit('notification_count', { unreadCount });
}

async function createUserNotification({
  io,
  userId,
  orderId = null,
  type,
  title,
  body,
  pinned = false,
  expireAt = null,
  push = true,
  // { key, facts }: later changes of the same thing are added to this
  // notification (services/storeItemNotices.js).
  group = null,
}) {
  if (!userId) return null;

  const notification = await Notification.create({
    userId,
    ...(orderId ? { orderId } : {}),
    type,
    title,
    body,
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
      orderId: orderId ? orderId.toString() : null,
      title,
      body,
    });
  }
  if (push) {
    // 'wait': the caller needs it sent before it goes on.
    const sent = sendPushToUser(userId, {
      title,
      body,
      data: {
        type,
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
