// The stores, stage 3 (docs/stores/requirements.md, "Flow of a store
// order"): a customer orders from an open store; the store accepts it and
// writes the goods price, or refuses it; the customer agrees, or cancels
// before agreeing; the store presses "جاهز للتسليم" and only then a
// delivery order is made and sent to the drivers as any other order. The
// real app routes and the dashboard's store orders page, on a real MongoDB
// (in-memory replica set: "ready" is one transaction).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-orders';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-orders';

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
  await mongoose.connect(replSet.getUri('swifora_store_orders'));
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
    StoreOrderChatMessage, StoreOrderChatImage, PushToken, StoreRating,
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
    email: `${role}${accountCount}@orders.example.test`,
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
test('the whole flow: order, price, agree, ready; then an ordinary delivery order goes to the drivers', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer({ fullName: 'سامي أحمد' });

  // 1. The order goes to the store first.
  const placed = await placeOrder(buyerToken, store);
  assert.equal(placed.status, 'pending');
  assert.equal(placed.store.name, 'مطعم الزيتون');
  assert.equal(placed.goodsPrice, null);
  assert.equal(await Order.countDocuments(), 0, 'nothing reaches the drivers yet');
  assert.ok(emitted.some(([room, event]) => room === `user:${storeUser._id}` && event === 'store_order_new'));
  await waitForNotifications(storeUser, 1);
  assert.deepEqual(await notificationsOf(storeUser), ['store_new_order']);

  const incoming = await api(storeToken).get('/store?tab=new').expect(200);
  assert.equal(incoming.body.orders.length, 1);
  assert.deepEqual(incoming.body.counts, {
    pending: 1, priced: 0, preparing: 0, withDriver: 0, pickup: 0, ownDelivery: 0, todayOrders: 0, todaySales: 0, monthOrders: 0, monthSales: 0,
  });
  // The store sees the customer's first name and place, not their phone.
  assert.deepEqual(incoming.body.orders[0].customer, { name: 'سامي', area: 'Al-Bireh', governorate: RAMALLAH, publicId: buyer.publicId });
  assert.equal(JSON.stringify(incoming.body).includes(ORDER.phone), false);

  // The customer cannot agree before there is a price.
  assert.equal((await api(buyerToken).put(`/${placed.id}/agree`)).status, 409);

  // 2. The store accepts it and writes the goods price.
  const priced = await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: '25.5' }).expect(200);
  assert.equal(priced.body.order.status, 'priced');
  assert.equal(priced.body.order.goodsPrice, 25.5);
  await waitForNotifications(buyer, 1);
  assert.deepEqual(await notificationsOf(buyer), ['store_order_priced']);
  assert.equal((await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 30 })).status, 409, 'priced once');

  // 3. The customer agrees: no cancelling from here on.
  const agreed = await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  assert.equal(agreed.body.order.status, 'preparing');
  assert.equal((await api(buyerToken).put(`/${placed.id}/cancel`)).status, 409);
  const preparing = await api(storeToken).get('/store?tab=preparing').expect(200);
  assert.deepEqual(preparing.body.orders.map((order) => order.id), [placed.id]);
  // Agreed today: the store's day counts it with its goods price.
  assert.equal(preparing.body.counts.todayOrders, 1);
  assert.equal(preparing.body.counts.todaySales, 25.5);

  // 4. "جاهز للتسليم": the delivery order is made.
  const ready = await api(storeToken).put(`/store/${placed.id}/ready`).expect(200);
  assert.equal(ready.body.order.status, 'ready');
  const order = await Order.findOne().lean();
  assert.equal(String(order._id), ready.body.order.orderId);
  assert.equal(order.type, 'product');
  assert.equal(order.status, 'pending');
  assert.equal(String(order.customerId), String(buyer._id));
  assert.equal(String(order.storeOrderId), placed.id);
  assert.equal(order.storeName, 'مطعم الزيتون');
  assert.equal(order.goodsPrice, 25.5);
  assert.equal(order.phone, ORDER.phone);
  assert.equal(order.location, ORDER.location);
  assert.equal(order.area, 'Al-Bireh');
  assert.equal(order.crossGovernorate, false);
  assert.match(order.description, /مطعم الزيتون/);
  assert.match(order.description, /2 شاورما وبيبسي/);
  assert.match(order.description, /25\.50 ₪/);
  // The store's map link is not in the text (the owner, 2026-12-08): the
  // driver's card opens the way from order.store.location.
  assert.doesNotMatch(order.description, /maps|موقع المتجر/);
  assert.equal(order.storeItems, '2 شاورما وبيبسي');
  // The drivers of the customer's area are told, as for any order.
  for (let i = 0; i < 50 && !emitted.some(([, event]) => event === 'new_order'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(emitted.some(([room, event]) => room === 'area:Al-Bireh' && event === 'new_order'));
  assert.equal(await AccountActivity.countDocuments({ type: 'order_created', orderId: order._id }), 1);

  await waitForNotifications(buyer, 2);
  const readyNotice = await Notification.findOne({ userId: buyer._id, type: 'store_order_ready' }).lean();
  assert.equal(readyNotice.title, 'طلبيتك جاهزة للتسليم');
  assert.equal(String(readyNotice.orderId), String(order._id), 'opens the offers of the delivery order');
  await waitForNotifications(storeUser, 2);
  assert.deepEqual(await notificationsOf(storeUser), ['store_new_order', 'store_order_agreed']);

  // The customer's list shows it with the delivery order's status.
  const mine = await api(buyerToken).get('').expect(200);
  assert.equal(mine.body.orders[0].status, 'ready');
  assert.equal(mine.body.orders[0].orderStatus, 'pending');
  // The store's "مع السائق" tab: waiting for a driver, with its code.
  const withDriver = await api(storeToken).get('/store?tab=with_driver').expect(200);
  assert.deepEqual(withDriver.body.orders.map((row) => row.status), ['ready']);
  assert.equal(withDriver.body.orders[0].delivery.stage, 'waiting_driver');
  assert.match(withDriver.body.orders[0].delivery.handoverCode, /^\d{4}$/);
  assert.equal(withDriver.body.counts.withDriver, 1);
  assert.equal((await api(storeToken).get('/store?tab=past').expect(200)).body.orders.length, 0);
  // The customer sees the stage, never the code.
  assert.equal(mine.body.orders[0].delivery.stage, 'waiting_driver');
  assert.equal(mine.body.orders[0].delivery.handoverCode, undefined);

  // A second tap makes nothing more.
  assert.equal((await api(storeToken).put(`/store/${placed.id}/ready`)).status, 409);
  assert.equal(await Order.countDocuments(), 1);

  // The dashboard: the store orders page and the store's counts.
  const owner = await ownerBrowser();
  assert.match(owner.html, /id="page-store-orders"/);
  const listed = await owner.get('/admin/stores/orders').expect(200);
  assert.equal(listed.body.total, 1);
  assert.equal(listed.body.orders[0].storeName, 'مطعم الزيتون');
  assert.equal(listed.body.orders[0].customerName, 'سامي أحمد');
  assert.equal(listed.body.orders[0].goodsPrice, 25.5);
  assert.equal(listed.body.orders[0].orderStatus, 'pending');
  assert.deepEqual(listed.body.counts, { ready: 1 });
  assert.equal((await owner.get('/admin/stores/orders?status=active').expect(200)).body.total, 0);
  assert.equal((await owner.get('/admin/stores/orders?status=nope')).status, 400);
  const stores = await owner.get('/admin/stores').expect(200);
  assert.deepEqual(stores.body.stores[0].orders, { total: 1, active: 0, ready: 1 });
  // The home page's stores row: one store, open.
  const stats = await owner.get('/admin/api/stats?fresh=1').expect(200);
  assert.deepEqual(
    [stats.body.totalStores, stats.body.openStores, stats.body.closedStores],
    [1, 1, 0],
  );
});

test('the store refuses a new order; the customer cancels before agreeing', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer();

  const first = await placeOrder(buyerToken, store);
  const refused = await api(storeToken).put(`/store/${first.id}/refuse`, { reason: 'نفدت الكمية' }).expect(200);
  assert.equal(refused.body.order.status, 'refused');
  assert.equal(refused.body.order.refuseReason, 'نفدت الكمية');
  assert.equal((await api(storeToken).put(`/store/${first.id}/price`, { goodsPrice: 10 })).status, 409);
  await waitForNotifications(buyer, 1);
  const notice = await Notification.findOne({ userId: buyer._id }).lean();
  assert.equal(notice.type, 'store_order_refused');
  assert.equal(notice.body, 'نفدت الكمية');

  const second = await placeOrder(buyerToken, store, { description: 'ربطة خبز' });
  await api(storeToken).put(`/store/${second.id}/price`, { goodsPrice: 5 }).expect(200);
  const cancelled = await api(buyerToken).put(`/${second.id}/cancel`).expect(200);
  assert.equal(cancelled.body.order.status, 'cancelled');
  assert.equal((await api(storeToken).put(`/store/${second.id}/ready`)).status, 409);
  await waitForNotifications(storeUser, 3);
  assert.deepEqual(await notificationsOf(storeUser), ['store_new_order', 'store_new_order', 'store_order_cancelled']);

  // Cancelling a pending order works too; nothing reached the drivers.
  const third = await placeOrder(buyerToken, store, { description: 'كيلو لبنة' });
  await api(buyerToken).put(`/${third.id}/cancel`).expect(200);
  assert.equal(await Order.countDocuments(), 0);
  const past = await api(storeToken).get('/store?tab=past').expect(200);
  assert.deepEqual(past.body.orders.map((row) => row.status).sort(), ['cancelled', 'cancelled', 'refused']);
  assert.equal((await api(storeToken).get('/store?tab=everything')).status, 400);
});

test('ordering checks the store, the feature and every field; a retry is the same order', async () => {
  const { store } = await openStore();
  const { store: closed } = await openStore({ name: 'مطعم مغلق', open: false });
  const { store: blocked } = await openStore({ name: 'مطعم موقوف', ownerStatus: 'blocked' });
  const { token: buyerToken } = await customer();
  const { token: secondToken } = await customer();
  const { token: thirdToken } = await customer();
  // Five orders per customer in 10 minutes, refused ones too (as for any
  // order): each group of checks has its own customer.
  const postAs = (token) => (body) => api(token).post('', { storeId: String(store._id), ...ORDER, ...body });
  let post = postAs(buyerToken);

  assert.equal((await post({ storeId: String(closed._id) })).body.code, 'STORE_CLOSED');
  assert.equal((await post({ storeId: String(blocked._id) })).status, 404);
  assert.equal((await post({ storeId: new mongoose.Types.ObjectId().toString() })).status, 404);
  assert.equal((await post({ storeId: 'nope' })).status, 400);
  post = postAs(secondToken);
  assert.equal((await post({ description: '  ' })).body.code, 'DESCRIPTION_REQUIRED');
  assert.equal((await post({ description: 'x'.repeat(1001) })).body.code, 'DESCRIPTION_TOO_LONG');
  assert.equal((await post({ phone: '123' })).body.code, 'INVALID_PHONE');
  assert.equal((await post({ location: '' })).body.code, 'LOCATION_REQUIRED');
  assert.equal(await StoreOrder.countDocuments(), 0);

  post = postAs(thirdToken);
  const once = await post({ requestId: 'retry-1234-abcd' });
  assert.equal(once.status, 201, once.text);
  const again = await post({ requestId: 'retry-1234-abcd' });
  assert.equal(again.status, 200);
  assert.equal(again.body.order.id, once.body.order.id);
  assert.equal(await StoreOrder.countDocuments(), 1);

});

