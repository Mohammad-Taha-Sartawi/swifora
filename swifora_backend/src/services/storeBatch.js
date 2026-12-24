// Up to 3 orders from one store with one driver (the owner, 2026-12-20,
// approved screens «اعتمده وابني»):
//   - a driver whose orders are all from one store, none picked up yet,
//     may offer on more orders of that same store, up to 3 in all;
//   - once they pick one up (its hand-over code) they add no more, and
//     their open offers are closed;
//   - every order stays its own: its codes, commission and insurance;
//   - the customer sees the driver carries other orders of the store
//     before accepting, and the store sees how many it gave that driver.
// Only an app that knows this asks for it (`multiOrder` on the offer and
// on the open orders list); an older app keeps one order at a time.
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { expiredLicenceFilter } = require('./driverLicence');

const MAX_STORE_BATCH = 3;
const ACTIVE = ['accepted', 'fulfilling'];

/** Of [storeOrderIds], the ones of [storeId], as a Set of id strings. */
async function storeOrdersAtStore(storeOrderIds, storeId, session = null) {
  const rows = await StoreOrder.find({ _id: { $in: storeOrderIds }, storeId })
    .select('_id').session(session).lean();
  return new Set(rows.map((row) => String(row._id)));
}

async function storeIdOfStoreOrder(storeOrderId, session = null) {
  if (!storeOrderId) return null;
  const row = await StoreOrder.findById(storeOrderId).select('storeId').session(session).lean();
  return row?.storeId ? String(row.storeId) : null;
}

/**
 * The driver's orders under way, as a batch: null when they have none;
 * otherwise { open, storeId, storeName, count, max }. Open: all are from
 * one store, none picked up, fewer than 3.
 */
async function storeBatchOf(providerId, session = null) {
  if (!providerId) return null;
  const active = await Order.find({ providerId, status: { $in: ACTIVE } })
    .select('status storeOrderId storeName')
    .session(session)
    .lean();
  if (active.length === 0) return null;
  const closed = { open: false, storeId: null, storeName: '', count: active.length, max: MAX_STORE_BATCH };
  if (active.some((order) => !order.storeOrderId || order.status !== 'accepted')) return closed;
  const storeIds = await StoreOrder.find({ _id: { $in: active.map((order) => order.storeOrderId) } })
    .session(session)
    .distinct('storeId');
  if (storeIds.length !== 1) return closed;
  return {
    open: active.length < MAX_STORE_BATCH,
    storeId: String(storeIds[0]),
    storeName: active[0].storeName || '',
    count: active.length,
    max: MAX_STORE_BATCH,
  };
}

/**
 * Whether a driver who has orders under way may take [order] ({ storeOrderId })
 * too: their batch is open and it is from the same store. Returns the batch
 * when so, else null.
 */
async function joinableBatch(providerId, order, session = null) {
  if (!order?.storeOrderId) return null;
  const batch = await storeBatchOf(providerId, session);
  if (!batch?.open) return null;
  const storeId = await storeIdOfStoreOrder(order.storeOrderId, session);
  return storeId && storeId === batch.storeId ? batch : null;
}

/** The ids of the store's orders open to drivers' offers (delivery orders). */
async function openOrdersOfStore(storeId) {
  const rows = await StoreOrder.find({ storeId, status: 'ready', orderId: { $ne: null } })
    .select('orderId').lean();
  return rows.map((row) => row.orderId);
}

/** The open orders a driver with [batch] may still offer on: none unless open. */
async function openOrdersFor(batch) {
  return batch?.open ? openOrdersOfStore(batch.storeId) : [];
}

/** An order _id condition ([idCondition], e.g. its $nin) kept to [orderIds] too. */
function narrowToOrders(idCondition, orderIds) {
  return { ...(idCondition || {}), $in: orderIds };
}

/** What the driver's app is told: { open, storeName, count, max }, or null. */
function batchView(batch) {
  return batch ? { open: batch.open, storeName: batch.storeName, count: batch.count, max: batch.max } : null;
}

/**
 * Map<driver id, how many of their orders under way are from [storeId]>,
 * for [providerIds].
 */
