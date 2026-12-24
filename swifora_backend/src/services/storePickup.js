// «استلام من المحل» (docs/stores/self-pickup-spec.md): the customer takes a
// store order at the store himself, with no driver.
//
// - The owner's switch (AppFeature 'storePickup'), off until switched on in
//   the dashboard.
// - Which store can take such orders: one whose app knows them. A store app
//   that does says so with `pickup=1` when it asks for its orders; a phone
//   seen asking without it runs an old app, and while one is known the
//   store is not offered pickup (the order could not be finished there).
// - What a pickup order is and where it stands, for the views.
//
// Read by the order flow (storeOrders.js, storeHandover.js, insurance.js),
// so it requires none of them.
const AppFeature = require('../models/AppFeature');
const Store = require('../models/Store');
const { requestDevice } = require('./deviceIdentity');

const KEY = 'storePickup';
const CACHE_MS = 5000;
// From when the store may press «الزبون ما إجا», after «جاهز».
const PICKUP_NO_SHOW_MS = 60 * 60 * 1000;
// A pickup nobody closed is closed by the server, as not sold (0: never).
const PICKUP_AUTO_CLOSE_MS = 24 * 60 * 60 * 1000;
// How long after a pickup was closed as not sold its store lines are
// still checked (services/storePickupFlow.js, runPickupSweep).
const PICKUP_VOID_REPAIR_MS = 48 * 60 * 60 * 1000;
// An old store app seen on a phone counts as "in use" this long after its
// last request.
const LEGACY_APP_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const LEGACY_DEVICES_MAX = 10;
const APP_STAMP_EVERY_MS = 10 * 60 * 1000;
// Kept in a pickup's [location]: it has no delivery address, and old apps
// print the address.
const PICKUP_LOCATION_TEXT = 'استلام من المحل';
const PICKUP_NO_SHOW_REASON = 'الزبون لم يحضر لاستلام الطلب';
const PICKUP_AUTO_CLOSE_REASON = 'لم يؤكّد المتجر تسليم الطلب خلال 24 ساعة';

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

// ---- The switch ---------------------------------------------------------------

let cached = null;
let cachedAt = 0;

function stateOf(doc) {
  return {
    enabled: doc?.enabled === true,
    updatedAt: doc?.updatedAt || null,
  };
}