test('a first order with a number another account holds is refused; a free one becomes the account\'s', async () => {
  const { store } = await openStore();
  const { user: holder } = await customer();
  await User.updateOne({ _id: holder._id }, { $set: { phoneNumbers: [{ number: ORDER.phone, primary: true }] } });
  // An account from Google or Apple has no number before its first order.
  const { user: buyer, token } = await customer();
  await User.updateOne({ _id: buyer._id }, { $set: { phoneNumbers: [] } });

  const refused = await api(token).post('', { storeId: String(store._id), ...ORDER });
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.code, 'PHONE_IN_USE');
  assert.equal(await StoreOrder.countDocuments(), 0);
  assert.deepEqual((await User.findById(buyer._id).lean()).phoneNumbers, []);

  // A number nobody has becomes the account's number.
  await placeOrder(token, store, { phone: '0599333444' });
  assert.equal((await User.findById(buyer._id).lean()).phoneNumbers[0].number, '0599333444');

  // An account with its own number may order to someone else's.
  const { user: other, token: otherToken } = await customer();
  const own = (await User.findById(other._id).lean()).phoneNumbers[0].number;
  const order = await placeOrder(otherToken, store);
  assert.ok(order.id);
  assert.equal((await User.findById(other._id).lean()).phoneNumbers[0].number, own);
});

test('each side reaches only its own orders and only its own steps', async () => {
  const { store, token: storeToken } = await openStore();
  const { token: otherStoreToken } = await openStore({ name: 'مطعم آخر' });
  const { token: buyerToken } = await customer();
  const { token: otherBuyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);

  assert.equal((await api(otherStoreToken).put(`/store/${placed.id}/price`, { goodsPrice: 10 })).status, 404);
  assert.equal((await api(otherStoreToken).get('/store?tab=new').expect(200)).body.orders.length, 0);
  assert.equal((await api(otherBuyerToken).get(`/${placed.id}`)).status, 404);
  assert.equal((await api(otherBuyerToken).put(`/${placed.id}/cancel`)).status, 404);
  assert.equal((await api(storeToken).post('', { storeId: String(store._id), ...ORDER })).status, 403);
  assert.equal((await api(buyerToken).put(`/store/${placed.id}/price`, { goodsPrice: 10 })).status, 403);
  assert.equal((await api(buyerToken).get(`/${placed.id}`).expect(200)).body.order.id, placed.id);

  for (const goodsPrice of [0, -3, 'abc', 20000, null]) {
    const res = await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice });
    assert.equal(res.body.code, 'INVALID_GOODS_PRICE', `${goodsPrice}: ${res.text}`);
  }
  assert.equal((await api(storeToken).put(`/store/${placed.id}/refuse`, { reason: 'x'.repeat(201) })).body.code, 'INVALID_REASON');
});

test('a store in another governorate: the delivery order goes out as an order from that governorate', async () => {
  const { store, token: storeToken } = await openStore({ name: 'كنافة نابلس', governorate: 'نابلس', area: 'Nablus' });
  const { user: buyer, token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 40 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  await api(storeToken).put(`/store/${placed.id}/ready`).expect(200);

  const order = await Order.findOne().lean();
  assert.equal(order.crossGovernorate, true);
  assert.equal(order.governorate, 'نابلس');
  assert.equal(order.area, 'نابلس');
  assert.equal(order.customerGovernorate, RAMALLAH);
  assert.equal(String(order.customerId), String(buyer._id));
  assert.match(order.description, /40 ₪/);
});

test('the exact place the customer set goes on the delivery order, not to the store', async () => {
  const { store, token: storeToken } = await openStore();
  const { token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store, { dropoff: { lat: 31.9101, lng: 35.2155 } });
  assert.equal(JSON.stringify(placed).includes('"dropoff"'), false, 'the store order view has no point');
  const storeList = await api(storeToken).get('/store').expect(200);
  assert.equal(JSON.stringify(storeList.body).includes('"dropoff"'), false, 'the store never sees it');
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 40 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  await api(storeToken).put(`/store/${placed.id}/ready`).expect(200);

  const order = await Order.findOne().select('+dropoff').lean();
  assert.deepEqual(order.dropoff, { lat: 31.9101, lng: 35.2155 });
  const bad = await api(buyerToken).post('', { storeId: String(store._id), ...ORDER, dropoff: { lat: 0, lng: 0 } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'INVALID_DROPOFF');
});

test('two "ready" taps at once make one delivery order', async () => {
  const { store, token: storeToken } = await openStore();
  const { token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 12 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);

  const answers = await Promise.all([
    api(storeToken).put(`/store/${placed.id}/ready`),
    api(storeToken).put(`/store/${placed.id}/ready`),
  ]);
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409]);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal((await StoreOrder.findById(placed.id).lean()).status, 'ready');
});

test("the dashboard's store file: details, edit, freeze, password, close, delete", async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { token: buyerToken } = await customer();
  const owner = await ownerBrowser();
  const file = (suffix = '') => `/admin/stores/${store._id}${suffix}`;

  const opened = await owner.get(file()).expect(200);
  assert.equal(opened.body.store.name, 'مطعم الزيتون');
  assert.equal(opened.body.store.email, storeUser.email);
  assert.equal(opened.body.store.open, true);
  assert.equal(opened.body.sections.length, 1);
  assert.equal((await owner.get('/admin/stores/0123456789abcdef01234567')).status, 404);

  // Edit: a bad email is refused; good details are saved on both records.
  assert.equal((await owner.put(file('/profile'), { ...opened.body.store, email: 'nope' })).status, 400);
  const saved = await owner.put(file('/profile'), {
    name: 'مطعم الزيتون الجديد',
    sectionId: opened.body.store.sectionId,
    phone: '0599123456',
    description: 'مشاوي',
    ownerName: 'سامر خليل',
    email: storeUser.email,
  }).expect(200);
  assert.equal(saved.body.success, true, saved.text);
  assert.equal((await Store.findById(store._id).lean()).name, 'مطعم الزيتون الجديد');
  assert.equal((await User.findById(storeUser._id).lean()).fullName, 'سامر خليل');

  // Close it now: closed, the account untouched.
  await owner.put(file('/close')).expect(200);
  assert.equal((await Store.findById(store._id).lean()).open, false);
  await Store.updateOne({ _id: store._id }, { $set: { open: true } });

  // Freeze: closed, signed out, no new orders; activate brings it back.
  const frozen = await owner.put(file('/status'), { status: 'blocked', reason: 'لا يرد على الطلبات' }).expect(200);
  assert.equal(frozen.body.status, 'blocked');
  const frozenUser = await User.findById(storeUser._id).lean();
  assert.equal(frozenUser.status, 'blocked');
  assert.equal(frozenUser.freezeReason, 'لا يرد على الطلبات');
  assert.equal((await Store.findById(store._id).lean()).open, false);
  assert.ok([401, 403].includes((await api(storeToken).get('/store?tab=new')).status), 'its sign-in ended');
  await Store.updateOne({ _id: store._id }, { $set: { open: true } });
  const refused = await api(buyerToken).post('', { storeId: String(store._id), ...ORDER });
  assert.notEqual(refused.status, 201, 'a frozen store takes no orders');
  await owner.put(file('/status'), { status: 'active' }).expect(200);
  assert.equal((await User.findById(storeUser._id).lean()).status, 'active');

  // A new password: weak ones refused; the store must change it at sign-in.
  assert.equal((await owner.put(file('/password'), { password: '123', confirmPassword: '123' })).status, 400);
  const NEW = 'Fig!Garden2026#Store';
  await owner.put(file('/password'), { password: NEW, confirmPassword: NEW }).expect(200);
  const renewed = await User.findById(storeUser._id).select('+password').lean();
  assert.equal(await bcrypt.compare(NEW, renewed.password), true);
  assert.equal(renewed.mustChangePassword, true);

  // Delete: not while an order is with it; then the store and account go.
  const placed = await placeOrder(buyerToken, store);
  const blocked = await owner.delete(file());
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'STORE_HAS_ACTIVE_ORDERS');
  await StoreOrder.updateOne({ _id: placed.id }, { $set: { status: 'cancelled' } });

  // Nor while it owes the platform (full-app review, 2026-12-09).
  await StoreBillingEntry.create({ storeId: store._id, kind: 'adjustment', amount: 5, note: 'رسوم' });
  const owes = await owner.delete(file());
  assert.equal(owes.status, 409);
  assert.equal(owes.body.code, 'STORE_OWES');
  await StoreBillingEntry.deleteMany({ storeId: store._id });

  // Nor while goods are out with a driver.
  const out = await placeOrder(buyerToken, store, { description: 'كعك' });
  await StoreOrder.updateOne({ _id: out.id }, { $set: { status: 'ready', pickedUpAt: new Date() } });
  const carrying = await owner.delete(file());
  assert.equal(carrying.status, 409);
  assert.equal(carrying.body.code, 'STORE_HAS_OPEN_DELIVERIES');
  await StoreOrder.updateOne({ _id: out.id }, { $set: { deliveredAt: new Date() } });

  await owner.delete(file()).expect(200);
  assert.equal(await Store.exists({ _id: store._id }), null);
  assert.equal(await User.exists({ _id: storeUser._id }), null);
  // Its past orders stay, under "متجر محذوف".
  const past = await owner.get('/admin/stores/orders').expect(200);
  assert.equal(past.body.orders[0].storeName, 'متجر محذوف');
});

test('the customer and the store chat about an order until it is ready; then it only reads', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer({ fullName: 'ليلى سالم' });
  const { token: strangerToken } = await customer();
  const other = await openStore({ name: 'مخبز آخر' });
  const placed = await placeOrder(buyerToken, store);

  const chat = (token) => ({
    get: (url = '') => request(app).get(`/api/store-order-chat${url}`).set('Authorization', `Bearer ${token}`),
    send: (id, text) => request(app).post(`/api/store-order-chat/${id}/messages`)
      .set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).field('text', text),
  });

  // Open while the order waits for the store (pending).
  const empty = await chat(buyerToken).get(`/${placed.id}`).expect(200);
  assert.equal(empty.body.open, true);
  assert.equal(empty.body.role, 'customer');
  assert.deepEqual(empty.body.messages, []);

  const asked = await chat(storeToken).send(placed.id, 'هل تريد الشاورما بدون بصل؟').expect(201);
  assert.equal(asked.body.sender, 'store');
  // Both sides are told live; the customer also gets a push.
  const live = emitted.filter(([, event]) => event === 'store_order_chat_message');
  assert.deepEqual(live.map(([room]) => room).sort(), [`user:${buyer._id}`, `user:${storeUser._id}`].sort());
  assert.equal(live[0][2].orderId, placed.id);

  // The customer's unread count, then reading marks it read.
  assert.deepEqual((await chat(buyerToken).get('/summary').expect(200)).body, { [placed.id]: { total: 1, unread: 1 } });
  const read = await chat(buyerToken).get(`/${placed.id}`).expect(200);
  assert.equal(read.body.messages[0].text, 'هل تريد الشاورما بدون بصل؟');
  assert.deepEqual((await chat(buyerToken).get('/summary').expect(200)).body, { [placed.id]: { total: 1, unread: 0 } });

  // A picture, then the store's side.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
  const picture = await request(app).post(`/api/store-order-chat/${placed.id}/messages`)
    .set('Authorization', `Bearer ${buyerToken}`).set('X-Forwarded-For', from())
    .attach('image', png, { filename: 'menu.png', contentType: 'image/png' })
    .expect(201);
  assert.ok(picture.body.imageId);
  const bytes = await chat(storeToken).get(`/${placed.id}/images/${picture.body.imageId}`).expect(200);
  assert.equal(bytes.headers['content-type'], 'image/png');
  assert.equal((await chat(storeToken).get('/summary').expect(200)).body[placed.id].unread, 1);

  // Nobody else reaches it: another customer, another store.
  assert.equal((await chat(strangerToken).get(`/${placed.id}`)).status, 404);
  assert.equal((await chat(other.token).get(`/${placed.id}`)).status, 404);
  assert.equal((await chat(other.token).send(placed.id, 'مرحبا')).status, 404);
  assert.equal((await chat(strangerToken).get(`/${placed.id}/images/${picture.body.imageId}`)).status, 404);
  assert.deepEqual((await chat(strangerToken).get('/summary').expect(200)).body, {});
  assert.equal((await chat(buyerToken).send(placed.id, '   ')).status, 400);

  // Still open after the price and while it is prepared.
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await chat(buyerToken).send(placed.id, 'بدون بصل لو سمحت').expect(201);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  await chat(storeToken).send(placed.id, 'نجهّز طلبك الآن').expect(201);

  // "جاهز للتسليم": read only for both sides.
  await api(storeToken).put(`/store/${placed.id}/ready`).expect(200);
  const closed = await chat(buyerToken).get(`/${placed.id}`).expect(200);
  assert.equal(closed.body.open, false);
  assert.equal(closed.body.messages.length, 4);
  const refused = await chat(storeToken).send(placed.id, 'تأخرنا؟');
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'CHAT_CLOSED');
  assert.equal((await chat(buyerToken).send(placed.id, 'شكراً')).status, 409);

  // A cancelled order's chat is closed too (another customer: the first
  // one's order is still with the driver, so they cannot order again yet).
  const second = await placeOrder(strangerToken, store, { description: 'كنافة' });
  await api(strangerToken).put(`/${second.id}/cancel`).expect(200);
  assert.equal((await chat(strangerToken).send(second.id, 'مرحبا')).status, 409);

  // The dashboard reads it (with the picture) in the store orders page.
  const owner = await ownerBrowser();
  const listed = await owner.get('/admin/stores/orders').expect(200);
  const row = listed.body.orders.find((order) => order.id === placed.id);
  assert.equal(row.chatMessages, 4);
  const seen = await owner.get(`/admin/stores/orders/${placed.id}/chat`).expect(200);
  assert.equal(seen.body.storeName, 'مطعم الزيتون');
  assert.equal(seen.body.customerName, 'ليلى سالم');
  assert.deepEqual(seen.body.messages.map((message) => message.sender), ['store', 'customer', 'customer', 'store']);
  const image = seen.body.messages[1].imageId;
  assert.equal((await owner.get(`/admin/stores/orders/${placed.id}/chat/images/${image}`).expect(200)).headers['content-type'], 'image/png');
  assert.equal((await owner.get(`/admin/stores/orders/${second.id}/chat/images/${image}`)).status, 404);
  assert.equal((await owner.get(`/admin/stores/orders/${new mongoose.Types.ObjectId()}/chat`)).status, 404);
});

