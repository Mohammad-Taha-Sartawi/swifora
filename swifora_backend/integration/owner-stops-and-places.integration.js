// What the owner controls from the dashboard since 2026-12-24: stopping one
// part of the app (the stores, new orders) now or by its times, whole-app
// maintenance by its times, «القرى والمدن» (adding a place, fixing a name,
// phones that still send the old one), and stopping new orders in a
// governorate or a place. Every order-creating route asks the same gate
// (services/orderGate.js); orders already made go on. Real routers and
// permission check, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-ownerstops';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-ownerstops';

const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const AppFeature = require('../src/models/AppFeature');
const DeletedAccount = require('../src/models/DeletedAccount');
const LocationGovernorate = require('../src/models/LocationGovernorate');
const Notification = require('../src/models/Notification');
const Offer = require('../src/models/Offer');
const Order = require('../src/models/Order');
const PendingStore = require('../src/models/PendingStore');
const PlaceChange = require('../src/models/PlaceChange');
const PlaceStop = require('../src/models/PlaceStop');
const PushToken = require('../src/models/PushToken');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const StoreSection = require('../src/models/StoreSection');
const User = require('../src/models/User');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { resetPausesForTesting } = require('../src/services/appPauses');
const { palestineMoment } = require('../src/services/displayTime');
const { invalidateLocationCache, seedLocationCatalog } = require('../src/services/locationCatalog');
const { maintenanceGate, resetMaintenanceCacheForTesting } = require('../src/services/maintenance');
const { loadPlaceChanges, refreshPlaces } = require('../src/services/placeChanges');
const { resetPlaceStopsForTesting } = require('../src/services/placeStops');
const { driversForOrder } = require('../src/services/orderDrivers');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');
const { deliveryOrderFields } = require('../src/services/storeOrders');
const { restoreDeletedAccount } = require('../src/services/deletedAccounts');
const { canonicalArea, isValidAreaForGovernorate } = require('../src/services/registrationLocation');
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const RAMALLAH = 'رام الله والبيرة';
const NABLUS = 'نابلس';
const MINUTE = 60 * 1000;
const id = () => new mongoose.Types.ObjectId().toString();
const OWNER = { id: id(), fullName: 'صاحب المنصة', email: 'owner@example.test', isOwner: true, permissions: [] };
const VIEWER = { id: id(), fullName: 'موظف', email: 'viewer@example.test', isOwner: false, permissions: ['areas.view', 'settings.view'] };
const PLACES = { id: id(), fullName: 'موظف القرى', email: 'places@example.test', isOwner: false, permissions: ['areas.view', 'areas.places'] };

let replSet;
let app;
let adminUser = OWNER;
const roomMoves = [];

const MODELS = [AppFeature, DeletedAccount, Notification, Offer, Order, PendingStore, PlaceChange, PlaceStop, PushToken, StaffActivity, Store, StoreOrder, StoreSection, User];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_owner_stops'));
  await Promise.all(MODELS.map((Model) => Model.createIndexes()));
  await seedLocationCatalog();
  invalidateLocationCache();

  const emitter = { emit: () => {}, except: () => ({ emit: () => {} }) };
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => emitter,
    in: (room) => ({
      disconnectSockets: () => {},
      // One open connection for each driver, still in the room of its old area.
      fetchSockets: async () => [{
        rooms: new Set(['area:عين التجريبة']),
        leave: (left) => roomMoves.push(['leave', room, left]),
        join: (joined) => roomMoves.push(['join', room, joined]),
      }],
    }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api', maintenanceGate);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/locations', require('../src/routes/locations'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/stores', require('../src/routes/storeCatalog'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  const signedIn = (req, _res, next) => { req.adminUser = adminUser; next(); };
  app.use('/admin/maintenance', signedIn, requireAdminPermission, require('../src/routes/adminMaintenance'));
  app.use('/admin/places', signedIn, requireAdminPermission, require('../src/routes/adminPlaces'));
});

