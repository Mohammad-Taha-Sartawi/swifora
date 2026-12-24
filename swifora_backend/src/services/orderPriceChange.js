// A driver changes the delivery price (the owner, 2026-12-08), as a store
// does its goods price (services/storeOrders.js):
// - While the offer waits for the customer, the driver writes a new price
//   in its place: the customer sees the offer with the new price.
// - Once the customer accepted it, until "بدء التوصيل", the new price waits
//   for the customer's "موافق" (it becomes the price, and the commission
//   follows it) or "لا، خليه" (the accepted price stays). With no answer in
//   30 minutes the accepted price stays. "بدء التوصيل" waits meanwhile.
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const User = require('../models/User');
const { bookedCommission, driverCommissionConfig, getCommissionConfig } = require('./commissionSettings');
const { isCommissionDue } = require('./commissionLedger');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { priceChangeAsked, priceChangeAnswered } = require('./orderPriceHistory');
const { forbiddenText, heldOutside } = require('./outsideRule');
const { minutesFrom, orderTimes } = require('./orderTimes');

const ANSWER_MINUTES = 30;
const MINUTE = 60 * 1000;
const MAX_PRICE_NOTE = 200;

const priceText = (value) => (Math.round(Number(value) * 100) / 100).toFixed(2);

/** The new price waiting for the customer's answer, or null. */
function pendingOrderPriceChange(order, now = new Date()) {
  if (!order || order.status !== 'accepted' || order.pendingPrice == null || !order.pendingPriceAt) {
    return null;
  }
  const expiresAt = new Date(new Date(order.pendingPriceAt).getTime() + ANSWER_MINUTES * MINUTE);
  if (expiresAt <= now) return null;
  return {
    price: order.pendingPrice,
    note: order.pendingPriceNote || '',
    requestedAt: order.pendingPriceAt,
    expiresAt,
  };
}

/** No answer is awaited (none asked, or its 30 minutes are over). */
function noPendingOrderPriceChange(now = new Date()) {
  return {
    $or: [
      { pendingPriceAt: null },
      { pendingPriceAt: { $lte: new Date(now.getTime() - ANSWER_MINUTES * MINUTE) } },
    ],
  };
}

const CLEARED = { pendingPrice: null, pendingPriceNote: '', pendingPriceAt: null };
// The order leaves its driver, or gets one: nothing of an earlier
// acceptance's price changes stays on it.
const FORGOTTEN = { ...CLEARED, previousPrice: null, priceNote: '' };

/** Adds `priceChange` to orders read for the app. */
function attachPriceChanges(orders, now = new Date()) {
  for (const order of orders) order.priceChange = pendingOrderPriceChange(order, now);
  return orders;
}

function notify(io, { userId, orderId, type, title, body }) {
  return createUserNotification({
    io,
    userId,
    orderId,
    type,
    title,
    body,
    expireAt: notificationExpiry(),
  }).catch((error) => {
    console.error('Price change notification failed:', error.message);
  });
}

/**
 * The driver writes a new price on their offer still waiting for the
 * customer: it replaces the old one and the offer gets its full time
 * again. Returns the offer, { samePrice: true }, or null when there is no
 * such offer (taken back, expired, answered).
 */