test('a store registers its phone for notifications and changes the password the dashboard set', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const users = (token) => ({
    post: (url, body) => request(app).post(`/api/users${url}`).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).send(body),
    put: (url, body) => request(app).put(`/api/users${url}`).set('Authorization', `Bearer ${token}`).send(body),
    get: (url) => request(app).get(`/api/users${url}`).set('Authorization', `Bearer ${token}`),
    delete: (url, body) => request(app).delete(`/api/users${url}`).set('Authorization', `Bearer ${token}`).send(body),
  });

  // Notifications reach the store's phone (new orders, chat messages).
  await users(storeToken).post('/push-token', { token: 'store-device-1', platform: 'android' }).expect(200);
  assert.equal(String((await PushToken.findOne({ token: 'store-device-1' }).lean()).userId), String(storeUser._id));
  // The customers' and drivers' own pages stay closed to a store.
  assert.equal((await users(storeToken).get('/phones')).status, 403);
  assert.equal((await users(storeToken).put('/area', { area: 'x' })).status, 403);

  // The dashboard sets a new password: the store must change it at sign-in.
  const owner = await ownerBrowser();
  const SET = 'Fig!Garden2026#Store';
  await owner.put(`/admin/stores/${store._id}/password`, { password: SET, confirmPassword: SET }).expect(200);
  const signedIn = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: storeUser.email, password: SET, role: 'store' }).expect(200);
  assert.equal(signedIn.body.user.mustChangePassword, true);
  const forced = signedIn.body.token;
  // Nothing else until it is changed...
  assert.equal((await request(app).get('/api/store-orders/store?tab=new').set('Authorization', `Bearer ${forced}`)).status, 403);

  // ...and the change goes through.
  const MINE = 'Lemon!Tree2026#Mine';
  assert.equal((await users(forced).put('/password', { currentPassword: 'wrong', newPassword: MINE, confirmPassword: MINE })).status, 400);
  await users(forced).put('/password', { currentPassword: SET, newPassword: MINE, confirmPassword: MINE }).expect(200);
  const changed = await User.findById(storeUser._id).select('+password').lean();
  assert.equal(changed.mustChangePassword, false);
  assert.equal(await bcrypt.compare(MINE, changed.password), true);

  // The new password works, and the store reaches its orders again.
  const again = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: storeUser.email, password: MINE, role: 'store' }).expect(200);
  assert.equal(again.body.user.mustChangePassword, false);
  await request(app).get('/api/store-orders/store?tab=new').set('Authorization', `Bearer ${again.body.token}`).expect(200);
  await users(again.body.token).delete('/push-token', { token: 'store-device-1' }).expect(200);
  assert.equal(await PushToken.countDocuments({ token: 'store-device-1' }), 0);
});

test('nobody answers in time: the store 10 minutes, the customer 30; then the order ends as expired', async () => {
  const { expireStoreOrders } = require('../src/services/storeOrders');
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer();
  const { token: neighbourToken } = await customer();
  const minutesAgo = (n) => new Date(Date.now() - n * 60 * 1000);

  // A new order shows until when the store can answer (one open order per
  // customer and store: the second is a neighbour's).
  const late = await placeOrder(buyerToken, store, { description: 'خبز' });
  const fresh = await placeOrder(neighbourToken, store, { description: 'حليب' });
  const created = new Date((await StoreOrder.findById(late.id).lean()).createdAt).getTime();
  assert.equal(new Date(late.answerBy).getTime(), created + 10 * 60 * 1000);

  // 11 minutes without an answer: it ends; 9 minutes: not yet.
  await StoreOrder.updateOne({ _id: late.id }, { $set: { createdAt: minutesAgo(11) } });
  await StoreOrder.updateOne({ _id: fresh.id }, { $set: { createdAt: minutesAgo(9) } });
  emitted.length = 0;
  assert.equal(await expireStoreOrders({ io: app.get('io') }), 1);
  const ended = await StoreOrder.findById(late.id).lean();
  assert.equal(ended.status, 'expired');
  assert.equal(ended.expiredWaitingFor, 'store');
  assert.equal((await StoreOrder.findById(fresh.id).lean()).status, 'pending');
  assert.ok(emitted.some(([room, event]) => room === `user:${buyer._id}` && event === 'store_orders_changed'));
  await waitForNotifications(buyer, 1);
  await waitForNotifications(storeUser, 3);
  assert.ok((await notificationsOf(buyer)).includes('store_order_expired'));
  assert.ok((await notificationsOf(storeUser)).includes('store_order_expired_store'));

  // Too late to price it, and its chat is closed; it shows in the past tab.
  assert.equal((await api(storeToken).put(`/store/${late.id}/price`, { goodsPrice: 5 })).status, 409);
  const past = await api(storeToken).get('/store?tab=past').expect(200);
  const shown = past.body.orders.find((order) => order.id === late.id);
  assert.equal(shown.status, 'expired');
  assert.equal(shown.expiredWaitingFor, 'store');
  assert.equal(shown.answerBy, null);
  assert.equal((await api(storeToken).get('/store?tab=new').expect(200)).body.counts.pending, 1);

  // The store prices just after the 10 minutes, before the sweep ran: refused, and it ends at once.
  await StoreOrder.updateOne({ _id: fresh.id }, { $set: { createdAt: minutesAgo(10.5) } });
  assert.equal((await api(storeToken).put(`/store/${fresh.id}/price`, { goodsPrice: 5 })).status, 409);
  assert.equal((await StoreOrder.findById(fresh.id).lean()).status, 'expired');

  // Priced: the customer has 30 minutes to agree.
  const priced = await placeOrder(buyerToken, store, { description: 'جبنة' });
  const answered = await api(storeToken).put(`/store/${priced.id}/price`, { goodsPrice: 12 }).expect(200);
  const pricedAt = new Date((await StoreOrder.findById(priced.id).lean()).pricedAt).getTime();
  assert.equal(new Date(answered.body.order.answerBy).getTime(), pricedAt + 30 * 60 * 1000);
  await StoreOrder.updateOne({ _id: priced.id }, { $set: { pricedAt: minutesAgo(29) } });
  assert.equal(await expireStoreOrders({ io: app.get('io') }), 0);
  await StoreOrder.updateOne({ _id: priced.id }, { $set: { pricedAt: minutesAgo(31) } });
  assert.equal((await api(buyerToken).put(`/${priced.id}/agree`)).status, 409);
  const timedOut = await StoreOrder.findById(priced.id).lean();
  assert.equal(timedOut.status, 'expired');
  assert.equal(timedOut.expiredWaitingFor, 'customer');

  // Once agreed there is no limit: a preparing order is never ended.
  const agreed = await placeOrder(buyerToken, store, { description: 'زيت' });
  await api(storeToken).put(`/store/${agreed.id}/price`, { goodsPrice: 30 }).expect(200);
  await api(buyerToken).put(`/${agreed.id}/agree`).expect(200);
  await StoreOrder.updateOne({ _id: agreed.id }, { $set: { createdAt: minutesAgo(600), pricedAt: minutesAgo(600) } });
  assert.equal(await expireStoreOrders({ io: app.get('io') }), 0);
  assert.equal((await StoreOrder.findById(agreed.id).lean()).status, 'preparing');

  // The dashboard lists them under "انتهت المهلة", with who did not answer.
  const owner = await ownerBrowser();
  const listed = await owner.get('/admin/stores/orders?status=expired').expect(200);
  assert.equal(listed.body.total, 3);
  assert.deepEqual(listed.body.orders.map((order) => order.expiredWaitingFor).sort(), ['customer', 'store', 'store']);
  assert.equal(listed.body.counts.expired, 3);
});