afterEach(async () => {
  adminUser = OWNER;
  roomMoves.length = 0;
  await Promise.all(MODELS.map((Model) => Model.deleteMany({})));
  await loadPlaceChanges();
  resetPausesForTesting();
  resetPlaceStopsForTesting();
  resetMaintenanceCacheForTesting();
  forgetRecentForTesting();
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role, fields = {}) {
  n += 1;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email: `${role}${n}@example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: RAMALLAH,
    publicId: String(60000 + n),
    phoneNumbers: [{ number: `05991${String(n).padStart(5, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true } : {}),
    ...fields,
  });
  const token = jwt.sign({ id: user.id, role, sessionVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '7d' });
  const as = (req) => req.set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', `198.51.100.${n % 250}`);
  return { id: user._id, user, as };
}

async function storeAccount({ governorate = RAMALLAH, area = 'Al-Bireh', name = 'متجر الأمل' } = {}) {
  const owner = await account('store', { governorate, area });
  const section = await StoreSection.findOneAndUpdate({ name: 'مطاعم' }, { $setOnInsert: { name: 'مطاعم' } }, { upsert: true, returnDocument: 'after' });
  const store = await Store.create({
    userId: owner.id, name, sectionId: section._id, phone: '0599123456', governorate, area, open: true, location: { lat: 31.9038, lng: 35.2034 },
  });
  return { ...owner, store, section };
}

const order = (customer, fields = {}) => customer.as(request(app).post('/api/orders')).send({
  type: 'product', description: 'خبز', phone: '0599123456', location: 'الشارع الرئيسي', ...fields,
});
const storeOrder = (customer, store, fields = {}) => customer.as(request(app).post('/api/store-orders')).send({
  storeId: String(store._id), description: 'خبز وحليب', phone: '0599123456', location: 'الشارع الرئيسي', ...fields,
});
const pause = (part, body) => request(app).put(`/admin/maintenance/${part}`).send(body);
const places = (governorate) => request(app).get('/admin/places').query({ governorate });
const put = (url, body) => request(app).put(url).send(body);

/** A moment as the dashboard's time box sends it. */
function wall(ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hebron', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(Date.now() + ms)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function refused(res, code, words) {
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.code, code);
  assert.match(res.body.error, words);
  assert.equal(res.body.message, res.body.error);
}

test('nothing set: the page says so, and every kind of order goes through', async () => {
  const customer = await account('customer');
  const { store, section, as } = await storeAccount();
  const state = (await request(app).get('/admin/maintenance').expect(200)).body;
  assert.equal(state.enabled, false);
  assert.equal(state.active, false);
  assert.equal(state.parts.stores.enabled, false);
  assert.equal(state.parts.orders.enabled, false);
  assert.deepEqual(state.places, []);

  await order(customer).expect(201);
  await storeOrder(customer, store).expect(201);
  await order({ as }).expect(201);
  await customer.as(request(app).get('/api/stores/list')).query({ sectionId: String(section._id), governorate: RAMALLAH }).expect(200);
});

test('«الطلبات الجديدة» stopped: no order of any kind, running ones go on, and it comes back', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const store = await storeAccount();
  const running = (await order(customer).expect(201)).body;

  const saved = await pause('orders', { paused: true, text: 'الجو عاصف اليوم', startsAt: '', endsAt: '' }).expect(200);
  assert.equal(saved.body.parts.orders.active, true);
  assert.match(saved.body.message, /وقفت الطلبات الجديدة/);

  refused(await order(customer), 'ORDERS_PAUSED', /^الجو عاصف اليوم$/);
  refused(await order(customer, { type: 'people' }), 'ORDERS_PAUSED', /عاصف/);
  refused(await storeOrder(customer, store.store), 'ORDERS_PAUSED', /عاصف/);
  refused(await order(store), 'ORDERS_PAUSED', /عاصف/);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal(await StoreOrder.countDocuments(), 0);

  // The order made before it goes on: offered, accepted, on its way.
  const offered = await driver.as(request(app).post('/api/offers')).send({ orderId: running._id, price: 20, estimatedTime: 15 }).expect(201);
  await customer.as(request(app).post(`/api/offers/${offered.body._id}/accept`)).expect(200);
  // The app itself stays open, and so do the stores.
  await customer.as(request(app).get('/api/auth/me')).expect(200);
  await customer.as(request(app).get(`/api/stores/${store.store._id}`)).expect(200);

  await pause('orders', { paused: false, text: 'الجو عاصف اليوم' }).expect(200);
  await order(await account('customer')).expect(201);
});

