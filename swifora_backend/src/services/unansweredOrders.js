const lifecycle = require('./orderLifecycle');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');

const UNANSWERED_MINUTES = Math.round(lifecycle.UNANSWERED_ORDER_MS / 60000);
const RESEND_MINUTES = Math.round(lifecycle.OFFER_SUSPENSION_MS / 60000);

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
    const what = order.description ? ` «${String(order.description).slice(0, 80)}»` : '';
    await createUserNotification({
      io,
      userId: customerId,
      orderId: order._id,
      type: 'order_no_offers',
      title: 'لم تصل عروض على طلبك',
      body: `لم يقدّم أي سائق عرضاً على طلبك${what} خلال ${UNANSWERED_MINUTES} دقيقة. أعد إرساله للسائقين خلال ${RESEND_MINUTES} دقائق أو ألغِه، وإلا يُغلق الطلب.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});
  }
  return ended.length;
}

module.exports = { endUnansweredOrdersAndNotify };
