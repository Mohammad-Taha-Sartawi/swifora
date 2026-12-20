// The map's blue line and time of arrival (the owner, 2026-12-18):
// GET /api/orders/:id/route. The customer gets the driver's way to them
// (through the store first until the pick-up); the store of a store order
// gets the way to itself until the pick-up only; nobody else gets it.
// Routing is off here: the straight-line estimate is used.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.ROUTING_URL = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-order-route';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-order-route';

process.env.EMAIL_DOMAIN_CHECK = 'off';

const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const { forgetRoutes } = require('../src/services/orderRoute');
const emptyBody = require('../src/middleware/emptyBody');

const PASSWORD = 'Fig!Garden2026#Route';

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_order_route'));
  await User.createIndexes();
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  forgetRoutes();
  tokens.clear();
  await Promise.all([User, Order, Store, StoreOrder].map((model) => model.collection.deleteMany({})));
});

let count = 0;
async function person(role, extra = {}) {
  count += 1;
  return User.create({
    fullName: `حساب ${count}`,
    email: `${role}${count}@route.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    publicId: String(70000 + count),
    ...extra,
  });
}
let address = 0;
const tokens = new Map();
async function tokenOf(user) {
  if (tokens.has(String(user._id))) return tokens.get(String(user._id));
  address += 1;
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', `10.8.${Math.floor(address / 250)}.${(address % 250) + 1}`)
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  tokens.set(String(user._id), res.body.token);
  return res.body.token;
}
const routeOf = async (user, order, status) => request(app).get(`/api/orders/${order._id}/route`).set('Authorization', `Bearer ${await tokenOf(user)}`).expect(status);

const DRIVER = { lat: 31.9038, lng: 35.2034 };
const STORE = { lat: 31.9100, lng: 35.2137 };
const HOME = { lat: 31.9200, lng: 35.2200 };

async function storeOrderSetup(status = 'accepted') {
  const customer = await person('customer');
  const driver = await person('provider', { lastLatitude: DRIVER.lat, lastLongitude: DRIVER.lng, lastLocationUpdate: new Date() });
  const owner = await person('store');
  const store = await Store.create({
    userId: owner._id, name: 'بيتزا', sectionId: new mongoose.Types.ObjectId(), phone: '0599000000',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', location: STORE,
  });
  const storeOrder = await StoreOrder.create({
    storeId: store._id, storeUserId: owner._id, customerId: customer._id,
    description: 'بيتزا', phone: '0599111111', location: 'البيرة',
  });
  const order = await Order.create({
    customerId: customer._id, providerId: driver._id, type: 'goods', description: 'طلب من متجر',
    phone: '0599111111', status, dropoff: HOME, storeOrderId: storeOrder._id,
  });
  return { customer, driver, owner, store, order };
}

test('the customer: driver → store → their place before the pick-up; the store: driver → store', async () => {
  const { customer, owner, driver, order } = await storeOrderSetup('accepted');

  const mine = await routeOf(customer, order, 200);
  const route = mine.body.route;
  assert.equal(route.target, 'dropoff');
  assert.deepEqual(route.points, [[DRIVER.lat, DRIVER.lng], [STORE.lat, STORE.lng], [HOME.lat, HOME.lng]]);
  assert.equal(route.approximate, true);
  assert.ok(route.distanceMeters > 1000 && route.durationSeconds > 60);
  assert.ok(Date.parse(route.etaAt) > Date.now());
  assert.deepEqual(route.dropoff, HOME);
  assert.deepEqual(route.store, STORE);
  assert.equal(route.stale, false);

  const shop = await routeOf(owner, order, 200);
  assert.equal(shop.body.route.target, 'store');
  assert.deepEqual(shop.body.route.points, [[DRIVER.lat, DRIVER.lng], [STORE.lat, STORE.lng]]);
  // The store never gets the customer's place.
  assert.equal(shop.body.route.dropoff, null);

  // The driver gets the customer's way.
  assert.equal((await routeOf(driver, order, 200)).body.route.target, 'dropoff');
});

test('after the pick-up: the customer gets driver → them; the store gets nothing', async () => {
  const { customer, owner, order } = await storeOrderSetup('fulfilling');
  const mine = await routeOf(customer, order, 200);
  assert.deepEqual(mine.body.route.points, [[DRIVER.lat, DRIVER.lng], [HOME.lat, HOME.lng]]);
  const shop = await routeOf(owner, order, 200);
  assert.equal(shop.body.route, null);
  assert.equal(shop.body.reason, 'PICKED_UP');
});

test('others are refused; no line without the driver or the place', async () => {
  const { order, customer } = await storeOrderSetup('accepted');
  const stranger = await person('customer');
  const otherDriver = await person('provider');
  const otherStore = await person('store');
  for (const user of [stranger, otherDriver, otherStore]) await routeOf(user, order, 403);
  await request(app).get(`/api/orders/${order._id}/route`).expect(401);
  await routeOf(customer, { _id: 'nope' }, 404);

  // A plain order: no store, no place set → no line.
  const plain = await Order.create({
    customerId: customer._id, providerId: (await person('provider', { lastLatitude: 31.9, lastLongitude: 35.2 }))._id,
    type: 'product', description: 'غرض', phone: '0599111111', status: 'accepted',
  });
  assert.equal((await routeOf(customer, plain, 200)).body.reason, 'NO_DROPOFF');
  // Waiting for offers: no driver yet.
  await Order.updateOne({ _id: plain._id }, { $set: { status: 'pending' } });
  assert.equal((await routeOf(customer, plain, 200)).body.reason, 'NO_DRIVER_ON_WAY');
});

test('a driver place outside Palestine (kept before it was refused) draws no line', async () => {
  const { customer, driver, order } = await storeOrderSetup('fulfilling');
  // Dhaka: a computer's browser guessing from the internet.
  await User.updateOne({ _id: driver._id }, { lastLatitude: 23.81, lastLongitude: 90.41 });
  const mine = await routeOf(customer, order, 200);
  assert.equal(mine.body.route, null);
  assert.equal(mine.body.reason, 'NO_DRIVER_POSITION');
});

test('a store that ordered a driver itself: the driver to the store, then to the customer', async () => {
  const owner = await person('store');
  const store = await Store.create({
    userId: owner._id, name: 'ملحمة', sectionId: new mongoose.Types.ObjectId(), phone: '0599000000',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', location: STORE,
  });
  const driver = await person('provider', { lastLatitude: DRIVER.lat, lastLongitude: DRIVER.lng, lastLocationUpdate: new Date(Date.now() - 20 * 60 * 1000) });
  const order = await Order.create({
    customerId: owner._id, byStore: { storeId: store._id, name: 'ملحمة' }, providerId: driver._id,
    type: 'goods', description: 'توصيل', phone: '0599000000', status: 'accepted', dropoff: HOME,
  });
  const before = await routeOf(owner, order, 200);
  assert.equal(before.body.route.target, 'store');
  // An old position says so.
  assert.equal(before.body.route.stale, true);
  await Order.updateOne({ _id: order._id }, { $set: { status: 'fulfilling' } });
  const afterPickup = await routeOf(owner, order, 200);
  assert.equal(afterPickup.body.route.target, 'dropoff');
});