test('the customer rates the store once per ready order; customers, the store and the dashboard see it', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer({ fullName: 'منى خالد' });
  const { token: otherToken } = await customer();
  const rate = (token, id, body) => request(app).post(`/api/store-orders/${id}/rating`)
    .set('Authorization', `Bearer ${token}`).send(body);
  const readyOrder = async (description) => {
    const placed = await placeOrder(buyerToken, store, { description });
    await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 10 }).expect(200);
    await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
    await api(storeToken).put(`/store/${placed.id}/ready`).expect(200);
    return placed;
  };

  // Not before the order is ready.
  const early = await placeOrder(buyerToken, store, { description: 'ماء' });
  const tooEarly = await rate(buyerToken, early.id, { rating: 5 });
  assert.equal(tooEarly.status, 409);
  assert.equal(tooEarly.body.code, 'ORDER_NOT_RATEABLE');
  assert.equal((await api(buyerToken).get(`/${early.id}`).expect(200)).body.order.canRate, false);
  await api(buyerToken).put(`/${early.id}/cancel`).expect(200);

  // Ready: the customer may rate it, once, 1 to 5 stars.
  const first = await readyOrder('خبز');
  assert.equal((await api(buyerToken).get(`/${first.id}`).expect(200)).body.order.canRate, true);
  for (const bad of [0, 6, 2.5, 'abc', null]) {
    assert.equal((await rate(buyerToken, first.id, { rating: bad })).status, 400, String(bad));
  }
  assert.equal((await rate(otherToken, first.id, { rating: 5 })).status, 404, 'not their order');
  const rated = await rate(buyerToken, first.id, { rating: 5, comment: '  ممتاز وسريع  ' }).expect(201);
  assert.deepEqual(
    [rated.body.order.myRating.rating, rated.body.order.myRating.comment, rated.body.order.canRate],
    [5, 'ممتاز وسريع', false],
  );
  const again = await rate(buyerToken, first.id, { rating: 1 });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'RATING_EXISTS');
  await waitForNotifications(storeUser, 5);
  assert.ok((await notificationsOf(storeUser)).includes('store_new_rating'));

  // Still possible after delivery (the delivery order completed). The first
  // is delivered before the customer orders again from the same store.
  const firstRow = await StoreOrder.findById(first.id).lean();
  await Order.updateOne({ _id: firstRow.orderId }, { $set: { status: 'completed' } });
  const second = await readyOrder('حليب');
  const secondRow = await StoreOrder.findById(second.id).lean();
  await Order.updateOne({ _id: secondRow.orderId }, { $set: { status: 'completed' } });
  await rate(buyerToken, second.id, { rating: 2 }).expect(201);

  // Not once the delivery was cancelled (full-app review, 2026-12-09).
  const third = await readyOrder('جبنة');
  const thirdRow = await StoreOrder.findById(third.id).lean();
  await Order.updateOne({ _id: thirdRow.orderId }, { $set: { status: 'cancelled' } });
  assert.equal((await api(buyerToken).get(`/${third.id}`).expect(200)).body.order.canRate, false);
  const afterCancel = await rate(buyerToken, third.id, { rating: 1 });
  assert.equal(afterCancel.status, 409);
  assert.equal(afterCancel.body.code, 'ORDER_NOT_RATEABLE');

  // Customers see the average under the store's name.
  const listed = await request(app).get(`/api/stores/list?sectionId=${store.sectionId}&governorate=${encodeURIComponent(RAMALLAH)}`)
    .set('Authorization', `Bearer ${otherToken}`).expect(200);
  assert.deepEqual(listed.body.stores[0].rating, { average: 3.5, count: 2 });
  const opened = await request(app).get(`/api/stores/${store._id}`).set('Authorization', `Bearer ${otherToken}`).expect(200);
  assert.deepEqual(opened.body.store.rating, { average: 3.5, count: 2 });

  // The store sees its stars and comments, with first names only.
  const mine = await request(app).get('/api/stores/me/ratings').set('Authorization', `Bearer ${storeToken}`).expect(200);
  assert.equal(mine.body.average, 3.5);
  assert.equal(mine.body.count, 2);
  assert.deepEqual(mine.body.stars, { 1: 0, 2: 1, 3: 0, 4: 0, 5: 1 });
  assert.deepEqual(mine.body.ratings.map((row) => row.rating), [2, 5]);
  assert.equal(mine.body.ratings[1].comment, 'ممتاز وسريع');
  assert.equal(mine.body.ratings[1].customerName, 'منى');
  assert.equal(mine.body.ratings[1].customerPublicId, undefined);
  assert.deepEqual((await request(app).get('/api/stores/me').set('Authorization', `Bearer ${storeToken}`).expect(200)).body.store.rating, { average: 3.5, count: 2 });
  assert.equal((await request(app).get('/api/stores/me/ratings').set('Authorization', `Bearer ${buyerToken}`)).status, 403);

  // The dashboard: in the store's file, with the customer's full name and ID.
  const owner = await ownerBrowser();
  const file = await owner.get(`/admin/stores/${store._id}`).expect(200);
  assert.equal(file.body.store.ratings.count, 2);
  assert.equal(file.body.store.ratings.ratings[1].customerName, 'منى خالد');
  assert.equal(file.body.store.ratings.ratings[1].customerPublicId, buyer.publicId);
});


test("phones on a store order: the driver sees the store's number; the store sees the driver once the customer accepts", async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const ready = await api(storeToken).put(`/store/${placed.id}/ready`).expect(200);
  const orderId = ready.body.order.orderId;
  assert.equal(ready.body.order.driver, null, 'no driver yet');

  const driver = await account('provider', { fullName: 'خالد يوسف' });
  await User.updateOne({ _id: driver._id }, {
    $set: { serviceTypes: ['product'], isAvailable: true, phoneNumbers: [{ number: '0598765432', primary: true }] },
  });
  const driverToken = await signIn(driver);
  const asDriver = (url) => request(app).get(url).set('Authorization', `Bearer ${driverToken}`);
  const STORE_CONTACT = {
    name: 'مطعم الزيتون',
    phone: '0599123456',
    location: { lat: 31.9038, lng: 35.2034 },
    area: 'Al-Bireh',
    governorate: RAMALLAH,
    publicId: storeUser.publicId,
    verified: false,
  };

  // The new orders: the store's number in full, the customer's masked.
  const pending = await asDriver('/api/provider/pending-orders').expect(200);
  const listed = pending.body.find((row) => String(row._id) === orderId);
  assert.ok(listed, 'the driver sees the order');
  assert.deepEqual(listed.store, STORE_CONTACT);
  assert.equal(listed.phone, '0599111***');
  // The order's page, before the driver has it.
  const page = await asDriver(`/api/orders/${orderId}`).expect(200);
  assert.deepEqual(page.body.store, STORE_CONTACT);
  assert.equal(page.body.phone, '0599111***');

  // The customer never sees the store's number.
  const mine = await api(buyerToken).get('').expect(200);
  assert.equal(JSON.stringify(mine.body).includes('0599123456'), false);

  // Still waiting for offers: the store sees no driver.
  let past = await api(storeToken).get('/store?tab=with_driver').expect(200);
  assert.equal(past.body.orders[0].driver, null);
  await Order.updateOne({ _id: orderId }, { $set: { status: 'offered' } });
  past = await api(storeToken).get('/store?tab=with_driver').expect(200);
  assert.equal(past.body.orders[0].driver, null);

  // The customer accepts the driver's offer: each side sees the other.
  await Order.updateOne({ _id: orderId }, { $set: { status: 'accepted', providerId: driver._id } });
  past = await api(storeToken).get('/store?tab=with_driver').expect(200);
  assert.deepEqual(past.body.orders[0].driver, { name: 'خالد يوسف', phone: '0598765432', publicId: driver.publicId });
  assert.equal(past.body.orders[0].orderStatus, 'accepted');
  assert.equal(JSON.stringify(past.body).includes(ORDER.phone), false, 'nor the customer\'s number to the store');
  const active = await asDriver('/api/provider/orders').expect(200);
  assert.deepEqual(active.body.map((row) => row.store), [STORE_CONTACT]);
  const assigned = await asDriver(`/api/orders/${orderId}`).expect(200);
  assert.deepEqual(assigned.body.store, STORE_CONTACT);
  assert.equal(assigned.body.phone, ORDER.phone, 'the assigned driver gets the customer\'s number, as before');

  // An ordinary order carries no store.
  await Order.updateOne({ _id: orderId }, { $set: { storeOrderId: null } });
  assert.equal((await asDriver('/api/provider/orders').expect(200)).body[0].store, undefined);
});


test('the store sees its driver at once: accepting an offer or taking it back reloads its open screens', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const orderId = (await api(storeToken).put(`/store/${placed.id}/ready`).expect(200)).body.order.orderId;

  const driver = await account('provider', { fullName: 'خالد يوسف' });
  await User.updateOne({ _id: driver._id }, {
    $set: { serviceTypes: ['product'], isAvailable: true, phoneNumbers: [{ number: '0598765432', primary: true }] },
  });
  const driverToken = await signIn(driver);
  const offer = await request(app).post('/api/offers').set('Authorization', `Bearer ${driverToken}`)
    .set('X-Forwarded-For', from()).send({ orderId, price: 12, estimatedTime: 15 });
  assert.equal(offer.status, 201, offer.text);
  const offerId = offer.body._id || offer.body.offer?._id || offer.body.id;
  assert.ok(offerId, offer.text);

  const storeTold = () => emitted.filter(([room, event, payload]) => room === `user:${storeUser._id}`
    && event === 'store_orders_changed' && payload?.id === placed.id).length;
  const customerTold = () => emitted.filter(([room, event, payload]) => room === `user:${buyer._id}`
    && event === 'store_orders_changed' && payload?.id === placed.id).length;
  const waitFor = async (check) => {
    for (let i = 0; i < 50 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(check());
  };

  // The customer accepts: the store's open screens reload and show the driver.
  const before = [storeTold(), customerTold()];
  await request(app).post(`/api/offers/${offerId}/accept`).set('Authorization', `Bearer ${buyerToken}`).expect(200);
  await waitFor(() => storeTold() > before[0] && customerTold() > before[1]);
  let past = await api(storeToken).get('/store?tab=with_driver').expect(200);
  assert.deepEqual(past.body.orders[0].driver, { name: 'خالد يوسف', phone: '0598765432', publicId: driver.publicId });

  // The customer takes the acceptance back: the driver disappears at once.
  const afterAccept = storeTold();
  await request(app).post(`/api/offers/${orderId}/revoke-acceptance`).set('Authorization', `Bearer ${buyerToken}`)
    .set('X-Forwarded-For', from()).expect(200);
  await waitFor(() => storeTold() > afterAccept);
  past = await api(storeToken).get('/store?tab=with_driver').expect(200);
  assert.equal(past.body.orders[0].driver, null);
});

// ------------------------------------------------------------------
// The hand-over (services/storeHandover.js)
// ------------------------------------------------------------------

/** A ready store order with a driver's offer: { ids, tokens, users }. */
async function readyWithOffer({ goodsPrice = 20, billing = null } = {}) {
  const { store, user: storeUser, token: storeToken } = await openStore();
  if (billing) await Store.updateOne({ _id: store._id || store.id }, { $set: { billing } });
  const { user: buyer, token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const orderId = (await api(storeToken).put(`/store/${placed.id}/ready`).expect(200)).body.order.orderId;
  const driver = await account('provider', { fullName: 'خالد يوسف' });
  await User.updateOne({ _id: driver._id }, {
    $set: { serviceTypes: ['product'], isAvailable: true, phoneNumbers: [{ number: '0598765432', primary: true }] },
  });
  const driverToken = await signIn(driver);
  const offer = await request(app).post('/api/offers').set('Authorization', `Bearer ${driverToken}`)
    .set('X-Forwarded-For', from()).send({ orderId, price: 12, estimatedTime: 15 });
  assert.equal(offer.status, 201, offer.text);
  const offerId = offer.body._id || offer.body.offer?._id || offer.body.id;
  return { store, storeUser, storeToken, buyer, buyerToken, placed, orderId, driver, driverToken, offerId };
}

const asUser = (token) => ({
  put: (url, body = {}) => request(app).put(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).send(body),
  post: (url, body = {}) => request(app).post(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).send(body),
});

async function storeView(storeToken, id) {
  for (const tab of ['with_driver', 'past']) {
    const found = (await api(storeToken).get(`/store?tab=${tab}`).expect(200)).body.orders.find((row) => row.id === id);
    if (found) return { tab, order: found };
  }
  return null;
}

/** Waits until [user] has a notification of [type]. */
async function waitForType(user, type) {
  for (let i = 0; i < 50; i += 1) {
    if (await Notification.exists({ userId: user._id, type })) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`no ${type} notification; got ${(await notificationsOf(user)).join(', ')}`);
}

test('an old driver app (no code box) starts a store order without the hand-over code, not stuck', async () => {
  const { storeUser, storeToken, buyerToken, placed, orderId, driverToken, offerId } = await readyWithOffer();
  await asUser(buyerToken).post(`/api/offers/${offerId}/accept`).expect(200);
  await waitForType(storeUser, 'store_driver_accepted');

  // The old app sends no body at all.
  const old = await request(app).put(`/api/orders/${orderId}/fulfilling`)
    .set('Authorization', `Bearer ${driverToken}`).set('X-Forwarded-For', from());
  assert.equal(old.status, 200, JSON.stringify(old.body));
  assert.equal((await Order.findById(orderId).lean()).status, 'fulfilling');
  // The store sees the goods left with the driver.
  const shown = await storeView(storeToken, placed.id);
  assert.notEqual(shown.order.delivery.stage, 'driver_on_way');
});

test('the hand-over: the driver types the store\'s code to pick up; the store is told at each step', async () => {
  const ctx = await readyWithOffer();
  const { storeUser, storeToken, buyerToken, placed, orderId, driverToken, offerId } = ctx;

  await asUser(buyerToken).post(`/api/offers/${offerId}/accept`).expect(200);
  await waitForType(storeUser, 'store_driver_accepted');
  let shown = await storeView(storeToken, placed.id);
  assert.equal(shown.tab, 'with_driver');
  assert.equal(shown.order.delivery.stage, 'driver_on_way');
  const code = shown.order.delivery.handoverCode;
  assert.match(code, /^\d{4}$/);
  const wrong = code === '0000' ? '1111' : '0000';

  // An empty code, a wrong code: the delivery does not start.
  const none = await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code: '' });
  assert.equal(none.status, 400);
  assert.equal(none.body.code, 'HANDOVER_CODE_REQUIRED');
  const bad = await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code: wrong });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'HANDOVER_CODE_INVALID');
  assert.equal(bad.body.attemptsLeft, 4);
  assert.equal((await Order.findById(orderId).lean()).status, 'accepted');

  // The right code: picked up; the store is told and the tab moves on.
  await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code }).expect(200);
  await waitForType(storeUser, 'store_order_picked_up');
  shown = await storeView(storeToken, placed.id);
  assert.equal(shown.tab, 'past');
  assert.equal(shown.order.delivery.stage, 'picked_up');
  assert.equal(shown.order.delivery.handoverCode, null, 'the code is gone once used');
  assert.equal((await api(storeToken).get('/store?tab=with_driver').expect(200)).body.counts.withDriver, 0);

  // The customer has the delivery code on their store order (the store
  // does not); the driver types it and the order is delivered.
  const onWay = (await api(buyerToken).get('').expect(200)).body.orders[0];
  assert.match(onWay.delivery.deliveryCode, /^\d{4}$/);
  assert.equal(shown.order.delivery.deliveryCode, undefined, 'the store does not see the customer code');
  await asUser(driverToken).put(`/api/orders/${orderId}/complete`, { code: onWay.delivery.deliveryCode }).expect(200);
  await waitForType(storeUser, 'store_order_delivered');
  shown = await storeView(storeToken, placed.id);
  assert.equal(shown.order.delivery.stage, 'delivered');
  const mine = (await api(buyerToken).get('').expect(200)).body.orders[0];
  assert.equal(mine.delivery.stage, 'delivered');
  // The dashboard's store orders page follows it too.
  const owner = await ownerBrowser();
  const listed = await owner.get('/admin/stores/orders').expect(200);
  assert.equal(listed.body.orders[0].deliveryStage, 'delivered');
  assert.ok(listed.body.orders[0].pickedUpAt);
});

