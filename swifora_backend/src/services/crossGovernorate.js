// Drivers working outside their own governorate.
//
// A driver may opt in to receive orders while in another governorate. Their
// app then sends a GPS fix every 10 minutes while it runs, and each fix
// records the governorate the driver is in (`currentGovernorate`).
//
//  * The customer's home shows how many drivers are registered in the
//    customer's governorate and how many of them are in other governorates
//    right now (per governorate).
//  * A customer may order from another governorate. Such an order goes only
//    to drivers registered in the customer's governorate who are in the
//    order's governorate right now; the drivers who work in that governorate
//    are not sent it. Before choosing them, every opted-in driver of the
//    customer's governorate is asked for a fresh location.

const User = require('../models/User');
const Order = require('../models/Order');
const {
  canonicalGovernorate,
  governorateAliases,
} = require('./registrationLocation');
const { getGovernorates, nearestGovernorate } = require('./locationCatalog');
const { sendDataPushToUsers } = require('./pushNotifications');
const { licenceValidFilter } = require('./driverLicence');
const { recentlySeenFilter } = require('./driverPresence');
const { driverVehicleFilter } = require('./vehicleMatch');
const { NOT_FORBIDDEN } = require('./outsideRule');

// Opted-in drivers send their location every 10 minutes, also when their app
// is closed: the server wakes the app with a silent push.
const LOCATION_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

// A location older than this does not say where the driver is now (two
// missed 10-minute updates).
const FRESH_LOCATION_MS = 20 * 60 * 1000;

// How long the drivers' apps get to send a fresh location before an order
// from another governorate is sent out.
let refreshWaitMs = Number.parseInt(process.env.CROSS_GOVERNORATE_REFRESH_WAIT_MS, 10);
if (!Number.isFinite(refreshWaitMs) || refreshWaitMs < 0) refreshWaitMs = 15000;

function setRefreshWaitMs(ms) {
  refreshWaitMs = ms;
}

const notBlocked = (now) => ({
  $or: [
    { blockedUntil: null },
    { blockedUntil: { $exists: false } },
    { blockedUntil: { $lte: now } },
  ],
});

/**
 * Opted-in drivers of [homeGovernorate] who are working now, the only ones
 * whose phone is woken for a location (owner decision, 2026-12): "receiving
 * orders" on, account not frozen for commission nor blocked, licence not run
 * out, and the app used in the last 24 hours. A driver who is off duty is not located.
 */
function workingOptedInDrivers(now, homeGovernorate) {
  return {
    role: 'provider',
    status: 'active',
    deleted: { $ne: true },
    isAvailable: { $ne: false },
    'commissionBilling.frozenAt': null,
    ...licenceValidFilter(now),
    crossGovernorateOptIn: true,
    ...NOT_FORBIDDEN,
    // Never a «حساب عرض» driver (services/demoKits.js).
    demoKitId: null,
    ...(homeGovernorate ? { governorate: { $in: governorateAliases(homeGovernorate) } } : {}),
    ...recentlySeenFilter(now),
    $and: [notBlocked(now)],
  };
}

/** The governorate (canonical key) a GPS point is in, or '' when unknown. */
async function governorateAt(latitude, longitude) {
  const governorates = await getGovernorates();
  const nearest = nearestGovernorate(governorates, latitude, longitude);
  return nearest ? canonicalGovernorate(nearest) || '' : '';
}

/**
 * Drivers registered in [homeGovernorate] who opted in, are available, and
 * whose fresh location is in another governorate.
 */
function awayDriversFilter(homeGovernorate, now = new Date()) {
  return {
    role: 'provider',
    status: 'active',
    deleted: { $ne: true },
    isAvailable: { $ne: false },
    ...licenceValidFilter(now),
    crossGovernorateOptIn: true,
    ...NOT_FORBIDDEN,
    demoKitId: null,
    governorate: { $in: governorateAliases(homeGovernorate) },
    currentGovernorate: { $nin: ['', null, homeGovernorate] },
    currentGovernorateAt: { $gte: new Date(now.getTime() - FRESH_LOCATION_MS) },
    ...notBlocked(now),
  };
}

/** English names of the governorates, by canonical key. */
async function englishNames() {
  const names = new Map();
  for (const g of await getGovernorates()) {
    const key = canonicalGovernorate(g.name);
    if (key && !names.has(key)) names.set(key, g.name);
  }
  return names;
}

/**
 * For the customer's home: drivers registered in [homeGovernorate], and how
 * many of them are in other governorates right now.
 */
