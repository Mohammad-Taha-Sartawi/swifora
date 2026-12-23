// Up to 3 orders of one store with one driver (the owner, 2026-12-20,
// approved screens; services/storeBatch.js): a driver whose orders are all
// from one store, none picked up, may offer on more of that store's orders
// from an app that knows it; never on another store's, never a 4th, never
// after picking one up. Every order keeps its own codes, commission and
// insurance. The real app routes on a real MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-batch';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-batch';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const StoreOrderChatMessage = require('../src/models/StoreOrderChatMessage');
const StoreOrderChatImage = require('../src/models/StoreOrderChatImage');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const PushToken = require('../src/models/PushToken');
const StoreRating = require('../src/models/StoreRating');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const AccountActivity = require('../src/models/AccountActivity');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setRefreshWaitMs } = require('../src/services/crossGovernorate');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const PASSWORD = 'Olive!Branch2026#Store';
const RAMALLAH = 'رام الله والبيرة';

let replSet;
let app;
// The live events the routes sent: [room, event, payload].
const emitted = [];

function fakeIo() {
  const room = (name) => {
    const target = {
      except: () => target,
      emit: (event, payload) => emitted.push([name, event, payload]),
      disconnectSockets: () => emitted.push([name, 'disconnect']),
    };
    return target;
  };
  return { to: room, in: room };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_batch'));
  await Promise.all([
    Admin.createIndexes(),
    User.createIndexes(),
    Store.createIndexes(),
    StoreSection.createIndexes(),
    StoreOrder.createIndexes(),
    Order.createIndexes(),
    Notification.createIndexes(),
    AccountActivity.createIndexes(),
    AppFeature.createIndexes(),
  ]);
  // An order from another governorate is sent at once, not after 15 s.
  setRefreshWaitMs(0);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', fakeIo());
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(emptyBody);
  app.use(cookieParser());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/store-order-chat', require('../src/routes/storeOrderChat'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/feedback', require('../src/routes/feedback'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.get('/admin', ...gate, (req, res) => {
    res.render('index', {
      page: 'dashboard',
      adminTimeFormat: '12h',
      adminAccount: {
        fullName: req.adminUser.fullName,
        isOwner: req.adminUser.isOwner === true,
        permissions: req.adminUser.permissions,
        mustChangePassword: req.adminUser.mustChangePassword === true,
      },
    });
  });
});

