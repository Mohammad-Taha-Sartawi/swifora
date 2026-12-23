// What stops a store's account from being deleted, from the stores page or
// on the store's own request (services/accountDeletion.js):
// - an order still with it (waiting for its price, the customer, or being
//   prepared, or a ready «استلام من المحل» the customer has not taken
//   yet): those customers would be left waiting;
// - goods out with a driver or on their way back: only the store can
//   confirm getting them back (full-app review, 2026-12-09);
// - money it owes the platform: the debt would be lost with it.
const StoreOrder = require('../models/StoreOrder');
const Order = require('../models/Order');
const { deliveryStage } = require('./storeHandover');
const { openPickupFilter } = require('./storePickup');
const storeBilling = require('./storeBilling');
const { isWorthAsking } = require('./wholeShekels');

const ACTIVE_STORE_ORDER = ['pending', 'priced', 'preparing'];
const OUT_WITH_DRIVER = ['waiting_driver', 'driver_on_way', 'picked_up', 'returning'];

/**
 * Orders still with [store]: not delivered and not ended. A pickup stays
 * with it until it hands it over or says the customer did not come.
 */
async function activeStoreOrders(store) {
  return StoreOrder.countDocuments({
    storeId: store._id,
    $or: [{ status: { $in: ACTIVE_STORE_ORDER } }, openPickupFilter()],
  });
}

/** Ready orders whose delivery or returned goods are still on the way. */
async function storeOrdersOutWithDriver(store) {
  const ready = await StoreOrder.find({ storeId: store._id, status: 'ready', returnedAt: null }).lean();
  if (ready.length === 0) return 0;
  const deliveries = await Order.find({ _id: { $in: ready.map((row) => row.orderId).filter(Boolean) } })
    .select('status').lean();
  const deliveryById = new Map(deliveries.map((row) => [String(row._id), row]));
  return ready.filter((row) => OUT_WITH_DRIVER
    .includes(deliveryStage(row, deliveryById.get(String(row.orderId))))).length;
}

/**
 * Why [store] cannot be deleted now, as { code, message, count }, or null
 * when it can.
 */
async function storeDeletionBlock(store) {
  const active = await activeStoreOrders(store);
  if (active > 0) {
    return {
      code: 'STORE_HAS_ACTIVE_ORDERS',
      count: active,
      message: `لا يمكن حذف المتجر لأن عنده ${active} طلب لم يُسلَّم بعد. انتظر حتى ينتهي أو يُلغى، أو جمّد المتجر بدل الحذف.`,
    };
  }
  const out = await storeOrdersOutWithDriver(store);
  if (out > 0) {
    return {
      code: 'STORE_HAS_OPEN_DELIVERIES',
      count: out,
      message: `لا يمكن حذف المتجر لأن عنده ${out} طلب جاهز لم ينتهِ توصيله أو بضاعته في طريق العودة. انتظر حتى ينتهي، أو جمّد المتجر بدل الحذف.`,
    };
  }
  const owed = await storeBilling.balanceOf(store._id);
  // Under one shekel never blocks (services/wholeShekels.js).
  if (isWorthAsking(owed)) {
    return {
      code: 'STORE_OWES',
      count: 0,
      owed,
      message: `لا يمكن حذف المتجر لأن عليه ${owed} ₪ للمنصة. سجّل دفعها، أو أسقطها بتعديل من الإدارة مع السبب، ثم احذفه.`,
    };
  }
  return null;
}

module.exports = {
  ACTIVE_STORE_ORDER,
  activeStoreOrders,
  storeOrdersOutWithDriver,
  storeDeletionBlock,
};