async function awayDriversSummary(homeGovernorate, now = new Date()) {
  if (!homeGovernorate) {
    return { homeGovernorate: '', homeNameEn: '', total: 0, awayTotal: 0, away: [] };
  }
  const [total, groups, names] = await Promise.all([
    User.countDocuments({
      role: 'provider',
      status: 'active',
      deleted: { $ne: true },
      demoKitId: null,
      governorate: { $in: governorateAliases(homeGovernorate) },
    }),
    User.aggregate([
      { $match: awayDriversFilter(homeGovernorate, now) },
      { $group: { _id: '$currentGovernorate', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
    ]),
    englishNames(),
  ]);
  const away = groups.map((g) => ({
    governorate: g._id,
    nameEn: names.get(g._id) || g._id,
    count: g.count,
  }));
  return {
    homeGovernorate,
    homeNameEn: names.get(homeGovernorate) || homeGovernorate,
    total,
    awayTotal: away.reduce((sum, g) => sum + g.count, 0),
    away,
  };
}

/**
 * Asks the working opted-in drivers of [homeGovernorate] for a fresh
 * location: a live event for open apps and a silent push that wakes closed
 * ones.
 */
async function requestLocationRefresh(io, homeGovernorate) {
  if (!homeGovernorate) return 0;
  const drivers = await User.find(workingOptedInDrivers(new Date(), homeGovernorate))
    .select('_id').lean();
  if (io) {
    for (const driver of drivers) {
      io.to(`user:${driver._id}`).emit('location_refresh_requested', {});
    }
  }
  await sendDataPushToUsers(drivers.map((d) => d._id), { type: 'location_refresh' })
    .catch(() => {});
  return drivers.length;
}

/**
 * The 10-minute round: wakes every working opted-in driver whose last
 * location is older than ~10 minutes (an open app already sends its own).
 */
async function refreshStaleDriverLocations(now = new Date()) {
  const due = new Date(now.getTime() - LOCATION_REFRESH_INTERVAL_MS + 60 * 1000);
  const working = workingOptedInDrivers(now);
  const drivers = await User.find({
    ...working,
    $and: [
      ...working.$and,
      {
        $or: [
          { currentGovernorateAt: null },
          { currentGovernorateAt: { $exists: false } },
          { currentGovernorateAt: { $lte: due } },
        ],
      },
    ],
  }).select('_id').lean();
  await sendDataPushToUsers(drivers.map((d) => d._id), { type: 'location_refresh' });
  return drivers.length;
}

let refreshTimer = null;

/** Starts the 10-minute round (once). */
function startLocationRefreshSchedule(isReady = () => true) {
  if (refreshTimer) return;
  refreshTimer = setInterval(() => {
    if (!isReady()) return;
    refreshStaleDriverLocations().catch(() => {});
  }, LOCATION_REFRESH_INTERVAL_MS);
  refreshTimer.unref?.();
}

/** Stops the round (server shutdown). */
function stopLocationRefreshSchedule() {
  clearInterval(refreshTimer);
  refreshTimer = null;
}

/** Drivers who should get the cross-governorate [order], from fresh data. */
async function chooseTargets(order, now = new Date()) {
  const filter = {
    ...awayDriversFilter(order.customerGovernorate, now),
    currentGovernorate: order.governorate,
  };
  // A people order: only the cars the customer asked for (vehicleMatch.js).
  const vehicle = driverVehicleFilter(order);
  if (vehicle) filter.$and = [...(filter.$and || []), vehicle];
  const drivers = await User.find(filter).select('_id').lean();
  return drivers.map((d) => d._id);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Sends out an order from another governorate: refreshes the drivers'
 * locations, chooses the drivers in the order's governorate, records them on
 * the order and tells them. Drivers chosen earlier (an order sent again)
 * keep it. Returns how many drivers were chosen now.
 *
 * [late]: sent by the sweep after the first try never finished; it does not
 * wait for locations again, and the drivers get their full 30 minutes for
 * offers from now.
 */
async function dispatchCrossGovernorateOrder(io, order, { late = false } = {}) {
  await requestLocationRefresh(io, order.customerGovernorate);
  if (!late && refreshWaitMs > 0) await sleep(refreshWaitMs);

  const now = new Date();
  const targets = await chooseTargets(order, now);
  const updated = await Order.findOneAndUpdate(
    {
      _id: order._id,
      status: { $in: ['pending', 'offered'] },
      ...(late ? { crossGovernorateDispatchedAt: null } : {}),
    },
    {
      $addToSet: { targetProviderIds: { $each: targets } },
      $set: {
        crossGovernorateDispatchedAt: now,
        ...(late ? { offersWaitFrom: now } : {}),
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return 0;

  // Lazy: orderAnnouncement calls back into this module.
  const { announceOrderToDrivers } = require('./orderAnnouncement');
  await announceOrderToDrivers(io, updated, { targetsReady: true });
  return targets.length;
}

// The first try waits 15 seconds in memory: an order still not sent a
// minute after it was made lost it (the server restarted, or it failed).
const LATE_DISPATCH_AFTER_MS = 60 * 1000;

/**
 * Orders from another governorate whose drivers were never chosen: sent
 * now (from the order sweep), oldest first. Returns how many.
 */
async function dispatchLateCrossGovernorateOrders(io, { now = new Date(), limit = 20 } = {}) {
  const late = await Order.find({
    crossGovernorate: true,
    crossGovernorateDispatchedAt: null,
    status: { $in: ['pending', 'offered'] },
    createdAt: { $lte: new Date(now.getTime() - LATE_DISPATCH_AFTER_MS) },
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean();
  for (const order of late) {
    await dispatchCrossGovernorateOrder(io, order, { late: true });
  }
  return late.length;
}

module.exports = {
  FRESH_LOCATION_MS,
  LATE_DISPATCH_AFTER_MS,
  dispatchLateCrossGovernorateOrders,
  LOCATION_REFRESH_INTERVAL_MS,
  refreshStaleDriverLocations,
  startLocationRefreshSchedule,
  stopLocationRefreshSchedule,
  setRefreshWaitMs,
  governorateAt,
  awayDriversFilter,
  awayDriversSummary,
  requestLocationRefresh,
  chooseTargets,
  dispatchCrossGovernorateOrder,
};
