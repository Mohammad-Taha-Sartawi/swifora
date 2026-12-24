// «تقرير المنصة» (the owner, 2026-12-24): the platform's numbers for any
// period, beside the same number of days before it and the same days of the
// month before. Every figure keeps the definition the dashboard already has:
//
// orders      by the day they were made, without the «حساب عرض» ones, as
//             «طلبات هذا الشهر» on «أرقام المنصة» (services/dashboardStats.js);
// accounts    not deleted, no «حساب عرض», as its counts of accounts, by the
//             day they signed up; a store by the day it was approved, since
//             only then it is counted there;
// drivers     who worked: whose offer was accepted in the period, the drivers
//             listed in «تقرير العمولة»;
// commission  booked in the period: the drivers' orders as the home cards
//             (commissionTotal), and the rest as the accountant's sheet
//             (services/commissionMonthExport.js platformIncome). Beside it,
//             what was given back to customers (services/customerRefunds.js)
//             and what is left of the income after it, and what orders were
//             let off (services/commissionExemptions.js), which is not in the
//             income any more.
const DeliveryReturn = require('../models/DeliveryReturn');
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { exemptedInPeriod } = require('./commissionExemptions');
const { platformIncome } = require('./commissionMonthExport');
const { bookedInPeriodPipeline } = require('./commissionReport');
const { refundedInPeriod } = require('./customerRefunds');
const { RETURN_REASONS } = require('./deliveryReturns');
const { CUSTOMER_DELETED_REASON } = require('./orderState');
const { ORDER_TYPES } = require('./orderStats');
const { resolveRegistrationLocation } = require('./registrationLocation');
const { previousRange, rangeView, sameDaysLastMonth } = require('./reportRange');
const { demoStoreOwners } = require('./storeSalesReport');
const { STORE_ORDER_NOT_COMPLETED } = require('./storeOrderSales');

const TOP_REASONS = 12;

// Where an order stands now, in the order the dashboard lists them.
const RESULTS = Object.freeze({
  completed: 'تمّت',
  underway: 'مع السائق الآن',
  waiting: 'بتستنى سائق',
  cancelledByCustomer: 'ألغاها الزبون',
  cancelledByStoreItself: 'ألغاها المتجر (طلب سائق لحاله)',
  cancelledByAdmin: 'ألغاها الفريق',
  // Both ends of goods the customer did not take (services/storeReturns.js).
  cancelledByStore: 'ما استلمها الزبون (رجعت للمتجر أو ضلت مع السائق)',
  customerDeleted: 'انلغت مع حذف حساب الزبون',
  cancelledUnknown: 'انلغت، ومش مسجّل مين لغاها',
  expired: 'ما لقت سائق',
});

function resultOf({ status, cancelledBy, customerDeleted, byStore }) {
  if (status === 'completed' || status === 'expired') return status;
  if (status === 'cancelled') {
    if (cancelledBy === 'admin') return 'cancelledByAdmin';
    if (cancelledBy === 'store') return 'cancelledByStore';
    if (customerDeleted) return 'customerDeleted';
    // Until 2026-12-24 a deleted customer's orders ended with nobody written
    // on them, as every cancelled order did before 2026-12-03.
    if (!cancelledBy) return 'cancelledUnknown';
    return byStore ? 'cancelledByStoreItself' : 'cancelledByCustomer';
  }
  return status === 'pending' || status === 'offered' ? 'waiting' : 'underway';
}

