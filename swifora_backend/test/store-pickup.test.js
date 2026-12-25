// «استلام من المحل» (docs/stores/self-pickup-spec.md): the rules that need no
// database: which store app can take a pickup, where a pickup stands, the
// owner's switch and its input, and that a pickup never has a delivery
// stage. The whole flow on a real database:
// integration/store-pickup.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'swifora-store-pickup-test-jwt-secret-2026-12-p7';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'swifora-store-pickup-test-session-secret-2026-12-q4';

const AppFeature = require('../src/models/AppFeature');
const StoreOrder = require('../src/models/StoreOrder');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const Notification = require('../src/models/Notification');
const storePickup = require('../src/services/storePickup');
const { deliveryStage, withDriverFilter } = require('../src/services/storeHandover');
const { canRateStoreOrder } = require('../src/services/storeRatings');
const adminAlerts = require('../src/services/adminAlerts');
const {
  ALL_PERMISSIONS,
  PERMISSION_LABELS,
  requiredPermission,
  ruleFor,
} = require('../src/services/adminPermissions');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = new Date('2026-12-22T10:00:00.000Z');
const ago = (ms) => new Date(NOW.getTime() - ms);

// AppFeature.findOne stubbed: [doc] is what the database holds.
function withDatabase(doc, fn) {
  const original = AppFeature.findOne;
  const filters = [];
  AppFeature.findOne = (filter) => ({
    lean: async () => {
      filters.push(filter);
      return doc;
    },
  });
  storePickup.resetStorePickupCacheForTesting();
  return Promise.resolve(fn(filters)).finally(() => {
    AppFeature.findOne = original;
    storePickup.resetStorePickupCacheForTesting();
  });
}

const store = (pickupApp) => (pickupApp === undefined ? {} : { pickupApp });
const phone = (device, at) => ({ device, at });

test('the owner decided an hour before «الزبون ما إجا»; the other limits', () => {
  assert.equal(storePickup.PICKUP_NO_SHOW_MS, HOUR);
  assert.equal(storePickup.PICKUP_AUTO_CLOSE_MS, 24 * HOUR);
  assert.equal(storePickup.PICKUP_VOID_REPAIR_MS, 48 * HOUR);
  assert.equal(storePickup.LEGACY_APP_WINDOW_MS, 30 * DAY);
  assert.equal(storePickup.LEGACY_DEVICES_MAX, 10);
  assert.equal(storePickup.PICKUP_LOCATION_TEXT, 'استلام من المحل');
  assert.equal(storePickup.PICKUP_NO_SHOW_REASON, 'الزبون لم يحضر لاستلام الطلب');
  assert.equal(storePickup.PICKUP_AUTO_CLOSE_REASON, 'لم يؤكّد المتجر تسليم الطلب خلال 24 ساعة');
});

test('which store app can take a pickup: a capable app was seen and no phone still runs an old one', () => {
  const ready = (pickupApp) => storePickup.storeAppReady(store(pickupApp), NOW);
  const inUse = (pickupApp) => storePickup.legacyDevicesInUse(store(pickupApp), NOW).length;

  // A store from before the field, or one no capable app ever asked for.
  assert.equal(ready(undefined), false);
  assert.equal(storePickup.storeAppReady(null, NOW), false);
  assert.equal(ready({}), false);
  assert.equal(ready({ capableAt: null, legacyDevices: [] }), false);
  assert.equal(ready({ capableAt: null, legacyDevices: [phone('a', ago(HOUR))] }), false);

  // A capable app only.
  assert.equal(ready({ capableAt: ago(HOUR), legacyDevices: [] }), true);

  // One old phone: an hour, a day off, a quiet month do not forget it.
  for (const seen of [HOUR, 25 * HOUR, 29 * DAY, 30 * DAY - MINUTE]) {
    const app = { capableAt: ago(HOUR), legacyDevices: [phone('a', ago(seen))] };
    assert.equal(ready(app), false, `seen ${seen / HOUR} h ago`);
    assert.equal(inUse(app), 1);
  }
  // 30 days without a request from it: it no longer counts.
  for (const seen of [30 * DAY, 31 * DAY]) {
    const app = { capableAt: ago(HOUR), legacyDevices: [phone('a', ago(seen))] };
    assert.equal(ready(app), true, `seen ${seen / DAY} days ago`);
    assert.equal(inUse(app), 0);
  }

  // Two phones, one abandoned and one still used: not ready.
  const two = { capableAt: ago(HOUR), legacyDevices: [phone('a', ago(31 * DAY)), phone('b', ago(HOUR))] };
  assert.equal(ready(two), false);
  assert.deepEqual(storePickup.legacyDevicesInUse(store(two), NOW).map((entry) => entry.device), ['b']);

  // An old document: a missing list, or something that is not a list.
  assert.equal(ready({ capableAt: ago(HOUR) }), true);
  assert.equal(ready({ capableAt: ago(HOUR), legacyDevices: null }), true);
  assert.equal(ready({ capableAt: ago(HOUR), legacyDevices: 'x' }), true);
  assert.equal(inUse({ capableAt: ago(HOUR), legacyDevices: { device: 'a', at: NOW } }), 0);
  // An entry with no date is nobody's phone.
  assert.equal(ready({ capableAt: ago(HOUR), legacyDevices: [{ device: 'a' }, null] }), true);
  assert.equal(inUse({ capableAt: ago(HOUR), legacyDevices: [{ device: 'a' }, null] }), 0);
  // A build that sent no id ('') counts like any other phone.
  assert.equal(ready({ capableAt: ago(HOUR), legacyDevices: [phone('', ago(HOUR))] }), false);
  // Dates read back from JSON count too.
  assert.equal(ready({ capableAt: ago(HOUR).toISOString(), legacyDevices: [phone('a', ago(HOUR).toISOString())] }), false);
});