async function activeCountsAtStore(providerIds, storeId) {
  const ids = [...new Set((providerIds || []).filter(Boolean).map(String))];
  const counts = new Map();
  if (ids.length === 0 || !storeId) return counts;
  const active = await Order.find({ providerId: { $in: ids }, status: { $in: ACTIVE }, storeOrderId: { $ne: null } })
    .select('providerId storeOrderId').lean();
  if (active.length === 0) return counts;
  const atStore = await storeOrdersAtStore(active.map((order) => order.storeOrderId), storeId);
  for (const order of active) {
    if (!atStore.has(String(order.storeOrderId))) continue;
    const key = String(order.providerId);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

/**
 * Of the driver's other open offers [offers] (each { _id, multiOrder,
 * orderId: { storeOrderId } }), the ids that stay open after they were
 * accepted on an order of [storeId] and now have [countAfter] orders:
 * offers from the new app on the same store while fewer than 3.
 */
async function offersKeptAfterAcceptance(offers, { storeId, countAfter }, session = null) {
  const kept = new Set();
  if (!storeId || countAfter >= MAX_STORE_BATCH) return kept;
  const candidates = (offers || []).filter((offer) => offer.multiOrder === true && offer.orderId?.storeOrderId);
  if (candidates.length === 0) return kept;
  const sameStore = await storeOrdersAtStore(
    candidates.map((offer) => offer.orderId.storeOrderId),
    storeId,
    session,
  );
  for (const offer of candidates) {
    if (sameStore.has(String(offer.orderId.storeOrderId))) kept.add(String(offer._id));
  }
  return kept;
}

/**
 * The driver picked an order up: they take no more orders, so their open
 * offers are closed as busy. Returns the ids of the orders those offers
 * were on (to reopen those left without an offer).
 */
async function closeOffersAfterPickup(providerId) {
  const offers = await Offer.find({ providerId, status: 'pending' }).select('_id orderId').lean();
  if (offers.length === 0) return [];
  await Offer.updateMany(
    { _id: { $in: offers.map((offer) => offer._id) }, status: 'pending' },
    { $set: { status: 'rejected', rejectionReason: 'provider_unavailable', rejectedAt: new Date() } },
  );
  return [...new Set(offers.map((offer) => String(offer.orderId)))];
}

/**
 * Drivers to tell about a new delivery order of [storeId]: those waiting at
 * the store with an open batch whose app knows it (their accepted offer
 * came from it). Their ids.
 */
async function driversWaitingAtStore(storeId) {
  if (!storeId) return [];
  const storeOrderIds = (await StoreOrder.find({ storeId, status: 'ready', orderId: { $ne: null }, pickedUpAt: null })
    .select('_id').lean()).map((row) => row._id);
  if (storeOrderIds.length === 0) return [];
  const orders = await Order.find({ storeOrderId: { $in: storeOrderIds }, status: 'accepted', providerId: { $ne: null } })
    .select('_id providerId').lean();
  const result = [];
  // Not one whose licence ran out since: he finishes what he has.
  const expired = new Set((await User.find({ _id: { $in: orders.map((order) => order.providerId) }, ...expiredLicenceFilter() })
    .select('_id').lean()).map((driver) => String(driver._id)));
  for (const providerId of new Set(orders.map((order) => String(order.providerId)))) {
    if (expired.has(providerId)) continue;
    const own = orders.filter((order) => String(order.providerId) === providerId).map((order) => order._id);
    const newApp = await Offer.exists({ providerId, orderId: { $in: own }, status: 'accepted', multiOrder: true });
    if (!newApp) continue;
    const batch = await storeBatchOf(providerId);
    if (batch?.open && batch.storeId === String(storeId)) result.push(providerId);
  }
  return result;
}

module.exports = {
  MAX_STORE_BATCH,
  storeBatchOf,
  joinableBatch,
  storeIdOfStoreOrder,
  openOrdersOfStore,
  openOrdersFor,
  narrowToOrders,
  batchView,
  activeCountsAtStore,
  offersKeptAfterAcceptance,
  closeOffersAfterPickup,
  driversWaitingAtStore,
};