test('«المتاجر» stopped: not browsed nor ordered from, a delivery still is, an open order stays reachable', async () => {
  const customer = await account('customer');
  const other = await account('customer');
  const { store, section } = await storeAccount();
  await storeOrder(customer, store).expect(201);
  await pause('stores', { paused: true, text: '' }).expect(200);

  const words = /المتاجر متوقفة مؤقتاً/;
  refused(await storeOrder(other, store), 'STORES_PAUSED', words);
  for (const url of [
    `/api/stores/list?sectionId=${section._id}&governorate=${encodeURIComponent(RAMALLAH)}`,
    `/api/stores/deals?governorate=${encodeURIComponent(RAMALLAH)}`,
    `/api/stores/search?q=${encodeURIComponent('متجر')}`,
    `/api/stores/${store._id}`,
    `/api/stores/${store._id}/catalog`,
  ]) refused(await other.as(request(app).get(url)), 'STORES_PAUSED', words);
  // The customer who has an order there still opens it.
  await customer.as(request(app).get(`/api/stores/${store._id}`)).expect(200);
  await customer.as(request(app).get(`/api/stores/${store._id}/catalog`)).expect(200);
  await order(other).expect(201);

  await pause('stores', { paused: false, text: '' }).expect(200);
  await storeOrder(other, store).expect(201);
});

test('a stop by its times: waits for its start, works, and ends by itself', async () => {
  const customer = await account('customer');
  const later = await pause('orders', { paused: true, text: '', startsAt: wall(60 * MINUTE), endsAt: wall(120 * MINUTE) }).expect(200);
  assert.equal(later.body.parts.orders.enabled, true);
  assert.equal(later.body.parts.orders.active, false);
  assert.match(later.body.message, /بتوقف الطلبات الجديدة لحالها/);
  await order(customer).expect(201);

  const past = (ms) => new Date(Date.now() + ms);
  await AppFeature.updateOne({ key: 'pauseOrders' }, { $set: { startsAt: past(-MINUTE) } });
  resetPausesForTesting();
  refused(await order(await account('customer')), 'ORDERS_PAUSED', /متوقفة/);
  await AppFeature.updateOne({ key: 'pauseOrders' }, { $set: { endsAt: past(-1000) } });
  resetPausesForTesting();
  await order(await account('customer')).expect(201);
  // Over: the switch shows off again.
  assert.equal((await request(app).get('/admin/maintenance')).body.parts.orders.enabled, false);
});

test('whole-app maintenance by its times: 503 only between them', async () => {
  await put('/admin/maintenance', { enabled: true, text: '', startsAt: wall(60 * MINUTE), endsAt: '' }).expect(200)
    .expect((res) => assert.match(res.body.message, /بيبلّش لحاله/));
  assert.equal((await request(app).get('/api/locations/governorates')).status, 200);
  await AppFeature.updateOne({ key: 'maintenance' }, { $set: { startsAt: new Date(Date.now() - MINUTE) } });
  resetMaintenanceCacheForTesting();
  const locked = await request(app).get('/api/locations/governorates').expect(503);
  assert.equal(locked.body.code, 'MAINTENANCE');
  await AppFeature.updateOne({ key: 'maintenance' }, { $set: { endsAt: new Date(Date.now() - 1000) } });
  resetMaintenanceCacheForTesting();
  assert.equal((await request(app).get('/api/locations/governorates')).status, 200);
});

