// Orders from stores (docs/stores/requirements.md, "Flow of a store order").
// The order goes to the store first; the store accepts it and writes the
// goods price (or refuses it); the customer agrees (or cancels); the store
// prepares it and presses "جاهز للتسليم". Only then is a delivery order made
// and sent to the drivers as if the customer had asked for a delivery: from
// there on it is an ordinary order (offers, acceptance, delivery), so the
// usual order flow is not changed by stores at all.
//
// Every step is one conditional update on the current status, so two taps
// (or the customer and the store at once) can never both win.
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { createUserNotification } = require('./mobileNotifications');
const { announceOrderToDrivers } = require('./orderAnnouncement');
const { recordActivity } = require('./accountActivity');
const { executeTransaction } = require('./transaction');
const { arabicAreaName } = require('./locationCatalog');
const {
  PRIMARY_GOVERNORATES,
  canonicalGovernorate,
  governorateKey,
} = require('./registrationLocation');

const MAX_DESCRIPTION = 1000;
const MAX_LOCATION = 500;
const MAX_REFUSE_REASON = 200;
// A goods price in shekels: more than 0, at most 10,000, two decimals.
const MAX_GOODS_PRICE = 10000;

/** A goods price rounded to agorot, or null when it is not a valid one. */
function goodsPriceOf(value) {
  const price = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  const rounded = Math.round(price * 100) / 100;
  return rounded > 0 && rounded <= MAX_GOODS_PRICE ? rounded : null;
}

function priceText(price) {
  return Number.isInteger(price) ? String(price) : price.toFixed(2);
}

/** "something changed, reload it" for the open apps of both sides. */
function emitChanged(io, storeOrder, { isNew = false } = {}) {
  if (!io || !storeOrder) return;
  const payload = { id: String(storeOrder._id), status: storeOrder.status };
  io.to(`user:${storeOrder.customerId}`).emit('store_orders_changed', payload);
  io.to(`user:${storeOrder.storeUserId}`).emit('store_orders_changed', payload);
  // The store's app plays the new-order sound.
  if (isNew) io.to(`user:${storeOrder.storeUserId}`).emit('store_order_new', payload);
}

function notify(io, { userId, storeOrder, orderId, type, title, body }) {
  return createUserNotification({
    io,
    userId,
    // A store order's notification carries the store order's id; once it is
    // ready, the delivery order's (the customer opens its offers).
    orderId: orderId || storeOrder._id,
    type,
    title,
    body,
  }).catch((error) => {
    console.error('Store order notification failed:', error.message);
  });
}

/**
 * The delivery order for a ready store order, as the customer's own order
 * would be: their area, or, for a store in another governorate, that
 * governorate (sent only to drivers of the customer's governorate who are
 * there now, as for any order from another governorate).
 */
async function deliveryOrderFields(storeOrder, store, customer) {
  const customerGovernorate = governorateKey(customer);
  const storeGovernorate = canonicalGovernorate(store.governorate);
  const crossGovernorate = Boolean(
    storeGovernorate
    && customerGovernorate
    && storeGovernorate !== customerGovernorate
    && PRIMARY_GOVERNORATES.includes(storeGovernorate),
  );
  const storePlace = [
    await arabicAreaName(store.governorate),
    await arabicAreaName(store.area),
  ].filter(Boolean).filter((part, index, all) => all.indexOf(part) === index).join(' - ');
  const mapLink = `https://www.google.com/maps/search/?api=1&query=${store.location.lat},${store.location.lng}`;
  const price = priceText(storeOrder.goodsPrice);
  const description = [
    `طلبية من متجر «${store.name}»${storePlace ? ` (${storePlace})` : ''}:`,
    storeOrder.description,
    `ثمن البضاعة ${price} ₪: يدفعه السائق للمتجر عند الاستلام، ويأخذه من الزبون مع أجرة التوصيل.`,
    `موقع المتجر: ${mapLink}`,
  ].join('\n');

  return {
    customerId: storeOrder.customerId,
    type: 'product',
    description,
    phone: storeOrder.phone,
    area: crossGovernorate ? storeGovernorate : (customer.area || store.area),
    governorate: crossGovernorate ? storeGovernorate : (customerGovernorate || storeGovernorate),
    governorateLevel: false,
    location: storeOrder.location,
    crossGovernorate,
    customerGovernorate,
    storeOrderId: storeOrder._id,
    storeName: store.name,
    goodsPrice: storeOrder.goodsPrice,
  };
}

