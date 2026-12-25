// «استلام من المحل» (docs/stores/self-pickup-spec.md): a customer orders
// from a store and takes the order there himself. The owner's switch (off
// until switched on) and the store's app decide whether it is offered; the
// order goes through the usual steps, but "جاهز" makes no delivery order:
// the customer is told to come, and the store presses «تم التسليم» (sold:
// the insurance fee becomes the customer's credit, a debt part the store
// took in cash moves from the customer to the store) or, from an hour
// later, «الزبون ما إجا» (not sold: the commission, the store's insurance
// line and the customer's held fee are voided, the debt stays). The real
// app routes and the dashboard's, on a real MongoDB (in-memory replica set:
// every ending is one transaction).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-pickup';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-pickup';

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
  await mongoose.connect(replSet.getUri('swifora_store_pickup'));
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
    email: `${role}${accountCount}@pickup.example.test`,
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

/** The store as the customer's app reads it on the store's page. */
const storePage = async (customerToken, store) => (await request(app).get(`/api/stores/${store._id}`)
  .set('Authorization', `Bearer ${customerToken}`).expect(200)).body.store;

/** A signed-in dashboard browser that calls the API as main.js does. */
async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const signedIn = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(signedIn.status, 302, signedIn.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const json = (call) => call.set('Accept', 'application/json').set('x-csrf-token', token);
  return {
    html: page.text,
    get: (url) => json(agent.get(url)),
    put: (url, body = {}) => json(agent.put(url)).send(body),
    post: (url, body = {}) => json(agent.post(url)).send(body),
    delete: (url) => json(agent.delete(url)),
  };
}

async function ownerBrowser() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  return browser(OWNER_EMAIL, OWNER_PASSWORD);
}

let staffCount = 0;
/** A staff account with exactly [permissions], signed in. */
async function staffBrowser(permissions) {
  staffCount += 1;
  const email = `staff${staffCount}@example.test`;
  const admin = await Admin.create({
    fullName: `موظف ${staffCount}`,
    email,
    password: await bcrypt.hash(STAFF_PASSWORD, 4),
    status: 'active',
    isOwner: false,
    permissions,
  });
  return { id: admin._id, ...(await browser(email, STAFF_PASSWORD)) };
}

/** The staff log is written when the answer has been sent: wait for the line. */
async function staffLine(filter) {
  for (let i = 0; i < 50; i += 1) {
    const line = await StaffActivity.findOne(filter).lean();
    if (line) return line;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

const notificationsOf = async (user) => (await Notification.find({ userId: user._id }).sort({ createdAt: 1 }).lean())
  .map((notification) => notification.type);

/** The notifications are written after the answer: wait for one of [type]. */
async function waitForType(user, type) {
  for (let i = 0; i < 50; i += 1) {
    const found = await Notification.findOne({ userId: user._id, type }).sort({ createdAt: -1 }).lean();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return assert.fail(`no ${type} notification`);
}

/** Time for anything written after an answer to be written. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
/** Waits until nothing more is sent for a while: on a busy computer the last notices come late. */
const quiet = async () => {
  for (let last = -1, tries = 0; last !== emitted.length && tries < 40; tries += 1) {
    last = emitted.length;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
};

const changedRooms = () => emitted.filter(([, event]) => event === 'store_orders_changed').map(([room]) => room).sort();
const roomsOf = (shop, buyer) => [`user:${buyer.user._id}`, `user:${shop.user._id}`].sort();

const enablePickup = () => storePickup.setStorePickup({ enabled: true });
/** The store's updated app asks for its orders: the store can take pickups. */
const capableStore = (storeToken, phone = 1) => api(storeToken, deviceHeader(phone)).get('/store?tab=new&pickup=1').expect(200);
/** [minutes] have passed since the store pressed "جاهز". */
const ageReady = (id, minutes) => StoreOrder.updateOne({ _id: id }, { $set: { readyAt: new Date(Date.now() - minutes * MINUTE) } });

/**
 * Makes model[method] fail once: on its first call for which [when] is
 * true it puts the original back and rejects with 'forced'. (The services
 * call each other through local bindings, so only a model's own method is
 * shared by all of them.) Returns { restore, failed }.
 */
function failOnce(model, method, when = () => true) {
  const own = Object.prototype.hasOwnProperty.call(model, method);
  const original = model[method];
  let failed = false;
  const restore = () => {
    if (own) model[method] = original;
    else delete model[method];
  };
  model[method] = function forced(...args) {
    if (!failed && when(...args)) {
      failed = true;
      restore();
      return Promise.reject(new Error('forced'));
    }
    return original.apply(this, args);
  };
  return { restore, failed: () => failed };
}

/** The kinds of the team's alerts sent while [fn] runs. */
async function alertsDuring(fn) {
  const original = adminAlerts.alertAdmins;
  const kinds = [];
  adminAlerts.alertAdmins = (kind) => { kinds.push(kind); };
  try {
    await fn();
  } finally {
    adminAlerts.alertAdmins = original;
  }
  return kinds;
}

/** The customer owes [amount] ₪ of insurance, for an order a driver was harmed by. */
async function owes(buyer, amount) {
  const driver = await account('provider');
  await InsuranceCase.create({
    customerId: buyer.user._id,
    orderId: new mongoose.Types.ObjectId(),
    providerId: driver._id,
    reason: 'customer_refused',
    status: 'debt',
    beneficiaries: [{ role: 'provider', accountId: driver._id, amount, paid: 0 }],
    total: amount,
    paid: 0,
    decidedAt: new Date(),
  });
  await InsuranceEntry.create({ accountId: buyer.user._id, role: 'customer', kind: 'debt', amount: -amount, note: 'طلب لم يستلمه' });
  return driver;
}

// The money, read from the ledgers themselves.
const balanceOf = (shop) => storeBilling.balanceOf(shop.store._id);
const debtOf = (buyer) => insurance.customerDebt(buyer.user._id);
const dueOf = async (driver) => (await User.findById(driver._id).select('insuranceDue').lean()).insuranceDue || 0;
const feeOf = (id) => InsuranceEntry.findOne({ storeOrderId: id, kind: 'fee', source: 'store' }).lean();
const walletOf = async (buyer) => (await request(app).get('/api/insurance/me')
  .set('Authorization', `Bearer ${buyer.token}`).expect(200)).body;
async function linesOf(id) {
  const lines = await StoreBillingEntry.find({ storeOrderId: id }).sort({ at: 1, _id: 1 }).lean();
  const one = (kind) => lines.find((line) => line.kind === kind) || null;
  return { lines, commission: one('commission'), insurance: one('insurance'), debt: one('insurance_debt') };
}
/** Every ledger line there is, to see that nothing was written or changed. */
const ledgers = async () => ({
  store: await StoreBillingEntry.find().sort({ _id: 1 }).lean(),
  insurance: await InsuranceEntry.find().sort({ _id: 1 }).lean(),
  cases: await InsuranceCase.find().sort({ _id: 1 }).lean(),
});

/**
 * A pickup the customer agreed to, being prepared: the switch and the
 * insurance (1 ₪) on, the store's app updated, goods of 30 ₪. [debt]: what
 * the customer owes; [pay]: the part of it they agreed to pay with this
 * order. [balanceBefore]: what the store owed before the order.
 */
async function preparingPickup({ goodsPrice = 30, debt = 0, pay = 0, shop: givenShop, buyer: givenBuyer, storeFields } = {}) {
  await enablePickup();
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const shop = givenShop || await openStore({ fields: storeFields });
  const buyer = givenBuyer || await customer();
  const driver = debt > 0 ? await owes(buyer, debt) : null;
  await capableStore(shop.token);
  const balanceBefore = await balanceOf(shop);
  const placed = await placePickup(buyer.token, shop.store, pay > 0 ? { insuranceDebtPayment: pay } : {});
  await shopApp(shop).put(`/store/${placed.id}/price`, { goodsPrice }).expect(200);
  const agreed = await api(buyer.token).put(`/${placed.id}/agree`, { goodsPrice }).expect(200);
  assert.equal(agreed.body.order.status, 'preparing');
  return { shop, buyer, driver, id: placed.id, balanceBefore };
}

/** The same, and the store pressed «جاهز للاستلام»: waiting for the customer. */
async function readyPickup(options) {
  const made = await preparingPickup(options);
  const ready = await shopApp(made.shop).put(`/store/${made.id}/ready`, { pickup: true });
  assert.equal(ready.status, 200, ready.text);
  return { ...made, view: ready.body.order };
}

/**
 * Whether a customer is offered a pickup at [shop] now: what the store's
 * page says, and that the order itself agrees (the server never trusts the
 * app). A new customer each time: an account places five orders in ten
 * minutes at most.
 */
async function pickupOffered(shop) {
  const buyer = await customer();
  const shown = (await storePage(buyer.token, shop.store)).pickup;
  const res = await api(buyer.token).post('', { storeId: String(shop.store._id), ...PICKUP });
  if (shown) {
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.order.fulfillment, 'pickup');
  } else {
    assert.equal(res.status, 409, res.text);
    assert.equal(res.body.code, 'PICKUP_UNAVAILABLE');
    assert.equal(await StoreOrder.countDocuments({ customerId: buyer.user._id }), 0);
  }
  return shown;
}

const oldPhonesOf = async (shop) => (await Store.findById(shop.store._id).lean()).pickupApp?.legacyDevices || [];
const capableAtOf = async (shop) => (await Store.findById(shop.store._id).lean()).pickupApp?.capableAt || null;

// ------------------------------------------------------------------
// Availability and gating
// ------------------------------------------------------------------
test('as it ships (no switch): pickup is not offered and an order asking for it is refused', async () => {
  const shop = await openStore();
  const buyer = await customer();
  assert.equal(await AppFeature.countDocuments({ key: 'storePickup' }), 0);
  assert.equal((await storePage(buyer.token, shop.store)).pickup, false);
  const refused = await api(buyer.token).post('', { storeId: String(shop.store._id), ...PICKUP });
  assert.equal(refused.status, 409, refused.text);
  assert.equal(refused.body.code, 'PICKUP_UNAVAILABLE');
  assert.match(refused.body.error, /اختر التوصيل/);
  assert.equal(await StoreOrder.countDocuments(), 0);

  // Even at a store whose app is updated: the switch decides first.
  await capableStore(shop.token);
  assert.ok(await capableAtOf(shop));
  assert.equal(await pickupOffered(shop), false);
  assert.equal(await StoreOrder.countDocuments(), 0);
  // The new store app's tab is there, and empty.
  const tab = await tabOf(shop, 'pickup');
  assert.deepEqual(tab.orders, []);
  assert.equal(tab.counts.pickup, 0);
  // A delivery goes through as always.
  const delivery = await placeOrder(buyer.token, shop.store);
  assert.equal(delivery.fulfillment, 'delivery');
});

test('switched on, at a store whose app never said it knows pickups: not offered', async () => {
  await enablePickup();
  const shop = await openStore();
  assert.equal(await pickupOffered(shop), false);
  // Its old app asks for its orders, prices, makes ready: still nothing.
  await api(shop.token, deviceHeader(1)).get('/store?tab=new').expect(200);
  assert.equal(await capableAtOf(shop), null);
  assert.equal(await pickupOffered(shop), false);
  assert.equal(await StoreOrder.countDocuments(), 0);
});

test('switched on and the store app updated: a pickup is ordered, with no address and no place on the map', async () => {
  await enablePickup();
  const shop = await openStore();
  const buyer = await customer();
  await capableStore(shop.token);
  assert.equal((await storePage(buyer.token, shop.store)).pickup, true);

  // Whatever address or place an app sends with a pickup is not read.
  const order = await placePickup(buyer.token, shop.store, { location: 'شارع لا يُقرأ', dropoff: { lat: 31.9, lng: 35.2 } });
  assert.equal(order.status, 'pending');
  assert.equal(order.fulfillment, 'pickup');
  assert.equal(order.location, 'استلام من المحل');
  assert.equal(order.orderId, null);
  assert.equal(order.delivery, null);
  assert.deepEqual(order.pickup, {
    stage: null, readyAt: null, handedOverAt: null, noShowAt: null, noShowAllowedAt: null, collectTotal: null,
  });
  // Where the customer goes.
  assert.deepEqual(order.store.location, STORE_PLACE);
  const saved = await StoreOrder.findById(order.id).lean();
  assert.equal(saved.fulfillment, 'pickup');
  assert.equal(saved.location, 'استلام من المحل');
  assert.equal(saved.dropoff, null);
  assert.equal(saved.handoverCode, null);

  // The store is told it is a pickup.
  const told = await waitForType(shop.user, 'store_new_order');
  assert.equal(told.title, 'طلب جديد • استلام من المحل');
  assert.equal(told.body, PICKUP.description);
  assert.ok(emitted.some(([room, event]) => room === `user:${shop.user._id}` && event === 'store_order_new'));
  // It is in «جديدة» as any order, for every app.
  const fresh = await tabOf(shop, 'new');
  assert.deepEqual(fresh.orders.map((row) => [row.id, row.fulfillment, row.location]), [[order.id, 'pickup', 'استلام من المحل']]);
  assert.equal(fresh.counts.pending, 1);
  assert.equal(fresh.counts.pickup, 0);
  // The same request again is the same order, whatever it says now.
  const requestId = 'pickup-retry-0001';
  const other = await customer();
  const first = await api(other.token).post('', { storeId: String(shop.store._id), ...PICKUP, requestId });
  assert.equal(first.status, 201, first.text);
  const again = await api(other.token).post('', { storeId: String(shop.store._id), ...ORDER, requestId });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.order.id, first.body.order.id);
  assert.equal(again.body.order.fulfillment, 'pickup');
});

test('a phone on an old store app hides pickup: a quiet month does not forget it, its own update does', async () => {
  await enablePickup();
  const shop = await openStore();
  await capableStore(shop.token, 1);
  assert.equal(await pickupOffered(shop), true);

  // Phone 2 asks for the orders without the flag: an old app is in use.
  await api(shop.token, deviceHeader(2)).get('/store?tab=new').expect(200);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), [phoneKey(2)]);
  assert.equal(await pickupOffered(shop), false);

  // Not forgotten by a day off, nor by a quiet month; after 30 days it is.
  const seen = (ms) => Store.updateOne({ _id: shop.store._id }, { $set: { 'pickupApp.legacyDevices.0.at': new Date(Date.now() - ms) } });
  await seen(25 * HOUR);
  assert.equal(await pickupOffered(shop), false);
  await seen(29 * DAY);
  assert.equal(await pickupOffered(shop), false);
  await seen(31 * DAY);
  assert.equal(await pickupOffered(shop), true);

  // It is used again, still old: counted again at once.
  await api(shop.token, deviceHeader(2)).get('/store?tab=preparing').expect(200);
  const stamped = await oldPhonesOf(shop);
  assert.equal(stamped.length, 1);
  assert.ok(Date.now() - new Date(stamped[0].at).getTime() < MINUTE);
  assert.equal(await pickupOffered(shop), false);
  // That phone is updated: its own entry goes, and pickup is back at once.
  await capableStore(shop.token, 2);
  assert.deepEqual(await oldPhonesOf(shop), []);
  assert.equal(await pickupOffered(shop), true);
});

test('two old phones: updating one does not forget the other; a phone with no id; a reinstall', async () => {
  await enablePickup();
  const shop = await openStore();
  await capableStore(shop.token, 1);

  // Phones 2 and 3 are old; 3 is updated: 2 still holds it back.
  await api(shop.token, deviceHeader(2)).get('/store?tab=new').expect(200);
  await api(shop.token, deviceHeader(3)).get('/store?tab=new').expect(200);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device).sort(), [phoneKey(2), phoneKey(3)].sort());
  await capableStore(shop.token, 3);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), [phoneKey(2)]);
  assert.equal(await pickupOffered(shop), false);
  await capableStore(shop.token, 2);
  assert.equal(await pickupOffered(shop), true);

  // A build that sent no phone id: nobody can prove to be that phone.
  await api(shop.token).get('/store?tab=new').expect(200);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), ['']);
  assert.equal(await pickupOffered(shop), false);
  await capableStore(shop.token, 1);
  await api(shop.token).get('/store?tab=new&pickup=1').expect(200);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), ['']);
  assert.equal(await pickupOffered(shop), false);
  await Store.updateOne({ _id: shop.store._id }, { $set: { 'pickupApp.legacyDevices': [] } });

  // Android: the old app deleted and the new one installed. The install id
  // is new, the phone is the same.
  await api(shop.token, deviceHeader(7, { install: 70 })).get('/store?tab=new').expect(200);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), [phoneKey(7)]);
  assert.equal(await pickupOffered(shop), false);
  await api(shop.token, deviceHeader(7, { install: 71 })).get('/store?tab=new&pickup=1').expect(200);
  assert.deepEqual(await oldPhonesOf(shop), []);
  assert.equal(await pickupOffered(shop), true);
});