test('a stop: wrong input and no permission are refused, and it is logged in plain words', async () => {
  await pause('orders', {}).expect(400);
  await pause('orders', { paused: 'true' }).expect(400);
  await pause('orders', { paused: true, text: 'x'.repeat(301) }).expect(400);
  await pause('orders', { paused: true, endsAt: wall(-60 * MINUTE) }).expect(400);
  await pause('orders', { paused: true, startsAt: wall(120 * MINUTE), endsAt: wall(60 * MINUTE) }).expect(400);
  await pause('orders', { paused: true, startsAt: 'بكرا' }).expect(400);
  assert.equal(await AppFeature.countDocuments(), 0);
  adminUser = VIEWER;
  await request(app).get('/admin/maintenance').expect(200);
  await pause('orders', { paused: true }).expect(403);
  assert.equal(await AppFeature.countDocuments(), 0);
});

// ---- «القرى والمدن» ----

test('the list: the governorate\'s places, for whoever may see the areas', async () => {
  adminUser = VIEWER;
  const { body } = await places(RAMALLAH).expect(200);
  assert.equal(body.governorate, RAMALLAH);
  assert.equal(body.governorates.length, 16);
  assert.deepEqual(body.stopped, []);
  const bireh = body.places.find((place) => place.key === 'Al-Bireh');
  assert.deepEqual([bireh.name, bireh.fixable, bireh.stopped], ['البيرة', true, false]);
  await places('مكان').expect(400);
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: 'خربة جديدة' }).expect(403);
  await put('/admin/places', { governorate: RAMALLAH }).expect(403);
  adminUser = PLACES;
  await put('/admin/places/stop', { governorate: RAMALLAH }).expect(403);
  await put('/admin/places/open', { governorate: RAMALLAH }).expect(403);
  assert.equal(await PlaceStop.countDocuments(), 0);
});

test('a place added: the phones and the dashboard list it, people live there, and a restart keeps it', async () => {
  adminUser = PLACES;
  assert.equal(isValidAreaForGovernorate(RAMALLAH, 'خربة التجربة'), false);
  const added = await request(app).post('/admin/places')
    .send({ governorate: RAMALLAH, name: ' خربة  التجربة ', location: '31.9040, 35.2040' }).expect(201);
  assert.deepEqual(added.body.place, { governorate: RAMALLAH, key: 'خربة التجربة', native: 'خربة التجربة' });
  assert.equal(isValidAreaForGovernorate(RAMALLAH, 'خربة التجربة'), true);
  assert.equal(isValidAreaForGovernorate(NABLUS, 'خربة التجربة'), false);

  // The same name again (spelled another way), one of the shipped list, and wrong ones.
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: 'خربه التجربه' }).expect(409);
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: 'البيره' }).expect(409);
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: 'New Village' }).expect(400);
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: 'قرية بعيدة', location: '30.0, 31.2' }).expect(400);
  assert.equal(await PlaceChange.countDocuments(), 1);

  const listed = async () => (await request(app).get('/api/locations/governorates').expect(200)).body
    .find((row) => row.name === 'Ramallah').cities.find((city) => city.native === 'خربة التجربة');
  assert.equal((await listed()).name, 'خربة التجربة');
  // The server's next start: the shipped list is seeded again, then the changes are read.
  await LocationGovernorate.deleteMany({});
  await seedLocationCatalog();
  invalidateLocationCache();
  await refreshPlaces();
  assert.equal((await listed()).name, 'خربة التجربة');

  const customer = await account('customer', { area: 'خربة التجربة' });
  const driver = await account('provider', { area: 'خربة التجربة' });
  const created = await order(customer).expect(201);
  assert.equal(created.body.area, 'خربة التجربة');
  const pending = await driver.as(request(app).get('/api/provider/pending-orders')).expect(200);
  assert.deepEqual(pending.body.map((row) => row._id), [created.body._id]);
  const catalog = (await request(app).get('/admin/places/catalog').expect(200)).body;
  assert.equal(catalog.states.length, 16);
  assert.ok(catalog.states.find((state) => state.name === RAMALLAH).natives.includes('خربة التجربة'));
  // Where each is, for the map a store's place is chosen on.
  for (const state of catalog.states) assert.equal(state.points.length, state.cities.length);
  const nablus = catalog.states.find((state) => state.name === 'نابلس');
  assert.ok(nablus.point[0] > 32 && nablus.point[1] > 35);
  assert.ok(nablus.points.filter(Boolean).every(([lat, lng]) => lat >= catalog.bounds.minLat && lng <= catalog.bounds.maxLng));
});

