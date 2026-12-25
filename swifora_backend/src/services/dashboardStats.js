// The figures of the dashboard's home and «أرقام» pages (routes/adminApi.js
// GET /stats). They read many collections, and every open dashboard asks for
// them on each change and every minute, so all share one answer for
// CACHE_MS; «fresh» (after an action in the dashboard) reads them again.
// What the sidebar badges count (reports, deletion requests…) is not here:
// those are always read as they are.
const User = require('../models/User');
const Order = require('../models/Order');
const Store = require('../models/Store');
const PushToken = require('../models/PushToken');
const Device = require('../models/Device');
const { splitCommission } = require('./commissionLedger');
const { reportPeriod, commissionTotal } = require('./commissionReport');
const { orderStatBoundaries, normalizeOrderTypeCounts } = require('./orderStats');
const { placesHere, readWhole } = require('./placeScope');

const CACHE_MS = 45 * 1000;
const BOOKED = ['accepted', 'fulfilling', 'completed'];

// Real accounts: not deleted, not a «حساب عرض» (services/demoKits.js).
const LIVE_ACCOUNT = Object.freeze({ deleted: { $ne: true }, demoKitId: null });

/**
 * «المستحق»: what the drivers owe the platform and how many of them, exactly
 * as the commissions page (routes/adminCommissions.js): each driver alone
 * with splitCommission (services/commissionLedger.js), so what one driver is
 * owed never lowers what another owes, and the subscription and the insurance
 * he collected are counted.
 */
async function driverDues() {
  const drivers = await User.find({ role: 'provider', ...LIVE_ACCOUNT })
    .select('commissionPaid commissionPaidAt commissionAdjustment insuranceDue')
    .lean();
  const byDriver = new Map(drivers.map((driver) => [String(driver._id), []]));
  // What a driver owes is over all his orders, those of other governorates too.
  const orders = await readWhole(['Order'], () => Order.find({
    providerId: { $in: drivers.map((driver) => driver._id) },
    status: { $in: BOOKED },
    platformCommission: { $ne: 0 },
  }).select('providerId platformCommission commissionBookedAt acceptedAt completedAt createdAt').lean());
  for (const order of orders) byDriver.get(String(order.providerId))?.push(order);

  let pendingAmount = 0;
  let pendingDrivers = 0;
  for (const driver of drivers) {
    const { unpaid } = splitCommission(byDriver.get(String(driver._id)), driver);
    if (unpaid > 0) {
      pendingAmount += unpaid;
      pendingDrivers += 1;
    }
  }
  return { pendingAmount: Math.round(pendingAmount * 100) / 100, pendingDrivers };
}

async function accountCounts() {
  const count = (filter) => User.countDocuments({ ...LIVE_ACCOUNT, ...filter });
  const [totalDrivers, activeDrivers, inactiveDrivers, totalUsers, activeUsers] = await Promise.all([
    count({ role: 'provider' }),
    // Drivers who kept receiving orders enabled.
    count({ role: 'provider', status: 'active', isAvailable: { $ne: false } }),
    // Drivers who switched themselves unavailable for new orders.
    count({ role: 'provider', status: 'active', isAvailable: false }),
    count({ role: 'customer' }),
    count({ role: 'customer', status: 'active' }),
  ]);
  return {
    totalDrivers, activeDrivers, inactiveDrivers, totalUsers, activeUsers, inactiveUsers: totalUsers - activeUsers,
  };
}

/** The approved stores, and how many have opened themselves for orders. */
async function storeCounts() {
  const demoStoreOwners = await User.distinct('_id', { role: 'store', demoKitId: { $ne: null } });
  const [totalStores, openStores] = await Promise.all([
    Store.countDocuments({ userId: { $nin: demoStoreOwners } }),
    Store.countDocuments({ open: true, userId: { $nin: demoStoreOwners } }),
  ]);
  return { totalStores, openStores, closedStores: totalStores - openStores };
}

/**
 * The phones the accounts use (only to show: the owner, 2026-12-18): an
 * account counts once per kind of phone, known from where the app registered
 * for notifications or from the phone id it sends (models/Device.js).
 */
async function phoneCounts() {
  const phoneUsers = {};
  await Promise.all(['android', 'ios', 'web'].map(async (platform) => {
    const [fromPush, fromDevice] = await Promise.all([
      PushToken.distinct('userId', { platform }),
      Device.distinct('users.userId', { platform }),
    ]);
    const ids = [...new Set([...fromPush, ...fromDevice].map(String))];
    phoneUsers[platform] = ids.length
      ? await User.countDocuments({ _id: { $in: ids }, ...LIVE_ACCOUNT })
      : 0;
  }));
  return phoneUsers;
}

/** This month's orders by type (and today's), in Palestine days. */
async function orderCounts(now) {
  const { startOfToday, startOfMonth } = orderStatBoundaries(now);
  return normalizeOrderTypeCounts(await Order.aggregate([
    { $match: { createdAt: { $gte: startOfMonth }, demoKitId: null } },
    {
      $group: {
        _id: '$type',
        month: { $sum: 1 },
        today: { $sum: { $cond: [{ $gte: ['$createdAt', startOfToday] }, 1, 0] } },
        accepted: { $sum: { $cond: [{ $in: ['$status', BOOKED] }, 1, 0] } },
      },
    },
  ]));
}

async function computeStats(now = new Date()) {
  // Platform commission booked today and this month (Palestine time),
  // see services/commissionReport.js.
  const today = reportPeriod('today', now);
  const [accounts, stores, phoneUsers, orderTypeCounts, dues, todayCommission, monthCommission] = await Promise.all([
    accountCounts(),
    storeCounts(),
    phoneCounts(),
    orderCounts(now),
    driverDues(),
    commissionTotal(today),
    commissionTotal(reportPeriod('month', now)),
  ]);
  return {
    accounts: { ...accounts, orderTypeCounts, phoneUsers },
    stores,
    money: {
      totalCommission: todayCommission.total,
      ...dues,
      monthCommission: monthCommission.total,
      commissionOrdersToday: todayCommission.orders,
      commissionOrdersMonth: monthCommission.orders,
      commissionDate: { year: today.year, month: today.month, day: today.day, timeZone: today.timeZone },
    },
  };
}

/** One answer for everybody for CACHE_MS; asked at once, computed once. */
function createStatsCache({ compute = computeStats, maxAgeMs = CACHE_MS, clock = Date.now } = {}) {
  let kept = null; // { at, value }
  let running = null; // { at, promise }
  return async function stats({ fresh = false } = {}) {
    if (!fresh && kept && clock() - kept.at < maxAgeMs) return kept.value;
    // One that is being computed will do, unless it may have missed the
    // action this one comes after.
    if (running && !fresh) return running.promise;
    const at = clock();
    const mine = { at, promise: compute() };
    running = mine;
    try {
      const value = await mine.promise;
      if (!kept || kept.at <= at) kept = { at, value };
      return value;
    } finally {
      if (running === mine) running = null;
    }
  };
}

const sharedStats = createStatsCache();
/** The figures; a staff member of some governorates gets theirs, worked out for him, never the shared answer. */
const dashboardStats = (options) => (placesHere() ? computeStats() : sharedStats(options));

module.exports = {
  CACHE_MS, computeStats, createStatsCache, dashboardStats, driverDues,
};
