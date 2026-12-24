// A store owner ordering a driver directly, like a customer (the owner,
// 2026-12-17): the order belongs to the store's account (customerId), and
// drivers see who it is from — the store's name, photo, section and stars —
// instead of a customer's name.
const Store = require('../models/Store');
const StoreSection = require('../models/StoreSection');
const { ratingSummary } = require('./storeRatings');

/** The accounts that own direct orders: customers, and stores (2026-12-17). */
const ORDER_OWNER_ROLES = ['customer', 'store'];

/**
 * The store of a store account, with what an order keeps of it, or null
 * when the account has no store.
 */
async function storeRequesterFor(userId) {
  const store = await Store.findOne({ userId })
    .select('name sectionId governorate area location logo directOrdersBlock')
    .lean();
  if (!store) return null;
  const section = store.sectionId
    ? await StoreSection.findById(store.sectionId).select('name').lean()
    : null;
  return {
    store,
    byStore: {
      storeId: store._id,
      name: store.name,
      sectionName: section?.name || '',
      logoUrl: store.logo?.url || '',
    },
  };
}

/**
 * The store's photo and stars as they are now, on orders from a store
 * (drivers' lists). Orders not from a store are left as they are.
 */
async function attachStoreRequesters(orders) {
  const ids = [...new Set(
    orders.map((order) => order?.byStore?.storeId?.toString()).filter(Boolean),
  )];
  if (ids.length === 0) return orders;
  const stores = await Store.find({ _id: { $in: ids } })
    .select('logo ratingSum ratingCount')
    .lean();
  const byId = new Map(stores.map((store) => [store._id.toString(), store]));
  for (const order of orders) {
    const store = byId.get(order?.byStore?.storeId?.toString());
    if (!store) continue;
    order.byStore = {
      ...order.byStore,
      logoUrl: store.logo?.url || '',
      rating: ratingSummary(store),
    };
  }
  return orders;
}

module.exports = { ORDER_OWNER_ROLES, storeRequesterFor, attachStoreRequesters };