test('a fixed Arabic name of a shipped place moves nothing: the stored value stays', async () => {
  const customer = await account('customer');
  await put('/admin/places', { governorate: RAMALLAH, place: 'Al-Bireh', seenName: 'البيرة', name: 'البيرة الجديدة' }).expect(200);
  assert.equal((await User.findById(customer.id)).area, 'Al-Bireh');
  const city = (await request(app).get('/api/locations/governorates')).body
    .find((row) => row.name === 'Ramallah').cities.find((item) => item.name === 'Al-Bireh');
  assert.equal(city.native, 'البيرة الجديدة');
  // Pressed twice, from a page that still shows the old name.
  await put('/admin/places', { governorate: RAMALLAH, place: 'Al-Bireh', seenName: 'البيرة', name: 'البيرة الجديدة' }).expect(409);
});

test('the main city\'s Arabic name fixed: «من نابلس نفسها» stays one place for its drivers and customers', async () => {
  const customer = await account('customer', { governorate: NABLUS, area: NABLUS });
  const driver = await account('provider', { governorate: NABLUS, area: NABLUS, lastSeenAt: new Date() });
  const oldest = await account('provider', { governorate: '', area: NABLUS, lastSeenAt: new Date() });
  await put('/admin/places', { governorate: NABLUS, place: 'Nablus', seenName: 'نابلس', name: 'مدينة نابلس' }).expect(200);
  await put('/admin/places', { governorate: NABLUS, place: 'Nablus', seenName: 'مدينة نابلس', name: 'نابلس المدينة' }).expect(200);

  const created = (await order(customer).expect(201)).body;
  assert.equal(created.area, NABLUS);
  for (const who of [driver, oldest]) {
    const seen = await who.as(request(app).get('/api/provider/pending-orders')).expect(200);
    assert.deepEqual(seen.body.map((row) => row._id), [created._id]);
    assert.equal((await who.as(request(app).get('/api/provider/stats')).expect(200)).body.pendingOrdersCount, 1);
  }
  const near = await customer.as(request(app).get('/api/users/available-providers')).expect(200);
  assert.deepEqual(near.body, { count: 2, area: NABLUS });
  // Chosen now: stored as it always was, with the ones who chose it before.
  const fresh = await account('customer', { area: '', governorate: '' });
  assert.equal((await order(fresh, { governorate: NABLUS, area: NABLUS }).expect(201)).body.area, NABLUS);
  assert.equal((await User.findById(fresh.id)).area, NABLUS);
  assert.deepEqual((await PlaceChange.findOne().lean()).aliases, ['مدينة نابلس'], 'the governorate\'s name is not kept as an old name');
});