test("the store's file: how many old phones still count and the latest one, never a phone's hash", () => {
  const view = (pickupApp) => storePickup.storeAppView(store(pickupApp), NOW);
  assert.deepEqual(view(undefined), { ready: false, capableAt: null, oldPhones: 0, lastOldAt: null, ownDeliveryReady: false, ownDeliveryOldPhones: 0 });
  assert.deepEqual(storePickup.storeAppView(null, NOW), { ready: false, capableAt: null, oldPhones: 0, lastOldAt: null, ownDeliveryReady: false, ownDeliveryOldPhones: 0 });

  const capableAt = ago(2 * HOUR);
  assert.deepEqual(view({ capableAt, legacyDevices: [] }), { ready: true, capableAt, oldPhones: 0, lastOldAt: null, ownDeliveryReady: false, ownDeliveryOldPhones: 0 });

  const latest = ago(HOUR);
  const app = {
    capableAt,
    legacyDevices: [
      phone('hash-of-phone-a', ago(3 * DAY)),
      phone('hash-of-phone-b', latest),
      // Abandoned: not counted, and not the latest date either.
      phone('hash-of-phone-c', ago(40 * DAY)),
    ],
  };
  const shown = view(app);
  assert.deepEqual(shown, { ready: false, capableAt, oldPhones: 2, lastOldAt: latest, ownDeliveryReady: false, ownDeliveryOldPhones: 0 });
  assert.doesNotMatch(JSON.stringify(shown), /hash-of-phone/);
  assert.deepEqual(Object.keys(shown).sort(), ['capableAt', 'lastOldAt', 'oldPhones', 'ownDeliveryOldPhones', 'ownDeliveryReady', 'ready']);

  // Only abandoned phones: ready, and nothing to clear.
  assert.deepEqual(
    view({ capableAt, legacyDevices: [phone('x', ago(31 * DAY))] }),
    { ready: true, capableAt, oldPhones: 0, lastOldAt: null, ownDeliveryReady: false, ownDeliveryOldPhones: 0 },
  );
});