test('an old phone is listed once however often it asks, and only the ten seen last are kept', async () => {
  await enablePickup();
  const shop = await openStore();
  await capableStore(shop.token, 1);

  // The same old phone twice.
  await api(shop.token, deviceHeader(2)).get('/store?tab=new').expect(200);
  await api(shop.token, deviceHeader(2)).get('/store?tab=past').expect(200);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), [phoneKey(2)]);
  // A new old phone, five requests at the same moment.
  const together = await Promise.all([1, 2, 3, 4, 5].map(() => api(shop.token, deviceHeader(3)).get('/store?tab=new')));
  assert.deepEqual(together.map((res) => res.status), [200, 200, 200, 200, 200]);
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device).sort(), [phoneKey(2), phoneKey(3)].sort());

  // Twelve more, one after the other: the ten latest stay.
  const more = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];
  for (const n of more) {
    await api(shop.token, deviceHeader(n)).get('/store?tab=new').expect(200);
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
  const kept = await oldPhonesOf(shop);
  assert.equal(kept.length, 10);
  assert.deepEqual(kept.map((entry) => entry.device).sort(), more.slice(2).map(phoneKey).sort());
  assert.equal(await pickupOffered(shop), false);
});

test('«جاهز» without the flag proves an old app, on any order; the delivery itself goes out as always', async () => {
  await enablePickup();
  const shop = await openStore();
  const buyer = await customer();
  const other = await customer();
  await capableStore(shop.token, 1);
  assert.equal((await storePage(buyer.token, shop.store)).pickup, true);

  const prepare = async (token) => {
    const placed = await placeOrder(token, shop.store);
    await shopApp(shop).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
    await api(token).put(`/${placed.id}/agree`).expect(200);
    return placed.id;
  };

  // The press WITH the flag, from a phone never seen: nothing is noted.
  const first = await prepare(other.token);
  const flagged = await api(shop.token, deviceHeader(5)).put(`/store/${first}/ready`, { pickup: true });
  assert.equal(flagged.status, 200, flagged.text);
  assert.ok(flagged.body.order.orderId, 'a delivery is a delivery, with or without the flag');
  assert.deepEqual(await oldPhonesOf(shop), []);
  assert.equal((await storePage(buyer.token, shop.store)).pickup, true);

  // The press WITHOUT it, from phone 4, on a delivery being prepared.
  const second = await prepare(buyer.token);
  const pressed = await api(shop.token, deviceHeader(4)).put(`/store/${second}/ready`);
  assert.equal(pressed.status, 200, pressed.text);
  assert.equal(pressed.body.order.status, 'ready');
  assert.equal(pressed.body.order.fulfillment, 'delivery');
  assert.equal(pressed.body.order.delivery.stage, 'waiting_driver');
  assert.match(pressed.body.order.delivery.handoverCode, /^\d{4}$/);
  const order = await Order.findById(pressed.body.order.orderId).lean();
  assert.equal(String(order.storeOrderId), second);
  assert.equal(order.status, 'pending');
  assert.equal(order.goodsPrice, 20);
  assert.equal(order.location, ORDER.location);
  assert.equal((await waitForType(buyer.user, 'store_order_ready')).title, 'طلبيتك جاهزة للتسليم');
  // Phone 4 is an old phone now: no new pickup at this store.
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), [phoneKey(4)]);
  assert.equal((await storePage(buyer.token, shop.store)).pickup, false);
  assert.equal(await pickupOffered(shop), false);
});

test('with the switch off the store apps are noted all the same, so the day it is switched on is right', async () => {
  const shop = await openStore();
  await capableStore(shop.token, 1);
  await api(shop.token, deviceHeader(2)).get('/store?tab=new').expect(200);
  assert.ok(await capableAtOf(shop));
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), [phoneKey(2)]);
  assert.equal(await pickupOffered(shop), false);

  await enablePickup();
  assert.equal(await pickupOffered(shop), false, 'phone 2 is still old');
  await capableStore(shop.token, 2);
  assert.equal(await pickupOffered(shop), true);
});

test('switched off while a pickup is being prepared: it goes on to its end; new ones are refused', async () => {
  const { shop, buyer, id } = await preparingPickup();
  await storePickup.setStorePickup({ enabled: false });
  assert.equal((await storePage(buyer.token, shop.store)).pickup, false);
  assert.equal(await pickupOffered(shop), false);

  const ready = await shopApp(shop).put(`/store/${id}/ready`, { pickup: true });
  assert.equal(ready.status, 200, ready.text);
  assert.equal(ready.body.order.pickup.stage, 'waiting_customer');
  assert.equal(await Order.countDocuments(), 0);
  const done = await shopApp(shop).put(`/store/${id}/picked-up`);
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.order.pickup.stage, 'handed_over');
  assert.equal((await feeOf(id)).state, 'settled');
  assert.equal((await walletOf(buyer)).credit, 1);

  // Another one, switched off while it waits: «الزبون ما إجا» still works.
  await enablePickup();
  const second = await readyPickup({ shop, buyer: await customer() });
  await storePickup.setStorePickup({ enabled: false });
  await ageReady(second.id, 61);
  const gone = await shopApp(shop).put(`/store/${second.id}/no-show`);
  assert.equal(gone.status, 200, gone.text);
  assert.equal(gone.body.order.pickup.stage, 'no_show');
});

test('an app from before pickups: no field is a delivery, the address is still required; a wrong value is refused', async () => {
  await enablePickup();
  const shop = await openStore();
  const buyer = await customer();
  await capableStore(shop.token);
  const post = (fields) => api(buyer.token).post('', { storeId: String(shop.store._id), ...fields });

  const noAddress = await post({ description: ORDER.description, phone: ORDER.phone });
  assert.equal(noAddress.status, 400);
  assert.equal(noAddress.body.code, 'LOCATION_REQUIRED');
  for (const fulfillment of ['x', 'PICKUP', '', 1, true, {}]) {
    const wrong = await request(app).post('/api/store-orders').set('Authorization', `Bearer ${(await customer()).token}`)
      .set('X-Forwarded-For', from()).send({ storeId: String(shop.store._id), ...ORDER, fulfillment });
    assert.equal(wrong.status, 400, JSON.stringify(fulfillment));
    assert.equal(wrong.body.code, 'INVALID_FULFILLMENT');
  }
  assert.equal(await StoreOrder.countDocuments(), 0);

  // No field, at a store that offers pickup: a delivery.
  const plain = await post(ORDER);
  assert.equal(plain.status, 201, plain.text);
  assert.equal(plain.body.order.fulfillment, 'delivery');
  assert.equal(plain.body.order.pickup, null);
  assert.equal(plain.body.order.location, ORDER.location);
  assert.equal(plain.body.order.store.location, undefined, 'the store place is for a pickup only');
  assert.equal((await StoreOrder.findById(plain.body.order.id).lean()).fulfillment, 'delivery');
  assert.equal((await waitForType(shop.user, 'store_new_order')).title, 'طلب جديد');
  // 'delivery' and null say the same.
  for (const fulfillment of ['delivery', null]) {
    const res = await request(app).post('/api/store-orders').set('Authorization', `Bearer ${(await customer()).token}`)
      .set('X-Forwarded-For', from()).send({ storeId: String(shop.store._id), ...ORDER, fulfillment });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.order.fulfillment, 'delivery');
  }
});

test('a pickup needs no address and no place; a customer with no area is not asked for one', async () => {
  await enablePickup();
  const shop = await openStore();
  await capableStore(shop.token);

  // A customer with no area yet (a Google or Apple sign-up).
  const buyer = await customer({ governorate: '', area: '' });
  const delivery = await api(buyer.token).post('', { storeId: String(shop.store._id), ...ORDER });
  assert.equal(delivery.status, 400);
  assert.equal(delivery.body.code, 'LOCATION_REQUIRED_PLACE');
  const order = await placePickup(buyer.token, shop.store);
  assert.equal(order.fulfillment, 'pickup');
  assert.equal((await User.findById(buyer.user._id).lean()).area, '', 'nothing was asked, nothing was saved');

  // A place sent with a pickup is kept, as with any order.
  const other = await customer({ governorate: '', area: '' });
  await placePickup(other.token, shop.store, { governorate: RAMALLAH, area: 'Al-Bireh' });
  const saved = await User.findById(other.user._id).lean();
  assert.equal(saved.area, 'Al-Bireh');
  assert.equal(saved.governorate, RAMALLAH);
  // The phone is still required: it is the customer's contact.
  const noPhone = await api((await customer()).token).post('', { storeId: String(shop.store._id), description: 'خبز', fulfillment: 'pickup' });
  assert.equal(noPhone.status, 400);
  assert.equal(noPhone.body.code, 'INVALID_PHONE');
});

test("the dashboard's switch: who may read it, who may change it, and the staff log", async () => {
  const shop = await openStore();
  await capableStore(shop.token);
  const owner = await ownerBrowser();
  const viewer = await staffBrowser(['stores.view']);
  const keeper = await staffBrowser(['stores.view', 'stores.pickup']);

  const off = await owner.get('/admin/stores/pickup').expect(200);
  assert.deepEqual(off.body, { enabled: false, updatedAt: null });
  assert.equal(off.headers['cache-control'], 'no-store');
  assert.deepEqual((await viewer.get('/admin/stores/pickup').expect(200)).body, { enabled: false, updatedAt: null });

  // Without «تشغيل أو إيقاف استلام من المحل»: refused, and nothing changes.
  const refused = await viewer.put('/admin/stores/pickup', { enabled: true });
  assert.equal(refused.status, 403, refused.text);
  assert.equal(refused.body.success, false);
  assert.equal(await AppFeature.countDocuments({ key: 'storePickup' }), 0);
  storePickup.resetStorePickupCacheForTesting();
  assert.equal(await pickupOffered(shop), false);

  // Not a yes or a no.
  for (const body of [{ enabled: 'yes' }, {}, { enabled: 1 }]) {
    const bad = await keeper.put('/admin/stores/pickup', body);
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.body, { success: false, message: 'حدد هل الاستلام من المحل مفعّل.' });
  }
  assert.equal(await AppFeature.countDocuments({ key: 'storePickup' }), 0);

  const on = await keeper.put('/admin/stores/pickup', { enabled: true }).expect(200);
  assert.equal(on.body.success, true);
  assert.equal(on.body.enabled, true);
  assert.ok(on.body.updatedAt);
  assert.equal(on.body.message, 'تم تشغيل «استلام من المحل»: يظهر للزبائن عند المتاجر التي حدّثت تطبيقها.');
  const shown = await viewer.get('/admin/stores/pickup').expect(200);
  assert.equal(shown.body.enabled, true);
  assert.equal(shown.body.updatedAt, on.body.updatedAt);
  assert.equal(await pickupOffered(shop), true);
  // In the staff log, under its own name.
  const line = await staffLine({ actorId: keeper.id, action: 'تشغيل أو إيقاف الاستلام من المحل', denied: { $ne: true } });
  assert.ok(line, 'the change is in the staff log');
  assert.ok(await staffLine({ actorId: viewer.id, action: 'تشغيل أو إيقاف الاستلام من المحل', denied: true }), 'so is the refused try');

  const offAgain = await owner.put('/admin/stores/pickup', { enabled: false }).expect(200);
  assert.equal(offAgain.body.enabled, false);
  assert.equal(offAgain.body.message, 'تم إيقاف «استلام من المحل»: الطلبات الجديدة توصيل فقط، والطلبات الجارية تكمل.');
  assert.equal(await pickupOffered(shop), false);
});

// ------------------------------------------------------------------
// Lifecycle
// ------------------------------------------------------------------
test('«جاهز» on a pickup: no delivery order, no code, no driver is told; the customer is told to come and what to pay', async () => {
  const { shop, buyer, id } = await preparingPickup({ debt: 10, pay: 4 });
  const before = await ledgers();
  emitted.length = 0;

  const ready = await shopApp(shop).put(`/store/${id}/ready`, { pickup: true });
  assert.equal(ready.status, 200, ready.text);
  assert.equal(ready.body.order.status, 'ready');
  assert.equal(ready.body.order.orderId, null);
  assert.equal(ready.body.order.orderStatus, null);
  const saved = await StoreOrder.findById(id).lean();
  assert.equal(saved.status, 'ready');
  assert.ok(saved.readyAt);
  assert.equal(saved.orderId, null);
  assert.equal(saved.handoverCode, null);
  assert.equal(saved.pickedUpAt, null);
  assert.equal(saved.deliveryClosedAt, null);

  // The customer: one notification, of the pickup's own type, on the store order.
  const told = await waitForType(buyer.user, 'store_pickup_ready');
  assert.equal(told.title, 'طلبك جاهز للاستلام');
  assert.equal(String(told.orderId), id);
  assert.equal(told.body, 'طلبك من مطعم الزيتون جاهز. استلمه من المحل وادفع للمتجر 35 ₪ (ثمن البضاعة 30 ₪ + تأمين 1 ₪ + دين تأمين سابق 4 ₪).');
  await settle();
  assert.equal(await Notification.countDocuments({ type: 'store_order_ready' }), 0, 'never the delivery\'s: the apps open the offers for it');
  assert.equal(await Notification.countDocuments({ userId: buyer.user._id, type: 'store_pickup_ready' }), 1);

  // Nothing of a delivery was made, and no driver heard of it.
  assert.equal(await Order.countDocuments(), 0);
  assert.equal(await AccountActivity.countDocuments({ type: 'order_created' }), 0);
  assert.equal(emitted.some(([, event]) => event === 'new_order'), false);
  assert.equal(emitted.some(([room]) => /^(area|governorate|drivers)/.test(room)), false);
  assert.deepEqual(changedRooms(), roomsOf(shop, buyer));
  // «جاهز» books nothing: the lines of the agreement are as they were.
  assert.deepEqual(await ledgers(), before);

  // A second press changes nothing.
  const again = await shopApp(shop).put(`/store/${id}/ready`, { pickup: true });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'STORE_ORDER_STATE_CHANGED');
  assert.equal(await Notification.countDocuments({ userId: buyer.user._id, type: 'store_pickup_ready' }), 1);
});

test('a pickup with no insurance and no debt: the customer is told the goods price alone', async () => {
  await enablePickup();
  const shop = await openStore();
  const buyer = await customer();
  await capableStore(shop.token);
  const placed = await placePickup(buyer.token, shop.store);
  await shopApp(shop).put(`/store/${placed.id}/price`, { goodsPrice: 25.5 }).expect(200);
  await api(buyer.token).put(`/${placed.id}/agree`).expect(200);
  const ready = await shopApp(shop).put(`/store/${placed.id}/ready`, { pickup: true }).expect(200);
  assert.equal(ready.body.order.insuranceFee, 0);
  assert.equal(ready.body.order.pickup.collectTotal, 25.5);
  const told = await waitForType(buyer.user, 'store_pickup_ready');
  assert.equal(told.body, 'طلبك من مطعم الزيتون جاهز. استلمه من المحل وادفع للمتجر 25.50 ₪ (ثمن البضاعة 25.50 ₪).');

  // «تم التسليم» with the insurance off: sold, and nothing to settle.
  const done = await shopApp(shop).put(`/store/${placed.id}/picked-up`);
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.order.pickup.stage, 'handed_over');
  assert.equal(await InsuranceEntry.countDocuments(), 0);
  assert.equal(await StoreBillingEntry.countDocuments({ kind: { $ne: 'commission' } }), 0);
  assert.equal(await balanceOf(shop), 2.55);
});

test('«جاهز» on a pickup from an old store app is refused, the team is told once, and the updated app gets it through', async () => {
  const { shop, buyer, id } = await preparingPickup();
  const owner = await ownerBrowser();
  const before = await ledgers();

  // Phone 4, no flag: it would say "sent to the drivers".
  let kinds = await alertsDuring(async () => {
    const res = await api(shop.token, deviceHeader(4)).put(`/store/${id}/ready`);
    assert.equal(res.status, 409, res.text);
    assert.equal(res.body.code, 'PICKUP_APP_UPDATE_REQUIRED');
    assert.match(res.body.error, /حدّث التطبيق/);
  });
  assert.deepEqual(kinds, ['store-pickup-old-app']);
  let saved = await StoreOrder.findById(id).lean();
  assert.equal(saved.status, 'preparing');
  assert.equal(saved.readyAt, null);
  assert.ok(saved.pickupOldAppAlertAt);
  const alertedAt = saved.pickupOldAppAlertAt;
  assert.deepEqual(await ledgers(), before, 'no line was touched');
  assert.equal(await Order.countDocuments(), 0);
  assert.equal(await Notification.countDocuments({ userId: buyer.user._id, type: { $in: ['store_pickup_ready', 'store_order_ready'] } }), 0);
  // That phone is an old phone of the store now: no further pickup there.
  assert.deepEqual((await oldPhonesOf(shop)).map((entry) => entry.device), [phoneKey(4)]);
  assert.equal((await storePage(buyer.token, shop.store)).pickup, false);

  // Pressed again: refused again, and the team is not told twice.
  kinds = await alertsDuring(async () => {
    const res = await api(shop.token, deviceHeader(4)).put(`/store/${id}/ready`);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'PICKUP_APP_UPDATE_REQUIRED');
  });
  assert.deepEqual(kinds, []);
  saved = await StoreOrder.findById(id).lean();
  assert.equal(saved.pickupOldAppAlertAt.getTime(), alertedAt.getTime());

  // The dashboard's row warns, and the team can still cancel it.
  let row = (await owner.get('/admin/stores/orders').expect(200)).body.orders[0];
  assert.equal(row.id, id);
  assert.equal(row.status, 'preparing');
  assert.equal(new Date(row.oldAppBlockedAt).getTime(), alertedAt.getTime());
  assert.equal(row.adminCancellable, true);

  // The way out: the updated app.
  const ready = await shopApp(shop).put(`/store/${id}/ready`, { pickup: true });
  assert.equal(ready.status, 200, ready.text);
  assert.equal(ready.body.order.pickup.stage, 'waiting_customer');
  row = (await owner.get('/admin/stores/orders').expect(200)).body.orders[0];
  assert.equal(row.status, 'ready');
  assert.equal(row.oldAppBlockedAt, null);
  await waitForType(buyer.user, 'store_pickup_ready');
});

