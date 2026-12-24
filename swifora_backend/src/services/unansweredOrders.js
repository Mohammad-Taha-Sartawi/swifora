const mongoose = require('mongoose');
const Order = require('../models/Order');
const lifecycle = require('./orderLifecycle');
const { minutesText } = require('./orderTimes');
const { createUserNotification } = require('./mobileNotifications');
const { quotedText } = require('./noticeTexts');
const { notificationExpiry } = require('./notificationWindow');

/** How long the customer still has to resend an order, in words. */
const timeToResend = (order, now) => minutesText(Math.max(1, Math.round((new Date(order.offerSuspendedUntil) - now) / 60000)));

/**
 * Ends the offer period of orders nobody offered on in time
 * (lifecycle.endUnansweredOrders) and tells each customer, so the order
 * does not wait for offers that will not come. Run by the periodic sweep.
 */
async function endUnansweredOrdersAndNotify({ io = null, now = new Date() } = {}) {
  const ended = await lifecycle.endUnansweredOrders({ now });
  for (const order of ended) {
    const customerId = order.customerId?.toString();
    if (!customerId) continue;
    // Open screens reload the order and show the resend button at once.
    if (io) {
      io.to(`user:${customerId}`).emit('order_status_changed', {
        orderId: order._id.toString(),
        status: 'pending',
      });
    }
    await createUserNotification({
      io,
      userId: customerId,
      orderId: order._id,
      type: 'order_no_offers',
      notice: 'order_no_offers',
      parts: { وصف_الطلب: quotedText(order.description), المدة: minutesText(order.waitedMinutes), المهلة: timeToResend(order, now) },
      expireAt: notificationExpiry(),
    }).catch(() => {});
  }
  return ended.length;
}

/**
 * Tells each customer whose order was suspended because no driver can take
 * it (every driver there turned it down, or none is available): it waits
 * some minutes for "إعادة الإرسال" or cancel, then closes (audit
 * 2026-12-10: nobody was told, so a closed app missed it). Each suspension
 * is told once. [orderId] limits it to one order (right after a driver
 * turned it down). Run by the periodic sweep too.
 */
async function notifyOrdersWithoutDrivers({ io = null, now = new Date(), orderId = null } = {}) {
  const filter = {
    status: 'pending',
    offerWindowExpiredAt: { $ne: null },
    offerSuspendedUntil: { $gt: now },
    $expr: { $ne: ['$noDriversNoticeFor', '$offerSuspendedUntil'] },
  };
  if (orderId) {
    if (!mongoose.isValidObjectId(orderId)) return 0;
    filter._id = orderId;
  }
  const due = await Order.find(filter).select('_id offerSuspendedUntil').lean();
  let told = 0;
  for (const candidate of due) {
    // Conditional: two sweeps cannot both tell it.
    const order = await Order.findOneAndUpdate(
      { _id: candidate._id, status: 'pending', offerSuspendedUntil: candidate.offerSuspendedUntil, $expr: filter.$expr },
      { $set: { noDriversNoticeFor: candidate.offerSuspendedUntil } },
      { returnDocument: 'after' },
    ).select('_id customerId description').lean();
    if (!order?.customerId) continue;
    told += 1;
    const customerId = order.customerId.toString();
    // Open screens show "إعادة الإرسال" at once.
    if (io) {
      io.to(`user:${customerId}`).emit('order_status_changed', {
        orderId: order._id.toString(),
        status: 'pending',
      });
    }
    await createUserNotification({
      io,
      userId: customerId,
      orderId: order._id,
      type: 'order_no_drivers',
      notice: 'order_no_drivers',
      parts: { وصف_الطلب: quotedText(order.description), المهلة: timeToResend(candidate, now) },
      expireAt: notificationExpiry(),
    }).catch(() => {});
  }
  return told;
}

module.exports = { endUnansweredOrdersAndNotify, notifyOrdersWithoutDrivers };
