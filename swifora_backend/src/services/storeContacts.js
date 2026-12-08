// Phone numbers the store and the driver of a store order exchange
// (docs/stores/requirements.md): the driver sees the store's number from
// the moment the order shows up, to call it while picking the goods up;
// the store sees the driver's name and number once the customer accepted
// the driver's offer. The customer's own number keeps its usual masking.
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { primaryPhoneOf } = require('./phoneNumbers');

// The delivery order's statuses in which it has a driver.
const DRIVER_STATUSES = new Set(['accepted', 'fulfilling', 'completed']);

/**
 * Adds `store: { name, phone, location, area, publicId, verified }` to each delivery order that
 * comes from a store order, in place. Returns the orders.
 */
async function attachStoreContacts(orders) {
  const storeOrderIds = [...new Set(orders
    .map((order) => order && order.storeOrderId && String(order.storeOrderId))
    .filter(Boolean))];
  if (storeOrderIds.length === 0) return orders;
  const storeOrders = await StoreOrder.find({ _id: { $in: storeOrderIds } }).select('storeId').lean();
  const storeIdOf = new Map(storeOrders.map((row) => [String(row._id), String(row.storeId)]));
  const stores = await Store.find({ _id: { $in: [...new Set(storeIdOf.values())] } })
    .select('name phone location area governorate userId').lean();
  const owners = await User.find({ _id: { $in: stores.map((store) => store.userId) } })
    .select('publicId accountVerified').lean();
  const ownerMap = new Map(owners.map((owner) => [String(owner._id), owner]));
  const storeMap = new Map(stores.map((store) => [String(store._id), store]));
  for (const order of orders) {
    if (!order || !order.storeOrderId) continue;
    const store = storeMap.get(storeIdOf.get(String(order.storeOrderId)));
    if (!store) continue;
    order.store = {
      name: store.name,
      phone: store.phone || '',
      location: store.location,
      area: store.area || '',
      governorate: store.governorate || '',
      publicId: ownerMap.get(String(store.userId))?.publicId || '',
      verified: ownerMap.get(String(store.userId))?.accountVerified === true,
    };
  }
  return orders;
}

/**
 * Map<delivery order id, { name, phone }> of the drivers of [orders] (each
 * { _id, status, providerId }) that have one.
 */
async function driversOfOrders(orders) {
  const withDriver = orders.filter((order) => order && order.providerId && DRIVER_STATUSES.has(order.status));
  if (withDriver.length === 0) return new Map();
  const drivers = await User.find({ _id: { $in: [...new Set(withDriver.map((order) => String(order.providerId)))] } })
    .select('fullName phone phoneNumbers publicId').lean();
  const driverMap = new Map(drivers.map((driver) => [String(driver._id), driver]));
  const result = new Map();
  for (const order of withDriver) {
    const driver = driverMap.get(String(order.providerId));
    if (!driver) continue;
    result.set(String(order._id), {
      name: String(driver.fullName || '').trim(),
      phone: primaryPhoneOf(driver),
      // For a report about the driver ("إبلاغ" on the store's order).
      publicId: driver.publicId || '',
    });
  }
  return result;
}

/**
 * The delivery order of a store order changed (a driver was accepted or
 * taken back, the delivery started, ended or came back): the open apps of
 * the store and the customer reload the store order, so the store sees its
 * driver at once. [order] is the delivery order or its id. Never throws.
 */
async function emitStoreDeliveryChanged(io, order) {
  if (!io || !order) return;
  try {
    const storeOrderId = order.storeOrderId !== undefined
      ? order.storeOrderId
      : (await Order.findById(order._id || order).select('storeOrderId').lean())?.storeOrderId;
    if (!storeOrderId) return;
    const storeOrder = await StoreOrder.findById(storeOrderId).select('customerId storeUserId status').lean();
    if (!storeOrder) return;
    const payload = { id: String(storeOrder._id), status: storeOrder.status };
    io.to(`user:${storeOrder.customerId}`).emit('store_orders_changed', payload);
    io.to(`user:${storeOrder.storeUserId}`).emit('store_orders_changed', payload);
  } catch (error) {
    console.error('Store delivery update failed:', error.message);
  }
}

module.exports = { attachStoreContacts, driversOfOrders, emitStoreDeliveryChanged, DRIVER_STATUSES };