test('where a pickup stands: every combination of status and the two endings', () => {
  const stage = (fields) => storePickup.pickupStage({ fulfillment: 'pickup', ...fields });
  // A delivery, and an order from before the field, never have a stage.
  for (const status of StoreOrder.STATUSES) {
    assert.equal(storePickup.pickupStage({ status, fulfillment: 'delivery', handedOverAt: NOW, noShowAt: NOW }), null);
    assert.equal(storePickup.pickupStage({ status, handedOverAt: NOW }), null);
  }
  assert.equal(storePickup.pickupStage(null), null);
  assert.equal(storePickup.pickupStage(undefined), null);

  // A pickup before «جاهز», refused, expired, or cancelled before it was ready.
  for (const status of StoreOrder.STATUSES.filter((value) => value !== 'ready')) {
    assert.equal(stage({ status }), null, status);
    assert.equal(stage({ status, handedOverAt: null, noShowAt: null }), null, status);
  }
  assert.equal(stage({ status: 'ready' }), 'waiting_customer');
  assert.equal(stage({ status: 'ready', handedOverAt: null, noShowAt: null }), 'waiting_customer');
  assert.equal(stage({ status: 'ready', handedOverAt: NOW }), 'handed_over');
  // «الزبون ما إجا» cancels the order: the stage is read from noShowAt.
  assert.equal(stage({ status: 'cancelled', noShowAt: NOW }), 'no_show');
  assert.equal(stage({ status: 'ready', noShowAt: NOW }), 'no_show');
  // Cancelled by the team or closed by the server while it waited: no stage.
  assert.equal(stage({ status: 'cancelled', cancelledBy: 'admin', deliveryClosedAt: NOW }), null);

  assert.equal(storePickup.isPickup({ fulfillment: 'pickup' }), true);
  assert.equal(storePickup.isPickup({ fulfillment: 'delivery' }), false);
  assert.equal(storePickup.isPickup({}), false);
  assert.equal(storePickup.isPickup(null), false);
});

test('«الزبون ما إجا» is allowed from one hour after ready; the pickup view', () => {
  const readyAt = new Date('2026-12-22T09:15:30.000Z');
  assert.equal(storePickup.noShowAllowedAt({ readyAt }).toISOString(), '2026-12-22T10:15:30.000Z');
  assert.equal(storePickup.noShowAllowedAt({ readyAt: readyAt.toISOString() }).toISOString(), '2026-12-22T10:15:30.000Z');
  assert.equal(storePickup.noShowAllowedAt({ readyAt: null }), null);
  assert.equal(storePickup.noShowAllowedAt({}), null);
  assert.equal(storePickup.noShowAllowedAt(null), null);

  // Before the store's price: nothing to collect yet.
  assert.deepEqual(storePickup.pickupView({ fulfillment: 'pickup', status: 'pending' }), {
    stage: null, readyAt: null, handedOverAt: null, noShowAt: null, noShowAllowedAt: null, collectTotal: null,
  });
  // Waiting: the goods, the insurance and the debt part, to the agora.
  assert.deepEqual(
    storePickup.pickupView({
      fulfillment: 'pickup', status: 'ready', readyAt, goodsPrice: 30.1, insuranceFee: 1, debtCharge: 0.2,
    }),
    {
      stage: 'waiting_customer',
      readyAt,
      handedOverAt: null,
      noShowAt: null,
      noShowAllowedAt: new Date('2026-12-22T10:15:30.000Z'),
      collectTotal: 31.3,
    },
  );
  // No insurance and no debt: the goods alone.
  assert.equal(storePickup.pickupView({ fulfillment: 'pickup', status: 'preparing', goodsPrice: 25.5 }).collectTotal, 25.5);
  // Closed: the button's time is gone.
  const handedOverAt = new Date('2026-12-22T09:40:00.000Z');
  const done = storePickup.pickupView({
    fulfillment: 'pickup', status: 'ready', readyAt, handedOverAt, goodsPrice: 30, insuranceFee: 1, debtCharge: 4,
  });
  assert.equal(done.stage, 'handed_over');
  assert.equal(done.handedOverAt, handedOverAt);
  assert.equal(done.noShowAllowedAt, null);
  assert.equal(done.collectTotal, 35);
  const gone = storePickup.pickupView({
    fulfillment: 'pickup', status: 'cancelled', readyAt, noShowAt: NOW, goodsPrice: 30,
  });
  assert.equal(gone.stage, 'no_show');
  assert.equal(gone.noShowAt, NOW);
  assert.equal(gone.noShowAllowedAt, null);
});

test('the customer\'s number is for the store of a pickup only, from the agreed price until it closes', () => {
  const number = (fields) => storePickup.customerPhoneForStore({ fulfillment: 'pickup', phone: '0599111222', ...fields });
  assert.equal(number({ status: 'preparing' }), '0599111222');
  assert.equal(number({ status: 'ready' }), '0599111222');
  // Not agreed yet, or over.
  for (const status of ['pending', 'priced', 'refused', 'cancelled', 'expired']) assert.equal(number({ status }), '', status);
  assert.equal(number({ status: 'ready', handedOverAt: NOW }), '');
  assert.equal(number({ status: 'ready', deliveryClosedAt: NOW }), '');
  assert.equal(number({ status: 'cancelled', noShowAt: NOW }), '');
  // A delivery, also one from before pickups: the driver's alone.
  for (const status of ['pending', 'priced', 'preparing', 'ready']) {
    assert.equal(number({ status, fulfillment: 'delivery' }), '');
    assert.equal(number({ status, fulfillment: undefined }), '');
  }
  assert.equal(number({ status: 'ready', phone: undefined }), '');
});

