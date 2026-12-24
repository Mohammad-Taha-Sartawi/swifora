// «ابعته لكل سائقين المحافظة»: the team sends an order still without a
// driver to every driver of the governorate it is picked up in, by hand
// only. The same mark a store's order gets by itself after 10 minutes
// without an offer (Order.sentWider, services/storeHandover.js), so who
// sees it is decided in one place (services/orderVisibility.js).
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const User = require('../models/User');
const RejectedOrder = require('../models/RejectedOrder');
const AccountActivity = require('../models/AccountActivity');
const { orderResponderFilter } = require('./orderVisibility');
const { governorateKey } = require('./registrationLocation');
const { recentlySeenFilter } = require('./driverPresence');
const { announceOrderTo } = require('./orderAnnouncement');
const { OrderActionError, saveOrderEvent } = require('./orderEvents');

const WAITING = Object.freeze(['pending', 'offered']);

/** Whether the team may still send [order] to the whole governorate. */
function canWiden(order) {
  return WAITING.includes(order?.status) && order.sentWider !== true
    && !order.demoKitId && Boolean(governorateKey(order));
}

/** The drivers of the order's governorate who take orders now, as ids. */
async function driversOfGovernorate(order) {
  const drivers = await User.find({
    role: 'provider',
    status: 'active',
    deleted: { $ne: true },
    isAvailable: { $ne: false },
    'commissionBilling.frozenAt': null,
    ...recentlySeenFilter(),
    $and: [
      { $or: [{ blockedUntil: null }, { blockedUntil: { $lte: new Date() } }] },
      // An order from another governorate goes to chosen drivers only: here
      // it is matched as an ordinary order of its pick-up governorate.
      orderResponderFilter({ ...order, crossGovernorate: false, sentWider: true }),
    ],
  }).select('_id').lean();
  return drivers.map((driver) => String(driver._id));
}

/** Drivers who had [order] already, offered on it or turned it down. */
async function driversWhoKnow(order) {
  const [received, offered, refused] = await Promise.all([
    AccountActivity.distinct('providerId', { orderId: order._id, type: 'order_received' }),
    Offer.distinct('providerId', { orderId: order._id }),
    RejectedOrder.distinct('providerId', { orderId: order._id }),
  ]);
  return new Set([...received, ...offered, ...refused].filter(Boolean).map(String));
}

/** Returns how many drivers it reached now. */
async function widenOrder({ io, orderId, actor }) {
  const order = await Order.findById(orderId).lean();
  if (!order) throw new OrderActionError(404, 'ORDER_NOT_FOUND', 'الطلب غير موجود');
  if (!WAITING.includes(order.status)) {
    throw new OrderActionError(409, 'ORDER_NOT_WAITING', 'الطلب مش بانتظار سائق هلأ. حدّث النافذة.');
  }
  if (order.sentWider === true) {
    throw new OrderActionError(409, 'ALREADY_WIDE', 'الطلب مبعوث أصلاً لكل سائقين المحافظة.');
  }
  if (!canWiden(order)) {
    throw new OrderActionError(409, 'CANNOT_WIDEN', 'هالطلب ما بينبعت لكل المحافظة (محافظته مش معروفة، أو هو طلب حساب عرض).');
  }

  const now = new Date();
  const [everyone, known] = await Promise.all([driversOfGovernorate(order), driversWhoKnow(order)]);
  const fresh = everyone.filter((id) => !known.has(id));
  // Such an order shows to its chosen drivers only: with none to add it would
  // be marked as sent and reach nobody. Left as it is, to be pressed later.
  if (order.crossGovernorate === true && fresh.length === 0) {
    throw new OrderActionError(409, 'NO_NEW_DRIVERS', 'ما في سائق جديد متاح هلأ بهالمحافظة، فما انبعت لحدا. جرّب كمان شوي.');
  }
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: { $in: WAITING }, sentWider: { $ne: true } },
    {
      $set: {
        sentWider: true,
        // New drivers: open again if its own village turned it down, with
        // its full time for offers.
        offerSuspendedUntil: null,
        offerWindowExpiredAt: null,
        offersWaitFrom: now,
      },
      ...(order.crossGovernorate === true ? { $addToSet: { targetProviderIds: { $each: fresh } } } : {}),
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) {
    throw new OrderActionError(409, 'ORDER_CHANGED', 'تغيّر الطلب للتو. حدّث النافذة وشوف حالته.');
  }
  await saveOrderEvent({
    kind: 'order', subject: order._id, customerId: order.customerId, type: 'widened', at: now, ...actor,
  });
  announceOrderTo(io, updated, fresh.map((id) => ({ _id: id }))).catch((error) => {
    console.error('Wider order announcement failed:', error.message);
  });
  if (io) io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: order._id, status: updated.status });
  return fresh.length;
}

module.exports = { canWiden, widenOrder };