async function changeOfferPrice({ io, providerId, offerId, price }) {
  const now = new Date();
  const current = await Offer.findOne({
    _id: offerId,
    providerId,
    status: 'pending',
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
  }).lean();
  if (!current) return null;
  if (Number(current.price) === price) return { samePrice: true };
  const order = await Order.findOne({ _id: current.orderId, status: { $in: ['pending', 'offered'] } })
    .select('customerId crossGovernorate governorate area')
    .lean();
  if (!order) return null;
  const driver = await User.findById(providerId).select('fullName governorate area outsideBan').lean();
  // Forbidden to work outside his governorate since: the customer does not
  // see this offer any more.
  if (heldOutside(driver, order)) return { forbidden: forbiddenText(driver) };
  const updated = await Offer.findOneAndUpdate(
    { _id: current._id, providerId, status: 'pending', price: current.price },
    { $set: { price, expiresAt: minutesFrom(now, (await orderTimes()).offerMinutes) } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  await priceChangeAsked({
    kind: 'order',
    subject: order._id,
    customerId: order.customerId,
    stage: 'offer',
    askedBy: providerId,
    oldPrice: current.price,
    newPrice: price,
    askedAt: now,
    answer: 'direct',
  });

  const name = driver?.fullName || 'السائق';
  if (io) {
    // The offers screen reloads (and opens) as for a new offer.
    io.to(`user:${order.customerId}`).emit('new_offer', {
      orderId: String(order._id),
      offerId: updated._id,
      price,
      estimatedTime: updated.estimatedTime,
      providerName: name,
      changed: true,
    });
  }
  await notify(io, {
    userId: order.customerId,
    orderId: order._id,
    type: 'offer_price_changed',
    title: `${name} عدّل عرضه`,
    body: `السعر الجديد ${priceText(price)} ₪ بدل ${priceText(current.price)} ₪.`,
  });
  return updated;
}

/**
 * The driver asks for a new price after the customer accepted the offer,
 * until "بدء التوصيل". A newer one replaces one still waiting. Returns the
 * order, { samePrice: true }, { commissionSettled: true } (its commission
 * was paid already: the price stays as it was paid), or null.
 */
async function requestOrderPriceChange({ io, providerId, orderId, price, note = '' }) {
  const current = await Order.findOne({ _id: orderId, providerId, status: 'accepted' }).lean();
  if (!current) return null;
  if (Number(current.price) === price) return { samePrice: true };
  const driver = await User.findById(providerId).select('fullName commissionPaidAt commissionPaid').lean();
  if (!isCommissionDue(current, driver)) return { commissionSettled: true };

  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    { _id: current._id, providerId, status: 'accepted' },
    { $set: { pendingPrice: price, pendingPriceNote: note, pendingPriceAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  await priceChangeAsked({
    kind: 'order',
    subject: updated._id,
    customerId: updated.customerId,
    stage: 'order',
    askedBy: providerId,
    oldPrice: current.price,
    newPrice: price,
    note,
    askedAt: now,
    answer: 'waiting',
  });

  const change = `من ${priceText(current.price)} إلى ${priceText(price)} ₪${note ? ` (${note})` : ''}`;
  if (io) io.to(`user:${updated.customerId}`).emit('order_status_changed', { orderId: updated._id, status: 'accepted' });
  await notify(io, {
    userId: updated.customerId,
    orderId: updated._id,
    type: 'order_price_change',
    title: `${driver?.fullName || 'السائق'} غيّر سعر التوصيل`,
    body: `${change}. وافق على السعر الجديد أو ناقشه مع السائق خلال ${ANSWER_MINUTES} دقيقة، وإلا بقي السعر القديم.`,
  });
  return updated;
}

/**
 * The customer answers the driver's new price: [accept] takes it (the
 * commission and the driver's share follow it), otherwise the accepted
 * price stays. Null when no answer is awaited.
 */
async function answerOrderPriceChange({ io, customerId, orderId, accept, seenPrice = null }) {
  const now = new Date();
  const current = await Order.findOne({ _id: orderId, customerId, status: 'accepted' }).lean();
  const change = pendingOrderPriceChange(current, now);
  if (!change) return null;
  // The driver wrote another price after the one on the customer's screen.
  if (accept && seenPrice != null && seenPrice !== change.price) {
    return { priceChanged: true, order: current };
  }

  let set = {};
  let taken = accept;
  if (accept) {
    const driver = await User.findById(current.providerId).select('commissionPaidAt commissionPaid commissionBilling').lean();
    if (isCommissionDue(current, driver)) {
      // The plan and VAT the order was booked with.
      // Taken in the driver's free month: still nothing (services/freeMonth.js).
      const { platformCommission, commissionVat, commissionVatPercent } = current.commissionFree === true
        ? { platformCommission: 0, commissionVat: 0, commissionVatPercent: 0 }
        : bookedCommission(change.price, {
          plan: current.commissionPlan || 'per_order',
          // His own amount as it was when the offer was accepted.
          config: driverCommissionConfig(
            { ...driver, ownCommission: { value: current.commissionOwnRate } }, await getCommissionConfig(),
          ),
          vatPercent: current.commissionVatPercent || 0,
        });
      set = {
        price: change.price,
        platformCommission,
        commissionVat,
        commissionVatPercent,
        providerEarning: Math.round(Math.max(0, change.price - platformCommission) * 100) / 100,
        previousPrice: current.price,
        priceNote: change.note,
      };
    } else {
      // Paid meanwhile: the price stays as it was paid.
      taken = false;
    }
  }
  const updated = await Order.findOneAndUpdate(
    { _id: current._id, customerId, status: 'accepted', pendingPriceAt: current.pendingPriceAt },
    { $set: { ...set, ...CLEARED } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  await priceChangeAnswered({
    kind: 'order',
    subject: updated._id,
    askedAt: current.pendingPriceAt,
    // Said yes, but its commission was paid meanwhile: nothing changed.
    answer: taken ? 'agreed' : accept ? 'closed' : 'refused',
  });

  if (io && updated.providerId) {
    io.to(`user:${updated.providerId}`).emit('order_status_changed', { orderId: updated._id, status: 'accepted' });
  }
  await notify(io, taken ? {
    userId: updated.providerId,
    orderId: updated._id,
    type: 'order_price_accepted',
    title: 'وافق الزبون على السعر الجديد',
    body: `سعر التوصيل الآن ${priceText(updated.price)} ₪.`,
  } : {
    userId: updated.providerId,
    orderId: updated._id,
    type: 'order_price_refused',
    title: 'بقي سعر التوصيل كما هو',
    body: `يبقى السعر ${priceText(updated.price)} ₪ كما قُبل.`,
  });
  return updated;
}

module.exports = {
  ANSWER_MINUTES,
  CLEARED,
  FORGOTTEN,
  MAX_PRICE_NOTE,
  answerOrderPriceChange,
  attachPriceChanges,
  changeOfferPrice,
  noPendingOrderPriceChange,
  pendingOrderPriceChange,
  requestOrderPriceChange,
};