test('an open pickup, as a filter: ready, a pickup, not closed; a fresh object each time', () => {
  // With the store's own delivery («بوصّلها أنا»): the store closes it too.
  assert.deepEqual(storePickup.openPickupFilter(), { status: 'ready', fulfillment: { $in: ['pickup', 'store'] }, deliveryClosedAt: null });
  assert.deepEqual(storePickup.openPickupFilter('pickup'), { status: 'ready', fulfillment: 'pickup', deliveryClosedAt: null });
  assert.notEqual(storePickup.openPickupFilter(), storePickup.openPickupFilter());
  const mine = storePickup.openPickupFilter();
  mine.status = 'cancelled';
  assert.equal(storePickup.openPickupFilter().status, 'ready');
});

test("the dashboard's switch input: a real yes or no, nothing else", () => {
  assert.deepEqual(storePickup.storePickupInput({ enabled: true }), { value: { enabled: true } });
  assert.deepEqual(storePickup.storePickupInput({ enabled: false }), { value: { enabled: false } });
  // Nothing more than the switch is taken from the body.
  assert.deepEqual(storePickup.storePickupInput({ enabled: true, updatedAt: 'x', key: 'y' }), { value: { enabled: true } });
  for (const body of [undefined, null, {}, { enabled: 'yes' }, { enabled: 'true' }, { enabled: 1 }, { enabled: null }, 'true']) {
    assert.deepEqual(storePickup.storePickupInput(body), { error: 'حدد هل الاستلام من المحل مفعّل.' }, JSON.stringify(body));
  }
});

test('the switch is off until switched on: no document, or anything but a true', async () => {
  await withDatabase(null, async (filters) => {
    assert.deepEqual(await storePickup.storePickupSettings(), { enabled: false, updatedAt: null });
    assert.deepEqual(filters, [{ key: 'storePickup' }]);
    // Off for every store, whatever its app.
    const capable = { pickupApp: { capableAt: ago(HOUR), legacyDevices: [] } };
    assert.equal(await storePickup.pickupAvailableFor(capable, { now: NOW }), false);
    // Cached: the database is not asked again within a few seconds.
    assert.equal(filters.length, 1);
    await storePickup.storePickupSettings({ fresh: true });
    assert.equal(filters.length, 2);
  });
  for (const enabled of [false, 'true', 1, undefined]) {
    await withDatabase({ key: 'storePickup', enabled }, async () => {
      assert.equal((await storePickup.storePickupSettings()).enabled, false, String(enabled));
    });
  }
});

test('switched on: offered only at a store whose app can take it', async () => {
  const updatedAt = new Date('2026-12-22T08:00:00.000Z');
  await withDatabase({ key: 'storePickup', enabled: true, updatedAt }, async () => {
    assert.deepEqual(await storePickup.storePickupSettings(), { enabled: true, updatedAt });
    const available = (pickupApp) => storePickup.pickupAvailableFor(store(pickupApp), { now: NOW });
    assert.equal(await available({ capableAt: ago(HOUR), legacyDevices: [] }), true);
    assert.equal(await available(undefined), false);
    assert.equal(await available({ capableAt: null, legacyDevices: [] }), false);
    assert.equal(await available({ capableAt: ago(HOUR), legacyDevices: [phone('a', ago(DAY))] }), false);
    assert.equal(await available({ capableAt: ago(HOUR), legacyDevices: [phone('a', ago(31 * DAY))] }), true);
  });
});