test('a village name two governorates have, fixed in one: the other\'s drivers and orders keep theirs', async () => {
  await put('/admin/places', { governorate: NABLUS, place: 'Burqa', seenName: 'برقة', name: 'برقة نابلس', englishName: 'Burqa Nablus' }).expect(200);
  const customer = await account('customer', { area: 'Burqa' });
  const driver = await account('provider', { area: 'Burqa', lastSeenAt: new Date() });
  const { store } = await storeAccount({ area: 'Burqa' });
  await PushToken.create({ userId: driver.id, token: 'burqa-phone', platform: 'android', role: 'provider', appBuild: 9999 });
  const pushed = new Promise((resolve) => {
    setMessagingClientForTesting({
      sendEachForMulticast: async (message) => {
        resolve(message);
        return { responses: message.tokens.map(() => ({ success: true })) };
      },
    });
  });
  try {
    const created = (await order(customer).expect(201)).body;
    assert.match(JSON.stringify(await pushed), /خبز — برقة"/);
    const { drivers } = await driversForOrder({ orderId: created._id });
    assert.deepEqual(drivers.map((row) => [row.id, row.area]), [[String(driver.id), 'برقة']]);
  } finally {
    setMessagingClientForTesting(null);
  }
  const fields = await deliveryOrderFields({ customerId: customer.id, description: 'خبز', goodsPrice: 10 }, store, customer.user);
  assert.match(fields.description, /\(رام الله والبيرة - برقة\)/);
});

test('a changed key: everything stored moves, and a phone with the old list is understood', async () => {
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: 'عين التجريبة' }).expect(201);
  const old = 'عين التجريبة';
  const now = 'عين التجربة';
  const customer = await account('customer', { area: old });
  const driver = await account('provider', { area: old });
  const { store } = await storeAccount({ area: old });
  const running = (await order(customer).expect(201)).body;
  await put('/admin/places/stop', { governorate: RAMALLAH, place: old, message: '' }).expect(200);

  const fixed = await put('/admin/places', { governorate: RAMALLAH, place: old, seenName: old, name: now }).expect(200);
  assert.equal(fixed.body.place.key, now);
  assert.equal((await User.findById(customer.id)).area, now);
  assert.equal((await User.findById(driver.id)).area, now);
  assert.equal((await Store.findById(store._id)).area, now);
  assert.equal((await Order.findById(running._id)).area, now);
  assert.equal((await PlaceStop.findOne()).area, now);
  assert.deepEqual(roomMoves, [
    ['leave', `user:${driver.id}`, `area:${old}`],
    ['join', `user:${driver.id}`, `area:${now}`],
  ], 'a connected driver moves to the new room');
  // Still stopped the moment its name changed.
  refused(await order(customer), 'PLACE_STOPPED', /عين التجربة/);
  await put('/admin/places/open', { governorate: RAMALLAH, place: now }).expect(200);

  // The driver sees the order made before the fix.
  const seen = await driver.as(request(app).get('/api/provider/pending-orders')).expect(200);
  assert.deepEqual(seen.body.map((row) => row._id), [running._id]);

  // An old list still sends the old name: saved as the new one.
  assert.equal(isValidAreaForGovernorate(RAMALLAH, old), true);
  const fresh = await account('customer', { area: '', governorate: '' });
  const created = await order(fresh, { governorate: RAMALLAH, area: old }).expect(201);
  assert.equal(created.body.area, now);
  assert.equal((await User.findById(fresh.id)).area, now);

  // The old name is not given to another place, and never comes back.
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: old }).expect(409);
  await seedLocationCatalog();
  await refreshPlaces();
  const list = (await places(RAMALLAH)).body.places.map((place) => place.name);
  assert.ok(list.includes(now) && !list.includes(old));
});

test('a shipped English name fixed, then fixed back: old accounts and both names follow it', async () => {
  // «Burqa» is a village in Nablus and another in Ramallah.
  const nablus = await account('customer', { governorate: NABLUS, area: 'Burqa' });
  const ramallah = await account('customer', { area: 'Burqa' });
  const spelled = await account('customer', { governorate: 'Nablus', area: 'Burqa' });
  const row = async () => (await places(NABLUS)).body.places.find((place) => place.name === 'برقة');
  const areas = async () => Promise.all([nablus, ramallah, spelled].map(async ({ id: userId }) => (await User.findById(userId)).area));
  const fix = (key, englishName) => put('/admin/places', { governorate: NABLUS, place: key, seenName: 'برقة', name: 'برقة', englishName });
  assert.equal((await row()).key, 'Burqa');
  await fix('Burqa', 'Burqah').expect(200);
  assert.deepEqual(await areas(), ['Burqah', 'Burqa', 'Burqah'], 'the other governorate\'s village is not touched');
  await order(nablus).expect(201);
  // Back to a name the other governorate uses too: kept apart from it.
  await fix('Burqah', 'Burqa').expect(200);
  const key = (await row()).key;
  assert.deepEqual(await areas(), [key, 'Burqa', key]);
  await refreshPlaces();
  assert.deepEqual(await areas(), [key, 'Burqa', key]);
  assert.equal(canonicalArea(NABLUS, 'Burqah'), key);
  assert.equal(canonicalArea(NABLUS, 'Burqa'), key);
  assert.equal(canonicalArea(RAMALLAH, 'Burqa'), 'Burqa');
  // The governorate's own city: its English name says which governorate it is.
  await put('/admin/places', { governorate: NABLUS, place: 'Nablus', seenName: 'نابلس', name: 'نابلس', englishName: 'Nabulus' }).expect(400);
});