test('the hand-over code: five wrong codes pause typing it for 15 minutes', async () => {
  const { storeToken, buyerToken, placed, orderId, driverToken, offerId } = await readyWithOffer();
  await asUser(buyerToken).post(`/api/offers/${offerId}/accept`).expect(200);
  const code = (await storeView(storeToken, placed.id)).order.delivery.handoverCode;
  const wrong = code === '0000' ? '1111' : '0000';
  for (let i = 0; i < 4; i += 1) {
    assert.equal((await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code: wrong })).status, 400);
  }
  const fifth = await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code: wrong });
  assert.equal(fifth.status, 429);
  assert.equal(fifth.body.code, 'HANDOVER_LOCKED');
  // Even the right code waits now.
  assert.equal((await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code })).status, 429);
  await StoreOrder.updateOne({ _id: placed.id }, { $set: { handoverLockedUntil: new Date(Date.now() - 1000) } });
  await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code }).expect(200);
});

test('after agreeing to the price the customer cannot cancel a store order; an ordinary order still cancels', async () => {
  const { buyer, buyerToken, orderId } = await readyWithOffer();

  for (const body of [{}, { reason: 'changed_mind' }]) {
    const refused = await asUser(buyerToken).post(`/api/offers/${orderId}/cancel`, body);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'STORE_ORDER_NOT_CANCELLABLE');
    assert.match(refused.body.error, /جهّزها خصيصاً لك/);
  }
  assert.equal((await Order.findById(orderId).lean()).status, 'offered');

  // Even straight through the service (no route check).
  const lifecycle = require('../src/services/orderLifecycle');
  await assert.rejects(
    lifecycle.cancelOrder({ orderId, customerId: buyer._id, reason: 'changed_mind' }),
    (err) => err.code === 'STORE_ORDER_NOT_CANCELLABLE',
  );

  // An ordinary order still cancels, without a reason (older apps).
  const plain = await Order.create({
    customerId: buyer._id, type: 'product', description: 'غرض', phone: '0599111222',
    area: 'Al-Bireh', governorate: RAMALLAH, location: 'البيرة',
  });
  await asUser(buyerToken).post(`/api/offers/${plain._id}/cancel`).expect(200);
});

// The store made it, the driver picked it up, the customer left it at the
// door ([reason]), the store took the goods back.
async function leftAtTheDoor({ buyer, buyerToken, reason }) {
  const { store, token: storeToken } = await openStore({ name: `مطعم ${Math.random().toString(36).slice(2, 7)}` });
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const orderId = (await api(storeToken).put(`/store/${placed.id}/ready`).expect(200)).body.order.orderId;
  const driver = await account('provider', { fullName: 'سائق التجربة' });
  await User.updateOne({ _id: driver._id }, { $set: { serviceTypes: ['product'], isAvailable: true } });
  const driverToken = await signIn(driver);
  const offer = await asUser(driverToken).post('/api/offers', { orderId, price: 12, estimatedTime: 15 });
  assert.equal(offer.status, 201, offer.text);
  await asUser(buyerToken).post(`/api/offers/${offer.body._id || offer.body.offer?._id || offer.body.id}/accept`).expect(200);
  const code = (await storeView(storeToken, placed.id)).order.delivery.handoverCode;
  await asUser(driverToken).put(`/api/orders/${orderId}/fulfilling`, { code }).expect(200);
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason }).expect(200);
  await api(storeToken).put(`/store/${placed.id}/returned`).expect(200);
  assert.ok(buyer);
  return orderId;
}

test('leaving a store order at the door: a warning first, then the account is frozen for review; a breakdown does not count', async () => {
  const Report = require('../src/models/Report');
  const { user: buyer, token: buyerToken } = await customer();

  // The driver's breakdown is not the customer's doing.
  await leftAtTheDoor({ buyer, buyerToken, reason: 'vehicle_breakdown' });
  let account_ = await User.findById(buyer._id).lean();
  assert.equal(account_.storeRefusals.length, 0);

  // First time: a warning, the account stays active.
  await leftAtTheDoor({ buyer, buyerToken, reason: 'customer_unreachable' });
  account_ = await User.findById(buyer._id).lean();
  assert.equal(account_.storeRefusals.length, 1);
  assert.equal(account_.status, 'active');
  const warning = await Notification.findOne({ userId: buyer._id, title: 'تحذير: رفض استلام طلبية' }).lean();
  assert.ok(warning, 'warned');
  assert.match(warning.body, /سيُجمَّد حسابك/);
  assert.ok(await AccountActivity.exists({ customerId: buyer._id, type: 'store_order_refused' }));

  // Second time: frozen, signed out, and the team gets a report.
  const second = await leftAtTheDoor({ buyer, buyerToken, reason: 'customer_refused' });
  account_ = await User.findById(buyer._id).lean();
  assert.equal(account_.storeRefusals.length, 2);
  assert.equal(account_.status, 'blocked');
  assert.match(account_.freezeReason, /رفض استلام طلبيات المتاجر/);
  const old = await asUser(buyerToken).post('/api/orders', {});
  assert.equal(old.status, 403, 'the old session is ended');
  assert.equal(old.body.code, 'ACCOUNT_INACTIVE', 'and the app says why');
  assert.ok(await Notification.exists({ userId: buyer._id, type: 'account_status', title: 'تم تجميد حسابك' }));
  const report = await Report.findOne({ reportedUserId: buyer._id, category: 'رفض استلام طلبيات المتاجر' }).lean();
  assert.ok(report, 'reported to the team');
  assert.match(report.content, new RegExp(String(second)));
});

test('no offer within 10 minutes: the order goes to the whole governorate; the customer, the store and the dashboard are told', async () => {
  const { alertStoreOrdersWithoutDriver } = require('../src/services/storeHandover');
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const orderId = (await api(storeToken).put(`/store/${placed.id}/ready`).expect(200)).body.order.orderId;

  // A driver elsewhere in the governorate, on "my area only".
  const far = await account('provider', { area: 'Ramallah' });
  await User.updateOne({ _id: far._id }, { $set: { serviceTypes: ['product'], isAvailable: true } });
  const farToken = await signIn(far);
  const seen = async () => (await request(app).get('/api/provider/pending-orders')
    .set('Authorization', `Bearer ${farToken}`).expect(200)).body.some((row) => String(row._id) === orderId);
  assert.equal(await seen(), false, 'not yet: another area');

  // Not 10 minutes yet: nothing.
  assert.equal(await alertStoreOrdersWithoutDriver({ now: new Date() }), 0);
  const later = new Date(Date.now() + 11 * 60 * 1000);
  assert.equal(await alertStoreOrdersWithoutDriver({ io: app.get('io'), now: later }), 1);
  assert.equal((await Order.findById(orderId).lean()).sentWider, true);
  assert.equal(await seen(), true, 'sent wider: the whole governorate');
  await waitForType(buyer, 'store_order_waiting_driver');
  await waitForType(storeUser, 'store_order_no_driver');
  const shown = await storeView(storeToken, placed.id);
  assert.ok(shown.order.delivery.noDriverAlertAt);
  // Once only.
  assert.equal(await alertStoreOrdersWithoutDriver({ now: later }), 0);
});

test('a driver who cannot deliver: before pick-up the store is told; after it the goods come back and the store closes the order', async () => {
  const { storeUser, storeToken, buyer, buyerToken, placed, orderId, driver, driverToken, offerId } = await readyWithOffer({ goodsPrice: 35 });
  await asUser(buyerToken).post(`/api/offers/${offerId}/accept`).expect(200);

  // Before pick-up: back to the drivers, the store is told.
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'vehicle_breakdown' }).expect(200);
  await waitForType(storeUser, 'store_driver_released');
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'waiting_driver');

  // Another driver takes it and picks it up with the code.
  const second = await account('provider', { fullName: 'ماهر' });
  await User.updateOne({ _id: second._id }, { $set: { serviceTypes: ['product'], isAvailable: true } });
  const secondToken = await signIn(second);
  const offer = await asUser(secondToken).post('/api/offers', { orderId, price: 14, estimatedTime: 20 });
  assert.equal(offer.status, 201, offer.text);
  await asUser(buyerToken).post(`/api/offers/${offer.body._id || offer.body.offer?._id || offer.body.id}/accept`).expect(200);
  const code = (await storeView(storeToken, placed.id)).order.delivery.handoverCode;
  await asUser(secondToken).put(`/api/orders/${orderId}/fulfilling`, { code }).expect(200);

  // After pick-up: the goods come back to the store.
  const late = await asUser(secondToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_unreachable' }).expect(200);
  assert.match(late.body.message, /أعد البضاعة إلى المتجر/);
  await waitForType(storeUser, 'store_goods_returning');
  let shown = await storeView(storeToken, placed.id);
  assert.equal(shown.tab, 'with_driver');
  assert.equal(shown.order.delivery.stage, 'returning');

  // Only the store, and only once.
  assert.equal((await api(buyerToken).put(`/store/${placed.id}/returned`)).status, 403);
  const confirmed = await api(storeToken).put(`/store/${placed.id}/returned`).expect(200);
  assert.equal(confirmed.body.order.delivery.stage, 'returned');
  assert.equal((await api(storeToken).put(`/store/${placed.id}/returned`)).status, 409);
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'cancelled');
  assert.equal(order.cancelledBy, 'store');
  assert.equal((await User.findById(second._id).lean()).blockedUntil, null, 'the driver is free again');
  await waitForType(second, 'order_cancelled');
  await waitForType(buyer, 'order_cancelled');
  shown = await storeView(storeToken, placed.id);
  assert.equal(shown.tab, 'past');
  assert.ok(await AccountActivity.exists({ orderId, type: 'order_cancelled', reason: 'goods_returned_to_store' }));
  assert.ok(driver);
});