test('a pickup never has a delivery stage; a delivery keeps every stage it had', () => {
  // A pickup, wherever it stands and whatever the fields say.
  for (const fields of [
    {},
    { handedOverAt: NOW, deliveredAt: NOW, deliveryClosedAt: NOW },
    { pickedUpAt: NOW },
    { returnStartedAt: NOW },
    { returnedAt: NOW },
  ]) {
    assert.equal(deliveryStage({ status: 'ready', fulfillment: 'pickup', ...fields }, null), null);
    assert.equal(deliveryStage({ status: 'ready', fulfillment: 'pickup', ...fields }, { status: 'completed' }), null);
  }

  // A delivery, and an order from before the field: unchanged.
  for (const base of [{ fulfillment: 'delivery' }, {}]) {
    const stage = (fields, order = null) => deliveryStage({ status: 'ready', ...base, ...fields }, order);
    assert.equal(deliveryStage({ status: 'preparing', ...base }, null), null);
    assert.equal(deliveryStage(null, null), null);
    assert.equal(stage({}), 'waiting_driver');
    assert.equal(stage({}, { status: 'pending' }), 'waiting_driver');
    assert.equal(stage({}, { status: 'accepted' }), 'driver_on_way');
    assert.equal(stage({}, { status: 'fulfilling' }), 'picked_up');
    assert.equal(stage({ pickedUpAt: NOW }), 'picked_up');
    assert.equal(stage({}, { status: 'completed' }), 'delivered');
    assert.equal(stage({ deliveredAt: NOW }), 'delivered');
    assert.equal(stage({}, { status: 'cancelled' }), 'cancelled');
    assert.equal(stage({}, { status: 'expired' }), 'cancelled');
    assert.equal(stage({ deliveryCancelledAt: NOW }), 'cancelled');
    assert.equal(stage({ returnStartedAt: NOW }, { status: 'fulfilling' }), 'returning');
    assert.equal(stage({ returnedAt: NOW }), 'returned');
    assert.equal(stage({ returnRefusedAt: NOW }), 'kept_by_driver');
  }
});

test('«مع السائق» never holds a pickup, and still holds an order from before the field', () => {
  const filter = withDriverFilter();
  // Nor the store's own delivery (no driver either).
  assert.deepEqual(filter.fulfillment, { $nin: ['pickup', 'store'] });
  // The rest of the filter is what it was.
  assert.equal(filter.status, 'ready');
  assert.deepEqual(filter.$or, [
    { pickedUpAt: null, deliveryClosedAt: null },
    { returnStartedAt: { $ne: null }, returnedAt: null, returnRefusedAt: null, deliveredAt: null },
  ]);
  assert.deepEqual(Object.keys(filter).sort(), ['$or', 'fulfillment', 'status']);
});

test('a pickup is rated once the store handed it over; a delivery as before', () => {
  const pickup = (fields) => canRateStoreOrder({ fulfillment: 'pickup', ...fields }, null);
  assert.equal(pickup({ status: 'preparing' }), false);
  assert.equal(pickup({ status: 'ready' }), false);
  assert.equal(pickup({ status: 'ready', handedOverAt: NOW }), true);
  assert.equal(pickup({ status: 'cancelled', noShowAt: NOW }), false);
  assert.equal(pickup({ status: 'cancelled', handedOverAt: NOW }), false);
  // A delivery: ready and not called off.
  assert.equal(canRateStoreOrder({ status: 'ready' }, { status: 'pending' }), true);
  assert.equal(canRateStoreOrder({ status: 'ready', fulfillment: 'delivery' }, { status: 'completed' }), true);
  assert.equal(canRateStoreOrder({ status: 'ready' }, { status: 'cancelled' }), false);
  assert.equal(canRateStoreOrder({ status: 'preparing' }, null), false);
});

