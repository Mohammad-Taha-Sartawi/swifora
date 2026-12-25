// «مبيعات المتاجر» (the owner, 2026-12-24): what the stores sold in any
// period, all of them or one. The rules are the ones the store itself sees
// in «مبيعاتي» (services/storeCart.js salesFigures), so the figures agree:
// an order is sold when its customer agreed to the price (agreedAt in the
// period) and it was not cancelled or brought back; one that did not go
// through counts on the day it was made. Sales are the goods prices agreed,
// after the store's discount and without the delivery. The «حساب عرض»
// stores are left out (services/demoKits.js).
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { SOLD_STORE_ORDER, STORE_ORDER_NOT_COMPLETED } = require('./storeOrderSales');
const { PICKUP_AUTO_CLOSE_REASON } = require('./storePickup');

const TOP_ITEMS = 20;
const TOP_STORES = 20;

// Why an order did not go through, in the order the dashboard lists them.
const NOT_COMPLETED = Object.freeze({
  refused: 'رفضها المتجر',
  refusedByTeam: 'رفضها الفريق بدل المتجر',
  storeSilent: 'المتجر ما رد بالوقت',
  customerSilent: 'الزبون ما وافق على السعر بالوقت',
  customer: 'ألغاها الزبون',
  store: 'ألغاها المتجر',
  admin: 'ألغاها الفريق',
  afterReady: 'انلغت بعد ما صارت جاهزة',
  returned: 'رجعت للمتجر',
  noShow: 'الزبون ما إجا ياخذها',
  notReceived: 'وصّلها المتجر بنفسه والزبون ما استلمها',
  pickupUnconfirmed: 'استلام من المحل، والمتجر ما أكّد التسليم',
  ownUnconfirmed: 'بيوصّلها المتجر بنفسه، وما أكّد التسليم',
  undelivered: 'ما لقت سائق يوصّلها',
});

// «بوصّلها أنا»: the store delivers it itself.
const OWN_DELIVERY = Object.freeze({ $eq: ['$fulfillment', 'store'] });

const NOT_COMPLETED_WHY = Object.freeze({
  $switch: {
    branches: [
      { case: { $and: [{ $eq: ['$status', 'refused'] }, { $eq: ['$refusedBy', 'admin'] }] }, then: 'refusedByTeam' },
      { case: { $eq: ['$status', 'refused'] }, then: 'refused' },
      { case: { $and: [{ $eq: ['$status', 'expired'] }, { $eq: ['$expiredWaitingFor', 'customer'] }] }, then: 'customerSilent' },
      { case: { $eq: ['$status', 'expired'] }, then: 'storeSilent' },
      // Both close the order as cancelled, by the store or by the team
      // (services/storePickupFlow.js closePickupUnsold): asked first.
      { case: { $and: [{ $gt: ['$noShowAt', null] }, OWN_DELIVERY] }, then: 'notReceived' },
      { case: { $gt: ['$noShowAt', null] }, then: 'noShow' },
      { case: { $and: [{ $eq: ['$cancelReason', PICKUP_AUTO_CLOSE_REASON] }, OWN_DELIVERY] }, then: 'ownUnconfirmed' },
      { case: { $eq: ['$cancelReason', PICKUP_AUTO_CLOSE_REASON] }, then: 'pickupUnconfirmed' },
      {
        case: { $eq: ['$status', 'cancelled'] },
        then: { $ifNull: ['$cancelledBy', 'customer'] },
      },
      { case: { $gt: ['$returnedAt', null] }, then: 'returned' },
      // By the customer or by the team: the order does not say which.
      { case: { $gt: ['$deliveryCancelledAt', null] }, then: 'afterReady' },
    ],
    default: 'undelivered',
  },
});

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const sum = (field) => ({ $sum: { $ifNull: [field, 0] } });

/** The accounts of the «حساب عرض» stores. */
const demoStoreOwners = () => User.distinct('_id', { role: 'store', demoKitId: { $ne: null } });

const SOLD_FIGURES = Object.freeze({
  orders: { $sum: 1 },
  sales: sum('$goodsPrice'),
  discounts: sum('$discount'),
});