const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** The orders made in the period, by type, result and governorate. */
async function orderFigures(within) {
  const made = { createdAt: within, demoKitId: null };
  const [rows, reasons] = await Promise.all([
    Order.aggregate([
      { $match: made },
      {
        $group: {
          _id: {
            type: '$type',
            status: '$status',
            cancelledBy: '$cancelledBy',
            customerDeleted: { $eq: ['$cancelReason', CUSTOMER_DELETED_REASON] },
            // The driver a store ordered for itself.
            byStore: { $gt: ['$byStore', null] },
            governorate: '$governorate',
            area: '$area',
          },
          count: { $sum: 1 },
        },
      },
    ]),
    Order.aggregate([
      { $match: { ...made, status: 'cancelled' } },
      { $group: { _id: { $ifNull: ['$cancelReason', ''] }, count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
    ]),
  ]);
  const results = Object.fromEntries(Object.keys(RESULTS).map((key) => [key, 0]));
  const types = Object.fromEntries(ORDER_TYPES.map((type) => [type, { total: 0, completed: 0 }]));
  const governorates = new Map();
  let total = 0;
  rows.forEach(({ _id: row, count }) => {
    const result = resultOf(row);
    const done = result === 'completed' ? count : 0;
    total += count;
    results[result] += count;
    if (types[row.type]) {
      types[row.type].total += count;
      types[row.type].completed += done;
    }
    const { governorate } = resolveRegistrationLocation(row);
    const place = governorates.get(governorate) || { orders: 0, completed: 0 };
    place.orders += count;
    place.completed += done;
    governorates.set(governorate, place);
  });
  // The long tail of the team's own words is one line.
  const shown = reasons.slice(0, TOP_REASONS).map((row) => ({ label: String(row._id).trim() || 'بدون سبب مكتوب', count: row.count }));
  const rest = reasons.slice(TOP_REASONS).reduce((sum, row) => sum + row.count, 0);
  if (rest > 0) shown.push({ label: 'أسباب ثانية', count: rest });
  return {
    total,
    completed: results.completed,
    completedPercent: percent(results.completed, total),
    results,
    types,
    cancelReasons: shown,
    governorates,
  };
}

/** The orders drivers said they could not deliver, by why. */
async function returnFigures(within, demoAccounts) {
  const rows = await DeliveryReturn.aggregate([
    { $match: { createdAt: within, providerId: { $nin: demoAccounts } } },
    { $group: { _id: '$reason', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ]);
  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    reasons: rows.map((row) => ({ label: RETURN_REASONS[row._id] || RETURN_REASONS.other, count: row.count })),
  };
}

/** Who signed up in the period, and in which governorate. */
async function newAccounts(within, demoStores) {
  const [rows, stores] = await Promise.all([
    User.aggregate([
      { $match: { role: { $in: ['customer', 'provider'] }, createdAt: within, deleted: { $ne: true }, demoKitId: null } },
      { $group: { _id: { role: '$role', governorate: '$governorate', area: '$area' }, count: { $sum: 1 } } },
    ]),
    Store.aggregate([
      { $match: { approvedAt: within, userId: { $nin: demoStores } } },
      { $group: { _id: '$governorate', count: { $sum: 1 } } },
    ]),
  ]);
  const totals = { customers: 0, drivers: 0, stores: 0 };
  const governorates = new Map();
  const add = (record, kind, count) => {
    totals[kind] += count;
    const { governorate } = resolveRegistrationLocation(record);
    const place = governorates.get(governorate) || { customers: 0, drivers: 0, stores: 0 };
    place[kind] += count;
    governorates.set(governorate, place);
  };
  rows.forEach(({ _id: row, count }) => add(row, row.role === 'provider' ? 'drivers' : 'customers', count));
  stores.forEach((row) => add({ governorate: row._id }, 'stores', row.count));
  return { ...totals, governorates };
}

/** The customers who ordered (a driver or from a store) and the drivers who worked. */
async function activeAccounts(range, within, demoStores) {
  const [ordered, bought, worked] = await Promise.all([
    Order.aggregate([
      // A driver a store ordered for itself is not a customer's order.
      { $match: { createdAt: within, demoKitId: null, byStore: null } },
      { $group: { _id: '$customerId' } },
    ]),
    StoreOrder.aggregate([
      { $match: { createdAt: within, storeUserId: { $nin: demoStores } } },
      { $group: { _id: '$customerId' } },
    ]),
    Order.aggregate([
      ...bookedInPeriodPipeline(range),
      { $group: { _id: '$providerId' } },
      { $count: 'drivers' },
    ]),
  ]);
  return {
    customers: new Set([...ordered, ...bought].map((row) => String(row._id))).size,
    drivers: worked[0]?.drivers || 0,
  };
}

/** What customers sent to the stores in the period, answered or not. */
async function storeOrderFigures(within, demoStores) {
  const made = { createdAt: within, storeUserId: { $nin: demoStores } };
  const [total, notCompleted] = await Promise.all([
    StoreOrder.countDocuments(made),
    StoreOrder.countDocuments({ ...made, ...STORE_ORDER_NOT_COMPLETED }),
  ]);
  return { total, notCompleted };
}

function governorateRows(orders, accounts) {
  const names = new Set([...orders.keys(), ...accounts.keys()]);
  return [...names].map((name) => ({
    name,
    orders: 0,
    completed: 0,
    customers: 0,
    drivers: 0,
    stores: 0,
    ...orders.get(name),
    ...accounts.get(name),
  })).sort((a, b) => b.orders - a.orders || b.customers - a.customers || a.name.localeCompare(b.name, 'ar'));
}

/** The platform's income of [range], what it gave back and its net. */
async function incomeFigures(range) {
  const [income, refunds, exempted] = await Promise.all([
    platformIncome(range), refundedInPeriod(range), exemptedInPeriod(range),
  ]);
  return {
    ...income,
    refunds: refunds.total,
    net: Math.round((income.total - refunds.total) * 100) / 100,
    exempted: Math.round((exempted.drivers + exempted.stores) * 100) / 100,
  };
}

async function periodFigures(range, { withMoney, demoStores, demoAccounts }) {
  const within = { $gte: range.from, $lt: range.to };
  const [orders, returns, accounts, active, storeOrders, commission] = await Promise.all([
    orderFigures(within),
    returnFigures(within, demoAccounts),
    newAccounts(within, demoStores),
    activeAccounts(range, within, demoStores),
    storeOrderFigures(within, demoStores),
    withMoney ? incomeFigures(range) : null,
  ]);
  const { governorates: orderPlaces, ...orderNumbers } = orders;
  const { governorates: accountPlaces, ...newNumbers } = accounts;
  return {
    range: rangeView(range),
    orders: orderNumbers,
    storeOrders,
    returns,
    newAccounts: newNumbers,
    active,
    governorates: governorateRows(orderPlaces, accountPlaces),
    ...(commission ? { commission } : {}),
  };
}

/**
 * The report of [range] (services/reportRange.js): its figures, those of the
 * period before it, and of the same days last month when that is another
 * period (null otherwise). Without [withMoney] no commission is in it.
 */
async function platformReport({ range, withMoney }) {
  const [demoStores, demoAccounts] = await Promise.all([
    demoStoreOwners(),
    User.distinct('_id', { demoKitId: { $ne: null } }),
  ]);
  const options = { withMoney, demoStores, demoAccounts };
  const before = previousRange(range);
  const lastMonth = sameDaysLastMonth(range);
  const another = lastMonth && !(lastMonth.fromDay === before.fromDay && lastMonth.toDay === before.toDay);
  // One period after the other: a year three times is enough work at once.
  const now = await periodFigures(range, options);
  const previous = await periodFigures(before, options);
  const sameLastMonth = another ? await periodFigures(lastMonth, options) : null;
  const { cancelledUnknown, ...labels } = RESULTS;
  const old = [now, previous, sameLastMonth].some((period) => period?.orders.results.cancelledUnknown > 0);
  return {
    // Only old orders have nobody written on them: its line shows with them.
    resultLabels: old ? RESULTS : labels,
    now,
    previous,
    sameLastMonth,
    // Today is in it: compared with whole days, its last one is not over.
    unfinished: range.to > new Date(),
    moneyHidden: !withMoney,
  };
}

module.exports = { platformReport };