test('«جاهز» on a pickup waits for the customer\'s answer to a new price, as for a delivery', async () => {
  const { shop, buyer, id } = await preparingPickup();
  await shopApp(shop).put(`/store/${id}/price-change`, { goodsPrice: 40, note: 'زدنا بيبسي' }).expect(200);
  const blocked = await shopApp(shop).put(`/store/${id}/ready`, { pickup: true });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'PRICE_CHANGE_PENDING');
  assert.equal((await StoreOrder.findById(id).lean()).status, 'preparing');

  await api(buyer.token).put(`/${id}/price-change/accept`, { goodsPrice: 40 }).expect(200);
  const ready = await shopApp(shop).put(`/store/${id}/ready`, { pickup: true });
  assert.equal(ready.status, 200, ready.text);
  assert.equal(ready.body.order.goodsPrice, 40);
  assert.equal(ready.body.order.pickup.collectTotal, 41);
  // The commission followed the price the customer agreed to.
  assert.equal((await linesOf(id)).commission.amount, 4);
});

// What an app was sent of a store order before pickups, to the customer
// and to the store: a delivery's view has these and the new fields.
const VIEW_KEYS = Object.freeze([
  'agreedAt', 'answerBy', 'cancelReason', 'cancelledAt', 'cancelledBy', 'createdAt', 'customerEditedAt',
  'debtCharge', 'delivery', 'description', 'expiredAt', 'expiredWaitingFor', 'goodsPrice', 'id', 'insuranceFee',
  'kind', 'location', 'orderId', 'orderStatus', 'prepMinutes', 'previousGoodsPrice', 'priceChange', 'priceNote',
  'pricedAt', 'readyAt', 'readyBy', 'refuseReason', 'refusedAt', 'status',
]);
const CUSTOMER_VIEW_KEYS = Object.freeze([...VIEW_KEYS, 'canRate', 'myRating', 'phone', 'store']);
const STORE_VIEW_KEYS = Object.freeze([...VIEW_KEYS, 'customer', 'driver']);
// With «بوصّلها أنا» (2026-12-25): the store's own delivery price and stage.
// The last two since 2026-12-24: how long each side has to answer.
const NEW_VIEW_KEYS = Object.freeze([
  'fulfillment', 'pickup', 'storeDeliveryFee', 'ownDelivery', 'storeAnswerMinutes', 'customerAnswerMinutes',
]);

test('what the apps are sent: a pickup has its stage and what to collect; a delivery has the fields it always had', async () => {
  const { shop, buyer, id, view } = await readyPickup({ debt: 10, pay: 4 });

  // The store's view of a waiting pickup.
  assert.equal(view.fulfillment, 'pickup');
  assert.equal(view.delivery, null);
  assert.equal(view.orderId, null);
  assert.equal(view.goodsPrice, 30);
  assert.equal(view.insuranceFee, 1);
  assert.equal(view.debtCharge, 4);
  assert.deepEqual(view.pickup, {
    stage: 'waiting_customer',
    readyAt: view.readyAt,
    handedOverAt: null,
    noShowAt: null,
    noShowAllowedAt: new Date(new Date(view.readyAt).getTime() + HOUR).toISOString(),
    collectTotal: 35,
  });
  assert.equal(view.location, 'استلام من المحل');
  assert.equal(view.store, undefined);
  // The store calls the customer itself: their number, once agreed.
  assert.equal(view.phone, undefined);
  assert.equal(view.customer.phone, PICKUP.phone);
  assert.equal(JSON.stringify(view).includes('handoverCode'), false);

  // The customer's view: the same, and where the store is.
  const mine = (await api(buyer.token).get(`/${id}`).expect(200)).body.order;
  assert.deepEqual(mine.pickup, view.pickup);
  assert.equal(mine.delivery, null);
  assert.deepEqual(mine.store.location, STORE_PLACE);
  assert.equal(mine.canRate, false);
  // In the customer's list it stands with the orders still on their way.
  await StoreOrder.create({
    storeId: shop.store._id, storeUserId: shop.user._id, customerId: buyer.user._id, description: 'أحدث',
    phone: ORDER.phone, location: 'x', status: 'refused', createdAt: new Date(Date.now() + MINUTE),
  });
  const listed = (await api(buyer.token).get('').expect(200)).body.orders;
  assert.deepEqual(listed.map((row) => row.status), ['ready', 'refused']);
  assert.equal(listed[0].id, id);

  // A delivery at the same store, ready: the fields of before, and the two new ones.
  const other = await customer();
  const placed = await placeOrder(other.token, shop.store);
  await shopApp(shop).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(other.token).put(`/${placed.id}/agree`).expect(200);
  const storeSide = (await shopApp(shop).put(`/store/${placed.id}/ready`, { pickup: true }).expect(200)).body.order;
  const customerSide = (await api(other.token).get(`/${placed.id}`).expect(200)).body.order;
  assert.deepEqual(Object.keys(storeSide).sort(), [...STORE_VIEW_KEYS, ...NEW_VIEW_KEYS].sort());
  assert.deepEqual(Object.keys(customerSide).sort(), [...CUSTOMER_VIEW_KEYS, ...NEW_VIEW_KEYS].sort());
  for (const side of [storeSide, customerSide]) {
    assert.equal(side.fulfillment, 'delivery');
    assert.equal(side.pickup, null);
    assert.equal(side.location, ORDER.location);
    assert.equal(side.delivery.stage, 'waiting_driver');
    assert.ok(side.orderId);
    assert.equal(side.orderStatus, 'pending');
  }
  assert.deepEqual(Object.keys(customerSide.store).sort(), ['area', 'governorate', 'id', 'name', 'publicId', 'verified']);
  assert.deepEqual(Object.keys(storeSide.delivery).sort(), [
    'cancelReason', 'cancelledAt', 'deliveredAt', 'handoverCode', 'noDriverAlertAt', 'pickedUpAt', 'returnCode',
    'returnRefusedAt', 'returnStartedAt', 'returnedAt', 'stage',
  ]);
  assert.match(storeSide.delivery.handoverCode, /^\d{4}$/);
  // A delivery's number is the driver's alone.
  assert.deepEqual(Object.keys(storeSide.customer).sort(), ['area', 'governorate', 'name', 'publicId']);
  assert.equal(JSON.stringify(storeSide).includes(ORDER.phone), false);
  // A pickup's view has the same fields as a delivery's: nothing an old app does not know but the two.
  assert.deepEqual(Object.keys(view).sort(), Object.keys(storeSide).sort());
  assert.deepEqual(Object.keys(mine).sort(), Object.keys(customerSide).sort());
});

test("the customer's number reaches the store of a pickup only once the price is agreed, and goes when it closes", async () => {
  await enablePickup();
  const shop = await openStore();
  await capableStore(shop.token);
  const numberIn = async (tab, id) => (await tabOf(shop, tab)).orders.find((row) => row.id === id).customer.phone;

  const pickups = [];
  for (let i = 0; i < 2; i += 1) {
    const buyer = await customer();
    const { id } = await placePickup(buyer.token, shop.store);
    // Not on the new order, nor on the price the customer has not answered.
    assert.equal(await numberIn('new', id), undefined);
    const priced = (await shopApp(shop).put(`/store/${id}/price`, { goodsPrice: 30 }).expect(200)).body.order;
    assert.equal(priced.status, 'priced');
    assert.equal(JSON.stringify(priced).includes(PICKUP.phone), false);
    await api(buyer.token).put(`/${id}/agree`).expect(200);
    assert.equal(await numberIn('preparing', id), PICKUP.phone);
    await shopApp(shop).put(`/store/${id}/ready`, { pickup: true }).expect(200);
    assert.equal(await numberIn('pickup', id), PICKUP.phone);
    pickups.push(id);
  }
  // «تم التسليم» and «الزبون ما إجا»: over, the number goes.
  await shopApp(shop).put(`/store/${pickups[0]}/picked-up`).expect(200);
  await ageReady(pickups[1], 61);
  await shopApp(shop).put(`/store/${pickups[1]}/no-show`).expect(200);
  for (const id of pickups) assert.equal(await numberIn('past', id), undefined);
});

test("the store's tabs: a waiting pickup is in «استلام من المحل» only; a delivery is where it was; an old app sees a handed-over one as delivered", async () => {
  const { shop, id } = await readyPickup();
  // A delivery of another customer, ready too.
  const other = await customer();
  const placed = await placeOrder(other.token, shop.store);
  await shopApp(shop).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(other.token).put(`/${placed.id}/agree`).expect(200);
  await shopApp(shop).put(`/store/${placed.id}/ready`, { pickup: true }).expect(200);

  const ids = async (name) => (await tabOf(shop, name)).orders.map((row) => row.id);
  assert.deepEqual(await ids('pickup'), [id]);
  assert.deepEqual(await ids('with_driver'), [placed.id]);
  assert.deepEqual(await ids('past'), []);
  assert.deepEqual(await ids('new'), []);
  assert.deepEqual(await ids('preparing'), []);
  const counts = (await tabOf(shop, 'new')).counts;
  assert.deepEqual(counts, {
    pending: 0, priced: 0, preparing: 0, withDriver: 1, pickup: 1, ownDelivery: 0, todayOrders: 2, todaySales: 50, monthOrders: 2, monthSales: 50,
  });
  assert.equal((await shopApp(shop).get('/store?tab=nope&pickup=1')).status, 400);

  // «تم التسليم»: out of its tab, into «السابقة».
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  assert.deepEqual(await ids('pickup'), []);
  assert.deepEqual(await ids('past'), [id]);
  assert.deepEqual(await ids('with_driver'), [placed.id]);
  const after = await tabOf(shop, 'past');
  assert.equal(after.counts.pickup, 0);
  assert.equal(after.counts.withDriver, 1);
  // The updated app reads the pickup's own stage: no delivery there.
  assert.equal(after.orders[0].delivery, null);
  assert.equal(after.orders[0].pickup.stage, 'handed_over');
  assert.deepEqual(await oldPhonesOf(shop), []);

  // A store app from before pickups (no flag) reads [delivery] only: it
  // shows «تم التوصيل», not "sent to the drivers".
  const legacy = (await api(shop.token, deviceHeader(9)).get('/store?tab=past').expect(200)).body;
  assert.equal(legacy.orders.length, 1);
  assert.deepEqual(legacy.orders[0].delivery, {
    stage: 'delivered',
    pickedUpAt: after.orders[0].pickup.handedOverAt,
    deliveredAt: after.orders[0].pickup.handedOverAt,
    cancelledAt: null,
    noDriverAlertAt: null,
    returnStartedAt: null,
    returnedAt: null,
    returnRefusedAt: null,
    handoverCode: null,
    returnCode: null,
    cancelReason: '',
  });
});

test('a waiting pickup on an old store app: in neither «مع السائق» nor «السابقة», with no code and no wrong count', async () => {
  const { shop, id } = await readyPickup();
  const old = api(shop.token, deviceHeader(9));
  const withDriver = (await old.get('/store?tab=with_driver').expect(200)).body;
  assert.deepEqual(withDriver.orders, []);
  assert.equal(withDriver.counts.withDriver, 0);
  assert.deepEqual((await old.get('/store?tab=past').expect(200)).body.orders, []);
  // The old app cannot close it either way by mistake: its «جاهز» is over.
  assert.equal((await old.put(`/store/${id}/ready`)).status, 409);
  assert.equal((await old.put(`/store/${id}/cancel`, { reason: 'نفدت الكمية' })).status, 409);
  assert.equal((await StoreOrder.findById(id).lean()).status, 'ready');
  // No-show, seen from the old phone: «ألغيتَه» with its reason, no delivery.
  await ageReady(id, 61);
  await shopApp(shop).put(`/store/${id}/no-show`).expect(200);
  const past = (await old.get('/store?tab=past').expect(200)).body.orders;
  assert.deepEqual(past.map((row) => [row.id, row.status, row.cancelledBy, row.cancelReason, row.delivery]), [
    [id, 'cancelled', 'store', 'الزبون لم يحضر لاستلام الطلب', null],
  ]);
});

test('one open order per store: a waiting pickup holds the next one until it is handed over', async () => {
  const { shop, buyer, id } = await readyPickup();
  const elsewhere = await openStore({ name: 'مخبز الحارة' });

  for (const fields of [ORDER, PICKUP]) {
    const second = await api(buyer.token).post('', { storeId: String(shop.store._id), ...fields });
    assert.equal(second.status, 409, second.text);
    assert.equal(second.body.code, 'STORE_ORDER_OPEN');
    assert.equal(second.body.storeOrderId, id);
    assert.equal(second.body.error, 'لديك طلب مفتوح من هذا المتجر بانتظار استلامك. إن نسيت شيئاً فاكتبه للمتجر في محادثة الطلب، ويمكنك الطلب من جديد بعد استلامه.');
  }
  assert.equal((await storePage(buyer.token, shop.store)).openOrderId, id);
  // Other stores are free, and so are other customers here.
  assert.equal((await storePage(buyer.token, elsewhere.store)).openOrderId, null);
  await placeOrder(buyer.token, elsewhere.store);
  await placeOrder((await customer()).token, shop.store);

  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  assert.equal((await storePage(buyer.token, shop.store)).openOrderId, null);
  const next = await placeOrder(buyer.token, shop.store);
  assert.equal(next.fulfillment, 'delivery');
  assert.equal((await storePage(buyer.token, shop.store)).openOrderId, next.id);
});

test('a no-show frees the store for the customer\'s next order', async () => {
  const { shop, buyer, id } = await readyPickup();
  await ageReady(id, 61);
  await shopApp(shop).put(`/store/${id}/no-show`).expect(200);
  assert.equal((await storePage(buyer.token, shop.store)).openOrderId, null);
  const next = await placePickup(buyer.token, shop.store);
  assert.equal(next.status, 'pending');
});

test('the customer cancels a pickup before agreeing, as any order; not once it is prepared or ready', async () => {
  await enablePickup();
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const shop = await openStore();
  const buyer = await customer();
  await capableStore(shop.token);

  const pending = await placePickup(buyer.token, shop.store);
  const first = await api(buyer.token).put(`/${pending.id}/cancel`).expect(200);
  assert.equal(first.body.order.status, 'cancelled');
  assert.equal(first.body.order.cancelledBy, 'customer');
  assert.equal(first.body.order.pickup.stage, null);

  const priced = await placePickup(buyer.token, shop.store);
  await shopApp(shop).put(`/store/${priced.id}/price`, { goodsPrice: 12 }).expect(200);
  assert.equal((await api(buyer.token).put(`/${priced.id}/cancel`).expect(200)).body.order.status, 'cancelled');
  assert.equal(await StoreBillingEntry.countDocuments(), 0);
  assert.equal(await InsuranceEntry.countDocuments(), 0);

  const { id } = await preparingPickup({ shop, buyer });
  const preparing = await api(buyer.token).put(`/${id}/cancel`);
  assert.equal(preparing.status, 409);
  assert.equal(preparing.body.code, 'STORE_ORDER_STATE_CHANGED');
  await shopApp(shop).put(`/store/${id}/ready`, { pickup: true }).expect(200);
  const ready = await api(buyer.token).put(`/${id}/cancel`);
  assert.equal(ready.status, 409);
  assert.equal(ready.body.code, 'STORE_ORDER_STATE_CHANGED');
  const saved = await StoreOrder.findById(id).lean();
  assert.equal(saved.status, 'ready');
  assert.equal(saved.deliveryClosedAt, null);
  // The lines of the agreement stand.
  const { commission, insurance: insuranceLine } = await linesOf(id);
  assert.equal(commission.voidedAt, null);
  assert.equal(insuranceLine.voidedAt, null);
  assert.equal((await feeOf(id)).state, 'pending');
  // The store cannot end a ready one with a reason either: only the two buttons.
  assert.equal((await shopApp(shop).put(`/store/${id}/cancel`, { reason: 'نفدت الكمية' })).status, 409);
});