after(async () => {
  setRefreshWaitMs(15000);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  emitted.length = 0;
  await Promise.all([
    Admin, User, Store, StoreSection, StoreOrder, Order, Notification, AccountActivity, AppFeature,
    StoreOrderChatMessage, StoreOrderChatImage, PushToken, StoreRating, Offer,
  ].map((model) => model.collection.deleteMany({})));
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.8.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role, { status = 'active', governorate = RAMALLAH, area = 'Al-Bireh', fullName } = {}) {
  accountCount += 1;
  return User.create({
    fullName: fullName || `حساب ${accountCount}`,
    email: `${role}${accountCount}@batch.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status,
    governorate,
    area,
    publicId: String(80000 + accountCount),
    // As a real customer: a number of its own (one number, one account).
    ...(role === 'customer' ? { phoneNumbers: [{ number: `0597${String(100000 + accountCount)}`, primary: true }] } : {}),
  });
}

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

/** An approved store, open unless said otherwise, and its signed-in token. */
async function openStore({ name = 'مطعم الزيتون', governorate = RAMALLAH, area = 'Al-Bireh', open = true, ownerStatus = 'active' } = {}) {
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مطاعم' },
    { $setOnInsert: { name: 'مطاعم' } },
    { upsert: true, returnDocument: 'after' },
  );
  const user = await account('store', { status: 'active' });
  const store = await Store.create({
    userId: user._id,
    name,
    sectionId: section._id,
    phone: '0599123456',
    governorate,
    area,
    location: { lat: 31.9038, lng: 35.2034 },
    open,
  });
  const token = await signIn(user);
  if (ownerStatus !== 'active') await User.updateOne({ _id: user._id }, { $set: { status: ownerStatus } });
  return { store, user, token };
}

async function customer(options) {
  const user = await account('customer', options);
  return { user, token: await signIn(user) };
}

const api = (token) => ({
  get: (url) => request(app).get(`/api/store-orders${url}`).set('Authorization', `Bearer ${token}`),
  post: (url, body) => request(app).post(`/api/store-orders${url}`).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).send(body),
  put: (url, body = {}) => request(app).put(`/api/store-orders${url}`).set('Authorization', `Bearer ${token}`).send(body),
});

const ORDER = Object.freeze({
  description: '2 شاورما وبيبسي',
  phone: '0599111222',
  location: 'البيرة، شارع القدس، بناية 4',
});

async function placeOrder(customerToken, store, fields = {}) {
  const res = await api(customerToken).post('', { storeId: String(store._id), ...ORDER, ...fields });
  assert.equal(res.status, 201, res.text);
  return res.body.order;
}

async function ownerBrowser() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const signedIn = await agent.post('/admin/login').type('form').send({ identifier: OWNER_EMAIL, password: OWNER_PASSWORD, _csrf: csrf });
  assert.equal(signedIn.status, 302, signedIn.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const json = (call) => call.set('Accept', 'application/json').set('x-csrf-token', token);
  return {
    html: page.text,
    get: (url) => json(agent.get(url)),
    put: (url, body = {}) => json(agent.put(url)).send(body),
    delete: (url) => json(agent.delete(url)),
  };
}

const notificationsOf = async (user) => (await Notification.find({ userId: user._id }).sort({ createdAt: 1 }).lean())
  .map((notification) => notification.type);

/** The notifications are written after the answer: wait for [count]. */
async function waitForNotifications(user, count) {
  for (let i = 0; i < 50; i += 1) {
    if (await Notification.countDocuments({ userId: user._id }) >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
// ------------------------------------------------------------------
// Store batch
// ------------------------------------------------------------------
const asUser = (token) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  put: (url, body = {}) => request(app).put(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).send(body),
  post: (url, body = {}) => request(app).post(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).send(body),
});

/** A ready order of [store] from a new customer: { buyer, buyerToken, placed, orderId }. */
async function readyOrder(store, storeToken, goodsPrice = 20) {
  const { user: buyer, token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const orderId = (await api(storeToken).put(`/store/${placed.id}/ready`).expect(200)).body.order.orderId;
  return { buyer, buyerToken, placed, orderId };
}

async function driverAccount(fullName = 'خالد يوسف') {
  const driver = await account('provider', { fullName });
  await User.updateOne({ _id: driver._id }, {
    $set: { serviceTypes: ['product'], isAvailable: true, phoneNumbers: [{ number: '0598765432', primary: true }] },
  });
  return { driver, driverToken: await signIn(driver) };
}

/** The driver offers on [orderId] (no 60 s wait between offers in tests). */
async function offerOn(driver, driverToken, orderId, { multiOrder = true, price = 12 } = {}) {
  await User.updateOne({ _id: driver._id }, { $set: { offerCooldownUntil: null } });
  return asUser(driverToken).post('/api/offers', { orderId, price, estimatedTime: 15, ...(multiOrder ? { multiOrder: true } : {}) });
}

const offerIdOf = (res) => res.body._id || res.body.offer?._id || res.body.id;

async function accept(buyerToken, res) {
  assert.equal(res.status, 201, res.text);
  await asUser(buyerToken).post(`/api/offers/${offerIdOf(res)}/accept`).expect(200);
}

const openIds = async (driverToken, query = '') => (await asUser(driverToken).get(`/api/provider/pending-orders${query}`).expect(200)).body
  .map((order) => String(order._id));

test('one driver, three orders of one store: each its own, a 4th and another store refused', async () => {
  const { store, token: storeToken } = await openStore({ name: 'مطعم الباشا' });
  const other = await openStore({ name: 'فلافل أبو علي' });
  const orders = [];
  for (let i = 0; i < 4; i += 1) orders.push(await readyOrder(store, storeToken));
  const elsewhere = await readyOrder(other.store, other.token);
  const { driver, driverToken } = await driverAccount();

  await accept(orders[0].buyerToken, await offerOn(driver, driverToken, orders[0].orderId));

  // Busy: an older app sees nothing; this app sees the same store's orders only.
  assert.deepEqual(await openIds(driverToken), []);
  const open = await openIds(driverToken, '?multiOrder=1');
  assert.deepEqual(open.sort(), orders.slice(1).map((o) => String(o.orderId)).sort());
  assert.ok(!open.includes(String(elsewhere.orderId)));
  let stats = (await asUser(driverToken).get('/api/provider/stats').expect(200)).body;
  assert.deepEqual(stats.storeBatch, { open: true, storeName: 'مطعم الباشا', count: 1, max: 3 });
  // The new orders count shows that store's open orders; an older app's none.
  assert.equal((await asUser(driverToken).get('/api/provider/stats?multiOrder=1').expect(200)).body.pendingOrdersCount, 3);
  assert.equal(stats.pendingOrdersCount, 0);

  // Another store's order: busy. The same store's: welcome.
  const refused = await offerOn(driver, driverToken, elsewhere.orderId);
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.code, 'PROVIDER_BUSY');
  const second = await offerOn(driver, driverToken, orders[1].orderId);
  assert.equal(second.status, 201, second.text);

  // The customer sees the driver carries another order of the store.
  const shown = (await asUser(orders[1].buyerToken).get(`/api/offers/order/${orders[1].orderId}`).expect(200)).body;
  assert.equal(shown[0].sameStoreOrders, 1);
  await accept(orders[1].buyerToken, second);
  await accept(orders[2].buyerToken, await offerOn(driver, driverToken, orders[2].orderId));

  // Three: no 4th, nothing more to see.
  stats = (await asUser(driverToken).get('/api/provider/stats').expect(200)).body;
  assert.deepEqual(stats.storeBatch, { open: false, storeName: 'مطعم الباشا', count: 3, max: 3 });
  assert.deepEqual(await openIds(driverToken, '?multiOrder=1'), []);
  const fourth = await offerOn(driver, driverToken, orders[3].orderId);
  assert.equal(fourth.status, 409, fourth.text);

  // Each order is its own: the driver's price, commission and insurance on
  // each, and the store gives each its own hand-over code.
  const delivery = await Order.find({ _id: { $in: orders.slice(0, 3).map((o) => o.orderId) } }).lean();
  assert.equal(delivery.length, 3);
  for (const order of delivery) {
    assert.equal(order.status, 'accepted');
    assert.equal(String(order.providerId), String(driver._id));
    assert.equal(order.price, 12);
    assert.equal(order.platformCommission, delivery[0].platformCommission);
    assert.equal(order.insuranceFee, delivery[0].insuranceFee);
  }
  const withDriver = (await api(storeToken).get('/store?tab=with_driver').expect(200)).body.orders;
  const mine = withDriver.filter((row) => row.driver);
  assert.equal(mine.length, 3);
  for (const row of mine) assert.equal(row.driver.ordersHere, 3, 'the store sees how many it gave this driver');
  const codes = mine.map((row) => row.delivery.handoverCode);
  for (const code of codes) assert.match(code, /^\d{4}$/);
  const [one, two] = withDriver.filter((row) => row.driver).sort((a, b) => a.createdAt < b.createdAt ? -1 : 1);

  // One picked up with its own code; the others wait for theirs.
  await asUser(driverToken).put(`/api/orders/${one.orderId}/fulfilling`, { code: one.delivery.handoverCode }).expect(200);
  assert.equal((await Order.findById(one.orderId).lean()).status, 'fulfilling');
  assert.equal((await Order.findById(two.orderId).lean()).status, 'accepted');
  await asUser(driverToken).put(`/api/orders/${two.orderId}/fulfilling`, { code: two.delivery.handoverCode }).expect(200);
});

test('an older driver app keeps one order at a time', async () => {
  const { store, token: storeToken } = await openStore();
  const first = await readyOrder(store, storeToken);
  const next = await readyOrder(store, storeToken);
  const { driver, driverToken } = await driverAccount();
  await accept(first.buyerToken, await offerOn(driver, driverToken, first.orderId, { multiOrder: false }));
  const refused = await offerOn(driver, driverToken, next.orderId, { multiOrder: false });
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.code, 'PROVIDER_BUSY');
  assert.deepEqual(await openIds(driverToken), []);
});

test('picking one up closes the batch: open offers are closed, no new ones', async () => {
  const { store, token: storeToken } = await openStore();
  const first = await readyOrder(store, storeToken);
  const second = await readyOrder(store, storeToken);
  const third = await readyOrder(store, storeToken);
  const { driver, driverToken } = await driverAccount();
  await accept(first.buyerToken, await offerOn(driver, driverToken, first.orderId));
  const waiting = await offerOn(driver, driverToken, second.orderId);
  assert.equal(waiting.status, 201, waiting.text);

  const code = (await api(storeToken).get('/store?tab=with_driver').expect(200)).body.orders
    .find((row) => row.orderId === String(first.orderId)).delivery.handoverCode;
  await asUser(driverToken).put(`/api/orders/${first.orderId}/fulfilling`, { code }).expect(200);

  const closed = await Offer.findById(offerIdOf(waiting)).lean();
  assert.equal(closed.status, 'rejected');
  assert.equal(closed.rejectionReason, 'provider_unavailable');
  const after = await offerOn(driver, driverToken, third.orderId);
  assert.equal(after.status, 409, after.text);
  assert.deepEqual(await openIds(driverToken, '?multiOrder=1'), []);
  const stats = (await asUser(driverToken).get('/api/provider/stats').expect(200)).body;
  assert.equal(stats.storeBatch.open, false);
});

test('accepted on one: offers on the same store stay open, offers elsewhere close', async () => {
  const { store, token: storeToken } = await openStore();
  const other = await openStore({ name: 'فلافل أبو علي' });
  const first = await readyOrder(store, storeToken);
  const second = await readyOrder(store, storeToken);
  const elsewhere = await readyOrder(other.store, other.token);
  const { driver, driverToken } = await driverAccount();
  const a = await offerOn(driver, driverToken, first.orderId);
  const b = await offerOn(driver, driverToken, second.orderId);
  const c = await offerOn(driver, driverToken, elsewhere.orderId);
  for (const res of [a, b, c]) assert.equal(res.status, 201, res.text);

  await accept(first.buyerToken, a);
  assert.equal((await Offer.findById(offerIdOf(b)).lean()).status, 'pending');
  const gone = await Offer.findById(offerIdOf(c)).lean();
  assert.equal(gone.status, 'rejected');
  assert.equal(gone.rejectionReason, 'provider_unavailable');
  await asUser(second.buyerToken).post(`/api/offers/${offerIdOf(b)}/accept`).expect(200);
  assert.equal((await Order.findById(second.orderId).lean()).status, 'accepted');
});

test('offers from an older app close as before when the driver is accepted elsewhere', async () => {
  const { store, token: storeToken } = await openStore();
  const first = await readyOrder(store, storeToken);
  const second = await readyOrder(store, storeToken);
  const { driver, driverToken } = await driverAccount();
  const a = await offerOn(driver, driverToken, first.orderId, { multiOrder: false });
  const b = await offerOn(driver, driverToken, second.orderId, { multiOrder: false });
  await accept(first.buyerToken, a);
  const closed = await Offer.findById(offerIdOf(b)).lean();
  assert.equal(closed.status, 'rejected');
  assert.equal(closed.rejectionReason, 'provider_unavailable');
});