/** The store presses "accept" and writes the goods price. */
async function priceStoreOrder({ io, storeUserId, storeOrderId, goodsPrice }) {
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: storeOrderId, storeUserId, status: 'pending' },
    { $set: { status: 'priced', goodsPrice, pricedAt: new Date() } },
    { new: true },
  ).lean();
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_priced',
    title: `${store?.name || 'المتجر'} حدّد السعر`,
    body: `ثمن البضاعة ${priceText(goodsPrice)} ₪. وافق على السعر ليبدأ المتجر بالتحضير.`,
  });
  return updated;
}

/** The store refuses a new order (before pricing it). */
async function refuseStoreOrder({ io, storeUserId, storeOrderId, reason = '' }) {
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: storeOrderId, storeUserId, status: 'pending' },
    { $set: { status: 'refused', refuseReason: reason, refusedAt: new Date() } },
    { new: true },
  ).lean();
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_refused',
    title: `${store?.name || 'المتجر'} اعتذر عن طلبك`,
    body: reason || 'لم يستطع المتجر تلبية طلبك. يمكنك الطلب من متجر آخر.',
  });
  return updated;
}

/** The customer agrees to the price: the store starts preparing. */
async function agreeToStoreOrder({ io, customerId, storeOrderId }) {
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: storeOrderId, customerId, status: 'priced' },
    { $set: { status: 'preparing', agreedAt: new Date() } },
    { new: true },
  ).lean();
  if (!updated) return null;
  emitChanged(io, updated);
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_agreed',
    title: 'وافق الزبون على السعر',
    body: `ابدأ بتحضير الطلب: ${updated.description}`.slice(0, 300),
  });
  return updated;
}

/** The customer cancels before agreeing to the price. */
async function cancelStoreOrder({ io, customerId, storeOrderId }) {
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: storeOrderId, customerId, status: { $in: ['pending', 'priced'] } },
    { $set: { status: 'cancelled', cancelledAt: new Date() } },
    { new: true },
  ).lean();
  if (!updated) return null;
  emitChanged(io, updated);
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_cancelled',
    title: 'ألغى الزبون الطلب',
    body: updated.description.slice(0, 300),
  });
  return updated;
}

/**
 * The store presses "جاهز للتسليم": its part is over. In one transaction
 * the store order becomes ready and the delivery order is made; then the
 * drivers are told about it and the customer is notified.
 */
async function markStoreOrderReady({ io, storeUserId, storeOrderId }) {
  const current = await StoreOrder.findOne({ _id: storeOrderId, storeUserId, status: 'preparing' }).lean();
  if (!current) return null;
  const [store, customer] = await Promise.all([
    Store.findById(current.storeId).lean(),
    User.findById(current.customerId).select('area governorate').lean(),
  ]);
  if (!store || !customer) return null;
  const fields = await deliveryOrderFields(current, store, customer);

  const result = await executeTransaction({
    startSession: () => StoreOrder.startSession(),
    work: async (session) => {
      const readyAt = new Date();
      const [order] = await Order.create([{ ...fields, createdAt: readyAt }], { session });
      const updated = await StoreOrder.findOneAndUpdate(
        { _id: current._id, storeUserId, status: 'preparing' },
        { $set: { status: 'ready', readyAt, orderId: order._id } },
        { new: true, session },
      ).lean();
      // The customer or a second tap got there first: nothing is made.
      if (!updated) throw Object.assign(new Error('store order moved on'), { storeOrderMoved: true });
      return { order, storeOrder: updated };
    },
  }).catch((error) => {
    if (error?.storeOrderMoved) return null;
    throw error;
  });
  if (!result) return null;

  const { order, storeOrder } = result;
  await recordActivity({
    type: 'order_created',
    at: order.createdAt,
    by: 'customer',
    orderId: order._id,
    customerId: order.customerId,
    meta: { orderType: order.type, area: order.area, governorate: order.governorate, storeOrderId: String(storeOrder._id) },
  });
  announceOrderToDrivers(io, order).catch((error) => {
    console.error('Store order announcement failed:', error.message);
  });
  emitChanged(io, storeOrder);
  notify(io, {
    userId: storeOrder.customerId,
    storeOrder,
    orderId: order._id,
    type: 'store_order_ready',
    title: 'طلبيتك جاهزة للتسليم',
    body: `أرسلناها للسائقين، وستصلك عروضهم للتوصيل من ${store.name}.`,
  });
  return { storeOrder, order };
}

module.exports = {
  MAX_DESCRIPTION,
  MAX_GOODS_PRICE,
  MAX_LOCATION,
  MAX_REFUSE_REASON,
  agreeToStoreOrder,
  cancelStoreOrder,
  deliveryOrderFields,
  emitChanged,
  goodsPriceOf,
  markStoreOrderReady,
  notify,
  priceStoreOrder,
  priceText,
  refuseStoreOrder,
};