/** { enabled, updatedAt }, cached for a few seconds. No document: off. */
async function storePickupSettings({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const doc = await AppFeature.findOne({ key: KEY }).lean();
  cached = stateOf(doc);
  cachedAt = Date.now();
  return cached;
}

/** The dashboard's { enabled }: { value } or { error }. */
function storePickupInput(body) {
  const enabled = body?.enabled;
  if (typeof enabled !== 'boolean') return { error: 'حدد هل الاستلام من المحل مفعّل.' };
  return { value: { enabled } };
}

async function setStorePickup({ enabled }) {
  const doc = await AppFeature.findOneAndUpdate(
    { key: KEY },
    { $set: { enabled, updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  cached = stateOf(doc);
  cachedAt = Date.now();
  return cached;
}

function resetStorePickupCacheForTesting() {
  cached = null;
  cachedAt = 0;
}

// ---- A pickup order -------------------------------------------------------------

/**
 * A store order waiting since [field], at [since] or before; one put back
 * after it ended by mistake (services/orderUndo.js) counts from then.
 */
function waitedSince(field, since) {
  return { [field]: { $lte: since }, waitsFrom: { $not: { $gt: since } } };
}

/** Orders from before the field, and 'delivery', are deliveries. */
function isPickup(storeOrder) {
  return storeOrder?.fulfillment === 'pickup';
}

/** A pickup the customer has not taken yet: ready, and not closed. */
function openPickupFilter() {
  return { status: 'ready', fulfillment: 'pickup', deliveryClosedAt: null };
}

/**
 * Where a pickup stands once it is ready: 'waiting_customer', 'handed_over'
 * («تم التسليم») or 'no_show' («الزبون ما إجا»); null before, and for a
 * delivery.
 */
function pickupStage(storeOrder) {
  if (!isPickup(storeOrder)) return null;
  if (storeOrder.noShowAt) return 'no_show';
  if (storeOrder.status !== 'ready') return null;
  return storeOrder.handedOverAt ? 'handed_over' : 'waiting_customer';
}

/** From when the store may press «الزبون ما إجا», or null before «جاهز». */
function noShowAllowedAt(storeOrder) {
  return storeOrder?.readyAt
    ? new Date(new Date(storeOrder.readyAt).getTime() + PICKUP_NO_SHOW_MS)
    : null;
}

/** What both apps are sent of a pickup (`pickup` of the order's view). */
function pickupView(storeOrder) {
  const stage = pickupStage(storeOrder);
  return {
    stage,
    readyAt: storeOrder.readyAt || null,
    handedOverAt: storeOrder.handedOverAt || null,
    noShowAt: storeOrder.noShowAt || null,
    noShowAllowedAt: stage === 'waiting_customer' ? noShowAllowedAt(storeOrder) : null,
    // What the customer pays the store at the counter: the goods, the
    // insurance and the debt part; null until the store wrote its price.
    collectTotal: storeOrder.goodsPrice == null
      ? null
      : round2((Number(storeOrder.goodsPrice) || 0)
        + (Number(storeOrder.insuranceFee) || 0)
        + (Number(storeOrder.debtCharge) || 0)),
  };
}

/**
 * The number the customer gave, for the store of a pickup (the owner,
 * 2026-12-23): no driver calls them, so the store does. Only once the price
 * is agreed and until the order closes; '' otherwise and on any delivery,
 * where the number goes to the driver alone.
 */
function customerPhoneForStore(storeOrder) {
  if (!isPickup(storeOrder)) return '';
  const agreed = storeOrder.status === 'preparing'
    || (pickupStage(storeOrder) === 'waiting_customer' && !storeOrder.deliveryClosedAt);
  return agreed ? storeOrder.phone || '' : '';
}

// ---- Which app the store runs ---------------------------------------------------

/** The phones seen running an old store app that still count as in use. */
function legacyDevicesInUse(store, now = new Date()) {
  const list = Array.isArray(store?.pickupApp?.legacyDevices) ? store.pickupApp.legacyDevices : [];
  return list.filter((entry) => entry?.at
    && now.getTime() - new Date(entry.at).getTime() < LEGACY_APP_WINDOW_MS);
}

/**
 * Whether the store's app can handle a pickup: an app that knows them asked
 * for the store's orders at least once, and no phone still runs an old one.
 */
function storeAppReady(store, now = new Date()) {
  if (!store?.pickupApp?.capableAt) return false;
  return legacyDevicesInUse(store, now).length === 0;
}

/**
 * Whether a customer may order a pickup at [store] now: the switch is on
 * and the store's app can handle it. The one place that decides it.
 */
async function pickupAvailableFor(store, { now } = {}) {
  return (await storePickupSettings()).enabled && storeAppReady(store, now);
}

/** The phone of a request: the id that outlives a reinstall when there is one. */
function deviceKey(req) {
  const ids = requestDevice(req).ids;
  return ids.find((id) => id.kind === 'android')?.hash
    || ids.find((id) => id.kind === 'install')?.hash
    || '';
}

/**
 * Notes which app the store of a request runs: [capable] (by default the
 * `pickup=1` of its orders list) stamps the store and takes this phone off
 * its old phones; otherwise the phone is added to them, or stamped again.
 * Written at most every 10 minutes per phone. Never throws.
 */
async function noteStoreApp(req, { capable = req.query?.pickup === '1', now = new Date() } = {}) {
  try {
    const device = deviceKey(req);
    const store = await Store.findOne({ userId: req.userId }).select('pickupApp').lean();
    if (!store) return;
    const app = store.pickupApp || {};
    const list = Array.isArray(app.legacyDevices) ? app.legacyDevices : [];
    const mine = list.find((entry) => (entry.device || '') === device);
    const fresh = (at) => at && now.getTime() - new Date(at).getTime() < APP_STAMP_EVERY_MS;
    if (capable) {
      const update = {};
      if (!fresh(app.capableAt)) update.$set = { 'pickupApp.capableAt': now };
      // This phone ran the old app and now runs the new one: it was updated.
      // Only its own entry goes. '' (a build that sent no id) is nobody's.
      if (device && mine) update.$pull = { 'pickupApp.legacyDevices': { device } };
      if (Object.keys(update).length) await Store.updateOne({ _id: store._id }, update);
      return;
    }
    if (mine && fresh(mine.at)) return;
    if (mine) {
      await Store.updateOne(
        { _id: store._id, 'pickupApp.legacyDevices.device': device },
        { $set: { 'pickupApp.legacyDevices.$.at': now } },
      );
      return;
    }
    // A phone not in the list yet. The $ne guard keeps two requests at the
    // same moment from adding it twice; the newest LEGACY_DEVICES_MAX are kept.
    await Store.updateOne(
      { _id: store._id, 'pickupApp.legacyDevices.device': { $ne: device } },
      {
        $push: {
          'pickupApp.legacyDevices': {
            $each: [{ device, at: now }], $sort: { at: -1 }, $slice: LEGACY_DEVICES_MAX,
          },
        },
      },
    );
  } catch (error) {
    console.error('Store app capability note failed:', error.message);
  }
}

/**
 * The team says the store's old phones are gone (sold, lost, thrown away).
 * Answers how many were on record.
 */
async function clearLegacyStoreApps(storeId) {
  const before = await Store.findOneAndUpdate(
    { _id: storeId },
    { $set: { 'pickupApp.legacyDevices': [] } },
    { returnDocument: 'before', projection: { pickupApp: 1 } },
  ).lean();
  const list = before?.pickupApp?.legacyDevices;
  return Array.isArray(list) ? list.length : 0;
}

/** The store's file in the dashboard: which app it runs. Never a phone's hash. */
function storeAppView(store, now = new Date()) {
  const inUse = legacyDevicesInUse(store, now);
  const lastOldAt = inUse.reduce(
    (latest, entry) => (!latest || new Date(entry.at) > new Date(latest) ? entry.at : latest),
    null,
  );
  return {
    ready: storeAppReady(store, now),
    capableAt: store?.pickupApp?.capableAt || null,
    oldPhones: inUse.length,
    lastOldAt,
  };
}

module.exports = {
  APP_STAMP_EVERY_MS,
  LEGACY_APP_WINDOW_MS,
  LEGACY_DEVICES_MAX,
  PICKUP_AUTO_CLOSE_MS,
  PICKUP_AUTO_CLOSE_REASON,
  PICKUP_LOCATION_TEXT,
  PICKUP_NO_SHOW_MS,
  PICKUP_NO_SHOW_REASON,
  PICKUP_VOID_REPAIR_MS,
  clearLegacyStoreApps,
  customerPhoneForStore,
  isPickup,
  legacyDevicesInUse,
  noShowAllowedAt,
  noteStoreApp,
  openPickupFilter,
  pickupAvailableFor,
  pickupStage,
  pickupView,
  resetStorePickupCacheForTesting,
  setStorePickup,
  storeAppReady,
  storeAppView,
  storePickupInput,
  storePickupSettings,
  waitedSince,
};function isPickup(storeOrder) {
  return storeOrder?.fulfillment === 'pickup';
}

/** A pickup the customer has not taken yet: ready, and not closed. */
function openPickupFilter() {
  return { status: 'ready', fulfillment: 'pickup', deliveryClosedAt: null };
}

/**
 * Where a pickup stands once it is ready: 'waiting_customer', 'handed_over'
 * («تم التسليم») or 'no_show' («الزبون ما إجا»); null before, and for a
 * delivery.
 */
function pickupStage(storeOrder) {
  if (!isPickup(storeOrder)) return null;
  if (storeOrder.noShowAt) return 'no_show';
  if (storeOrder.status !== 'ready') return null;
  return storeOrder.handedOverAt ? 'handed_over' : 'waiting_customer';
}

/** From when the store may press «الزبون ما إجا», or null before «جاهز». */
function noShowAllowedAt(storeOrder) {
  return storeOrder?.readyAt
    ? new Date(new Date(storeOrder.readyAt).getTime() + PICKUP_NO_SHOW_MS)
    : null;
}

/** What both apps are sent of a pickup (`pickup` of the order's view). */
function pickupView(storeOrder) {
  const stage = pickupStage(storeOrder);
  return {
    stage,
    readyAt: storeOrder.readyAt || null,
    handedOverAt: storeOrder.handedOverAt || null,
    noShowAt: storeOrder.noShowAt || null,
    noShowAllowedAt: stage === 'waiting_customer' ? noShowAllowedAt(storeOrder) : null,
    // What the customer pays the store at the counter: the goods, the
    // insurance and the debt part; null until the store wrote its price.
    collectTotal: storeOrder.goodsPrice == null
      ? null
      : round2((Number(storeOrder.goodsPrice) || 0)
        + (Number(storeOrder.insuranceFee) || 0)
        + (Number(storeOrder.debtCharge) || 0)),
  };
}

/**
 * The number the customer gave, for the store of a pickup (the owner,
 * 2026-12-23): no driver calls them, so the store does. Only once the price
 * is agreed and until the order closes; '' otherwise and on any delivery,
 * where the number goes to the driver alone.
 */
function customerPhoneForStore(storeOrder) {
  if (!isPickup(storeOrder)) return '';
  const agreed = storeOrder.status === 'preparing'
    || (pickupStage(storeOrder) === 'waiting_customer' && !storeOrder.deliveryClosedAt);
  return agreed ? storeOrder.phone || '' : '';
}

// ---- Which app the store runs ---------------------------------------------------

/** The phones seen running an old store app that still count as in use. */
function legacyDevicesInUse(store, now = new Date()) {
  const list = Array.isArray(store?.pickupApp?.legacyDevices) ? store.pickupApp.legacyDevices : [];
  return list.filter((entry) => entry?.at
    && now.getTime() - new Date(entry.at).getTime() < LEGACY_APP_WINDOW_MS);
}

/**
 * Whether the store's app can handle a pickup: an app that knows them asked
 * for the store's orders at least once, and no phone still runs an old one.
 */
function storeAppReady(store, now = new Date()) {
  if (!store?.pickupApp?.capableAt) return false;
  return legacyDevicesInUse(store, now).length === 0;
}

/**
 * Whether a customer may order a pickup at [store] now: the switch is on
 * and the store's app can handle it. The one place that decides it.
 */
async function pickupAvailableFor(store, { now } = {}) {
  return (await storePickupSettings()).enabled && storeAppReady(store, now);
}

/** The phone of a request: the id that outlives a reinstall when there is one. */
function deviceKey(req) {
  const ids = requestDevice(req).ids;
  return ids.find((id) => id.kind === 'android')?.hash
    || ids.find((id) => id.kind === 'install')?.hash
    || '';
}

/**
 * Notes which app the store of a request runs: [capable] (by default the
 * `pickup=1` of its orders list) stamps the store and takes this phone off
 * its old phones; otherwise the phone is added to them, or stamped again.
 * Written at most every 10 minutes per phone. Never throws.
 */
async function noteStoreApp(req, { capable = req.query?.pickup === '1', now = new Date() } = {}) {
  try {
    const device = deviceKey(req);
    const store = await Store.findOne({ userId: req.userId }).select('pickupApp').lean();
    if (!store) return;
    const app = store.pickupApp || {};
    const list = Array.isArray(app.legacyDevices) ? app.legacyDevices : [];
    const mine = list.find((entry) => (entry.device || '') === device);
    const fresh = (at) => at && now.getTime() - new Date(at).getTime() < APP_STAMP_EVERY_MS;
    if (capable) {
      const update = {};
      if (!fresh(app.capableAt)) update.$set = { 'pickupApp.capableAt': now };
      // This phone ran the old app and now runs the new one: it was updated.
      // Only its own entry goes. '' (a build that sent no id) is nobody's.
      if (device && mine) update.$pull = { 'pickupApp.legacyDevices': { device } };
      if (Object.keys(update).length) await Store.updateOne({ _id: store._id }, update);
      return;
    }
    if (mine && fresh(mine.at)) return;
    if (mine) {
      await Store.updateOne(
        { _id: store._id, 'pickupApp.legacyDevices.device': device },
        { $set: { 'pickupApp.legacyDevices.$.at': now } },
      );
      return;
    }
    // A phone not in the list yet. The $ne guard keeps two requests at the
    // same moment from adding it twice; the newest LEGACY_DEVICES_MAX are kept.
    await Store.updateOne(
      { _id: store._id, 'pickupApp.legacyDevices.device': { $ne: device } },
      {
        $push: {
          'pickupApp.legacyDevices': {
            $each: [{ device, at: now }], $sort: { at: -1 }, $slice: LEGACY_DEVICES_MAX,
          },
        },
      },
    );
  } catch (error) {
    console.error('Store app capability note failed:', error.message);
  }
}

/**
 * The team says the store's old phones are gone (sold, lost, thrown away).
 * Answers how many were on record.
 */
async function clearLegacyStoreApps(storeId) {
  const before = await Store.findOneAndUpdate(
    { _id: storeId },
    { $set: { 'pickupApp.legacyDevices': [] } },
    { returnDocument: 'before', projection: { pickupApp: 1 } },
  ).lean();
  const list = before?.pickupApp?.legacyDevices;
  return Array.isArray(list) ? list.length : 0;
}

/** The store's file in the dashboard: which app it runs. Never a phone's hash. */
function storeAppView(store, now = new Date()) {
  const inUse = legacyDevicesInUse(store, now);
  const lastOldAt = inUse.reduce(
    (latest, entry) => (!latest || new Date(entry.at) > new Date(latest) ? entry.at : latest),
    null,
  );
  return {
    ready: storeAppReady(store, now),
    capableAt: store?.pickupApp?.capableAt || null,
    oldPhones: inUse.length,
    lastOldAt,
  };
}

module.exports = {
  APP_STAMP_EVERY_MS,
  LEGACY_APP_WINDOW_MS,
  LEGACY_DEVICES_MAX,
  PICKUP_AUTO_CLOSE_MS,
  PICKUP_AUTO_CLOSE_REASON,
  PICKUP_LOCATION_TEXT,
  PICKUP_NO_SHOW_MS,
  PICKUP_NO_SHOW_REASON,
  PICKUP_VOID_REPAIR_MS,
  clearLegacyStoreApps,
  customerPhoneForStore,
  isPickup,
  legacyDevicesInUse,
  noShowAllowedAt,
  noteStoreApp,
  openPickupFilter,
  pickupAvailableFor,
  pickupStage,
  pickupView,
  resetStorePickupCacheForTesting,
  setStorePickup,
  storeAppReady,
  storeAppView,
  storePickupInput,
  storePickupSettings,
  waitedSince,
};