test('the models: a store order is a delivery unless said, and the new fields start empty', () => {
  const order = new StoreOrder({});
  assert.equal(order.fulfillment, 'delivery');
  for (const field of ['handedOverAt', 'noShowAt', 'pickupReminderAt', 'pickupOldAppAlertAt']) {
    assert.equal(order[field], null, field);
  }
  assert.deepEqual(StoreOrder.schema.path('fulfillment').enumValues, ['delivery', 'pickup', 'store']);
  // No new status: a pickup uses the ones there are.
  assert.deepEqual([...StoreOrder.STATUSES].sort(), ['cancelled', 'expired', 'pending', 'preparing', 'priced', 'ready', 'refused']);
  // The address stays required: a pickup stores its constant text there.
  assert.equal(StoreOrder.schema.path('location').isRequired, true);
  const sweep = StoreOrder.schema.indexes().find(([, options]) => options.name === 'pickup_sweep');
  assert.deepEqual(sweep[0], { status: 1, deliveryClosedAt: 1, readyAt: 1 });
  assert.deepEqual(sweep[1].partialFilterExpression, { fulfillment: 'pickup' });

  const shop = new Store({});
  assert.equal(shop.pickupApp.capableAt, null);
  assert.deepEqual(shop.pickupApp.legacyDevices.toObject(), []);
  shop.pickupApp.legacyDevices.push({ device: 'h', at: NOW });
  assert.equal(shop.pickupApp.legacyDevices[0]._id, undefined, 'an old phone is its hash and a date, nothing more');

  // The debt a store took in cash: one line per order, whatever happens.
  assert.ok(StoreBillingEntry.schema.path('kind').enumValues.includes('insurance_debt'));
  const debtIndex = StoreBillingEntry.schema.indexes().find(([keys]) => JSON.stringify(keys) === JSON.stringify({ kind: 1, storeOrderId: 1 }));
  assert.equal(debtIndex[1].unique, true);
  assert.deepEqual(debtIndex[1].partialFilterExpression, { kind: 'insurance_debt' });

  // A type missing from the list would be lost without a word.
  const types = Notification.schema.path('type').enumValues;
  for (const type of ['store_pickup_ready', 'store_pickup_done', 'store_pickup_no_show', 'store_pickup_waiting']) {
    assert.ok(types.includes(type), type);
  }
});

test("the team's alerts and the dashboard's rules for the switch and a store's old phones", () => {
  for (const kind of ['store-pickup-unconfirmed', 'store-pickup-old-app']) {
    assert.ok(adminAlerts.KINDS[kind].title, kind);
    assert.ok(adminAlerts.KINDS[kind].body, kind);
    assert.equal(adminAlerts.KINDS[kind].page, 'store-orders');
    assert.equal(adminAlerts.KIND_PERMISSIONS[kind], 'stores.view');
  }

  assert.ok(ALL_PERMISSIONS.includes('stores.pickup'));
  assert.match(PERMISSION_LABELS.get('stores.pickup'), /استلام من المحل/);
  // Before the '/admin/stores/:id' rules: "pickup" is not a store's id.
  const view = ruleFor('GET', '/admin/stores/pickup');
  assert.equal(requiredPermission(view), 'stores.view');
  assert.equal(view.rule.action, 'عرض إعداد الاستلام من المحل');
  const write = ruleFor('PUT', '/admin/stores/pickup');
  assert.equal(requiredPermission(write), 'stores.pickup');
  assert.equal(write.rule.action, 'تشغيل أو إيقاف الاستلام من المحل');
  const clear = ruleFor('DELETE', '/admin/stores/0123456789abcdef01234567/pickup-app/old-phones');
  assert.equal(requiredPermission(clear), 'stores.edit');
  assert.deepEqual(clear.rule.target, ['store', 'id']);
  assert.equal(clear.params.id, '0123456789abcdef01234567');
  // Cancelling a waiting pickup is the cancel there already was.
  assert.equal(requiredPermission(ruleFor('POST', '/admin/stores/orders/0123456789abcdef01234567/cancel')), 'stores.cancelOrder');
});

test('how the pieces are wired: no cycle, the late require the tests rely on, the sweep line', () => {
  // The order flow reads storePickup.js, so it requires none of it back.
  const pickup = read('src/services/storePickup.js');
  for (const name of ['storeOrders', 'storeHandover', 'insurance', 'storePickupFlow', 'storeBilling']) {
    assert.doesNotMatch(pickup, new RegExp(`require\\('\\./${name}'\\)`), name);
  }
  // The endings are required only by the two routes and the sweep.
  const flowUsers = fs.readdirSync(path.join(root, 'src', 'services'))
    .filter((file) => file.endsWith('.js') && file !== 'storePickupFlow.js')
    .filter((file) => /require\('\.\/storePickupFlow'\)/.test(read(`src/services/${file}`)));
  assert.deepEqual(flowUsers, []);
  // The team's alert is looked up when it is sent (integration tests record it).
  const flow = read('src/services/storePickupFlow.js');
  assert.doesNotMatch(flow.split('async function')[0], /adminAlerts/);
  assert.equal(flow.match(/const \{ alertAdmins \} = require\('\.\/adminAlerts'\);/g).length, 2);
  // Never the delivery's notification: the apps open the offers page for it.
  assert.doesNotMatch(flow, /store_order_ready/);

  const index = read('src/index.js');
  assert.match(index, /require\('\.\/services\/storePickupFlow'\)/);
  assert.match(index, /\['store pickups waiting', \(\) => runPickupSweep\(\{ io \}\)\]/);
  assert.ok(
    index.indexOf("'store orders with no driver'") < index.indexOf("'store pickups waiting'"),
    'right after the orders with no driver',
  );
});

