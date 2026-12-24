const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');

// When an order is resent, the open offers on it are closed. Their drivers
// are told at once (their offer leaves the "offered" list) and may offer
// again on the order, which reaches them as a new order.
async function notifyOffersClosedByResend({ io, order, closedOffers = [], byStaff = false }) {
  const providerIds = [...new Set(closedOffers.map((offer) => String(offer.providerId)))];
  await Promise.allSettled(providerIds.map((providerId) => {
    if (io) io.to(`user:${providerId}`).emit('order_status_changed', { orderId: order._id, status: 'pending' });
    return createUserNotification({
      io,
      userId: providerId,
      orderId: order._id,
      type: 'order_resent',
      notice: byStaff ? 'offered_order_resent_by_team' : 'offered_order_resent',
      expireAt: notificationExpiry(),
    });
  }));
  return providerIds;
}

module.exports = { notifyOffersClosedByResend };
