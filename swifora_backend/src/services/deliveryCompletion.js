const Order = require('../models/Order');
const { notifyAdmins } = require('./adminAlerts');
const lifecycle = require('./orderLifecycle');
const { unconfirmedFilter } = require('./overdueOrders');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { storeDeliveryEvent } = require('./storeHandover');

const AUTO_CONFIRM_MINUTES = Math.round(lifecycle.DELIVERY_AUTO_CONFIRM_MS / 60000);

function orderLabel(order) {
  return order.description ? ` «${String(order.description).slice(0, 80)}»` : '';
}

/**
 * Tells both sides that an order the customer did not confirm is completed:
 * by the system ([by] 'system', the confirmation went unanswered) or by the
 * team ([by] 'admin'). Open screens update at once.
 */
async function notifyOrderCompleted({ io = null, order, by }) {
  const orderId = order._id.toString();
  const customerId = order.customerId?.toString();
  const driverId = order.providerId?.toString();
  const what = orderLabel(order);
  const automatic = by === 'system';

  if (io) {
    if (customerId) io.to(`user:${customerId}`).emit('order_status_changed', { orderId, status: 'completed' });
    if (driverId) {
      io.to(`user:${driverId}`).emit('order_status_changed', { orderId, status: 'completed' });
      io.to(`user:${driverId}`).emit('earnings_changed', {});
    }
  }
  await storeDeliveryEvent(io, order, 'delivered');

  const notices = [];
  if (customerId) {
    notices.push(createUserNotification({
      io,
      userId: customerId,
      orderId: order._id,
      type: 'order_completed',
      title: 'اكتمل طلبك',
      body: automatic
        ? `لم يصلنا ردّك على طلب تأكيد الاستلام خلال ${AUTO_CONFIRM_MINUTES} دقيقة، فاكتمل الطلب${what} تلقائياً. إذا لم يصلك الطلب تواصل مع الدعم.`
        : `أكملت الإدارة الطلب${what}. إذا كانت لديك مشكلة فيه تواصل مع الدعم.`,
      expireAt: notificationExpiry(),
    }).catch(() => {}));
  }
  if (driverId) {
    notices.push(createUserNotification({
      io,
      userId: driverId,
      orderId: order._id,
      type: 'delivery_confirmed',
      title: 'اكتمل الطلب',
      body: automatic
        ? `لم يردّ الزبون على طلب تأكيد الاستلام خلال ${AUTO_CONFIRM_MINUTES} دقيقة، فاكتمل الطلب${what} تلقائياً.`
        : `أكملت الإدارة الطلب${what}.`,
      expireAt: notificationExpiry(),
    }).catch(() => {}));
  }
  await Promise.all(notices);
}

/** The periodic sweep: completes unanswered confirmations and tells both. */
async function autoConfirmDeliveriesAndNotify({ io = null, now = new Date() } = {}) {
  const completed = await lifecycle.autoConfirmDeliveries({ now });
  for (const order of completed) {
    await notifyOrderCompleted({ io, order, by: 'system' });
  }
  return completed.length;
}

/**
 * Orders finished without the customer's code whose customer has not
 * answered (services/overdueOrders.js): the team is told once for each, and
 * finds them under «طوّلت».
 */
async function alertUnconfirmedDeliveries({ now = new Date() } = {}) {
  const waiting = await Order.find({ ...unconfirmedFilter(now), unconfirmedAlertAt: null })
    .select('_id completionRequestedAt').lean();
  let told = 0;
  for (const order of waiting) {
    const claimed = await Order.updateOne(
      { _id: order._id, status: 'fulfilling', completionRequestedAt: order.completionRequestedAt, unconfirmedAlertAt: null },
      { $set: { unconfirmedAlertAt: now } },
    );
    if (claimed.modifiedCount) told += 1;
  }
  if (told) await notifyAdmins('delivery-unconfirmed').catch(() => {});
  return told;
}

module.exports = { alertUnconfirmedDeliveries, notifyOrderCompleted, autoConfirmDeliveriesAndNotify };