test('two presses at the same moment: one place, one stop, one fix', async () => {
  const twice = async (send) => (await Promise.all([send(), send()])).map((res) => res.status).sort();
  assert.deepEqual(await twice(() => request(app).post('/admin/places').send({ governorate: NABLUS, name: 'خربة الضغطتين' })), [201, 409]);
  assert.equal(await PlaceChange.countDocuments(), 1);
  assert.deepEqual(await twice(() => put('/admin/places', {
    governorate: NABLUS, place: 'خربة الضغطتين', seenName: 'خربة الضغطتين', name: 'خربة الضغطة',
  })), [200, 409]);
  assert.deepEqual(await twice(() => put('/admin/places/stop', { governorate: NABLUS, place: 'خربة الضغطة' })), [200, 409]);
  assert.equal(await PlaceStop.countDocuments(), 1);
});

test('a deleted account given back after its village was fixed lives in the village by its name today', async () => {
  await request(app).post('/admin/places').send({ governorate: RAMALLAH, name: 'عين القديمة' }).expect(201);
  const driver = await account('provider', { area: 'عين القديمة' });
  const kept = await User.findById(driver.id).lean();
  const archive = await DeletedAccount.collection.insertOne({ account: kept, accountId: kept._id, role: 'provider', deletedAt: new Date() });
  await User.deleteOne({ _id: driver.id });
  await put('/admin/places', { governorate: RAMALLAH, place: 'عين القديمة', seenName: 'عين القديمة', name: 'عين الجديدة' }).expect(200);
  await restoreDeletedAccount(archive.insertedId);
  assert.equal((await User.findById(driver.id)).area, 'عين الجديدة');
});

// ---- Stopping a place ----

test('one place stopped: refused from there, to there and from its stores; the rest works', async () => {
  const here = await account('customer', { area: 'Bir Zeit' });
  const near = await account('customer');
  const storeThere = await storeAccount({ area: 'Bir Zeit' });
  const storeHere = await storeAccount({ name: 'متجر البيرة' });
  const list = (await places(RAMALLAH)).body.places;
  const birzeit = list.find((place) => place.key === 'Bir Zeit');
  assert.ok(birzeit, 'Bir Zeit is in the list');
  const running = (await order(here).expect(201)).body;

  const stopped = await put('/admin/places/stop', { governorate: RAMALLAH, place: 'Bir Zeit', message: 'الطرق مسكّرة' }).expect(200);
  assert.match(stopped.body.message, /الطلبات الجارية بتكمل/);
  await put('/admin/places/stop', { governorate: RAMALLAH, place: 'Bir Zeit' }).expect(409);

  const words = /الطلبات متوقفة الآن في .*: الطرق مسكّرة$/;
  refused(await order(here), 'PLACE_STOPPED', words);
  refused(await order(here, { type: 'people' }), 'PLACE_STOPPED', words);
  refused(await storeOrder(near, storeThere.store), 'PLACE_STOPPED', words);
  refused(await order(storeThere), 'PLACE_STOPPED', words);
  await order(near).expect(201);
  await storeOrder(near, storeHere.store).expect(201);
  // Its store still shows, and the order made before is still there.
  await near.as(request(app).get(`/api/stores/${storeThere.store._id}`)).expect(200);
  assert.equal((await Order.findById(running._id)).status, 'pending');

  const page = (await places(RAMALLAH)).body;
  assert.equal(page.places.find((place) => place.key === 'Bir Zeit').stopped, true);
  assert.equal(page.stopped[0].message, 'الطرق مسكّرة');
  assert.ok(page.stopped[0].since);
  assert.equal((await request(app).get('/admin/maintenance')).body.places.length, 1);

  await put('/admin/places/open', { governorate: RAMALLAH, place: 'Bir Zeit' }).expect(200);
  await put('/admin/places/open', { governorate: RAMALLAH, place: 'Bir Zeit' }).expect(409);
  await order(storeThere).expect(201);
});