test('a store sends suggestions as customers and drivers do; the dashboard lists them as from a store', async () => {
  const Feedback = require('../src/models/Feedback');
  await Feedback.deleteMany({});
  const { token: storeToken } = await openStore();
  const sent = await request(app).post('/api/feedback').set('Authorization', `Bearer ${storeToken}`)
    .set('X-Forwarded-For', from()).send({ category: 'suggestion', message: 'أضيفوا ساعات الدوام للمتجر' });
  assert.equal(sent.status, 201, sent.text);
  const saved = await Feedback.findById(sent.body.id).lean();
  assert.equal(saved.role, 'store');
});

test('a store has its ID; the team verifies it and the badge shows for the store, customers and drivers', async () => {
  const { store, storeUser, storeToken, buyerToken, placed, driverToken } = await readyWithOffer();
  const get = (token, url) => request(app).get(url).set('Authorization', `Bearer ${token}`);

  // Its ID from the start, no badge yet.
  let me = (await get(storeToken, '/api/stores/me').expect(200)).body.store;
  assert.equal(me.publicId, storeUser.publicId);
  assert.equal(me.verified, false);

  // The team verifies it (the dashboard's file shows it).
  const owner = await ownerBrowser();
  assert.equal((await owner.put(`/admin/stores/${store._id}/account-verified`, { verified: 'yes' })).status, 400);
  const done = await owner.put(`/admin/stores/${store._id}/account-verified`, { verified: true }).expect(200);
  assert.equal(done.body.accountVerified, true);
  const file = (await owner.get(`/admin/stores/${store._id}`).expect(200)).body.store;
  assert.equal(file.accountVerified, true);
  const listed = (await owner.get('/admin/stores').expect(200)).body.stores;
  assert.equal(listed[0].accountVerified, true);

  // The store, its customers (the list, the store, their order) and the driver.
  me = (await get(storeToken, '/api/stores/me').expect(200)).body.store;
  assert.equal(me.verified, true);
  const shop = (await get(buyerToken, `/api/stores/list?sectionId=${store.sectionId}&governorate=${encodeURIComponent(RAMALLAH)}`).expect(200)).body.stores[0];
  assert.equal(shop.verified, true);
  assert.equal(shop.publicId, storeUser.publicId);
  const opened = (await get(buyerToken, `/api/stores/${store._id}`).expect(200)).body.store;
  assert.equal(opened.verified, true);
  const mine = (await get(buyerToken, `/api/store-orders/${placed.id}`).expect(200)).body.order.store;
  assert.equal(mine.verified, true);
  assert.equal(mine.publicId, storeUser.publicId);
  const offered = (await get(driverToken, '/api/provider/offered-orders').expect(200)).body;
  assert.equal(offered[0].store.verified, true);
  assert.equal(offered[0].store.publicId, storeUser.publicId);

  // Taken off again.
  await owner.put(`/admin/stores/${store._id}/account-verified`, { verified: false }).expect(200);
  me = (await get(storeToken, '/api/stores/me').expect(200)).body.store;
  assert.equal(me.verified, false);
});

test('one open order per customer and store: the next waits until it is delivered; others are free', async () => {
  const { store, token: storeToken } = await openStore();
  const { store: bakery } = await openStore({ name: 'مخبز الحارة' });
  const { token: buyerToken } = await customer();
  const { token: neighbourToken } = await customer();
  const storePage = async (token, id = store._id) => (await request(app).get(`/api/stores/${id}`)
    .set('Authorization', `Bearer ${token}`).expect(200)).body.store;

  assert.equal((await storePage(buyerToken)).openOrderId, null);
  const placed = await placeOrder(buyerToken, store);
  assert.equal((await storePage(buyerToken)).openOrderId, placed.id);

  // A second order from the same store is refused, with the open one.
  const refused = await api(buyerToken).post('', { storeId: String(store._id), ...ORDER, description: 'ونسيت الخبز' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'STORE_ORDER_OPEN');
  assert.equal(refused.body.storeOrderId, placed.id);
  assert.equal(await StoreOrder.countDocuments({ storeId: store._id }), 1);

  // Another customer, or another store, is not held.
  await placeOrder(neighbourToken, store);
  await placeOrder(buyerToken, bakery);
  assert.equal((await storePage(neighbourToken, bakery._id)).openOrderId, null);

  // Ready and with the driver: still open until it is delivered.
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const ready = await api(storeToken).put(`/store/${placed.id}/ready`).expect(200);
  assert.equal((await storePage(buyerToken)).openOrderId, placed.id);
  assert.equal((await api(buyerToken).post('', { storeId: String(store._id), ...ORDER })).body.code, 'STORE_ORDER_OPEN');

  // Delivered: free to order again.
  await Order.updateOne({ _id: ready.body.order.orderId }, { $set: { status: 'completed' } });
  assert.equal((await storePage(buyerToken)).openOrderId, null);
  await placeOrder(buyerToken, store, { description: 'طلب جديد بعد التوصيل' });
});

test('the store changes its price: before the customer agreed it replaces it, after it waits for their yes', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { user: buyer, token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  const change = (body) => api(storeToken).put(`/store/${placed.id}/price-change`, body);

  // Not before the store priced it.
  assert.equal((await change({ goodsPrice: 25 })).status, 409);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);

  // Checked: a price, a short reason, and a real change.
  assert.equal((await change({ goodsPrice: 0 })).body.code, 'INVALID_GOODS_PRICE');
  assert.equal((await change({ goodsPrice: 25, note: 'x'.repeat(201) })).body.code, 'INVALID_PRICE_NOTE');
  assert.equal((await change({ goodsPrice: 20 })).body.code, 'SAME_GOODS_PRICE');
  const { token: otherStoreToken } = await openStore({ name: 'متجر آخر' });
  assert.equal((await api(otherStoreToken).put(`/store/${placed.id}/price-change`, { goodsPrice: 25 })).status, 404);

  // Priced, not agreed yet: the new price replaces the old, and the
  // customer's 30 minutes start again.
  await StoreOrder.updateOne({ _id: placed.id }, { $set: { pricedAt: new Date(Date.now() - 20 * 60 * 1000) } });
  const replaced = (await change({ goodsPrice: 25, note: '  زدت بيبسي  ' }).expect(200)).body.order;
  assert.equal(replaced.status, 'priced');
  assert.equal(replaced.goodsPrice, 25);
  assert.equal(replaced.previousGoodsPrice, 20);
  assert.equal(replaced.priceNote, 'زدت بيبسي');
  assert.equal(replaced.priceChange, null);
  assert.ok(new Date(replaced.answerBy).getTime() > Date.now() + 29 * 60 * 1000);
  await waitForNotifications(buyer, 2);
  assert.deepEqual(await notificationsOf(buyer), ['store_order_priced', 'store_order_priced']);

  // Agreed: the new price waits for the customer; "جاهز للتسليم" waits too.
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);
  const asked = (await change({ goodsPrice: 31, note: 'زدت ٢ خبز' }).expect(200)).body.order;
  assert.equal(asked.status, 'preparing');
  assert.equal(asked.goodsPrice, 25);
  assert.equal(asked.priceChange.goodsPrice, 31);
  assert.equal(asked.priceChange.note, 'زدت ٢ خبز');
  const seen = (await api(buyerToken).get(`/${placed.id}`).expect(200)).body.order;
  assert.equal(seen.priceChange.goodsPrice, 31);
  await waitForNotifications(buyer, 3);
  assert.equal((await notificationsOf(buyer))[2], 'store_order_price_change');
  const blocked = await api(storeToken).put(`/store/${placed.id}/ready`);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'PRICE_CHANGE_PENDING');

  // Only the order's customer answers.
  const { token: strangerToken } = await customer();
  assert.equal((await api(strangerToken).put(`/${placed.id}/price-change/accept`)).status, 404);

  // "لا، خليه": the agreed price stays; the store is told.
  const kept = (await api(buyerToken).put(`/${placed.id}/price-change/refuse`).expect(200)).body.order;
  assert.equal(kept.goodsPrice, 25);
  assert.equal(kept.priceChange, null);
  assert.equal((await api(buyerToken).put(`/${placed.id}/price-change/accept`)).status, 409);
  await waitForNotifications(storeUser, 3);
  assert.ok((await notificationsOf(storeUser)).includes('store_order_price_refused'));

  // Asked again, "موافق": the new price is the price.
  await change({ goodsPrice: 33, note: 'زدت ٢ خبز' }).expect(200);
  const taken = (await api(buyerToken).put(`/${placed.id}/price-change/accept`).expect(200)).body.order;
  assert.equal(taken.goodsPrice, 33);
  assert.equal(taken.previousGoodsPrice, 25);
  assert.equal(taken.priceNote, 'زدت ٢ خبز');
  await waitForNotifications(storeUser, 4);
  assert.ok((await notificationsOf(storeUser)).includes('store_order_price_accepted'));

  // No answer in 30 minutes: the agreed price stays and "جاهز" is free.
  await change({ goodsPrice: 40 }).expect(200);
  await StoreOrder.updateOne({ _id: placed.id }, { $set: { pendingPriceAt: new Date(Date.now() - 31 * 60 * 1000) } });
  assert.equal((await api(buyerToken).get(`/${placed.id}`).expect(200)).body.order.priceChange, null);
  assert.equal((await api(buyerToken).put(`/${placed.id}/price-change/accept`)).status, 409);
  const ready = (await api(storeToken).put(`/store/${placed.id}/ready`).expect(200)).body.order;
  assert.equal(ready.goodsPrice, 33);
  assert.equal((await StoreOrder.findById(placed.id).lean()).pendingGoodsPrice, null);

  // After "جاهز للتسليم" the price is final.
  assert.equal((await change({ goodsPrice: 50 })).status, 409);
});