function soldTotals(match) {
  return StoreOrder.aggregate([
    { $match: match },
    {
      $group: {
        _id: null,
        ...SOLD_FIGURES,
        // Handed over; or refused at the door and kept by the driver, which
        // the store was paid for.
        done: { $sum: { $cond: [{ $or: [{ $gt: ['$deliveredAt', null] }, { $gt: ['$returnRefusedAt', null] }] }, 1, 0] } },
        pickup: { $sum: { $cond: [{ $eq: ['$fulfillment', 'pickup'] }, 1, 0] } },
        ownDelivery: { $sum: { $cond: [OWN_DELIVERY, 1, 0] } },
      },
    },
  ]);
}

/** The items sold most, from the orders made from a store's list. */
function topItems(match) {
  return StoreOrder.aggregate([
    { $match: { ...match, kind: 'cart' } },
    { $unwind: '$items' },
    {
      $group: {
        _id: '$items.itemId',
        name: { $last: '$items.name' },
        sellBy: { $last: '$items.sellBy' },
        storeId: { $last: '$storeId' },
        quantity: { $sum: '$items.quantity' },
        orders: { $sum: 1 },
        sales: { $sum: '$items.lineTotal' },
      },
    },
    { $sort: { quantity: -1, sales: -1, _id: 1 } },
    { $limit: TOP_ITEMS },
  ]);
}

function topStores(match, withMoney) {
  return StoreOrder.aggregate([
    { $match: match },
    { $group: { _id: '$storeId', ...SOLD_FIGURES } },
    { $sort: withMoney ? { sales: -1, orders: -1, _id: 1 } : { orders: -1, _id: 1 } },
    { $limit: TOP_STORES },
  ]);
}

function notCompleted(match) {
  return StoreOrder.aggregate([
    { $match: match },
    { $group: { _id: NOT_COMPLETED_WHY, count: { $sum: 1 } } },
  ]);
}

/**
 * The report of [range] (services/reportRange.js) for the store account
 * [storeUserId], or for every store. Without [withMoney] no amount is in it.
 */
async function storeSalesReport({ range, storeUserId = null, withMoney }) {
  const whose = storeUserId ? { storeUserId } : { storeUserId: { $nin: await demoStoreOwners() } };
  const within = { $gte: range.from, $lt: range.to };
  const sold = { ...whose, agreedAt: within, ...SOLD_STORE_ORDER };
  const [totalRows, itemRows, storeRows, missedRows] = await Promise.all([
    soldTotals(sold),
    topItems(sold),
    storeUserId ? [] : topStores(sold, withMoney),
    notCompleted({ ...whose, createdAt: within, ...STORE_ORDER_NOT_COMPLETED }),
  ]);
  const totals = totalRows[0] || { orders: 0, done: 0, pickup: 0, ownDelivery: 0, sales: 0, discounts: 0 };
  const storeIds = [...itemRows.map((row) => row.storeId), ...storeRows.map((row) => row._id)];
  const stores = await Store.find({ _id: { $in: storeIds } }).select('name').lean();
  const nameOf = new Map(stores.map((store) => [String(store._id), store.name]));
  const storeOf = (id) => ({ storeId: String(id), storeName: nameOf.get(String(id)) || 'متجر محذوف', storeDeleted: !nameOf.has(String(id)) });
  const amounts = (figures) => (withMoney ? figures : {});
  const missed = new Map(missedRows.map((row) => [row._id, row.count]));

  return {
    orders: totals.orders,
    done: totals.done,
    onTheWay: totals.orders - totals.done,
    pickup: totals.pickup,
    ownDelivery: totals.ownDelivery,
    notCompleted: missedRows.reduce((total, row) => total + row.count, 0),
    notCompletedWhy: Object.entries(NOT_COMPLETED)
      .filter(([key]) => missed.has(key))
      .map(([key, label]) => ({ key, label, count: missed.get(key) })),
    ...amounts({
      sales: round2(totals.sales),
      discounts: round2(totals.discounts),
      averageOrder: totals.orders > 0 ? round2(totals.sales / totals.orders) : 0,
    }),
    topItems: itemRows.map((row) => ({
      itemId: String(row._id),
      name: row.name,
      ...storeOf(row.storeId),
      byWeight: row.sellBy === 'weight',
      quantity: Math.round(row.quantity * 1000) / 1000,
      orders: row.orders,
      ...amounts({ sales: round2(row.sales) }),
    })),
    topStores: storeRows.map((row) => ({
      ...storeOf(row._id),
      orders: row.orders,
      ...amounts({ sales: round2(row.sales), discounts: round2(row.discounts) }),
    })),
    moneyHidden: !withMoney,
  };
}

module.exports = { demoStoreOwners, storeSalesReport };
