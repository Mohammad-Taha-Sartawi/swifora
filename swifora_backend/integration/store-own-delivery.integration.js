// «بوصّلها أنا» (the owner, 2026-12-25): the store prices a delivery as one
// it takes to the customer itself, for its own delivery price. No driver and
// no delivery order: the store presses «تم التسليم» (sold) or «الزبون ما
// استلم» (not sold, a case for the team). The platform books the store a
// driver's commission on it (1 ₪ + VAT; 0 in its free month), voided with the
// commission. Offered only with the owner's switch on, a store app that
// knows it and a customer app that shows it. Real routes, in-memory MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-own-delivery';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-own-delivery';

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
const StoreInvoice = require('../src/models/StoreInvoice');
const StorePaymentCode = require('../src/models/StorePaymentCode');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const InsuranceCase = require('../src/models/InsuranceCase');
const AccountActivity = require('../src/models/AccountActivity');
const StaffActivity = require('../src/models/StaffActivity');
const DeletedAccount = require('../src/models/DeletedAccount');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const AppFeature = require('../src/models/AppFeature');
const CommissionSetting = require('../src/models/CommissionSetting');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setRefreshWaitMs } = require('../src/services/crossGovernorate');
const { deviceHash } = require('../src/services/deviceIdentity');
const { reportPeriod } = require('../src/services/commissionReport');
const { commissionMonthReport } = require('../src/services/commissionMonthExport');
const adminAlerts = require('../src/services/adminAlerts');
const insurance = require('../src/services/insurance');
const storeBilling = require('../src/services/storeBilling');
const { expireStoreOrders } = require('../src/services/storeOrders');
const { alertStoreOrdersWithoutDriver } = require('../src/services/storeHandover');
const { deleteAccount } = require('../src/services/accountDeletion');
const { presentActivity } = require('../src/services/staffActivity');
const { storeDeletionBlock } = require('../src/services/storeDeletion');
const storePickup = require('../src/services/storePickup');
const { runPickupSweep } = require('../src/services/storePickupFlow');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const PASSWORD = 'Olive!Branch2026#Store';
const RAMALLAH = 'رام الله والبيرة';
const STORE_PLACE = Object.freeze({ lat: 31.9038, lng: 35.2034 });
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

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