// Audit 2026-12-10: the store changed 20 to 200 while the customer's
// screen still said 20, and "موافق" agreed to 200.
test('the customer agrees only to the price they saw; a newer one is shown instead', async () => {
  const { store, token: storeToken } = await openStore();
  const { token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(storeToken).put(`/store/${placed.id}/price-change`, { goodsPrice: 200 }).expect(200);

  // The screen said 20: nothing is agreed, the new price comes back.
  const stale = await api(buyerToken).put(`/${placed.id}/agree`, { goodsPrice: 20 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'PRICE_CHANGED');
  assert.equal(stale.body.order.goodsPrice, 200);
  assert.equal(stale.body.order.status, 'priced');
  assert.equal((await StoreOrder.findById(placed.id).lean()).status, 'priced');
  assert.equal((await api(buyerToken).put(`/${placed.id}/agree`, { goodsPrice: 'abc' })).status, 400);

  // Agreeing to what is shown now goes through.
  const agreed = (await api(buyerToken).put(`/${placed.id}/agree`, { goodsPrice: 200 }).expect(200)).body.order;
  assert.equal(agreed.status, 'preparing');
  assert.equal(agreed.goodsPrice, 200);

  // The same after agreeing: "موافق" on a change replaced meanwhile.
  await api(storeToken).put(`/store/${placed.id}/price-change`, { goodsPrice: 210 }).expect(200);
  await api(storeToken).put(`/store/${placed.id}/price-change`, { goodsPrice: 260 }).expect(200);
  const staleChange = await api(buyerToken).put(`/${placed.id}/price-change/accept`, { goodsPrice: 210 });
  assert.equal(staleChange.status, 409);
  assert.equal(staleChange.body.code, 'PRICE_CHANGED');
  assert.equal(staleChange.body.order.priceChange.goodsPrice, 260);
  const taken = (await api(buyerToken).put(`/${placed.id}/price-change/accept`, { goodsPrice: 260 }).expect(200)).body.order;
  assert.equal(taken.goodsPrice, 260);
});

test('a new price after agreeing: the customer may cancel the order instead; the store is told', async () => {
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { token: buyerToken } = await customer();
  const placed = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(buyerToken).put(`/${placed.id}/agree`).expect(200);

  // No change waiting: this way of cancelling is closed.
  assert.equal((await api(buyerToken).put(`/${placed.id}/price-change/cancel`)).status, 409);

  await api(storeToken).put(`/store/${placed.id}/price-change`, { goodsPrice: 45, note: 'غلي' }).expect(200);
  const { token: strangerToken } = await customer();
  assert.equal((await api(strangerToken).put(`/${placed.id}/price-change/cancel`)).status, 404);

  const cancelled = (await api(buyerToken).put(`/${placed.id}/price-change/cancel`).expect(200)).body.order;
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.cancelledBy, 'customer');
  assert.equal(cancelled.priceChange, null);
  const saved = await StoreOrder.findById(placed.id).lean();
  assert.equal(saved.pendingGoodsPrice, null);
  assert.equal(saved.cancelReason, 'ألغى الزبون الطلب بعد تعديل السعر');

  await waitForType(storeUser, 'store_order_cancelled');
  const notice = await Notification.findOne({ userId: storeUser._id, type: 'store_order_cancelled' }).lean();
  assert.match(notice.title, /بعد تعديل السعر/);
  assert.equal((await api(storeToken).put(`/store/${placed.id}/ready`)).status, 409);
});

test('a customer with a store order being prepared is not deleted; one not agreed is cancelled and the store told', async () => {
  const { deleteAccount } = require('../src/services/accountDeletion');
  const DeletedAccount = require('../src/models/DeletedAccount');
  await DeletedAccount.collection.deleteMany({});
  const { store, user: storeUser, token: storeToken } = await openStore();
  const second = await openStore({ name: 'مخبز الحارة' });

  // Agreed and being prepared at the first store: deleting is refused.
  const { user: buyer, token: buyerToken } = await customer();
  const preparing = await placeOrder(buyerToken, store);
  await api(storeToken).put(`/store/${preparing.id}/price`, { goodsPrice: 25 }).expect(200);
  await api(buyerToken).put(`/${preparing.id}/agree`).expect(200);
  await assert.rejects(
    deleteAccount(await User.findById(buyer._id), { io: fakeIo(), source: 'users_page' }),
    { code: 'ACCOUNT_HAS_ACTIVE_ORDERS' },
  );
  assert.ok(await User.exists({ _id: buyer._id }));

  // Ready, with the delivery still open: refused too.
  await api(storeToken).put(`/store/${preparing.id}/ready`).expect(200);
  await assert.rejects(
    deleteAccount(await User.findById(buyer._id), { io: fakeIo(), source: 'users_page' }),
    { code: 'ACCOUNT_HAS_ACTIVE_ORDERS' },
  );

  // Another customer with an order only priced at the second store: the
  // account goes, the order is cancelled and that store is told.
  const { user: other, token: otherToken } = await customer();
  const priced = await placeOrder(otherToken, second.store);
  await api(second.token).put(`/store/${priced.id}/price`, { goodsPrice: 12 }).expect(200);
  await deleteAccount(await User.findById(other._id), { io: fakeIo(), source: 'users_page' });
  assert.equal(await User.exists({ _id: other._id }), null);
  const cancelled = await StoreOrder.findById(priced.id).lean();
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.cancelReason, 'حُذف حساب الزبون');
  const told = await Notification.findOne({ userId: second.user._id, type: 'store_order_cancelled' }).lean();
  assert.ok(told);
  assert.match(told.body, /حُذف حساب الزبون/);
  // The first store heard nothing about it.
  assert.equal(await Notification.countDocuments({ userId: storeUser._id, type: 'store_order_cancelled' }), 0);
});

// Audit 2026-12-10: a customer with no area yet (a Google or Apple sign-up)
// is asked for it on the store order itself; the server keeps it.
test('a customer with no area chooses it on the store order, once', async () => {
  const { store } = await openStore();
  const { user, token } = await customer({ governorate: '', area: '' });

  const asked = await api(token).post('', { storeId: String(store._id), ...ORDER });
  assert.equal(asked.status, 400);
  assert.equal(asked.body.code, 'LOCATION_REQUIRED_PLACE');
  const wrong = await api(token).post('', { storeId: String(store._id), ...ORDER, governorate: 'Ramallah', area: 'Huwara' });
  assert.equal(wrong.body.code, 'LOCATION_REQUIRED_PLACE', 'a city of another governorate is refused');

  await placeOrder(token, store, { governorate: 'Ramallah', area: 'Al-Bireh' });
  const saved = await User.findById(user._id).lean();
  assert.equal(saved.area, 'Al-Bireh');
  assert.ok(saved.governorate);
});

// The return code (services/storeReturns.js; the owner, 2026-12-13): the
// new app waits 10 minutes for a customer who does not answer, then takes
// the goods back with «استرجاع»; the store gives the code once it has them
// back, or refuses them and they stay with the driver.
async function pickedUp({ goodsPrice = 30 } = {}) {
  // Per-order commission, so the commission line is there to check.
  const billing = { plan: 'commission', commissionType: 'percent', commissionValue: 10 };
  const ready = await readyWithOffer({ goodsPrice, billing });
  await asUser(ready.buyerToken).post(`/api/offers/${ready.offerId}/accept`).expect(200);
  const code = (await storeView(ready.storeToken, ready.placed.id)).order.delivery.handoverCode;
  await asUser(ready.driverToken).put(`/api/orders/${ready.orderId}/fulfilling`, { code }).expect(200);
  return ready;
}
const DeliveryReturn = require('../src/models/DeliveryReturn');
const issueOf = async (driverToken, orderId) => (await request(app).get('/api/provider/orders')
  .set('Authorization', `Bearer ${driverToken}`).expect(200)).body.find((row) => String(row._id) === orderId)?.deliveryIssue;
const commissionLine = (storeOrderId) => StoreBillingEntry.findOne({ storeOrderId, kind: 'commission' }).lean();

test('return code: the driver waits 10 minutes, presses «استرجاع», and the store\'s code closes the order', async () => {
  const { storeUser, storeToken, buyer, placed, orderId, driver, driverToken } = await pickedUp();
  const reported = await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_unreachable', returnFlow: 2 }).expect(200);
  assert.match(reported.body.message, /انتظر 10 دقائق/);
  await waitForType(buyer, 'delivery_issue');
  const told = await Notification.findOne({ userId: buyer._id, type: 'delivery_issue' }).lean();
  assert.match(told.body, /خلال 10 دقائق/);
  assert.match(told.body, /سيعيد الطلبية للمتجر/);

  // Waiting: the store is not told yet, and «استرجاع» is refused.
  let issue = await issueOf(driverToken, orderId);
  assert.equal(issue.storeReturn, true);
  assert.equal(issue.returnStarted, false);
  assert.ok(new Date(issue.waitUntil) > new Date());
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'picked_up');
  const early = await asUser(driverToken).post(`/api/orders/${orderId}/start-return`);
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'RETURN_WAIT');
  assert.ok(!await Notification.exists({ userId: storeUser._id, type: 'store_goods_returning' }));

  // The 10 minutes are over.
  await DeliveryReturn.updateOne({ orderId }, { $set: { waitUntil: new Date(Date.now() - 1000) } });
  const started = await asUser(driverToken).post(`/api/orders/${orderId}/start-return`).expect(200);
  assert.match(started.body.message, /رمز الاسترجاع عند المتجر/);
  await asUser(driverToken).post(`/api/orders/${orderId}/start-return`).expect(200);
  await waitForType(storeUser, 'store_goods_returning');
  const notice = await Notification.findOne({ userId: storeUser._id, type: 'store_goods_returning' }).lean();
  assert.match(notice.body, /تأكيد الاسترجاع/);
  const shown = (await storeView(storeToken, placed.id)).order;
  assert.equal(shown.delivery.stage, 'returning');
  assert.match(shown.delivery.returnCode, /^\d{4}$/);
  issue = await issueOf(driverToken, orderId);
  assert.equal(issue.returnStarted, true);
  // The store cannot refuse a second time later, nor the customer see it.
  const asCustomer = (await api((await signIn(buyer))).get(`/${placed.id}`)).body.order;
  assert.equal(asCustomer?.delivery?.returnCode, undefined);

  // A wrong code, then the right one.
  const wrong = String((Number(shown.delivery.returnCode) + 1) % 10000).padStart(4, '0');
  const bad = await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: wrong });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'RETURN_CODE_INVALID');
  assert.equal(bad.body.attemptsLeft, 4);
  const done = await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: shown.delivery.returnCode }).expect(200);
  assert.match(done.body.message, /أُغلق الطلب/);
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'cancelled');
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'returned');
  assert.equal((await User.findById(buyer._id).lean()).storeRefusals.length, 1, 'counted against the customer');
  const line = await commissionLine(placed.id);
  assert.ok(line, 'booked at agree');
  assert.ok(line.voidedAt, 'the store owes no commission for goods it got back');
  assert.equal((await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: shown.delivery.returnCode })).status, 409);
  assert.ok(driver);
});

test('return code: the customer answers during the wait, then refuses: a second report needs no wait', async () => {
  const { orderId, driverToken } = await pickedUp();
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_unreachable', returnFlow: 2 }).expect(200);
  assert.ok(new Date((await issueOf(driverToken, orderId)).waitUntil) > new Date());
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_refused', returnFlow: 2 }).expect(200);
  const issue = await issueOf(driverToken, orderId);
  assert.equal(issue.reason, 'customer_refused');
  assert.equal(issue.waitUntil, null);
  assert.equal(await DeliveryReturn.countDocuments({ orderId }), 2, 'both count toward the 3 a week');
  await asUser(driverToken).post(`/api/orders/${orderId}/start-return`).expect(200);
  assert.equal((await issueOf(driverToken, orderId)).returnStarted, true);
});

test('return code: the store refuses the goods back; they stay with the driver and the store keeps its commission', async () => {
  const Report = require('../src/models/Report');
  const { storeToken, buyer, buyerToken, placed, orderId, driver, driverToken } = await pickedUp({ goodsPrice: 40 });
  // Refused at the door: no wait.
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_refused', returnFlow: 2 }).expect(200);
  const issue = await issueOf(driverToken, orderId);
  assert.equal(issue.waitUntil, null);
  // Not before the driver pressed «استرجاع».
  assert.equal((await api(storeToken).put(`/store/${placed.id}/refuse-return`)).status, 409);
  await asUser(driverToken).post(`/api/orders/${orderId}/start-return`).expect(200);

  // Only the store.
  assert.equal((await api(buyerToken).put(`/store/${placed.id}/refuse-return`)).status, 403);
  const refused = await api(storeToken).put(`/store/${placed.id}/refuse-return`).expect(200);
  assert.equal(refused.body.order.delivery.stage, 'kept_by_driver');
  assert.equal((await api(storeToken).put(`/store/${placed.id}/refuse-return`)).status, 409);
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'cancelled');
  assert.equal(order.cancelledBy, 'store');
  assert.equal((await User.findById(driver._id).lean()).blockedUntil, null, 'the driver is free again');
  await waitForType(driver, 'order_cancelled');
  assert.ok(await Notification.exists({ userId: driver._id, title: 'رفض المتجر استرجاع البضاعة' }));
  assert.equal((await storeView(storeToken, placed.id)).tab, 'past');
  assert.equal((await User.findById(buyer._id).lean()).storeRefusals.length, 1, 'counted against the customer');
  const line = await commissionLine(placed.id);
  assert.ok(line, 'booked at agree');
  assert.equal(line.voidedAt, null, 'it was a sale: the commission stays');
  // The insurance is off: the team decides the driver's compensation.
  const report = await Report.findOne({ reportedUserId: buyer._id, category: 'مشكلة في التوصيل', content: /ورفض المتجر استرجاعها/ }).lean();
  assert.ok(report, 'reported to the team');
  assert.match(report.content, /40 ₪/);
  assert.ok(await AccountActivity.exists({ orderId, type: 'order_cancelled', reason: 'store_refused_return' }));
  // The code cannot close it now.
  assert.equal((await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: '0000' })).status, 409);
});