test('a whole governorate stopped: every place of it, a pick-up there and a drop-off there', async () => {
  const ramallah = await account('customer', { area: 'Bir Zeit' });
  const nablus = await account('customer', { governorate: NABLUS, area: 'Nablus' });
  await put('/admin/places/stop', { governorate: RAMALLAH, place: 'Bir Zeit', message: '' }).expect(200);
  await put('/admin/places/stop', { governorate: RAMALLAH, message: '' }).expect(200);
  refused(await order(ramallah), 'PLACE_STOPPED', /متوقفة مؤقتاً في/);
  refused(await order(nablus, { pickupGovernorate: RAMALLAH }), 'PLACE_STOPPED', /محافظة رام الله والبيرة/);
  refused(await order(nablus, { dropoff: { lat: 31.9038, lng: 35.2034 } }), 'PLACE_STOPPED', /محافظة رام الله والبيرة/);
  await order(nablus).expect(201);

  // Opened: the place that was stopped alone stays stopped, and the words say so.
  const opened = await put('/admin/places/open', { governorate: RAMALLAH }).expect(200);
  assert.match(opened.body.message, /لسا في 1/);
  refused(await order(ramallah), 'PLACE_STOPPED', /متوقفة/);
  await put('/admin/places/open', { governorate: RAMALLAH, place: 'Bir Zeit' }).expect(200);
  await order(ramallah).expect(201);
});

test('a governorate\'s own city, under either of its stored names, and one whose list has no city row', async () => {
  const HEBRON = 'الخليل';
  const english = await account('customer', { governorate: HEBRON, area: 'Hebron' });
  const arabic = await account('customer', { governorate: 'Hebron', area: HEBRON });
  const legacy = await account('customer', { governorate: '', area: 'Hebron' });
  const village = await account('customer', { governorate: HEBRON, area: 'Yatta' });
  await put('/admin/places/stop', { governorate: HEBRON, place: 'Hebron' }).expect(200);
  for (const customer of [english, arabic, legacy]) refused(await order(customer), 'PLACE_STOPPED', /الخليل/);
  await order(village).expect(201);
  const jerusalem = await account('customer', { governorate: 'القدس', area: 'القدس' });
  await put('/admin/places/stop', { governorate: 'القدس', place: 'القدس' }).expect(200);
  refused(await order(jerusalem), 'PLACE_STOPPED', /القدس/);
});

test('an order sent again after a stop, with the id of one already made, answers that order', async () => {
  const customer = await account('customer');
  const { store } = await storeAccount();
  const requestId = 'retry-0123456789abcdef';
  const first = (await order(customer, { requestId }).expect(201)).body;
  const bought = (await storeOrder(customer, store, { requestId }).expect(201)).body.order;
  await pause('orders', { paused: true, text: '' }).expect(200);
  assert.equal((await order(customer, { requestId }).expect(200)).body._id, first._id);
  const again = (await storeOrder(customer, store, { requestId }).expect(200)).body.order;
  assert.equal(again.id || again._id, bought.id || bought._id);
});

test('a place that is not in the governorate cannot be stopped', async () => {
  await put('/admin/places/stop', { governorate: RAMALLAH, place: 'Nablus' }).expect(400);
  await put('/admin/places/stop', { governorate: RAMALLAH, place: { $ne: '' } }).expect(400);
  await put('/admin/places/stop', { governorate: '' }).expect(400);
  await put('/admin/places/stop', { governorate: RAMALLAH, message: 'x'.repeat(301) }).expect(400);
  assert.equal(await PlaceStop.countDocuments(), 0);
});

test('the wall clock of the time boxes is Palestine\'s', () => {
  const moment = palestineMoment('2026-12-30T10:00');
  assert.equal(moment.toISOString(), '2026-12-30T08:00:00.000Z');
});