const MODELS = [
  Admin, User, Store, StoreSection, StoreOrder, Order, Notification, AccountActivity, AppFeature,
  StoreOrderChatMessage, StoreOrderChatImage, PushToken, StoreRating,
  StoreBillingEntry, StoreInvoice, StorePaymentCode, InsuranceEntry, InsuranceCase,
  StaffActivity, DeletedAccount, CommissionSetting, AccountDeletionRequest,
];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_own_delivery'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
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
  app.use('/api/insurance', require('../src/routes/insurance'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/deleted-accounts', ...gate, require('../src/routes/adminDeletedAccounts'));
  app.use('/admin/deletion-requests', ...gate, require('../src/routes/adminDeletionRequests'));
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
  storePickup.resetStorePickupCacheForTesting();
  insurance.resetInsuranceCacheForTesting();
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
  // The amounts below are before VAT.
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 0 });
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.11.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role, { status = 'active', governorate = RAMALLAH, area = 'Al-Bireh', fullName } = {}) {
  accountCount += 1;
  return User.create({
    fullName: fullName || `حساب ${accountCount}`,
    email: `${role}${accountCount}@own.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status,
    governorate,
    area,
    publicId: String(60000 + accountCount),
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

/**
 * An approved store, open unless said otherwise, and its signed-in token.
 * On the per-order plan at 10% of the goods (30 ₪ of goods: 3 ₪).
 */
async function openStore({ name = 'مطعم الزيتون', open = true, fields = {} } = {}) {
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
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { ...STORE_PLACE },
    open,
    billing: { plan: 'commission', commissionType: 'percent', commissionValue: 10 },
    ...fields,
  });
  const token = await signIn(user);
  return { store, user, token };
}

async function customer(options) {
  const user = await account('customer', options);
  return { user, token: await signIn(user) };
}

// A phone as the app names it in X-Device-Id (services/deviceIdentity.js).
const installId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const androidId = (n) => String(n).padStart(16, '0');
/** The X-Device-Id of phone number [n]; [install]: after a reinstall. */
const deviceHeader = (n, { install = n } = {}) => `p:android,i:${installId(install)},a:${androidId(n)}`;
/** How the server keeps phone [n] in a store's old phones. */
const phoneKey = (n) => deviceHash('android', androidId(n));

const api = (token, device) => {
  const call = (req) => (device ? req.set('X-Device-Id', device) : req);
  return {
    get: (url) => call(request(app).get(`/api/store-orders${url}`).set('Authorization', `Bearer ${token}`)),
    post: (url, body) => call(request(app).post(`/api/store-orders${url}`).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from())).send(body),
    put: (url, body = {}) => call(request(app).put(`/api/store-orders${url}`).set('Authorization', `Bearer ${token}`)).send(body),
  };
};

/** The store's updated app on its phone number 1. */
const shopApp = (shop) => api(shop.token, deviceHeader(1));
/** A tab of the store's orders as its updated app asks for it. */
const tabOf = async (shop, name) => (await shopApp(shop).get(`/store?tab=${name}&pickup=1`).expect(200)).body;

const ORDER = Object.freeze({
  description: '2 شاورما وبيبسي',
  phone: '0599111222',
  location: 'البيرة، شارع القدس، بناية 4',
});
// A pickup sends no address.
const PICKUP = Object.freeze({
  description: '2 شاورما وبيبسي',
  phone: '0599111222',
  fulfillment: 'pickup',
});

async function placeOrder(customerToken, store, fields = {}) {
  const res = await api(customerToken).post('', { storeId: String(store._id), ...ORDER, ...fields });
  assert.equal(res.status, 201, res.text);
  return res.body.order;
}

async function placePickup(customerToken, store, fields = {}) {
  const res = await api(customerToken).post('', { storeId: String(store._id), ...PICKUP, ...fields });
  assert.equal(res.status, 201, res.text);
  return res.body.order;
}

// TESTS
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
    get: (url) => json(agent.get(url)),
    put: (url, body = {}) => json(agent.put(url)).send(body),
  };
}

/** The store's updated app (it knows «بوصّلها أنا») asks for a tab. */
const ownTab = async (shop, name, phone = 1) => (await api(shop.token, deviceHeader(phone))
  .get(`/store?tab=${name}&pickup=1&ownDelivery=1`).expect(200)).body;

/** Everything on: the switch, the insurance, and the store's new app seen. */
async function ready({ storeFields = {} } = {}) {
  await storePickup.setStoreOwnDelivery({ enabled: true });
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const shop = await openStore({ fields: storeFields });
  await ownTab(shop, 'new');
  const buyer = await customer();
  return { shop, buyer };
}

/** A new order from a customer whose app shows a store's own delivery. */
const newOrder = (buyer, shop, fields = {}) => placeOrder(buyer.token, shop.store, { storeDeliveryOk: true, dropoff: { lat: 31.91, lng: 35.21 }, ...fields });

/** Priced by the store as «بوصّلها أنا» for [fee], then agreed. */
async function agreedOwn(shop, buyer, { fee = 10, goods = 30 } = {}) {
  const order = await newOrder(buyer, shop);
  const priced = await shopApp(shop).put(`/store/${order.id}/price`, { goodsPrice: goods, ownDelivery: true, storeDeliveryFee: fee });
  assert.equal(priced.status, 200, priced.text);
  const agreed = await api(buyer.token).put(`/${order.id}/agree`, { seenPrice: goods });
  assert.equal(agreed.status, 200, agreed.text);
  return order.id;
}

const linesOf = async (id) => StoreBillingEntry.find({ storeOrderId: id }).lean();
const lineOf = async (id, kind) => (await linesOf(id)).find((line) => line.kind === kind);

test('offered only with the switch on, a store app that knows it and a customer app that shows it', async () => {
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const shop = await openStore();
  const buyer = await customer();
  await ownTab(shop, 'new');
  const order = await newOrder(buyer, shop);

  // The switch is off.
  let mine = (await ownTab(shop, 'new')).orders.find((row) => row.id === order.id);
  assert.equal(mine.ownDeliveryAvailable, false);
  const refused = await shopApp(shop).put(`/store/${order.id}/price`, { goodsPrice: 30, ownDelivery: true, storeDeliveryFee: 10 });
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.code, 'OWN_DELIVERY_UNAVAILABLE');

  await storePickup.setStoreOwnDelivery({ enabled: true });
  mine = (await ownTab(shop, 'new')).orders.find((row) => row.id === order.id);
  assert.equal(mine.ownDeliveryAvailable, true);

  // A customer on an older app (no storeDeliveryOk): never.
  const older = await placeOrder((await customer()).token, shop.store);
  const olderRow = (await ownTab(shop, 'new')).orders.find((row) => row.id === older.id);
  assert.equal(olderRow.ownDeliveryAvailable, false);
  const olderPrice = await shopApp(shop).put(`/store/${older.id}/price`, { goodsPrice: 30, ownDelivery: true, storeDeliveryFee: 10 });
  assert.equal(olderPrice.status, 409);

  // A phone of the store still on an app that does not know it: not while it is in use.
  await api(shop.token, deviceHeader(2)).get('/store?tab=new&pickup=1').expect(200);
  mine = (await ownTab(shop, 'new')).orders.find((row) => row.id === order.id);
  assert.equal(mine.ownDeliveryAvailable, false);

  // Not a price (no top: the owner, 2026-12-25).
  await Store.updateOne({ _id: shop.store._id }, { $set: { 'ownDeliveryApp.legacyDevices': [] } });
  const bad = await shopApp(shop).put(`/store/${order.id}/price`, { goodsPrice: 30, ownDelivery: true, storeDeliveryFee: -5 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'INVALID_STORE_DELIVERY_FEE');
  // A big price is the store's choice.
  const big = await shopApp(shop).put(`/store/${order.id}/price`, { goodsPrice: 30, ownDelivery: true, storeDeliveryFee: 500 });
  assert.equal(big.status, 200, big.text);
  assert.equal(big.body.order.storeDeliveryFee, 500);
});

test('the store delivers it: the customer sees the total, the store collects it and closes it', async () => {
  const { shop, buyer } = await ready();
  const order = await newOrder(buyer, shop);
  const priced = await shopApp(shop).put(`/store/${order.id}/price`, { goodsPrice: 30, ownDelivery: true, storeDeliveryFee: 10 });
  assert.equal(priced.status, 200, priced.text);

  // The customer: who delivers, for how much.
  const seen = (await api(buyer.token).get(`/${order.id}`).expect(200)).body.order;
  assert.equal(seen.fulfillment, 'store');
  assert.equal(seen.storeDeliveryFee, 10);
  assert.equal(seen.insuranceFee, 1);
  const notice = await Notification.findOne({ userId: buyer.user._id, type: 'store_order_priced' }).lean();
  assert.match(notice.body, /توصيل من المتجر 10 ₪/);

  await api(buyer.token).put(`/${order.id}/agree`, { seenPrice: 30 }).expect(200);
  // The platform's lines: the commission (10% of 30), the insurance and a
  // driver's commission for delivering it.
  assert.equal((await lineOf(order.id, 'commission')).amount, 3);
  assert.equal((await lineOf(order.id, 'insurance')).amount, 1);
  const own = await lineOf(order.id, 'own_delivery');
  assert.equal(own.amount, 1);
  assert.equal(own.rateType, 'fixed');

  // The store sees where to go and the number, once agreed.
  const preparing = (await ownTab(shop, 'preparing')).orders.find((row) => row.id === order.id);
  assert.equal(preparing.customer.phone, ORDER.phone);
  assert.deepEqual(preparing.dropoff, { lat: 31.91, lng: 35.21 });

  // «طالع أوصّلها»: an app that does not say it knows it is refused.
  const old = await shopApp(shop).put(`/store/${order.id}/ready`, { pickup: true });
  assert.equal(old.status, 409);
  assert.equal(old.body.code, 'OWN_DELIVERY_APP_UPDATE_REQUIRED');
  await Store.updateOne({ _id: shop.store._id }, { $set: { 'ownDeliveryApp.legacyDevices': [] } });
  const out = await shopApp(shop).put(`/store/${order.id}/ready`, { pickup: true, ownDelivery: true });
  assert.equal(out.status, 200, out.text);
  assert.equal(out.body.order.ownDelivery.stage, 'waiting_customer');
  assert.equal(out.body.order.ownDelivery.collectTotal, 41);
  assert.equal(out.body.order.delivery, null);
  assert.equal(await Order.countDocuments({}), 0, 'no delivery order, no driver');
  assert.ok(await Notification.exists({ userId: buyer.user._id, type: 'store_delivery_on_way' }));

  const tabs = await ownTab(shop, 'own_delivery');
  assert.equal(tabs.counts.ownDelivery, 1);
  assert.deepEqual(tabs.orders.map((row) => row.id), [order.id]);
  assert.equal((await ownTab(shop, 'pickup')).orders.length, 0);
  assert.equal((await ownTab(shop, 'with_driver')).orders.length, 0);

  // «تم التسليم»: sold; the customer's insurance fee is their credit.
  const done = await shopApp(shop).put(`/store/${order.id}/picked-up`);
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.order.ownDelivery.stage, 'handed_over');
  const fee = await InsuranceEntry.findOne({ storeOrderId: order.id, kind: 'fee' }).lean();
  assert.equal(fee.state, 'settled');
  assert.ok(await Notification.exists({ userId: buyer.user._id, type: 'store_pickup_done', body: /وصلك طلبك/ }));
  const after = (await api(buyer.token).get(`/${order.id}`).expect(200)).body.order;
  assert.equal(after.canRate, true);
  // The lines stay: it was delivered.
  assert.equal((await lineOf(order.id, 'own_delivery')).voidedAt, null);
  // A second tap changes nothing.
  assert.equal((await shopApp(shop).put(`/store/${order.id}/picked-up`)).status, 409);
});

test('«الزبون ما استلم»: at once, nothing charged to the store, a case for the team', async () => {
  const { shop, buyer } = await ready();
  const id = await agreedOwn(shop, buyer);
  await shopApp(shop).put(`/store/${id}/ready`, { pickup: true, ownDelivery: true }).expect(200);

  const gone = await shopApp(shop).put(`/store/${id}/no-show`);
  assert.equal(gone.status, 200, gone.text);
  assert.equal(gone.body.order.status, 'cancelled');
  for (const kind of ['commission', 'insurance', 'own_delivery']) {
    assert.ok((await lineOf(id, kind)).voidedAt, `${kind} voided`);
  }
  const insuranceCase = await InsuranceCase.findOne({ storeOrderId: id }).lean();
  assert.equal(insuranceCase.status, 'open');
  assert.equal(String(insuranceCase.storeId), String(shop.store._id));
  assert.equal(insuranceCase.providerId, null);
  // The customer's fee waits for the team's decision.
  assert.equal((await InsuranceEntry.findOne({ storeOrderId: id, kind: 'fee' }).lean()).state, 'pending');
  assert.ok(await Notification.exists({ userId: buyer.user._id, type: 'store_pickup_no_show' }));

  // The team decides the customer owes the store 5 ₪.
  const decided = await insurance.decideCase({
    caseId: insuranceCase._id, decision: 'debt', storeAmount: 5, reason: 'ما استلم الطلب', admin: { name: 'فريق' },
  });
  assert.equal(decided.status, 'debt');
  assert.equal(await insurance.customerDebt(buyer.user._id), 5);
});

test('the free month makes it 0, a subscription store pays it too', async () => {
  const { shop, buyer } = await ready({ storeFields: { freeUntil: new Date(Date.now() + 10 * DAY) } });
  const freeId = await agreedOwn(shop, buyer);
  const free = await lineOf(freeId, 'own_delivery');
  assert.equal(free.amount, 0);
  assert.match(free.note, /مجاني/);
  assert.equal(await lineOf(freeId, 'commission'), undefined, 'the goods commission is free too');

  const sub = await openStore({ name: 'سوبرماركت', fields: { billing: { plan: 'subscription', subscriptionAmount: 100 } } });
  await ownTab(sub, 'new');
  const other = await customer();
  const subId = await agreedOwn(sub, other);
  assert.equal(await lineOf(subId, 'commission'), undefined);
  assert.equal((await lineOf(subId, 'own_delivery')).amount, 1);
});

test('the store cancels while preparing, or nobody closes it: nothing charged', async () => {
  const { shop, buyer } = await ready();
  const id = await agreedOwn(shop, buyer);
  await shopApp(shop).put(`/store/${id}/cancel`, { reason: 'خلص الصنف' }).expect(200);
  assert.ok((await lineOf(id, 'own_delivery')).voidedAt);

  const other = await customer();
  const late = await agreedOwn(shop, other);
  await shopApp(shop).put(`/store/${late}/ready`, { pickup: true, ownDelivery: true }).expect(200);
  await StoreOrder.updateOne({ _id: late }, { $set: { readyAt: new Date(Date.now() - 25 * HOUR) } });
  const swept = await runPickupSweep({ now: new Date() });
  assert.equal(swept.closed, 1);
  assert.ok((await lineOf(late, 'own_delivery')).voidedAt);
  assert.ok(await Notification.exists({ userId: shop.user._id, type: 'store_order_cancelled', title: /توصيل/ }));
});

test('a cart order priced as «بوصّلها أنا» waits for the customer to agree to the delivery price', async () => {
  const { shop } = await ready();
  const buyer = await customer();
  // A new order from its list (as the cart route makes it).
  const placed = await StoreOrder.create({
    storeId: shop.store._id,
    storeUserId: shop.user._id,
    customerId: buyer.user._id,
    description: '2 × شاورما',
    kind: 'cart',
    items: [{ itemId: new mongoose.Types.ObjectId(), name: 'شاورما', unitPrice: 15, quantity: 2, lineTotal: 30 }],
    listTotal: 30,
    customerTotal: 30,
    phone: ORDER.phone,
    location: ORDER.location,
    storeDeliveryOk: true,
  });
  const order = { id: String(placed._id) };
  const confirmed = await shopApp(shop).put(`/store/${order.id}/confirm`, {
    goodsPrice: 30, seenTotal: 30, ownDelivery: true, storeDeliveryFee: 7,
  });
  assert.equal(confirmed.status, 200, confirmed.text);
  assert.equal(confirmed.body.order.status, 'priced');
  assert.equal(confirmed.body.order.storeDeliveryFee, 7);
});

test('the dashboard: the switch, and the orders the store delivered itself', async () => {
  const owner = await ownerBrowser();
  assert.equal((await owner.get('/admin/stores/own-delivery').expect(200)).body.enabled, false);
  const on = await owner.put('/admin/stores/own-delivery', { enabled: true });
  assert.equal(on.status, 200, on.text);
  assert.equal(on.body.enabled, true);

  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const shop = await openStore();
  await ownTab(shop, 'new');
  const buyer = await customer();
  const id = await agreedOwn(shop, buyer);
  await placeOrder((await customer()).token, shop.store);

  const own = (await owner.get('/admin/stores/orders?fulfillment=store').expect(200)).body.orders;
  assert.deepEqual(own.map((row) => row.id), [id]);
  assert.equal(own[0].fulfillment, 'store');
  assert.equal(own[0].storeDeliveryFee, 10);
  const deliveries = (await owner.get('/admin/stores/orders?fulfillment=delivery').expect(200)).body.orders;
  assert.equal(deliveries.length, 1);
  assert.notEqual(deliveries[0].id, id);
});