// ---- Added after the review ----

test('the staff log never copies which phones a store runs: no hash in a line, and the clear says how many', () => {
  const { diffRecords, presentActivity } = require('../src/services/staffActivity');
  const hash = '9b9fb8fdbf442c707c534f3ddcac364426e5360bfecaa346a86fb6e359fed958';
  const shop = (pickupApp, extra = {}) => ({ _id: 's1', name: 'مطعم الزيتون', open: true, pickupApp, ...extra });
  const withPhone = { capableAt: null, legacyDevices: [{ device: hash, at: new Date(NOW) }] };
  const cleared = { capableAt: null, legacyDevices: [] };

  // «مسح الجوالات القديمة»: the store's record before and after.
  assert.deepEqual(diffRecords(shop(withPhone), shop(cleared)), []);
  // A store's own request stamps its app while the team edits something
  // else: only what the team changed is listed.
  const edited = diffRecords(shop(withPhone), shop({ capableAt: new Date(NOW), legacyDevices: [] }, { name: 'مطعم الزيتون الجديد' }));
  assert.deepEqual(edited.map((change) => change.field), ['name']);
  // A new store: its empty list is not something it was created with.
  const created = diffRecords(null, new Store({ name: 'مخبز', phone: '0599123456' }).toObject());
  assert.equal(created.some((change) => change.field === 'pickupApp'), false);
  assert.ok(created.some((change) => change.field === 'name'));
  for (const changes of [diffRecords(shop(withPhone), shop(cleared)), edited, created]) {
    assert.equal(JSON.stringify(changes).includes(hash.slice(0, 16)), false);
    assert.equal(JSON.stringify(changes).includes('legacyDevices'), false);
  }

  // What the owner reads of the clear: how many, never which.
  const line = presentActivity({
    action: 'مسح الجوالات القديمة لمتجر (استلام من المحل)',
    target: { kind: 'store', id: 's1', label: 'متجر: مطعم الزيتون' },
    changes: diffRecords(shop(withPhone), shop(cleared)),
    details: [{ key: 'clearedPhones', label: 'عدد الجوالات الممسوحة', value: '1' }],
    success: true,
  });
  assert.deepEqual(line.changes, []);
  assert.deepEqual(line.details, [{ label: 'عدد الجوالات الممسوحة', value: '1' }]);
  assert.equal(JSON.stringify(line).includes(hash.slice(0, 16)), false);
  // The route hands the count to the log, and the log names it.
  assert.match(read('src/routes/adminStores.js'), /const clearedPhones = await storePickup\.clearLegacyStoreApps\(found\.store\._id\);/);
  assert.match(read('src/services/staffActivity.js'), /Number\.isInteger\(responseBody\?\.clearedPhones\)/);
});

test('a customer who cannot be deleted for a pickup is not said to wait for a delivery', () => {
  const { storeOrdersBlockMessage } = require('../src/services/accountDeletion');
  // Deliveries only: the words as they always were.
  const delivery = 'لا يمكن حذف الحساب لأن لديه 2 طلب من متجر قيد التحضير أو التوصيل. انتظر حتى ينتهي أو يلغيه المتجر أو الإدارة.';
  assert.equal(storeOrdersBlockMessage(2, 0), delivery);
  assert.equal(storeOrdersBlockMessage(2), delivery);
  // Pickups only: nobody delivers them.
  const pickup = storeOrdersBlockMessage(1, 1);
  assert.equal(pickup, 'لا يمكن حذف الحساب لأن لديه 1 طلب استلام من المحل لم يستلمه بعد. يستلمه من المتجر أولاً، أو يلغيه المتجر أو الإدارة.');
  assert.doesNotMatch(pickup, /التوصيل/);
  // Both.
  assert.equal(storeOrdersBlockMessage(3, 1), 'لا يمكن حذف الحساب لأن لديه 3 طلب من متجر قيد التحضير أو التوصيل أو بانتظار استلامه من المحل. انتظر حتى ينتهي أو يلغيه المتجر أو الإدارة.');
});