test('the order chat stays open while a pickup waits for the customer, and closes with it; a delivery\'s closes at ready', async () => {
  const { shop, buyer, id } = await preparingPickup();
  const chat = (token) => ({
    get: (orderId) => request(app).get(`/api/store-order-chat/${orderId}`).set('Authorization', `Bearer ${token}`),
    send: (orderId, text) => request(app).post(`/api/store-order-chat/${orderId}/messages`)
      .set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).field('text', text),
  });
  const CHAT_KEYS = ['fulfillment', 'messages', 'open', 'orderId', 'role', 'status'];

  // Being prepared: open, and the chat itself says it is a pickup.
  const preparing = await chat(buyer.token).get(id).expect(200);
  assert.deepEqual(Object.keys(preparing.body).sort(), CHAT_KEYS);
  assert.deepEqual([preparing.body.fulfillment, preparing.body.open, preparing.body.status], ['pickup', true, 'preparing']);

  // Ready and waiting: still open for both sides (the store has no phone
  // number of the customer; this is how they reach each other).
  await shopApp(shop).put(`/store/${id}/ready`, { pickup: true }).expect(200);
  await chat(buyer.token).send(id, 'أنا بالطريق، عشر دقائق').expect(201);
  const answered = await chat(shop.token).send(id, 'تمام، الطلب عندنا').expect(201);
  assert.equal(answered.body.sender, 'store');
  for (const [token, role] of [[buyer.token, 'customer'], [shop.token, 'store']]) {
    const open = await chat(token).get(id).expect(200);
    assert.deepEqual(Object.keys(open.body).sort(), CHAT_KEYS);
    assert.deepEqual([open.body.fulfillment, open.body.open, open.body.status, open.body.role], ['pickup', true, 'ready', role]);
    assert.deepEqual(open.body.messages.map((message) => message.text), ['أنا بالطريق، عشر دقائق', 'تمام، الطلب عندنا']);
  }

  // Handed over: it only reads.
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  for (const token of [buyer.token, shop.token]) {
    const closed = await chat(token).send(id, 'شكراً');
    assert.equal(closed.status, 409);
    assert.equal(closed.body.code, 'CHAT_CLOSED');
    const read = await chat(token).get(id).expect(200);
    assert.deepEqual([read.body.fulfillment, read.body.open, read.body.messages.length], ['pickup', false, 2]);
  }

  // The customer did not come: closed too.
  const second = await readyPickup({ shop, buyer: await customer() });
  await chat(second.buyer.token).send(second.id, 'جاي بعد شوي').expect(201);
  await ageReady(second.id, 61);
  await shopApp(shop).put(`/store/${second.id}/no-show`).expect(200);
  assert.equal((await chat(second.buyer.token).send(second.id, 'وصلت')).body.code, 'CHAT_CLOSED');
  assert.equal((await chat(shop.token).send(second.id, 'أُلغي')).body.code, 'CHAT_CLOSED');
  const after = await chat(shop.token).get(second.id).expect(200);
  assert.deepEqual([after.body.fulfillment, after.body.open, after.body.status], ['pickup', false, 'cancelled']);

  // A delivery: open until "جاهز", closed from then on, as always.
  const other = await customer();
  const placed = await placeOrder(other.token, shop.store);
  const pending = await chat(other.token).get(placed.id).expect(200);
  assert.deepEqual(Object.keys(pending.body).sort(), CHAT_KEYS);
  assert.deepEqual([pending.body.fulfillment, pending.body.open], ['delivery', true]);
  await shopApp(shop).put(`/store/${placed.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(other.token).put(`/${placed.id}/agree`).expect(200);
  await chat(other.token).send(placed.id, 'بدون بصل').expect(201);
  await shopApp(shop).put(`/store/${placed.id}/ready`, { pickup: true }).expect(200);
  assert.equal((await chat(other.token).send(placed.id, 'وين الطلب؟')).body.code, 'CHAT_CLOSED');
  assert.equal((await chat(shop.token).send(placed.id, 'مع السائق')).body.code, 'CHAT_CLOSED');
  const ready = await chat(shop.token).get(placed.id).expect(200);
  assert.deepEqual([ready.body.fulfillment, ready.body.open, ready.body.status], ['delivery', false, 'ready']);
});

test('the customer rates the store of a pickup once it was handed over, not while it waits and not after a no-show', async () => {
  const { shop, buyer, id } = await readyPickup();
  const rate = (token, orderId, body) => request(app).post(`/api/store-orders/${orderId}/rating`)
    .set('Authorization', `Bearer ${token}`).send(body);
  const view = async (token, orderId) => (await api(token).get(`/${orderId}`).expect(200)).body.order;

  // Waiting: not yet, in the pickup's own words.
  assert.equal((await view(buyer.token, id)).canRate, false);
  const early = await rate(buyer.token, id, { rating: 5 });
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'ORDER_NOT_RATEABLE');
  assert.equal(early.body.error, 'يمكنك تقييم المتجر بعد أن تستلم طلبك.');
  assert.equal(await StoreRating.countDocuments(), 0);

  // Handed over: rated, once.
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  assert.equal((await view(buyer.token, id)).canRate, true);
  const rated = await rate(buyer.token, id, { rating: 4, comment: 'طازج وسريع' });
  assert.equal(rated.status, 201, rated.text);
  assert.equal(rated.body.order.myRating.rating, 4);
  assert.equal(rated.body.order.canRate, false);
  assert.equal(await StoreRating.countDocuments({ storeId: shop.store._id }), 1);
  assert.notEqual((await rate(buyer.token, id, { rating: 1 })).status, 201);
  assert.equal(await StoreRating.countDocuments(), 1);

  // The customer did not come: nothing to rate.
  const second = await readyPickup({ shop, buyer: await customer() });
  await ageReady(second.id, 61);
  await shopApp(shop).put(`/store/${second.id}/no-show`).expect(200);
  assert.equal((await view(second.buyer.token, second.id)).canRate, false);
  const refused = await rate(second.buyer.token, second.id, { rating: 1 });
  assert.equal(refused.status, 409);
  assert.equal(await StoreRating.countDocuments(), 1);
});

// ------------------------------------------------------------------
// Money: «تم التسليم»
// ------------------------------------------------------------------
test('«تم التسليم» with no debt: the fee becomes the customer\'s credit; the store owes exactly what it owed', async () => {
  const { shop, buyer, id, balanceBefore } = await readyPickup();
  assert.equal(balanceBefore, 0);

  // Booked when the customer agreed, exactly as for a delivery.
  const agreed = await linesOf(id);
  assert.deepEqual(agreed.lines.map((line) => [line.kind, line.amount]).sort(), [['commission', 3], ['insurance', 1]]);
  const held = await feeOf(id);
  assert.deepEqual([held.amount, held.state, held.role, String(held.accountId)], [1, 'pending', 'customer', String(buyer.user._id)]);
  assert.equal(await balanceOf(shop), 4);
  let wallet = await walletOf(buyer);
  assert.deepEqual([wallet.credit, wallet.pending, wallet.debt], [0, 1, 0]);
  await waitForType(buyer.user, 'store_pickup_ready');
  emitted.length = 0;

  const done = await shopApp(shop).put(`/store/${id}/picked-up`);
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.order.status, 'ready');
  assert.equal(done.body.order.pickup.stage, 'handed_over');
  assert.ok(done.body.order.pickup.handedOverAt);
  assert.equal(done.body.order.pickup.noShowAllowedAt, null);
  assert.equal(done.body.order.delivery, null);
  const saved = await StoreOrder.findById(id).lean();
  assert.equal(saved.status, 'ready');
  assert.ok(saved.handedOverAt);
  assert.equal(saved.deliveredAt.getTime(), saved.handedOverAt.getTime());
  assert.equal(saved.deliveryClosedAt.getTime(), saved.handedOverAt.getTime());
  assert.equal(saved.pickedUpAt, null, 'that field means "the driver picked up"');
  assert.equal(saved.noShowAt, null);
  assert.equal(saved.cancelledBy, null);

  // The customer's wallet: the shekel is theirs from this press.
  const settled = await feeOf(id);
  assert.equal(settled.state, 'settled');
  assert.equal(settled.settledAt.getTime(), saved.handedOverAt.getTime());
  wallet = await walletOf(buyer);
  assert.deepEqual([wallet.credit, wallet.pending, wallet.debt, wallet.balance], [1, 0, 0, 1]);

  // The store: its two lines stand, untouched, and nothing was added.
  const after = await linesOf(id);
  assert.deepEqual(after.lines, agreed.lines);
  assert.equal(after.commission.voidedAt, null);
  assert.equal(after.insurance.voidedAt, null);
  assert.equal(after.debt, null);
  assert.equal(await StoreBillingEntry.countDocuments(), 2);
  assert.equal(await balanceOf(shop), 4);
  // No driver is in this: nothing collected, nobody owes for it.
  assert.equal(await InsuranceEntry.countDocuments(), 1);
  assert.equal(await InsuranceEntry.countDocuments({ kind: { $in: ['collected', 'debt_payment', 'compensation'] } }), 0);
  assert.equal(await User.countDocuments({ insuranceDue: { $ne: 0 } }), 0);
  assert.equal(await Order.countDocuments(), 0);

  const told = await waitForType(buyer.user, 'store_pickup_done');
  assert.equal(told.title, 'تم تسليم طلبك');
  assert.equal(told.body, 'استلمت طلبك من مطعم الزيتون. شكراً لك، ويمكنك تقييم المتجر.');
  assert.equal(String(told.orderId), id);
  assert.deepEqual(changedRooms(), roomsOf(shop, buyer));
});

/** What «تم التسليم» must leave behind for a debt of 10 with a part of 4 and a fee of 1. */
async function assertDebtPartSettled({ shop, buyer, driver, id }) {
  const { lines, commission, insurance: insuranceLine, debt } = await linesOf(id);
  assert.equal(lines.length, 3);
  assert.deepEqual([commission.amount, commission.voidedAt], [3, null]);
  assert.deepEqual([insuranceLine.amount, insuranceLine.voidedAt], [1, null]);
  // The debt part the store took in cash: it owes it to the platform.
  assert.equal(debt.amount, 4);
  assert.equal(String(debt.storeId), String(shop.store._id));
  assert.equal(String(debt.storeOrderId), id);
  assert.equal(debt.voidedAt, null);
  assert.equal(debt.goodsPrice ?? null, null, 'a line, not a sale');
  assert.match(debt.note, /دين تأمين على الزبون قبضه المتجر مع طلب الاستلام #[0-9a-f]{8}/);
  assert.equal(await StoreBillingEntry.countDocuments({ kind: 'insurance_debt' }), 1);
  assert.equal(await balanceOf(shop), 8);

  // The customer: the part is paid off the debt, and the fee went to it too.
  const payments = await InsuranceEntry.find({ kind: 'debt_payment' }).lean();
  assert.equal(payments.length, 1);
  assert.deepEqual(
    [payments[0].amount, String(payments[0].storeOrderId), String(payments[0].accountId), payments[0].role, payments[0].state, payments[0].orderId],
    [4, id, String(buyer.user._id), 'customer', 'settled', null],
  );
  assert.equal((await feeOf(id)).state, 'settled');
  assert.equal(await debtOf(buyer), 5, '10, less the part of 4, less the fee of 1');
  const wallet = await walletOf(buyer);
  assert.deepEqual([wallet.debt, wallet.credit, wallet.pending, wallet.toPay], [5, 0, 0, 5]);

  // The driver the debt harmed gets both at once, off what he owes the platform.
  assert.equal(await dueOf(driver), -5);
  const compensation = await InsuranceEntry.find({ kind: 'compensation' }).lean();
  assert.deepEqual(compensation.map((entry) => [entry.amount, String(entry.accountId), entry.role]), [[5, String(driver._id), 'provider']]);
  const insuranceCase = await InsuranceCase.findOne({ customerId: buyer.user._id }).lean();
  assert.deepEqual([insuranceCase.paid, insuranceCase.beneficiaries[0].paid, insuranceCase.status], [5, 5, 'debt']);
  // No driver took money for the platform here.
  assert.equal(await User.countDocuments({ insuranceDue: { $gt: 0 } }), 0);
  assert.equal(await InsuranceEntry.countDocuments({ kind: 'collected' }), 0);
  assert.equal(await Order.countDocuments(), 0);
}

test('«تم التسليم» with a debt part: it leaves the customer and is owed by the store; the harmed driver is paid', async () => {
  const made = await readyPickup({ debt: 10, pay: 4 });
  const { shop, buyer, driver, id, view } = made;
  assert.equal(view.debtCharge, 4);
  assert.equal(view.pickup.collectTotal, 35);
  // While it waits nothing of the debt has moved.
  assert.equal(await debtOf(buyer), 10);
  assert.equal(await dueOf(driver), 0);
  assert.equal(await balanceOf(shop), 4);
  assert.equal(await InsuranceEntry.countDocuments({ kind: 'debt_payment' }), 0);

  const done = await shopApp(shop).put(`/store/${id}/picked-up`);
  assert.equal(done.status, 200, done.text);
  await assertDebtPartSettled(made);
  assert.equal(await balanceOf(shop), 4 + 4, 'it rose by exactly the debt part');
});

test('a store in its free month: no commission, but the insurance and the debt part it took are owed', async () => {
  const made = await readyPickup({ debt: 10, pay: 4, storeFields: { freeUntil: new Date(Date.now() + 10 * DAY) } });
  const { shop, buyer, id } = made;
  let { commission, insurance: insuranceLine, debt } = await linesOf(id);
  assert.equal(commission, null);
  assert.equal(insuranceLine.amount, 1);
  assert.equal(debt, null);
  assert.equal(await balanceOf(shop), 1);

  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  ({ commission, insurance: insuranceLine, debt } = await linesOf(id));
  assert.equal(commission, null);
  assert.deepEqual([insuranceLine.amount, insuranceLine.voidedAt], [1, null]);
  assert.deepEqual([debt.amount, debt.voidedAt], [4, null]);
  assert.equal(await balanceOf(shop), 5);
  assert.equal(await debtOf(buyer), 5);
});

test('«تم التسليم» pressed twice, or twice at the same moment, settles once', async () => {
  const made = await readyPickup({ debt: 10, pay: 4 });
  const { shop, id } = made;
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  const once = await ledgers();
  const handedOverAt = (await StoreOrder.findById(id).lean()).handedOverAt;

  const again = await shopApp(shop).put(`/store/${id}/picked-up`);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'STORE_ORDER_STATE_CHANGED');
  assert.deepEqual(await ledgers(), once);
  assert.equal((await StoreOrder.findById(id).lean()).handedOverAt.getTime(), handedOverAt.getTime());
  await assertDebtPartSettled(made);
  await settle();
  assert.equal(await Notification.countDocuments({ type: 'store_pickup_done' }), 1);

  // Two presses at the same moment, on another order.
  const second = await readyPickup({ debt: 10, pay: 4 });
  const presses = await Promise.all([
    shopApp(second.shop).put(`/store/${second.id}/picked-up`),
    shopApp(second.shop).put(`/store/${second.id}/picked-up`),
  ]);
  assert.deepEqual(presses.map((res) => res.status).sort(), [200, 409]);
  assert.equal(presses.find((res) => res.status === 409).body.code, 'STORE_ORDER_STATE_CHANGED');
  assert.equal(await StoreBillingEntry.countDocuments({ storeOrderId: second.id, kind: 'insurance_debt' }), 1);
  assert.equal(await InsuranceEntry.countDocuments({ storeOrderId: second.id, kind: 'debt_payment' }), 1);
  assert.equal(await InsuranceEntry.countDocuments({ accountId: second.driver._id, kind: 'compensation' }), 1);
  assert.equal(await dueOf(second.driver), -5);
  assert.equal(await debtOf(second.buyer), 5);
  assert.equal(await balanceOf(second.shop), 8);
  await settle();
  assert.equal(await Notification.countDocuments({ userId: second.buyer.user._id, type: 'store_pickup_done' }), 1);
});

test('«تم التسليم» is all or nothing: a failure inside it leaves the pickup waiting, and the next press settles it', async () => {
  const made = await readyPickup({ debt: 10, pay: 4 });
  const { shop, buyer, driver, id } = made;
  const before = await ledgers();
  await waitForType(buyer.user, 'store_pickup_ready');
  emitted.length = 0;

  // The debt line fails to be written: the order's close and the fee were
  // already written in the same transaction.
  const forced = failOnce(StoreBillingEntry, 'create');
  let failedPress;
  try {
    failedPress = await shopApp(shop).put(`/store/${id}/picked-up`);
  } finally {
    forced.restore();
  }
  assert.equal(forced.failed(), true);
  assert.equal(failedPress.status, 500, failedPress.text);

  const saved = await StoreOrder.findById(id).lean();
  assert.deepEqual(
    [saved.status, saved.handedOverAt, saved.deliveredAt, saved.deliveryClosedAt],
    ['ready', null, null, null],
  );
  assert.deepEqual(await ledgers(), before, 'every ledger is as it was');
  assert.equal((await feeOf(id)).state, 'pending');
  assert.equal(await StoreBillingEntry.countDocuments({ kind: 'insurance_debt' }), 0);
  assert.equal(await InsuranceEntry.countDocuments({ kind: 'debt_payment' }), 0);
  assert.equal(await debtOf(buyer), 10);
  assert.equal(await dueOf(driver), 0);
  await settle();
  assert.equal(await Notification.countDocuments({ type: 'store_pickup_done' }), 0);
  assert.deepEqual(changedRooms(), []);
  // Still an open pickup for both apps.
  assert.deepEqual((await tabOf(shop, 'pickup')).orders.map((row) => row.id), [id]);

  const pressed = await shopApp(shop).put(`/store/${id}/picked-up`);
  assert.equal(pressed.status, 200, pressed.text);
  await assertDebtPartSettled(made);
  await waitForType(buyer.user, 'store_pickup_done');
});

test('the debt part of a waiting pickup is not asked for twice; after a no-show the whole debt is owed again', async () => {
  const { shop, buyer, id } = await readyPickup({ debt: 10, pay: 4 });
  const elsewhere = await openStore({ name: 'مخبز الحارة' });
  const order = (fields = {}) => api(buyer.token).post('', { storeId: String(elsewhere.store._id), ...ORDER, ...fields });

  // 10 owed, 4 of it carried by the pickup waiting at the counter.
  let wallet = await walletOf(buyer);
  assert.deepEqual([wallet.debt, wallet.toPay], [10, 6]);
  let asked = await order();
  assert.equal(asked.status, 409);
  assert.equal(asked.body.code, 'INSURANCE_DEBT_UNPAID');
  assert.equal(asked.body.debt, 6);
  asked = await order({ insuranceDebtPayment: 7 });
  assert.equal(asked.status, 409, 'more than what is left to carry');
  assert.equal(asked.body.debt, 6);

  // The customer did not come: nothing was paid, so all of it is owed.
  await ageReady(id, 61);
  await shopApp(shop).put(`/store/${id}/no-show`).expect(200);
  wallet = await walletOf(buyer);
  assert.deepEqual([wallet.debt, wallet.toPay], [10, 10]);
  asked = await order();
  assert.equal(asked.body.code, 'INSURANCE_DEBT_UNPAID');
  assert.equal(asked.body.debt, 10);
  const placed = await order({ insuranceDebtPayment: 7 });
  assert.equal(placed.status, 201, placed.text);
  assert.equal(placed.body.order.debtCharge, 7);
});

test("the customer's wallet: the fee waits while the pickup waits, is credit once handed over, and is gone after a no-show", async () => {
  const { shop, buyer, id } = await readyPickup();
  const state = async () => {
    const wallet = await walletOf(buyer);
    return [wallet.pending, wallet.credit, (await feeOf(id)).state];
  };
  // Reading the wallet runs the reconciliation: a waiting pickup keeps its fee.
  assert.deepEqual(await state(), [1, 0, 'pending']);
  await ageReady(id, 23 * 60);
  assert.deepEqual(await state(), [1, 0, 'pending']);
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  assert.deepEqual(await state(), [0, 1, 'settled']);
  assert.deepEqual(await state(), [0, 1, 'settled'], 'reading it again changes nothing');

  // Another order: the customer does not come.
  const second = await readyPickup({ shop, buyer });
  const feeState = async () => {
    const wallet = await walletOf(buyer);
    return [wallet.pending, wallet.credit, (await feeOf(second.id)).state];
  };
  assert.deepEqual(await feeState(), [1, 1, 'pending']);
  await ageReady(second.id, 61);
  await shopApp(shop).put(`/store/${second.id}/no-show`).expect(200);
  assert.deepEqual(await feeState(), [0, 1, 'voided']);

  // The safety net: a fee left held on a closed pickup is voided by the read.
  await InsuranceEntry.updateOne({ storeOrderId: second.id, kind: 'fee' }, { $set: { state: 'pending', settledAt: null } });
  assert.deepEqual(await feeState(), [0, 1, 'voided']);
});

// ------------------------------------------------------------------
// Money: «الزبون ما إجا», the team's cancel, the sweeps
// ------------------------------------------------------------------
test('«الزبون ما إجا» only from an hour after ready, by the server\'s clock', async () => {
  const { shop, buyer, id, view } = await readyPickup({ debt: 10, pay: 4 });
  const allowedAt = new Date(view.readyAt).getTime() + HOUR;
  const before = await ledgers();
  await waitForType(buyer.user, 'store_pickup_ready');
  emitted.length = 0;

  // Right away, and at 59 minutes: refused, with the time it opens.
  const atOnce = await shopApp(shop).put(`/store/${id}/no-show`);
  assert.equal(atOnce.status, 409);
  assert.equal(atOnce.body.code, 'PICKUP_NO_SHOW_TOO_EARLY');
  assert.equal(new Date(atOnce.body.allowedAt).getTime(), allowedAt);
  await ageReady(id, 59);
  const aged = await StoreOrder.findById(id).lean();
  const early = await shopApp(shop).put(`/store/${id}/no-show`);
  assert.equal(early.status, 409, early.text);
  assert.equal(early.body.code, 'PICKUP_NO_SHOW_TOO_EARLY');
  assert.equal(early.body.error, 'يمكنك الضغط على «الزبون ما إجا» بعد ساعة من جاهزية الطلب.');
  assert.equal(new Date(early.body.allowedAt).getTime(), aged.readyAt.getTime() + HOUR);
  // Nothing changed.
  assert.deepEqual(await StoreOrder.findById(id).lean(), aged);
  assert.deepEqual(await ledgers(), before);
  assert.deepEqual(changedRooms(), []);
  await settle();
  assert.equal(await Notification.countDocuments({ type: 'store_pickup_no_show' }), 0);
  // «تم التسليم» has no wait.
  assert.deepEqual((await tabOf(shop, 'pickup')).orders.map((row) => row.pickup.stage), ['waiting_customer']);

  // 61 minutes.
  await ageReady(id, 61);
  const gone = await shopApp(shop).put(`/store/${id}/no-show`);
  assert.equal(gone.status, 200, gone.text);
  assert.equal(gone.body.order.status, 'cancelled');
  assert.equal(gone.body.order.cancelledBy, 'store');
  assert.equal(gone.body.order.cancelReason, 'الزبون لم يحضر لاستلام الطلب');
  assert.equal(gone.body.order.pickup.stage, 'no_show');
  assert.ok(gone.body.order.pickup.noShowAt);
  assert.equal(gone.body.order.pickup.noShowAllowedAt, null);
  assert.equal(gone.body.order.delivery, null);
  const saved = await StoreOrder.findById(id).lean();
  assert.equal(saved.status, 'cancelled');
  assert.equal(saved.cancelledBy, 'store');
  assert.equal(saved.cancelReason, storePickup.PICKUP_NO_SHOW_REASON);
  assert.ok(saved.noShowAt);
  assert.equal(saved.deliveryClosedAt.getTime(), saved.noShowAt.getTime());
  assert.equal(saved.cancelledAt.getTime(), saved.noShowAt.getTime());
  assert.equal(saved.handedOverAt, null);
  assert.equal(saved.deliveredAt, null);
  assert.deepEqual(changedRooms(), roomsOf(shop, buyer));
  // In «السابقة» for the store, out of its pickup tab.
  assert.deepEqual((await tabOf(shop, 'pickup')).orders, []);
  assert.deepEqual((await tabOf(shop, 'past')).orders.map((row) => [row.id, row.pickup.stage]), [[id, 'no_show']]);
});

test('«الزبون ما إجا»: the commission, the store\'s insurance and the customer\'s held fee are voided; the debt stays on the customer', async () => {
  const { shop, buyer, driver, id, balanceBefore } = await readyPickup({ debt: 10, pay: 4 });
  assert.equal(balanceBefore, 0);
  assert.equal(await balanceOf(shop), 4);
  await ageReady(id, 61);
  await shopApp(shop).put(`/store/${id}/no-show`).expect(200);
  const closedAt = (await StoreOrder.findById(id).lean()).noShowAt;

  const { lines, commission, insurance: insuranceLine, debt } = await linesOf(id);
  assert.equal(lines.length, 2);
  assert.deepEqual([commission.amount, commission.voidReason, commission.creditedAt], [3, 'pickup_no_show', null]);
  assert.equal(commission.voidedAt.getTime(), closedAt.getTime());
  assert.deepEqual([insuranceLine.amount, insuranceLine.voidReason, insuranceLine.creditedAt], [1, 'pickup_no_show', null]);
  assert.equal(insuranceLine.voidedAt.getTime(), closedAt.getTime());
  assert.equal(debt, null);
  assert.equal(await StoreBillingEntry.countDocuments(), 2, 'nothing was added to the store');
  assert.equal(await balanceOf(shop), balanceBefore, 'the store owes what it owed before the order');

  const fee = await feeOf(id);
  assert.equal(fee.state, 'voided');
  assert.equal(fee.settledAt.getTime(), closedAt.getTime());
  // The debt: nothing was collected, so nothing is paid or passed on.
  assert.equal(await debtOf(buyer), 10);
  assert.equal(await InsuranceEntry.countDocuments({ kind: { $in: ['debt_payment', 'compensation', 'collected'] } }), 0);
  assert.equal(await dueOf(driver), 0);
  const insuranceCase = await InsuranceCase.findOne({ customerId: buyer.user._id }).lean();
  assert.deepEqual([insuranceCase.paid, insuranceCase.status], [0, 'debt']);
  const wallet = await walletOf(buyer);
  assert.deepEqual([wallet.debt, wallet.credit, wallet.pending, wallet.toPay], [10, 0, 0, 10]);

  const told = await waitForType(buyer.user, 'store_pickup_no_show');
  assert.equal(told.title, 'أُلغي طلبك لأنك لم تستلمه');
  assert.equal(told.body, 'انتظرك مطعم الزيتون أكثر من ساعة بعد جاهزية الطلب ولم تحضر لاستلامه، فأُلغي.');
  assert.equal(String(told.orderId), id);
  // The sweep finds nothing left to repair.
  assert.deepEqual(await runPickupSweep({ io: app.get('io') }), { repaired: 0, reminded: 0, closed: 0 });
});

test('a no-show on a commission the store already paid: it is given back once, as a credit', async () => {
  const { shop, id } = await readyPickup();
  const owner = await ownerBrowser();
  const paid = await owner.post(`/admin/stores/${shop.store._id}/billing/payments`, { kind: 'full' }).expect(200);
  assert.equal(paid.body.amount, 4);
  assert.equal(await balanceOf(shop), 0);

  await ageReady(id, 61);
  await shopApp(shop).put(`/store/${id}/no-show`).expect(200);
  const { commission, insurance: insuranceLine } = await linesOf(id);
  // Paid lines are not voided: they are marked as given back.
  assert.deepEqual([commission.voidedAt, commission.voidReason], [null, 'pickup_no_show']);
  assert.ok(commission.creditedAt);
  assert.deepEqual([insuranceLine.voidedAt, insuranceLine.voidReason], [null, 'pickup_no_show']);
  assert.ok(insuranceLine.creditedAt);
  const credits = await StoreBillingEntry.find({ storeId: shop.store._id, kind: 'adjustment' }).lean();
  assert.deepEqual(credits.map((line) => line.amount).sort((a, b) => a - b), [-3, -1]);
  assert.equal(await balanceOf(shop), -4, 'the store is owed back what it paid for an order that was not sold');

  // Nothing is given back a second time.
  assert.deepEqual(await runPickupSweep({ io: app.get('io') }), { repaired: 0, reminded: 0, closed: 0 });
  assert.equal(await StoreBillingEntry.countDocuments({ storeId: shop.store._id, kind: 'adjustment' }), 2);
  assert.equal(await balanceOf(shop), -4);
});

test('the two endings shut each other out, one after the other and at the same moment', async () => {
  // Handed over, then «الزبون ما إجا».
  const first = await readyPickup();
  await ageReady(first.id, 61);
  await shopApp(first.shop).put(`/store/${first.id}/picked-up`).expect(200);
  let ledger = await ledgers();
  const late = await shopApp(first.shop).put(`/store/${first.id}/no-show`);
  assert.equal(late.status, 409);
  assert.equal(late.body.code, 'STORE_ORDER_STATE_CHANGED');
  assert.deepEqual(await ledgers(), ledger);
  assert.equal((await StoreOrder.findById(first.id).lean()).status, 'ready');

  // «الزبون ما إجا», then «تم التسليم».
  const second = await readyPickup();
  await ageReady(second.id, 61);
  await shopApp(second.shop).put(`/store/${second.id}/no-show`).expect(200);
  ledger = await ledgers();
  const sold = await shopApp(second.shop).put(`/store/${second.id}/picked-up`);
  assert.equal(sold.status, 409);
  assert.equal(sold.body.code, 'STORE_ORDER_STATE_CHANGED');
  assert.deepEqual(await ledgers(), ledger);
  assert.equal((await StoreOrder.findById(second.id).lean()).handedOverAt, null);

  // Both at the same moment, a few times: exactly one wins, and the money
  // is the winner's.
  for (let round = 0; round < 3; round += 1) {
    const { shop, buyer, driver, id } = await readyPickup({ debt: 10, pay: 4 });
    await ageReady(id, 61);
    const [handOver, noShow] = await Promise.all([
      shopApp(shop).put(`/store/${id}/picked-up`),
      shopApp(shop).put(`/store/${id}/no-show`),
    ]);
    assert.deepEqual([handOver.status, noShow.status].sort(), [200, 409], `${handOver.text} ${noShow.text}`);
    const saved = await StoreOrder.findById(id).lean();
    const { commission, insurance: insuranceLine, debt } = await linesOf(id);
    if (handOver.status === 200) {
      assert.deepEqual([saved.status, Boolean(saved.handedOverAt), saved.noShowAt], ['ready', true, null]);
      assert.deepEqual([commission.voidedAt, insuranceLine.voidedAt, debt.amount], [null, null, 4]);
      assert.equal((await feeOf(id)).state, 'settled');
      assert.equal(await debtOf(buyer), 5);
      assert.equal(await dueOf(driver), -5);
      assert.equal(await balanceOf(shop), 8);
    } else {
      assert.deepEqual([saved.status, saved.handedOverAt, Boolean(saved.noShowAt)], ['cancelled', null, true]);
      assert.ok(commission.voidedAt && insuranceLine.voidedAt);
      assert.equal(debt, null);
      assert.equal((await feeOf(id)).state, 'voided');
      assert.equal(await debtOf(buyer), 10);
      assert.equal(await dueOf(driver), 0);
      assert.equal(await balanceOf(shop), 0);
    }
    assert.equal(await InsuranceEntry.countDocuments({ storeOrderId: id, kind: 'debt_payment' }), handOver.status === 200 ? 1 : 0);
  }
});

test('the two buttons are for the store\'s own waiting pickups only', async () => {
  const { shop, buyer, id } = await readyPickup();
  await ageReady(id, 61);
  const stranger = await openStore({ name: 'متجر آخر' });
  const before = await ledgers();

  // Another store's account: the order is not there for it.
  for (const step of ['picked-up', 'no-show']) {
    const res = await api(stranger.token, deviceHeader(1)).put(`/store/${id}/${step}`);
    assert.equal(res.status, 404, step);
    assert.equal(res.body.code, 'STORE_ORDER_NOT_FOUND');
    // Nor for the customer, a driver, or nobody.
    assert.equal((await api(buyer.token).put(`/store/${id}/${step}`)).status, 403, step);
    assert.equal((await request(app).put(`/api/store-orders/store/${id}/${step}`)).status, 401, step);
    assert.equal((await shopApp(shop).put(`/store/${new mongoose.Types.ObjectId()}/${step}`)).status, 404, step);
  }

  // A delivery, ready and waiting for a driver: neither button does anything.
  const other = await customer();
  const delivery = await placeOrder(other.token, shop.store);
  await shopApp(shop).put(`/store/${delivery.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(other.token).put(`/${delivery.id}/agree`).expect(200);
  const readyDelivery = (await shopApp(shop).put(`/store/${delivery.id}/ready`, { pickup: true }).expect(200)).body.order;
  await ageReady(delivery.id, 61);
  // A pickup still being prepared: not yet.
  const third = await preparingPickup({ shop, buyer: await customer() });
  const untouched = await ledgers();
  for (const step of ['picked-up', 'no-show']) {
    for (const orderId of [delivery.id, third.id]) {
      const res = await shopApp(shop).put(`/store/${orderId}/${step}`);
      assert.equal(res.status, 409, `${step} ${res.text}`);
      assert.equal(res.body.code, 'STORE_ORDER_STATE_CHANGED');
    }
  }
  assert.deepEqual(await ledgers(), untouched);
  const savedDelivery = await StoreOrder.findById(delivery.id).lean();
  assert.deepEqual(
    [savedDelivery.status, savedDelivery.handedOverAt, savedDelivery.noShowAt, savedDelivery.deliveryClosedAt, savedDelivery.deliveredAt],
    ['ready', null, null, null, null],
  );
  assert.equal(String(savedDelivery.orderId), readyDelivery.orderId);
  assert.equal((await Order.findById(readyDelivery.orderId).lean()).status, 'pending');
  assert.equal((await StoreOrder.findById(third.id).lean()).status, 'preparing');
  // The waiting pickup itself was not touched by any of it.
  assert.equal((await StoreOrder.findById(id).lean()).deliveryClosedAt, null);
  assert.equal(before.store.length, 2);
  assert.equal((await feeOf(id)).state, 'pending');
});

test('the team cancels a waiting pickup: not sold, both sides told; a handed-over one cannot be cancelled', async () => {
  const { shop, buyer, driver, id, balanceBefore } = await readyPickup({ debt: 10, pay: 4 });
  const owner = await ownerBrowser();
  await waitForType(buyer.user, 'store_pickup_ready');
  emitted.length = 0;

  // No wait for the team: it may cancel at any time.
  const cancelled = await owner.post(`/admin/stores/orders/${id}/cancel`, { reason: 'طلب الزبون الإلغاء بالهاتف' });
  assert.equal(cancelled.status, 200, cancelled.text);
  assert.equal(cancelled.body.success, true);
  const saved = await StoreOrder.findById(id).lean();
  assert.deepEqual(
    [saved.status, saved.cancelledBy, saved.cancelReason, saved.noShowAt, saved.handedOverAt],
    ['cancelled', 'admin', 'طلب الزبون الإلغاء بالهاتف', null, null],
  );
  assert.ok(saved.deliveryClosedAt);
  // The same money effect as a no-show.
  const { commission, insurance: insuranceLine, debt } = await linesOf(id);
  assert.deepEqual([commission.voidReason, insuranceLine.voidReason, debt], ['admin_cancelled', 'admin_cancelled', null]);
  assert.ok(commission.voidedAt && insuranceLine.voidedAt);
  assert.equal(await balanceOf(shop), balanceBefore);
  assert.equal((await feeOf(id)).state, 'voided');
  assert.equal(await debtOf(buyer), 10);
  assert.equal(await dueOf(driver), 0);
  assert.equal(await InsuranceEntry.countDocuments({ kind: { $in: ['debt_payment', 'compensation'] } }), 0);
  // Both sides are told why, as for any order the team cancels.
  const toCustomer = await waitForType(buyer.user, 'store_order_cancelled_customer');
  assert.deepEqual([toCustomer.title, toCustomer.body], ['ألغت إدارة سويفورا طلبك من المتجر', 'السبب: طلب الزبون الإلغاء بالهاتف']);
  const toStore = await waitForType(shop.user, 'store_order_cancelled');
  assert.deepEqual([toStore.title, toStore.body], ['ألغت إدارة سويفورا طلباً لديك', 'السبب: طلب الزبون الإلغاء بالهاتف']);
  assert.equal(await Notification.countDocuments({ type: 'store_pickup_no_show' }), 0);
  assert.deepEqual(changedRooms(), roomsOf(shop, buyer));
  // The views: cancelled by the team, not a no-show.
  const row = (await owner.get(`/admin/stores/orders?id=${id}`).expect(200)).body.orders[0];
  assert.deepEqual([row.status, row.pickupStage, row.adminCancellable], ['cancelled', null, false]);
  assert.equal((await tabOf(shop, 'past')).orders[0].cancelledBy, 'admin');
  // Cancelled once.
  assert.equal((await owner.post(`/admin/stores/orders/${id}/cancel`, { reason: 'مرة ثانية' })).status, 409);
  // Neither button is left for the store.
  await ageReady(id, 61);
  assert.equal((await shopApp(shop).put(`/store/${id}/picked-up`)).status, 409);
  assert.equal((await shopApp(shop).put(`/store/${id}/no-show`)).status, 409);

  // A handed-over pickup is final.
  const second = await readyPickup({ shop, buyer: await customer() });
  await shopApp(shop).put(`/store/${second.id}/picked-up`).expect(200);
  const ledger = await ledgers();
  const refused = await owner.post(`/admin/stores/orders/${second.id}/cancel`, { reason: 'خطأ من الفريق' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.message, 'الطلب لم يعد لدى المتجر، فلا يمكن إلغاؤه من هنا.');
  assert.deepEqual(await ledgers(), ledger);
  assert.equal((await StoreOrder.findById(second.id).lean()).status, 'ready');

  // A pickup still being prepared goes the way it always went.
  const third = await preparingPickup({ shop, buyer: await customer() });
  await owner.post(`/admin/stores/orders/${third.id}/cancel`, { reason: 'المتجر لا يرد' }).expect(200);
  const ended = await StoreOrder.findById(third.id).lean();
  assert.deepEqual([ended.status, ended.cancelledBy, ended.deliveryClosedAt, ended.noShowAt], ['cancelled', 'admin', null, null]);
  const endedLines = await linesOf(third.id);
  assert.deepEqual([endedLines.commission.voidReason, endedLines.insurance.voidReason], ['admin_cancelled', 'admin_cancelled']);
  // A delivery that is ready is not cancelled from here, as before.
  const other = await customer();
  const delivery = await placeOrder(other.token, shop.store);
  await shopApp(shop).put(`/store/${delivery.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(other.token).put(`/${delivery.id}/agree`).expect(200);
  await shopApp(shop).put(`/store/${delivery.id}/ready`, { pickup: true }).expect(200);
  assert.equal((await owner.post(`/admin/stores/orders/${delivery.id}/cancel`, { reason: 'تجربة الإلغاء' })).status, 409);
  assert.equal((await owner.post(`/admin/stores/orders/${new mongoose.Types.ObjectId()}/cancel`, { reason: 'تجربة الإلغاء' })).status, 404);
});

test('an hour after ready the store is reminded, once, and no money moves', async () => {
  const { shop, buyer, id } = await readyPickup();
  const io = app.get('io');
  const before = await ledgers();
  await waitForType(buyer.user, 'store_pickup_ready');
  await settle();
  const toldCustomer = await notificationsOf(buyer.user);

  await ageReady(id, 59);
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
  assert.equal((await StoreOrder.findById(id).lean()).pickupReminderAt, null);

  await ageReady(id, 61);
  emitted.length = 0;
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 1, closed: 0 });
  const told = await waitForType(shop.user, 'store_pickup_waiting');
  assert.equal(told.title, 'الزبون لم يستلم طلبه بعد');
  assert.match(told.body, /«تم التسليم»/);
  assert.match(told.body, /«الزبون ما إجا»/);
  assert.equal(String(told.orderId), id);
  assert.ok((await StoreOrder.findById(id).lean()).pickupReminderAt);
  assert.deepEqual(changedRooms(), roomsOf(shop, buyer));

  // Never twice, and the order is still open with its money as it was.
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
  await settle();
  assert.equal(await Notification.countDocuments({ type: 'store_pickup_waiting' }), 1);
  assert.deepEqual(await notificationsOf(buyer.user), toldCustomer, 'the customer is not told anything');
  assert.deepEqual(await ledgers(), before);
  const saved = await StoreOrder.findById(id).lean();
  assert.deepEqual([saved.status, saved.deliveryClosedAt], ['ready', null]);
  // A closed pickup is never reminded of.
  const second = await readyPickup({ shop, buyer: await customer() });
  await ageReady(second.id, 61);
  await shopApp(shop).put(`/store/${second.id}/picked-up`).expect(200);
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
});

test('a pickup nobody closed for 24 hours is closed as not sold; the other sweeps never touch a waiting pickup', async () => {
  const io = app.get('io');
  const { shop, buyer, driver, id, balanceBefore } = await readyPickup({ debt: 10, pay: 4 });
  // Another store's pickup, a minute short of the 24 hours.
  const younger = await readyPickup({ shop: await openStore({ name: 'مخبز الحارة' }) });
  await ageReady(id, 24 * 60 + 1);
  await ageReady(younger.id, 24 * 60 - 1);
  const waiting = await StoreOrder.findById(id).lean();
  const ledger = await ledgers();

  // Not an order waiting for a driver, and not one waiting for an answer.
  assert.equal(await alertStoreOrdersWithoutDriver({ io, now: new Date() }), 0);
  await expireStoreOrders({ io, now: new Date(Date.now() + DAY) });
  assert.deepEqual(await StoreOrder.findById(id).lean(), waiting);
  assert.equal(waiting.noDriverAlertAt, null);
  assert.deepEqual(await ledgers(), ledger);

  // The automatic close switched off: only the reminders go.
  let kinds = await alertsDuring(async () => {
    assert.deepEqual(await runPickupSweep({ io, autoCloseMs: 0 }), { repaired: 0, reminded: 2, closed: 0 });
  });
  assert.deepEqual(kinds, []);
  assert.equal((await StoreOrder.findById(id).lean()).status, 'ready');
  assert.deepEqual(await ledgers(), ledger);
  await waitForType(shop.user, 'store_pickup_waiting');

  // The sweep as the server runs it.
  emitted.length = 0;
  kinds = await alertsDuring(async () => {
    assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 1 });
  });
  assert.deepEqual(kinds, ['store-pickup-unconfirmed']);
  const saved = await StoreOrder.findById(id).lean();
  assert.deepEqual(
    [saved.status, saved.cancelledBy, saved.cancelReason, saved.noShowAt, saved.handedOverAt],
    ['cancelled', 'admin', 'لم يؤكّد المتجر تسليم الطلب خلال 24 ساعة', null, null],
  );
  assert.ok(saved.deliveryClosedAt);
  // Nothing is charged to anyone.
  const { commission, insurance: insuranceLine, debt } = await linesOf(id);
  assert.deepEqual([commission.voidReason, insuranceLine.voidReason, debt], ['pickup_unconfirmed', 'pickup_unconfirmed', null]);
  assert.ok(commission.voidedAt && insuranceLine.voidedAt);
  assert.equal(await balanceOf(shop), balanceBefore);
  assert.equal((await feeOf(id)).state, 'voided');
  assert.equal(await debtOf(buyer), 10);
  assert.equal(await dueOf(driver), 0);
  // Both sides are told to reach support if the goods were in fact handed over.
  const toCustomer = await waitForType(buyer.user, 'store_order_cancelled_customer');
  assert.equal(toCustomer.title, 'أُغلق طلبك من مطعم الزيتون');
  assert.match(toCustomer.body, /تواصل مع الدعم/);
  const toStore = await waitForType(shop.user, 'store_order_cancelled');
  assert.equal(toStore.title, 'أُغلق طلب استلام لم تؤكّد تسليمه');
  assert.match(toStore.body, /تواصل مع الدعم/);
  assert.deepEqual(changedRooms(), roomsOf(shop, buyer));

  // The one a minute short is still waiting, with its money as it was.
  const open = await StoreOrder.findById(younger.id).lean();
  assert.deepEqual([open.status, open.deliveryClosedAt], ['ready', null]);
  assert.equal((await feeOf(younger.id)).state, 'pending');
  assert.equal(await balanceOf(younger.shop), 4);
  // Nothing more on the next run.
  kinds = await alertsDuring(async () => {
    assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
  });
  assert.deepEqual(kinds, []);
  // The customer can order there again.
  assert.equal((await storePage(buyer.token, shop.store)).openOrderId, null);
});

test('several pickups closed in one run alert the team once', async () => {
  const io = app.get('io');
  const first = await readyPickup();
  const second = await readyPickup({ shop: first.shop, buyer: await customer() });
  await ageReady(first.id, 25 * 60);
  await ageReady(second.id, 30 * 60);
  const kinds = await alertsDuring(async () => {
    assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 2, closed: 2 });
  });
  assert.deepEqual(kinds, ['store-pickup-unconfirmed']);
  assert.equal(await StoreOrder.countDocuments({ status: 'cancelled', cancelledBy: 'admin', cancelReason: storePickup.PICKUP_AUTO_CLOSE_REASON }), 2);
  assert.equal(await balanceOf(first.shop), 0);
});

test('a waiting pickup keeps both accounts from being deleted; once it is closed they can be', async () => {
  const { shop, buyer, id } = await readyPickup();
  const owner = await ownerBrowser();

  // The store: the customer would be left waiting.
  const blocked = await owner.delete(`/admin/stores/${shop.store._id}`);
  assert.equal(blocked.status, 409, blocked.text);
  assert.equal(blocked.body.code, 'STORE_HAS_ACTIVE_ORDERS');
  assert.ok(await Store.exists({ _id: shop.store._id }));
  // The customer: the store could not finish the order.
  await assert.rejects(
    deleteAccount(await User.findById(buyer.user._id), { io: fakeIo(), source: 'users_page' }),
    { code: 'ACCOUNT_HAS_ACTIVE_ORDERS' },
  );
  assert.ok(await User.exists({ _id: buyer.user._id }));

  // Handed over: the customer's account can go.
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  await deleteAccount(await User.findById(buyer.user._id), { io: fakeIo(), source: 'users_page' });
  assert.equal(await User.exists({ _id: buyer.user._id }), null);
  // The store: no order holds it any more, only what it owes for the sale.
  const owing = await owner.delete(`/admin/stores/${shop.store._id}`);
  assert.equal(owing.status, 409);
  assert.equal(owing.body.code, 'STORE_OWES');
  await owner.post(`/admin/stores/${shop.store._id}/billing/payments`, { kind: 'full' }).expect(200);
  await owner.delete(`/admin/stores/${shop.store._id}`).expect(200);
  assert.equal(await Store.exists({ _id: shop.store._id }), null);

  // Its orders in «الحسابات المحذوفة» say how each one was taken.
  const archive = await DeletedAccount.findOne({ role: 'store' }).select('_id').lean();
  const orders = (await owner.get(`/admin/deleted-accounts/${archive._id}/orders`).expect(200)).body.orders;
  assert.deepEqual(orders.map((row) => [row.id, row.status, row.fulfillment, row.pickupStage]), [[id, 'ready', 'pickup', 'handed_over']]);
});

test('a no-show closes the pickup for the deletion checks too', async () => {
  const { shop, buyer, id } = await readyPickup();
  assert.equal((await storeDeletionBlock(shop.store)).code, 'STORE_HAS_ACTIVE_ORDERS');
  await ageReady(id, 61);
  await shopApp(shop).put(`/store/${id}/no-show`).expect(200);
  assert.equal(await storeDeletionBlock(shop.store), null, 'nothing with it, nothing owed');
  await deleteAccount(await User.findById(buyer.user._id), { io: fakeIo(), source: 'users_page' });
  assert.equal(await User.exists({ _id: buyer.user._id }), null);
});

test("the store's figures and its invoice: a handed-over pickup is a sale, a no-show is not", async () => {
  const sold = await readyPickup({ debt: 10, pay: 4 });
  const missed = await readyPickup({ shop: await openStore({ name: 'مخبز الحارة' }) });
  // Waiting: agreed to, so it counts until it is called off.
  assert.equal((await tabOf(missed.shop, 'pickup')).counts.todayOrders, 1);
  await shopApp(sold.shop).put(`/store/${sold.id}/picked-up`).expect(200);
  await ageReady(missed.id, 61);
  await shopApp(missed.shop).put(`/store/${missed.id}/no-show`).expect(200);

  const figures = async (shop) => {
    const { counts } = await tabOf(shop, 'past');
    const sales = (await shopApp(shop).get('/store/sales').expect(200)).body;
    return {
      counts: [counts.todayOrders, counts.todaySales, counts.monthOrders, counts.monthSales],
      today: [sales.today.orders, sales.today.sales, sales.today.notCompleted],
      month: [sales.month.orders, sales.month.sales, sales.month.notCompleted],
    };
  };
  assert.deepEqual(await figures(sold.shop), { counts: [1, 30, 1, 30], today: [1, 30, 0], month: [1, 30, 0] });
  assert.deepEqual(await figures(missed.shop), { counts: [0, 0, 0, 0], today: [0, 0, 1], month: [0, 0, 1] });

  // The owner's month report: the sold order with its commission, and no
  // order (and no commission) for the store whose customer did not come.
  const month = reportPeriod('month');
  const report = await commissionMonthReport({ year: month.year, month: month.month });
  assert.deepEqual(
    report.stores.map((row) => [row.id, row.orders, row.total]),
    [[String(sold.shop.store._id), 1, 3]],
  );

  // The invoice of the sale: the debt line with its own words, the order
  // once, as taken at the store.
  const owner = await ownerBrowser();
  const paid = await owner.post(`/admin/stores/${sold.shop.store._id}/billing/payments`, { kind: 'full' }).expect(200);
  assert.equal(paid.body.amount, 8);
  const invoice = (await request(app).get(`/api/stores/me/billing/invoices/${paid.body.invoice.id}`)
    .set('Authorization', `Bearer ${sold.shop.token}`).expect(200)).body.invoice;
  const number = `#${sold.id.slice(-8)}`;
  assert.deepEqual(invoice.lines.map((line) => [line.kind, line.amount, line.description, line.goodsPrice]).sort(), [
    ['commission', 3, `عمولة طلب ${number} (10% من 30 ₪)`, 30],
    ['insurance', 1, `تأمين طلب ${number} (قبضته من الزبون للمنصة)`, 30],
    ['insurance_debt', 4, `دين تأمين على الزبون، طلب ${number} (قبضته من الزبون للمنصة)`, null],
  ]);
  assert.deepEqual(
    invoice.orders.map((row) => [row.orderNumber, row.statusKey, row.status, row.goodsPrice, row.commission, row.insurance]),
    [[number, 'handed_over', 'استلمه الزبون من المحل', 30, 3, 1]],
  );
  assert.equal(invoice.goodsTotal, 30);
  assert.equal(invoice.paidAmount, 8);
  assert.equal(invoice.remaining, 0);
  const summary = (key) => invoice.summaryRows.find((row) => row.key === key).value;
  assert.deepEqual([summary('received'), summary('agreed'), summary('delivered'), summary('cancelled')], [1, 1, 1, 0]);
  assert.equal(await balanceOf(sold.shop), 0);
  // The store that sold nothing owes nothing.
  assert.equal(await balanceOf(missed.shop), 0);
  assert.equal((await owner.post(`/admin/stores/${missed.shop.store._id}/billing/payments`, { kind: 'full' })).status, 409);
});

test('the dashboard: the filter by how the order is taken, the pickup\'s stage on each row, and the old figures as they were', async () => {
  const shop = await openStore();
  const waiting = await readyPickup({ shop, debt: 10, pay: 4 });
  const handed = await readyPickup({ shop, buyer: await customer() });
  await shopApp(shop).put(`/store/${handed.id}/picked-up`).expect(200);
  const gone = await readyPickup({ shop, buyer: await customer() });
  await ageReady(gone.id, 61);
  await shopApp(shop).put(`/store/${gone.id}/no-show`).expect(200);
  const preparing = await preparingPickup({ shop, buyer: await customer() });
  // A delivery, ready, and one from before the field (no fulfillment at all).
  const other = await customer();
  const delivery = await placeOrder(other.token, shop.store);
  await shopApp(shop).put(`/store/${delivery.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(other.token).put(`/${delivery.id}/agree`).expect(200);
  await shopApp(shop).put(`/store/${delivery.id}/ready`, { pickup: true }).expect(200);
  const old = await placeOrder((await customer()).token, shop.store);
  await StoreOrder.collection.updateOne({ _id: new mongoose.Types.ObjectId(old.id) }, { $unset: { fulfillment: '' } });
  const owner = await ownerBrowser();
  const list = async (query = '') => (await owner.get(`/admin/stores/orders${query}`).expect(200)).body;
  const idsOf = (body) => body.orders.map((row) => row.id).sort();

  const all = await list();
  assert.equal(all.total, 6);
  // The figures per status keep their exact shape.
  assert.deepEqual(all.counts, { ready: 3, cancelled: 1, preparing: 1, pending: 1 });
  assert.deepEqual(all.pickupCounts, { waiting: 1, handedOver: 1 });
  const row = new Map(all.orders.map((item) => [item.id, item]));
  const shown = (id) => {
    const item = row.get(id);
    return [item.status, item.fulfillment, item.pickupStage, item.adminCancellable, item.debtCharge, item.insuranceFee, item.collectTotal];
  };
  assert.deepEqual(shown(waiting.id), ['ready', 'pickup', 'waiting_customer', true, 4, 1, 35]);
  assert.deepEqual(shown(handed.id), ['ready', 'pickup', 'handed_over', false, 0, 1, 31]);
  assert.deepEqual(shown(gone.id), ['cancelled', 'pickup', 'no_show', false, 0, 1, 31]);
  assert.deepEqual(shown(preparing.id), ['preparing', 'pickup', null, true, 0, 1, 31]);
  assert.deepEqual(shown(delivery.id), ['ready', 'delivery', null, false, 0, 1, null]);
  assert.deepEqual(shown(old.id), ['pending', 'delivery', null, true, 0, 0, null]);
  // «الزبون ما إجا» opens an hour after ready, while it waits only.
  assert.equal(new Date(row.get(waiting.id).noShowAllowedAt).getTime(), new Date(waiting.view.readyAt).getTime() + HOUR);
  for (const id of [handed.id, gone.id, preparing.id, delivery.id, old.id]) assert.equal(row.get(id).noShowAllowedAt, null);
  assert.ok(row.get(handed.id).handedOverAt);
  assert.ok(row.get(gone.id).noShowAt);
  assert.equal(row.get(waiting.id).handedOverAt, null);
  assert.equal(row.get(waiting.id).noShowAt, null);
  assert.equal(row.get(waiting.id).oldAppBlockedAt, null);
  // A delivery's row still has its delivery order's status; a pickup has none.
  assert.equal(row.get(delivery.id).orderStatus, 'pending');
  assert.equal(row.get(waiting.id).orderStatus ?? null, null);

  // The filter.
  const pickups = await list('?fulfillment=pickup');
  assert.deepEqual(idsOf(pickups), [waiting.id, handed.id, gone.id, preparing.id].sort());
  assert.equal(pickups.total, 4);
  const deliveries = await list('?fulfillment=delivery');
  assert.deepEqual(idsOf(deliveries), [delivery.id, old.id].sort(), 'an order from before the field is a delivery');
  assert.deepEqual(idsOf(await list('?fulfillment=all')), idsOf(all));
  const wrong = await owner.get('/admin/stores/orders?fulfillment=walk');
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.message, 'طريقة استلام غير صحيحة');
  // The figures follow the store, never the filters.
  assert.deepEqual(pickups.counts, all.counts);
  assert.deepEqual(deliveries.pickupCounts, all.pickupCounts);

  // «عند المتاجر هلأ»: a pickup waiting for its customer is still at the store.
  assert.deepEqual(idsOf(await list('?status=active')), [waiting.id, preparing.id, old.id].sort());
  assert.deepEqual(idsOf(await list('?status=active&fulfillment=pickup')), [waiting.id, preparing.id].sort());
  assert.deepEqual(idsOf(await list('?status=active&fulfillment=delivery')), [old.id]);
  assert.deepEqual(idsOf(await list('?status=ready')), [waiting.id, handed.id, delivery.id].sort());
  assert.deepEqual(idsOf(await list('?status=ready&fulfillment=pickup')), [waiting.id, handed.id].sort());
  assert.deepEqual(idsOf(await list(`?storeId=${shop.store._id}&fulfillment=pickup&status=cancelled`)), [gone.id]);

  // The stores list and the store's file: the ready ones that are pickups.
  const stores = (await owner.get('/admin/stores').expect(200)).body.stores;
  // Of the two ready pickups one still waits for its customer (the ready
  // delivery and the no-show are not waiting pickups).
  assert.deepEqual(stores.find((item) => item.id === String(shop.store._id)).orders, { total: 6, active: 2, ready: 3, pickup: 2, pickupWaiting: 1 });
  const file = (await owner.get(`/admin/stores/${shop.store._id}`).expect(200)).body.store;
  assert.equal(file.orders.pickup, 2);
  assert.equal(file.orders.ready, 3);
  assert.equal(file.orders.active, 2);
  assert.equal(file.orders.pickupWaiting, 1);

  // The order lookup (by the end of its number).
  const lookup = async (id) => (await owner.get(`/admin/api/order-lookup?q=${id.slice(-6)}`).expect(200)).body.storeOrders
    .find((item) => String(item.id || item._id) === id);
  assert.deepEqual([(await lookup(waiting.id)).fulfillment, (await lookup(waiting.id)).pickupStage], ['pickup', 'waiting_customer']);
  assert.equal((await lookup(handed.id)).pickupStage, 'handed_over');
  assert.equal((await lookup(gone.id)).pickupStage, 'no_show');
  assert.deepEqual([(await lookup(delivery.id)).fulfillment, (await lookup(delivery.id)).pickupStage], ['delivery', null]);
});

// ------------------------------------------------------------------
// Added after the review
// ------------------------------------------------------------------
test('a customer with a debt: a pickup is answered about the store and the pickup before the debt; a delivery about the debt first, as always', async () => {
  await enablePickup();
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const notUpdated = await openStore({ name: 'متجر على نسخة قديمة' });
  const closed = await openStore({ name: 'متجر مغلق', open: false });
  const ready = await openStore({ name: 'متجر محدَّث' });
  await capableStore(closed.token);
  await capableStore(ready.token);
  const unknown = { _id: new mongoose.Types.ObjectId() };

  const buyer = await customer();
  await owes(buyer, 10);
  const post = (who, store, fields) => api(who.token).post('', { storeId: String(store._id), ...fields });

  // A pickup, no part of the debt agreed to: never the debt window for a
  // way that is not there.
  let res = await post(buyer, notUpdated.store, PICKUP);
  assert.deepEqual([res.status, res.body.code], [409, 'PICKUP_UNAVAILABLE']);
  res = await post(buyer, closed.store, PICKUP);
  assert.deepEqual([res.status, res.body.code], [409, 'STORE_CLOSED']);
  // Where pickup is offered: the debt, exactly as for any order.
  res = await post(buyer, ready.store, PICKUP);
  assert.deepEqual([res.status, res.body.code, res.body.debt, res.body.minPayment], [409, 'INSURANCE_DEBT_UNPAID', 10, 2]);
  assert.equal(res.body.reasons.length, 1);
  res = await post(buyer, ready.store, { ...PICKUP, insuranceDebtPayment: 1 });
  assert.deepEqual([res.status, res.body.code], [409, 'INSURANCE_DEBT_UNPAID']);
  assert.equal(await StoreOrder.countDocuments(), 0);
  res = await post(buyer, ready.store, { ...PICKUP, insuranceDebtPayment: 4 });
  assert.equal(res.status, 201, res.text);
  assert.deepEqual([res.body.order.fulfillment, res.body.order.debtCharge], ['pickup', 4]);

  // A delivery, pinned as it was: the debt is answered before the store.
  const second = await customer();
  await owes(second, 10);
  res = await post(second, closed.store, ORDER);
  assert.deepEqual([res.status, res.body.code], [409, 'INSURANCE_DEBT_UNPAID']);
  res = await post(second, unknown, ORDER);
  assert.deepEqual([res.status, res.body.code], [409, 'INSURANCE_DEBT_UNPAID']);
  res = await post(second, closed.store, { ...ORDER, insuranceDebtPayment: 4 });
  assert.deepEqual([res.status, res.body.code], [409, 'STORE_CLOSED']);
  res = await post(second, unknown, { ...ORDER, insuranceDebtPayment: 4 });
  assert.deepEqual([res.status, res.body.code], [404, 'STORE_NOT_FOUND']);
  // A pickup at a store that is not there: said first.
  res = await post(second, unknown, PICKUP);
  assert.deepEqual([res.status, res.body.code], [404, 'STORE_NOT_FOUND']);
});

/** The store lines of [id] still owed: [commission, insurance] voidedAt. */
const owedLines = async (id) => {
  const { commission, insurance: insuranceLine } = await linesOf(id);
  return [commission.voidedAt, commission.voidReason || null, insuranceLine.voidedAt, insuranceLine.voidReason || null];
};
/** The check at the top of storeBilling.voidStoreCommission fails once. */
const failStoreVoid = () => failOnce(StoreOrder, 'exists', (filter) => 'returnRefusedAt' in (filter || {}));

test('a no-show whose store-side void did not finish: the order is closed and both told, and the sweep takes the lines off', async () => {
  const io = app.get('io');
  const { shop, buyer, id, balanceBefore } = await readyPickup();
  await ageReady(id, 61);
  await waitForType(buyer.user, 'store_pickup_ready');
  emitted.length = 0;

  const forced = failStoreVoid();
  let pressed;
  try {
    pressed = await shopApp(shop).put(`/store/${id}/no-show`);
  } finally {
    forced.restore();
  }
  assert.equal(forced.failed(), true);
  // The order IS closed: the store is answered, the apps reload, the customer is told.
  assert.equal(pressed.status, 200, pressed.text);
  assert.equal(pressed.body.order.pickup.stage, 'no_show');
  const saved = await StoreOrder.findById(id).lean();
  assert.equal(saved.status, 'cancelled');
  assert.ok(saved.noShowAt);
  await waitForType(buyer.user, 'store_pickup_no_show');
  assert.deepEqual(changedRooms(), roomsOf(shop, buyer));
  assert.equal((await feeOf(id)).state, 'voided');
  // But the store still owes both lines.
  assert.deepEqual(await owedLines(id), [null, null, null, null]);
  assert.equal(await balanceOf(shop), 4);

  // A second press cannot close it again, and changes nothing.
  const again = await shopApp(shop).put(`/store/${id}/no-show`);
  assert.equal(again.status, 409);
  assert.deepEqual(await owedLines(id), [null, null, null, null]);

  // The sweep reads the ledger itself and finishes the void, silently.
  await quiet();
  const events = emitted.length;
  const notifications = await Notification.countDocuments();
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 1, reminded: 0, closed: 0 });
  const [commissionAt, commissionReason, insuranceAt, insuranceReason] = await owedLines(id);
  assert.ok(commissionAt && insuranceAt);
  assert.deepEqual([commissionReason, insuranceReason], ['pickup_no_show', 'pickup_no_show']);
  assert.equal(await balanceOf(shop), balanceBefore);
  await settle();
  assert.equal(emitted.length, events, 'nobody is told again');
  assert.equal(await Notification.countDocuments(), notifications);
  // And only once.
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
  assert.equal(await StoreBillingEntry.countDocuments(), 2);
});

test("the same repair after the team's cancel and after the automatic close; a line left for more than 48 hours is not touched", async () => {
  const io = app.get('io');
  const owner = await ownerBrowser();

  // The team's cancel.
  const first = await readyPickup();
  let forced = failStoreVoid();
  try {
    await owner.post(`/admin/stores/orders/${first.id}/cancel`, { reason: 'طلب الزبون الإلغاء' }).expect(200);
  } finally {
    forced.restore();
  }
  assert.equal(forced.failed(), true);
  assert.equal((await StoreOrder.findById(first.id).lean()).cancelledBy, 'admin');
  assert.deepEqual(await owedLines(first.id), [null, null, null, null]);
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 1, reminded: 0, closed: 0 });
  let [commissionAt, commissionReason, insuranceAt, insuranceReason] = await owedLines(first.id);
  assert.ok(commissionAt && insuranceAt);
  assert.deepEqual([commissionReason, insuranceReason], ['admin_cancelled', 'admin_cancelled']);
  assert.equal(await balanceOf(first.shop), 0);

  // The automatic close, failing inside the sweep itself: the next run repairs it.
  const second = await readyPickup();
  await ageReady(second.id, 24 * 60 + 1);
  forced = failStoreVoid();
  let kinds;
  try {
    kinds = await alertsDuring(async () => {
      assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 1, closed: 1 });
    });
  } finally {
    forced.restore();
  }
  assert.equal(forced.failed(), true);
  assert.deepEqual(kinds, ['store-pickup-unconfirmed']);
  assert.equal((await StoreOrder.findById(second.id).lean()).status, 'cancelled');
  await waitForType(second.buyer.user, 'store_order_cancelled_customer');
  assert.deepEqual(await owedLines(second.id), [null, null, null, null]);
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 1, reminded: 0, closed: 0 });
  [commissionAt, commissionReason, insuranceAt, insuranceReason] = await owedLines(second.id);
  assert.ok(commissionAt && insuranceAt);
  assert.deepEqual([commissionReason, insuranceReason], ['pickup_unconfirmed', 'pickup_unconfirmed']);
  assert.equal(await balanceOf(second.shop), 0);

  // The bound: a no-show closed 49 hours ago with a line still owed needs the team.
  const third = await readyPickup();
  await ageReady(third.id, 61);
  forced = failStoreVoid();
  try {
    await shopApp(third.shop).put(`/store/${third.id}/no-show`).expect(200);
  } finally {
    forced.restore();
  }
  await StoreOrder.updateOne({ _id: third.id }, { $set: { deliveryClosedAt: new Date(Date.now() - 49 * HOUR) } });
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
  assert.deepEqual(await owedLines(third.id), [null, null, null, null]);
  assert.equal(await balanceOf(third.shop), 4);
  // Inside the 48 hours it is repaired.
  await StoreOrder.updateOne({ _id: third.id }, { $set: { deliveryClosedAt: new Date(Date.now() - 47 * HOUR) } });
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 1, reminded: 0, closed: 0 });
  assert.equal(await balanceOf(third.shop), 0);

  // A pickup cancelled while it was still being prepared is not the sweep's.
  const fourth = await preparingPickup();
  await owner.post(`/admin/stores/orders/${fourth.id}/cancel`, { reason: 'المتجر لا يرد' }).expect(200);
  assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
});

test('an invoice lists an order once: a debt part taken after the store paid is a line of the next invoice, not a second sale', async () => {
  const owner = await ownerBrowser();
  const pay = async (shop) => {
    const paid = await owner.post(`/admin/stores/${shop.store._id}/billing/payments`, { kind: 'full' }).expect(200);
    const invoice = (await owner.get(`/admin/stores/${shop.store._id}/billing/invoices/${paid.body.invoice.id}`).expect(200)).body.invoice;
    return { paid: paid.body.amount, invoice };
  };
  const { shop, id } = await readyPickup({ debt: 10, pay: 4 });
  const number = `#${id.slice(-8)}`;

  // The store pays what it owes while the customer has not come yet.
  const first = await pay(shop);
  assert.equal(first.paid, 4);
  assert.deepEqual(first.invoice.lines.map((line) => [line.kind, line.amount]).sort(), [['commission', 3], ['insurance', 1]]);
  assert.deepEqual(
    first.invoice.orders.map((row) => [row.orderNumber, row.status, row.goodsPrice, row.commission, row.insurance]),
    [[number, 'جاهز بانتظار الزبون', 30, 3, 1]],
  );
  assert.equal(first.invoice.goodsTotal, 30);

  // The customer comes and pays the debt part too.
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  assert.equal(await balanceOf(shop), 4);
  const second = await pay(shop);
  assert.equal(second.paid, 4);
  assert.deepEqual(
    second.invoice.lines.map((line) => [line.kind, line.amount, line.description]),
    [['insurance_debt', 4, `دين تأمين على الزبون، طلب ${number} (قبضته من الزبون للمنصة)`]],
  );
  assert.deepEqual(second.invoice.orders, [], 'the order was sold on the first invoice');
  assert.equal(second.invoice.goodsTotal, 0);
  assert.equal(second.invoice.paidAmount, 4);
  assert.equal(second.invoice.remaining, 0);
  assert.equal(await balanceOf(shop), 0);
  const kept = await StoreInvoice.find({ storeId: shop.store._id }).sort({ number: 1 }).lean();
  assert.deepEqual(kept.map((invoice) => [invoice.orders.length, invoice.goodsTotal, invoice.paidAmount]), [[1, 30, 4], [0, 0, 4]]);

  // Control: handed over before any payment. One invoice, the order once,
  // the debt line once.
  const control = await readyPickup({ debt: 10, pay: 4 });
  await shopApp(control.shop).put(`/store/${control.id}/picked-up`).expect(200);
  const only = await pay(control.shop);
  assert.equal(only.paid, 8);
  assert.deepEqual(only.invoice.lines.map((line) => [line.kind, line.amount]).sort(), [['commission', 3], ['insurance', 1], ['insurance_debt', 4]]);
  assert.deepEqual(only.invoice.orders.map((row) => [row.status, row.goodsPrice]), [['استلمه الزبون من المحل', 30]]);
  assert.equal(only.invoice.goodsTotal, 30);
  assert.equal(await StoreInvoice.countDocuments({ storeId: control.shop.store._id }), 1);
});

test("the store's file says which app it runs, and the team clears its old phones", async () => {
  await enablePickup();
  const shop = await openStore();
  const owner = await ownerBrowser();
  const viewer = await staffBrowser(['stores.view']);
  const editor = await staffBrowser(['stores.view', 'stores.edit']);
  const fileOf = async (who = owner) => (await who.get(`/admin/stores/${shop.store._id}`).expect(200)).body;

  // Never opened with the updated app.
  assert.deepEqual((await fileOf()).store.pickupApp, { ready: false, capableAt: null, oldPhones: 0, lastOldAt: null, ownDeliveryReady: false, ownDeliveryOldPhones: 0 });
  await capableStore(shop.token, 1);
  let app_ = (await fileOf()).store.pickupApp;
  assert.deepEqual([app_.ready, app_.oldPhones, app_.lastOldAt], [true, 0, null]);
  assert.ok(app_.capableAt);
  const { capableAt } = app_;

  // Phone 2 still runs the old app.
  await api(shop.token, deviceHeader(2)).get('/store?tab=new').expect(200);
  const file = await fileOf(viewer);
  app_ = file.store.pickupApp;
  assert.deepEqual(Object.keys(app_).sort(), ['capableAt', 'lastOldAt', 'oldPhones', 'ownDeliveryOldPhones', 'ownDeliveryReady', 'ready']);
  assert.deepEqual([app_.ready, app_.capableAt, app_.oldPhones], [false, capableAt, 1]);
  assert.ok(app_.lastOldAt);
  // No phone's hash leaves the server.
  const [entry] = await oldPhonesOf(shop);
  assert.equal(entry.device, phoneKey(2));
  assert.equal(JSON.stringify(file).includes(entry.device), false);
  assert.equal(JSON.stringify(file).includes('legacyDevices'), false);
  assert.equal(await pickupOffered(shop), false);

  // Without «تعديل بيانات متجر»: refused, nothing changes.
  const refused = await viewer.delete(`/admin/stores/${shop.store._id}/pickup-app/old-phones`);
  assert.equal(refused.status, 403, refused.text);
  assert.equal((await oldPhonesOf(shop)).length, 1);
  assert.equal(await pickupOffered(shop), false);
  // An unknown store.
  assert.equal((await editor.delete(`/admin/stores/${new mongoose.Types.ObjectId()}/pickup-app/old-phones`)).status, 404);

  // «مسح الجوالات القديمة».
  await settle();
  const toldStore = await notificationsOf(shop.user);
  const cleared = await editor.delete(`/admin/stores/${shop.store._id}/pickup-app/old-phones`).expect(200);
  assert.equal(cleared.body.success, true);
  // Phone 1 runs a pickup app that never said it knows «بوصّلها أنا»
  // (no ownDelivery=1): it is an old phone for that one, so two in all.
  assert.equal(cleared.body.clearedPhones, 2);
  assert.equal(JSON.stringify(cleared.body).includes(entry.device), false);
  assert.equal(cleared.body.message, 'تم مسح الجوالات القديمة لهذا المتجر. إن كان أحدها ما زال يُستعمل بنسخة قديمة فسيعود للقائمة عند أول استعمال.');
  assert.deepEqual(await oldPhonesOf(shop), []);
  assert.equal(new Date(await capableAtOf(shop)).toISOString(), capableAt);
  assert.deepEqual((await fileOf()).store.pickupApp, { ready: true, capableAt, oldPhones: 0, lastOldAt: null, ownDeliveryReady: false, ownDeliveryOldPhones: 0 });
  // The switch itself was not touched, and nobody was notified.
  assert.equal((await storePickup.storePickupSettings({ fresh: true })).enabled, true);
  await settle();
  assert.deepEqual(await notificationsOf(shop.user), toldStore);
  assert.equal(await pickupOffered(shop), true);
  // In the staff log, on the store.
  const line = await staffLine({ actorId: editor.id, action: 'مسح الجوالات القديمة لمتجر (استلام من المحل)', denied: { $ne: true }, 'target.id': String(shop.store._id) });
  assert.ok(line, 'the clear is in the staff log');
  assert.equal(line.target.kind, 'store');
  // The line says how many were cleared, and holds no phone's hash: which
  // phones a store runs is not copied out of the store's record.
  assert.deepEqual(line.changes, []);
  assert.deepEqual(line.details.map((detail) => [detail.key, detail.label, detail.value]), [['clearedPhones', 'عدد الجوالات الممسوحة', '2']]);
  assert.equal(JSON.stringify(line).includes(entry.device), false, 'no hash in the staff log');
  assert.equal(JSON.stringify(line).includes('legacyDevices'), false);
  const shown = presentActivity(line);
  assert.deepEqual(shown.details, [{ label: 'عدد الجوالات الممسوحة', value: '2' }]);
  assert.equal(JSON.stringify(shown).includes(entry.device.slice(0, 16)), false);
  // Nor does any other line of the log (the refused try, the reads).
  const all = await StaffActivity.find({}).lean();
  assert.ok(all.length > 1);
  assert.equal(JSON.stringify(all).includes('pickupApp'), false);
  assert.equal(JSON.stringify(all).includes(phoneKey(2)), false);

  // A wrong press corrects itself: the old phone is used again.
  await api(shop.token, deviceHeader(2)).get('/store?tab=new').expect(200);
  assert.equal((await fileOf()).store.pickupApp.oldPhones, 1);
  assert.equal(await pickupOffered(shop), false);
});

test("a store whose only open order is a pickup waiting for its customer: its figures say what keeps it from being deleted", async () => {
  const { shop, id } = await readyPickup();
  const owner = await ownerBrowser();
  const figures = async () => {
    const list = (await owner.get('/admin/stores').expect(200)).body.stores.find((item) => item.id === String(shop.store._id)).orders;
    const { last, ...file } = (await owner.get(`/admin/stores/${shop.store._id}`).expect(200)).body.store.orders;
    assert.ok(last);
    assert.deepEqual(file, list, 'the list and the file agree');
    return list;
  };

  // Nothing is being priced or prepared, yet one order is still at the store.
  const waiting = await figures();
  assert.deepEqual(waiting, { total: 1, active: 0, ready: 1, pickup: 1, pickupWaiting: 1 });
  // The same orders the deletion check and «عند المتجر» of the orders page count.
  const block = await storeDeletionBlock(shop.store);
  assert.equal(block.code, 'STORE_HAS_ACTIVE_ORDERS');
  assert.equal(block.count, waiting.active + waiting.pickupWaiting);
  const refused = await owner.delete(`/admin/stores/${shop.store._id}`);
  assert.equal(refused.status, 409, refused.text);
  assert.match(refused.body.message, /عنده 1 طلب لم يُسلَّم بعد/);
  const atStore = (await owner.get(`/admin/stores/orders?status=active&storeId=${shop.store._id}`).expect(200)).body;
  assert.equal(atStore.total, waiting.active + waiting.pickupWaiting);
  assert.deepEqual(atStore.orders.map((row) => row.id), [id]);

  // Handed over: a ready pickup still, but nothing is at the store any more.
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  assert.deepEqual(await figures(), { total: 1, active: 0, ready: 1, pickup: 1 });
  assert.notEqual((await storeDeletionBlock(shop.store))?.code, 'STORE_HAS_ACTIVE_ORDERS');

  // A no-show is not a waiting pickup either; a pickup being prepared is in
  // «active», as it always was.
  const gone = await readyPickup({ shop, buyer: await customer() });
  assert.equal((await figures()).pickupWaiting, 1);
  await ageReady(gone.id, 61);
  await shopApp(shop).put(`/store/${gone.id}/no-show`).expect(200);
  assert.deepEqual(await figures(), { total: 2, active: 0, ready: 1, pickup: 1 });
  await preparingPickup({ shop, buyer: await customer() });
  assert.deepEqual(await figures(), { total: 3, active: 1, ready: 1, pickup: 1 });
  // A document from before the closing field: still a waiting pickup.
  const bare = await readyPickup({ shop: await openStore({ name: 'مخبز السنابل' }), buyer: await customer() });
  await StoreOrder.collection.updateOne({ _id: new mongoose.Types.ObjectId(bare.id) }, { $unset: { deliveryClosedAt: '' } });
  const bareList = (await owner.get('/admin/stores').expect(200)).body.stores.find((item) => item.id === String(bare.shop.store._id)).orders;
  assert.deepEqual(bareList, { total: 1, active: 0, ready: 1, pickup: 1, pickupWaiting: 1 });
  assert.equal((await storeDeletionBlock(bare.shop.store)).count, 1);
});

test('a deletion request of a customer with a pickup not taken yet: counted apart from the orders on their way', async () => {
  const { shop, buyer, id } = await readyPickup();
  const owner = await ownerBrowser();
  await AccountDeletionRequest.create({
    userId: buyer.user._id, role: 'customer', fullName: buyer.user.fullName, email: buyer.user.email, publicId: buyer.user.publicId,
  });
  const check = async () => {
    const [row] = (await owner.get('/admin/deletion-requests').expect(200)).body.requests;
    assert.equal(row.status, 'pending');
    return [row.storeOrdersInProgress, row.storePickupsInProgress];
  };
  const refusal = async () => {
    try {
      await deleteAccount(await User.findById(buyer.user._id), { io: fakeIo(), source: 'deletion_request' });
    } catch (error) {
      assert.equal(error.code, 'ACCOUNT_HAS_ACTIVE_ORDERS');
      return error.message;
    }
    return assert.fail('the account was deleted');
  };

  // Only the pickup, waiting at the store: nothing will arrive.
  assert.deepEqual(await check(), [1, 1]);
  assert.equal(await refusal(), 'لا يمكن حذف الحساب لأن لديه 1 طلب استلام من المحل لم يستلمه بعد. يستلمه من المتجر أولاً، أو يلغيه المتجر أو الإدارة.');

  // And a delivery being prepared at another store.
  const other = await openStore({ name: 'مخبز السنابل' });
  const delivery = await placeOrder(buyer.token, other.store);
  await shopApp(other).put(`/store/${delivery.id}/price`, { goodsPrice: 20 }).expect(200);
  await api(buyer.token).put(`/${delivery.id}/agree`).expect(200);
  assert.deepEqual(await check(), [2, 1]);
  assert.match(await refusal(), /2 طلب من متجر قيد التحضير أو التوصيل أو بانتظار استلامه من المحل/);

  // The pickup is taken: the delivery alone blocks it, in the words it always had.
  await shopApp(shop).put(`/store/${id}/picked-up`).expect(200);
  assert.deepEqual(await check(), [1, 0]);
  assert.equal(await refusal(), 'لا يمكن حذف الحساب لأن لديه 1 طلب من متجر قيد التحضير أو التوصيل. انتظر حتى ينتهي أو يلغيه المتجر أو الإدارة.');
  assert.ok(await User.exists({ _id: buyer.user._id }));

  // A pickup still being prepared is one too (it will not be delivered).
  const cook = await preparingPickup({ shop, buyer: await customer() });
  await AccountDeletionRequest.deleteMany({});
  await AccountDeletionRequest.create({ userId: cook.buyer.user._id, role: 'customer', fullName: 'زبون', email: cook.buyer.user.email, publicId: cook.buyer.user.publicId });
  assert.deepEqual(await check(), [1, 1]);
});

test("the store's file says whether the feature itself is switched on, apart from the store's app", async () => {
  const shop = await openStore();
  const owner = await ownerBrowser();
  const file = async () => (await owner.get(`/admin/stores/${shop.store._id}`).expect(200)).body.store;

  // As it ships: off. The store's app is updated, yet no customer is offered a pickup.
  await capableStore(shop.token);
  let read = await file();
  assert.equal(read.pickupEnabled, false);
  assert.equal(read.pickupApp.ready, true);
  assert.equal(await pickupOffered(shop), false);

  await owner.put('/admin/stores/pickup', { enabled: true }).expect(200);
  read = await file();
  assert.equal(read.pickupEnabled, true);
  assert.equal(read.pickupApp.ready, true);
  assert.equal(await pickupOffered(shop), true);

  // Switched off again: the file follows at once.
  await owner.put('/admin/stores/pickup', { enabled: false }).expect(200);
  assert.equal((await file()).pickupEnabled, false);
  assert.equal(await pickupOffered(shop), false);
  // The app's own figures keep their shape (no phone's hash, no switch inside).
  assert.deepEqual(Object.keys((await file()).pickupApp).sort(), ['capableAt', 'lastOldAt', 'oldPhones', 'ownDeliveryOldPhones', 'ownDeliveryReady', 'ready']);
});

// ------------------------------------------------------------------
// A delivery is as it was
// ------------------------------------------------------------------
test('with pickups switched on, a delivery order goes its whole way as before and no pickup step touches it', async () => {
  const io = app.get('io');
  await enablePickup();
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const shop = await openStore();
  const buyer = await customer();
  await capableStore(shop.token);

  // An app from before pickups sends no field.
  const placed = await placeOrder(buyer.token, shop.store);
  assert.equal(placed.fulfillment, 'delivery');
  await shopApp(shop).put(`/store/${placed.id}/price`, { goodsPrice: 30 }).expect(200);
  await api(buyer.token).put(`/${placed.id}/agree`).expect(200);
  const agreed = await linesOf(placed.id);
  assert.deepEqual(agreed.lines.map((line) => [line.kind, line.amount]).sort(), [['commission', 3], ['insurance', 1]]);

  // "جاهز للتسليم" from the old app (no flag): the delivery order is made.
  emitted.length = 0;
  const ready = await api(shop.token, deviceHeader(1)).put(`/store/${placed.id}/ready`);
  assert.equal(ready.status, 200, ready.text);
  const order = await Order.findOne({ storeOrderId: placed.id }).lean();
  assert.equal(String(order._id), ready.body.order.orderId);
  assert.deepEqual([order.type, order.status, order.goodsPrice, order.location, order.phone], ['product', 'pending', 30, ORDER.location, ORDER.phone]);
  assert.equal(order.storeInsuranceFee ?? 1, 1);
  const saved = await StoreOrder.findById(placed.id).lean();
  assert.equal(saved.fulfillment, 'delivery');
  assert.match(saved.handoverCode, /^\d{4}$/);
  assert.deepEqual([saved.handedOverAt, saved.noShowAt, saved.pickupReminderAt, saved.pickupOldAppAlertAt], [null, null, null, null]);
  // The customer is sent to the offers, and the drivers are told.
  const told = await waitForType(buyer.user, 'store_order_ready');
  assert.equal(String(told.orderId), String(order._id));
  assert.equal(await Notification.countDocuments({ type: { $regex: '^store_pickup' } }), 0);
  for (let i = 0; i < 50 && !emitted.some(([, event]) => event === 'new_order'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(emitted.some(([room, event]) => room === 'area:Al-Bireh' && event === 'new_order'));
  assert.equal(await AccountActivity.countDocuments({ type: 'order_created', orderId: order._id }), 1);

  // Old for a day and more: the pickups' sweep does not see it.
  await ageReady(placed.id, 25 * 60);
  const before = await StoreOrder.findById(placed.id).lean();
  const kinds = await alertsDuring(async () => {
    assert.deepEqual(await runPickupSweep({ io }), { repaired: 0, reminded: 0, closed: 0 });
  });
  assert.deepEqual(kinds, []);
  assert.deepEqual(await StoreOrder.findById(placed.id).lean(), before);
  assert.deepEqual((await linesOf(placed.id)).lines, agreed.lines);
  assert.equal((await feeOf(placed.id)).state, 'pending');
  assert.equal(await Notification.countDocuments({ type: 'store_pickup_waiting' }), 0);
  // In «مع السائق», with its code, as always.
  const withDriver = await tabOf(shop, 'with_driver');
  assert.deepEqual(withDriver.orders.map((row) => [row.id, row.delivery.stage]), [[placed.id, 'waiting_driver']]);
  assert.deepEqual([withDriver.counts.withDriver, withDriver.counts.pickup], [1, 0]);
  assert.deepEqual((await tabOf(shop, 'pickup')).orders, []);
  // And the one-open-order rule words it as before.
  const second = await api(buyer.token).post('', { storeId: String(shop.store._id), ...ORDER });
  assert.equal(second.status, 409);
  assert.match(second.body.error, /بعد توصيله/);
});