test('return code: a store that neither takes the goods back nor refuses them in 30 minutes is reported, once', async () => {
  const Report = require('../src/models/Report');
  const { alertUnansweredReturns } = require('../src/services/storeReturns');
  const { storeUser, placed, orderId, driverToken } = await pickedUp();
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'vehicle_breakdown', returnFlow: 2 }).expect(200);
  await asUser(driverToken).post(`/api/orders/${orderId}/start-return`).expect(200);
  assert.equal(await alertUnansweredReturns({ now: new Date() }), 0);
  const later = new Date(Date.now() + 31 * 60 * 1000);
  assert.equal(await alertUnansweredReturns({ now: later }), 1);
  assert.ok(await Report.exists({ reportType: 'store', reportedUserId: storeUser._id, content: /لم يؤكد المتجر الاسترجاع/ }));
  await waitForType(storeUser, 'store_goods_returning');
  assert.ok(await Notification.exists({ userId: storeUser._id, title: 'السائق ينتظر ردك' }));
  assert.equal(await alertUnansweredReturns({ now: later }), 0);
  assert.ok(placed);
});

test('the wait on an ordinary order: 10 minutes for the customer, then the team follows it; no return code', async () => {
  const { user: buyer } = await customer();
  const driver = await account('provider');
  const driverToken = await signIn(driver);
  const order = await Order.create({
    customerId: buyer._id, providerId: driver._id, type: 'product', description: 'خبز', phone: '0599111222',
    location: 'البيرة', area: 'Al-Bireh', governorate: RAMALLAH, status: 'fulfilling', price: 15, acceptedAt: new Date(),
  });
  const orderId = String(order._id);
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_unreachable', returnFlow: 2 }).expect(200);
  const issue = await issueOf(driverToken, orderId);
  assert.equal(issue.storeReturn, false);
  assert.ok(issue.waitUntil);
  await waitForType(buyer, 'delivery_issue');
  assert.match((await Notification.findOne({ userId: buyer._id, type: 'delivery_issue' }).lean()).body, /يتابع فريق سويفورا الطلب/);
  assert.equal((await asUser(driverToken).post(`/api/orders/${orderId}/start-return`)).status, 409);
});

/** A picked-up store order whose driver pressed «استرجاع»; returns the code too. */
async function onItsWayBack({ reason = 'customer_refused', goodsPrice = 30 } = {}) {
  const ctx = await pickedUp({ goodsPrice });
  await asUser(ctx.driverToken).post(`/api/orders/${ctx.orderId}/cannot-deliver`, { reason, returnFlow: 2 }).expect(200);
  await DeliveryReturn.updateOne({ orderId: ctx.orderId }, { $set: { waitUntil: null } });
  await asUser(ctx.driverToken).post(`/api/orders/${ctx.orderId}/start-return`).expect(200);
  const returnCode = (await storeView(ctx.storeToken, ctx.placed.id)).order.delivery.returnCode;
  assert.match(returnCode, /^\d{4}$/);
  return { ...ctx, returnCode };
}

test('return code: the customer turns up after «استرجاع»: delivered, and nothing is left of the return', async () => {
  const Report = require('../src/models/Report');
  const { alertUnansweredReturns } = require('../src/services/storeReturns');
  const { storeUser, storeToken, buyer, buyerToken, placed, orderId, driverToken } = await onItsWayBack({ reason: 'customer_unreachable' });
  const customerCode = (await api(buyerToken).get('').expect(200)).body.orders[0].delivery.deliveryCode;
  await asUser(driverToken).put(`/api/orders/${orderId}/complete`, { code: customerCode }).expect(200);
  await waitForType(storeUser, 'store_order_delivered');

  const shown = await storeView(storeToken, placed.id);
  assert.equal(shown.tab, 'past');
  assert.equal(shown.order.delivery.stage, 'delivered');
  assert.equal(shown.order.delivery.returnCode, null);
  const stored = await StoreOrder.findById(placed.id).lean();
  assert.equal(stored.returnStartedAt, null);
  assert.equal(stored.returnCode, null);
  // Nothing to refuse, to take back or to report now; it was a sale.
  assert.equal((await api(storeToken).put(`/store/${placed.id}/refuse-return`)).status, 409);
  assert.equal((await api(storeToken).put(`/store/${placed.id}/returned`)).status, 409);
  assert.equal(await alertUnansweredReturns({ now: new Date(Date.now() + 31 * 60 * 1000) }), 0);
  assert.ok(!await Report.exists({ reportType: 'store', reportedUserId: storeUser._id }));
  assert.equal((await commissionLine(placed.id)).voidedAt, null);
  assert.equal((await User.findById(buyer._id).lean()).storeRefusals.length, 0);
  assert.equal((await Order.findById(orderId).lean()).status, 'completed');
});

test('return code: goods the store refused cannot be "taken back" afterwards, and are not rated', async () => {
  const { storeToken, buyerToken, placed, orderId } = await onItsWayBack({ goodsPrice: 40 });
  await api(storeToken).put(`/store/${placed.id}/refuse-return`).expect(200);
  // The old confirm, with the store's own account: refused, nothing moves.
  assert.equal((await api(storeToken).put(`/store/${placed.id}/returned`)).status, 409);
  const stored = await StoreOrder.findById(placed.id).lean();
  assert.equal(stored.returnedAt, null);
  assert.ok(stored.returnRefusedAt);
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'kept_by_driver');
  assert.equal((await commissionLine(placed.id)).voidedAt, null, 'the commission stays');
  // The customer got nothing: no rating for the store.
  const mine = (await api(buyerToken).get('').expect(200)).body.orders.find((row) => row.id === placed.id);
  assert.equal(mine.canRate, false);
  assert.equal((await api(buyerToken).post(`/${placed.id}/rating`, { stars: 1 })).status >= 400, true);
  assert.ok(orderId);
});

test('return code: an old store app (no { codes: true }) still closes a return that has a code', async () => {
  const { storeToken, placed, orderId } = await onItsWayBack();
  await api(storeToken).put(`/store/${placed.id}/returned`).expect(200);
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'returned');
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'cancelled');
  assert.equal(order.cancelledBy, 'store');
});

test('return code: a return with a code is closed by the code only; the new store app alone is refused', async () => {
  const { storeToken, placed, orderId, driverToken, returnCode } = await onItsWayBack();
  const alone = await api(storeToken).put(`/store/${placed.id}/returned`, { codes: true });
  assert.equal(alone.status, 409);
  assert.equal(alone.body.code, 'RETURN_CODE_NEEDED');
  assert.match(alone.body.error, /حدّث التطبيق/);
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'returning');
  assert.equal((await Order.findById(orderId).lean()).status, 'fulfilling');
  await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: returnCode }).expect(200);
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'returned');
});

test('return code: guesses sent together do not get past five tries', async () => {
  const { placed, orderId, driverToken, returnCode } = await onItsWayBack();
  const wrong = (n) => String((Number(returnCode) + 1 + n) % 10000).padStart(4, '0');
  const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => asUser(driverToken)
    .post(`/api/orders/${orderId}/confirm-return`, { code: wrong(n) })));
  const codes = answers.map((answer) => answer.body.code);
  assert.equal(codes.filter((code) => code === 'RETURN_CODE_INVALID').length, 4, codes.join(','));
  assert.equal(codes.filter((code) => code === 'RETURN_CODE_LOCKED').length, 8, codes.join(','));
  assert.deepEqual(answers.filter((answer) => answer.body.code === 'RETURN_CODE_INVALID')
    .map((answer) => answer.body.attemptsLeft).sort(), [1, 2, 3, 4]);
  // Paused: even the right code waits, and says for how long.
  const paused = await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: returnCode });
  assert.equal(paused.status, 429);
  assert.match(paused.body.error, /حاول بعد 15 دقيقة/);
  assert.equal((await Order.findById(orderId).lean()).status, 'fulfilling');
  await StoreOrder.updateOne({ _id: placed.id }, { $set: { returnCodeLockedUntil: new Date(Date.now() - 1000) } });
  // After the pause a wrong code says how many tries are left.
  const again = await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: wrong(0) });
  assert.match(again.body.error, /بقيت 4 محاولات/);
  await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: returnCode }).expect(200);
});

test('return code: the team cancels the order on the way back: no code any more, the store confirms the goods as before', async () => {
  const { storeDeliveryEvent } = require('../src/services/storeHandover');
  const { alertUnansweredReturns } = require('../src/services/storeReturns');
  const { storeToken, placed, orderId, driverToken, returnCode } = await onItsWayBack();
  // As the dashboard's cancel does.
  await Order.updateOne({ _id: orderId }, { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'admin' } });
  await storeDeliveryEvent(null, orderId, 'admin_cancelled');

  let shown = (await storeView(storeToken, placed.id)).order;
  assert.equal(shown.delivery.stage, 'returning');
  assert.equal(shown.delivery.returnCode, null);
  assert.equal((await asUser(driverToken).post(`/api/orders/${orderId}/confirm-return`, { code: returnCode })).status, 409);
  assert.equal((await api(storeToken).put(`/store/${placed.id}/refuse-return`)).status, 409);
  assert.equal(await alertUnansweredReturns({ now: new Date(Date.now() + 31 * 60 * 1000) }), 0);
  await api(storeToken).put(`/store/${placed.id}/returned`).expect(200);
  shown = (await storeView(storeToken, placed.id)).order;
  assert.equal(shown.delivery.stage, 'returned');
});

test('return code: not while the customer is asked to confirm a delivery; and a reason of the driver\'s own does not blame the customer', async () => {
  const Report = require('../src/models/Report');
  // The driver said he delivered it: no return until the customer answers.
  const first = await pickedUp();
  await asUser(first.driverToken).post(`/api/orders/${first.orderId}/cannot-deliver`, { reason: 'customer_refused', returnFlow: 2 }).expect(200);
  assert.ok(await issueOf(first.driverToken, first.orderId));
  await asUser(first.driverToken).put(`/api/orders/${first.orderId}/complete`, { withoutCode: true }).expect(200);
  assert.equal(await issueOf(first.driverToken, first.orderId), undefined);
  const blocked = await asUser(first.driverToken).post(`/api/orders/${first.orderId}/start-return`);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /تأكيد التسليم/);
  assert.equal((await StoreOrder.findById(first.placed.id).lean()).returnStartedAt, null);

  // A breakdown, and the store refuses the goods: the team hears about the
  // driver's delivery, and the customer is not told they may be charged.
  const { storeToken, buyer, placed, orderId, driver } = await onItsWayBack({ reason: 'vehicle_breakdown', goodsPrice: 25 });
  await api(storeToken).put(`/store/${placed.id}/refuse-return`).expect(200);
  await waitForType(buyer, 'order_cancelled');
  const told = await Notification.findOne({ userId: buyer._id, type: 'order_cancelled' }).lean();
  assert.doesNotMatch(told.body, /تُسجَّل عليك/);
  assert.ok(!await Report.exists({ reportedUserId: buyer._id, content: /ورفض المتجر استرجاعها/ }));
  const report = await Report.findOne({ reportType: 'driver', reportedUserId: driver._id, content: /ورفض المتجر استرجاعها/ }).lean();
  assert.ok(report, 'the team is told');
  assert.match(report.content, /عطل في المركبة/);
  assert.match(report.content, /25 ₪/);
  assert.equal((await User.findById(buyer._id).lean()).storeRefusals.length, 0);
  assert.ok(orderId);
});

test('return code: a new report over a return an older app started keeps the old confirm, with no dead «استرجاع»', async () => {
  const { storeToken, placed, orderId, driverToken } = await pickedUp();
  // The older app: the goods go back at once, no code.
  await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_refused' }).expect(200);
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.stage, 'returning');
  // The app was updated meanwhile and reports again.
  const again = await asUser(driverToken).post(`/api/orders/${orderId}/cannot-deliver`, { reason: 'customer_unreachable', returnFlow: 2 }).expect(200);
  assert.match(again.body.message, /أعد البضاعة إلى المتجر/);
  assert.equal(await issueOf(driverToken, orderId), undefined);
  assert.equal((await storeView(storeToken, placed.id)).order.delivery.returnCode, null);
  await api(storeToken).put(`/store/${placed.id}/returned`).expect(200);
});
