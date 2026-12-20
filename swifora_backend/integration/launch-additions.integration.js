// The additions before the public launch (the owner, 2026-12-18): favourite
// stores, a store's preparation time, its sales report, the delivery photo,
// the emergency button and «شارك رحلتي». The real app routes on a real
// MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-launch-additions';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-launch-additions';

const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const AppFeature = require('../src/models/AppFeature');
const Order = require('../src/models/Order');
const DeliveryPhoto = require('../src/models/DeliveryPhoto');
const Report = require('../src/models/Report');
const emptyBody = require('../src/middleware/emptyBody');

const PASSWORD = 'Olive!Branch2026#Launch';
const RAMALLAH = 'رام الله والبيرة';

let replSet;
let app;

// The live updates: written down, never sent.
const emitted = [];
function fakeIo() {
  const room = (name) => {
    const target = {
      except: () => target,
      emit: (event, payload) => emitted.push([name, event, payload]),
      disconnectSockets: () => {},
    };
    return target;
  };
  return { to: room, in: room, emit: (event, payload) => emitted.push(['*', event, payload]) };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_launch_additions'));
  await Promise.all([User.createIndexes(), Store.createIndexes(), StoreSection.createIndexes(),
    StoreOrder.createIndexes(), AppFeature.createIndexes(), Order.createIndexes(), DeliveryPhoto.createIndexes()]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', fakeIo());
  app.use(express.json());
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/delivery-photos', require('../src/routes/deliveryPhotos'));
  app.use('/api/safety', require('../src/routes/safety'));
  app.get('/trip/:token', require('../src/services/tripSafety').tripPage);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all([User, Store, StoreSection, StoreOrder, AppFeature, Order, DeliveryPhoto, Report]
    .map((model) => model.collection.deleteMany({})));
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.18.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role, extra = {}) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@launch.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(70000 + accountCount),
    ...extra,
  });
}

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

async function makeStore(name = 'مطعم الزيتون', { open = true } = {}) {
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مطاعم' },
    { $setOnInsert: { name: 'مطاعم' } },
    { upsert: true, returnDocument: 'after' },
  );
  const user = await account('store');
  const store = await Store.create({
    userId: user._id,
    name,
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open,
  });
  return { store, user, section };
}

async function customer() {
  const user = await account('customer');
  return { user, token: await signIn(user) };
}

const bearer = (call, token) => call.set('Authorization', `Bearer ${token}`);

// ------------------------------------------------------------------
// Favourite stores
// ------------------------------------------------------------------
test('favourites: ♡ adds a store to the front, again keeps one copy, the page says so', async () => {
  const { token } = await customer();
  const first = await makeStore('مطعم الزيتون');
  const second = await makeStore('حلويات الأقصى');

  const empty = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(empty.body.stores, []);

  const page = await bearer(request(app).get(`/api/stores/${first.store._id}`), token).expect(200);
  assert.equal(page.body.store.favorite, false);

  for (const { store } of [first, second, first]) {
    const res = await bearer(request(app).put(`/api/stores/${store._id}/favorite`), token).expect(200);
    assert.equal(res.body.favorite, true);
  }
  const list = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(list.body.stores.map((store) => store.name), ['مطعم الزيتون', 'حلويات الأقصى']);
  assert.equal(list.body.stores[0].sectionName, 'مطاعم');

  const liked = await bearer(request(app).get(`/api/stores/${first.store._id}`), token).expect(200);
  assert.equal(liked.body.store.favorite, true);
});

test('favourites: ♡ again takes it out; a gone or unknown store is never listed', async () => {
  const { token } = await customer();
  const kept = await makeStore('مطعم الزيتون');
  const frozen = await makeStore('مخبز القدس');
  for (const { store } of [kept, frozen]) {
    await bearer(request(app).put(`/api/stores/${store._id}/favorite`), token).expect(200);
  }
  // The second store's account is frozen: hidden, still saved.
  await User.updateOne({ _id: frozen.user._id }, { status: 'blocked' });
  let list = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(list.body.stores.map((store) => store.name), ['مطعم الزيتون']);

  const removed = await bearer(request(app).delete(`/api/stores/${kept.store._id}/favorite`), token).expect(200);
  assert.equal(removed.body.favorite, false);
  list = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(list.body.stores, []);

  await bearer(request(app).put(`/api/stores/${new mongoose.Types.ObjectId()}/favorite`), token).expect(404);
  await bearer(request(app).put('/api/stores/not-an-id/favorite'), token).expect(404);
});

test('favourites: the page counts the customers who keep it, like followers', async () => {
  const { store } = await makeStore();
  const a = await customer();
  const b = await customer();
  const gone = await customer();
  const page = (token) => bearer(request(app).get(`/api/stores/${store._id}`), token).expect(200);
  assert.equal((await page(a.token)).body.store.favoriteCount, 0);

  const first = await bearer(request(app).put(`/api/stores/${store._id}/favorite`), a.token).expect(200);
  assert.equal(first.body.favoriteCount, 1);
  // Again: still one.
  assert.equal((await bearer(request(app).put(`/api/stores/${store._id}/favorite`), a.token).expect(200)).body.favoriteCount, 1);
  assert.equal((await bearer(request(app).put(`/api/stores/${store._id}/favorite`), b.token).expect(200)).body.favoriteCount, 2);
  await bearer(request(app).put(`/api/stores/${store._id}/favorite`), gone.token).expect(200);
  // A deleted account is not counted.
  await User.updateOne({ _id: gone.user._id }, { deleted: true });
  const seen = (await page(b.token)).body.store;
  assert.equal(seen.favoriteCount, 2);
  assert.equal(seen.favorite, true);

  const out = await bearer(request(app).delete(`/api/stores/${store._id}/favorite`), a.token).expect(200);
  assert.equal(out.body.favorite, false);
  assert.equal(out.body.favoriteCount, 1);
  const theirs = (await page(a.token)).body.store;
  assert.equal(theirs.favorite, false);
  assert.equal(theirs.favoriteCount, 1);
});

test('favourites: only customers; another customer has their own list', async () => {
  const { store, user: owner } = await makeStore();
  const storeToken = await signIn(owner);
  await bearer(request(app).put(`/api/stores/${store._id}/favorite`), storeToken).expect(403);
  await request(app).get('/api/stores/favorites').expect(401);

  const a = await customer();
  const b = await customer();
  await bearer(request(app).put(`/api/stores/${store._id}/favorite`), a.token).expect(200);
  const other = await bearer(request(app).get('/api/stores/favorites'), b.token).expect(200);
  assert.deepEqual(other.body.stores, []);
});

// ------------------------------------------------------------------
// Preparation time
// ------------------------------------------------------------------
async function textOrder(store, storeUser, buyer, extra = {}) {
  return StoreOrder.create({
    storeId: store._id,
    storeUserId: storeUser._id,
    customerId: buyer._id,
    description: '2 شاورما وبيبسي',
    phone: '0599111222',
    location: 'البيرة، شارع القدس',
    ...extra,
  });
}

test('preparation time: the store says it with the price; once agreed the customer sees when it is ready', async () => {
  const { store, user: storeUser } = await makeStore();
  const storeToken = await signIn(storeUser);
  const buyer = await customer();
  const order = await textOrder(store, storeUser, buyer.user);

  // Not one of the choices.
  const wrong = await bearer(request(app).put(`/api/store-orders/store/${order._id}/price`), storeToken)
    .send({ goodsPrice: 30, prepMinutes: 7 });
  assert.equal(wrong.status, 400, wrong.text);
  assert.equal(wrong.body.code, 'INVALID_PREP_MINUTES');

  const priced = await bearer(request(app).put(`/api/store-orders/store/${order._id}/price`), storeToken)
    .send({ goodsPrice: 30, prepMinutes: 20 }).expect(200);
  assert.equal(priced.body.order.prepMinutes, 20);
  assert.equal(priced.body.order.readyBy, null);

  const before = Date.now();
  await bearer(request(app).put(`/api/store-orders/${order._id}/agree`), buyer.token).send({ goodsPrice: 30 }).expect(200);
  const seen = await bearer(request(app).get(`/api/store-orders/${order._id}`), buyer.token).expect(200);
  assert.equal(seen.body.order.status, 'preparing');
  const readyBy = new Date(seen.body.order.readyBy).getTime();
  assert.ok(readyBy >= before + 20 * 60000 && readyBy <= Date.now() + 20 * 60000, seen.body.order.readyBy);

  // Without one, as older apps send: nothing is said.
  const plain = await textOrder(store, storeUser, buyer.user);
  const older = await bearer(request(app).put(`/api/store-orders/store/${plain._id}/price`), storeToken)
    .send({ goodsPrice: 12 }).expect(200);
  assert.equal(older.body.order.prepMinutes, null);
});

test('preparation time: the store\'s page says how long it usually takes, from 3 orders on', async () => {
  const { store, user: storeUser } = await makeStore();
  const buyer = await customer();
  const page = () => bearer(request(app).get(`/api/stores/${store._id}`), buyer.token).expect(200);
  assert.equal((await page()).body.store.prepTypical, null);

  const now = Date.now();
  for (const minutes of [12, 18, 22, 25, 40]) {
    const agreedAt = new Date(now - (minutes + 60) * 60000);
    await textOrder(store, storeUser, buyer.user, {
      status: 'ready',
      goodsPrice: 20,
      agreedAt,
      readyAt: new Date(agreedAt.getTime() + minutes * 60000),
    });
  }
  // Too old to count.
  const old = new Date(now - 90 * 24 * 3600 * 1000);
  await textOrder(store, storeUser, buyer.user, { status: 'ready', agreedAt: old, readyAt: new Date(old.getTime() + 120 * 60000) });

  assert.deepEqual((await page()).body.store.prepTypical, { from: 20, to: 25 });
});

// ------------------------------------------------------------------
// «مبيعاتي»
// ------------------------------------------------------------------
test('sales report: today, this month, last month; what did not go through; top items', async () => {
  const { reportPeriod, lastMonthPeriod } = require('../src/services/commissionReport');
  const { store, user: storeUser } = await makeStore();
  const storeToken = await signIn(storeUser);
  const buyer = await customer();
  const today = reportPeriod('today');
  const month = reportPeriod('month');
  const last = lastMonthPeriod();
  const inToday = new Date(today.from.getTime() + 60000);
  const inLastMonth = new Date(last.from.getTime() + 3600000);

  const line = (name, quantity, unitPrice) => ({
    itemId: new mongoose.Types.ObjectId(), name, unitPrice, quantity, lineTotal: unitPrice * quantity,
  });
  const shawarma = new mongoose.Types.ObjectId();
  // Today: two sold (one from the list), one refused, one brought back.
  await textOrder(store, storeUser, buyer.user, {
    kind: 'cart', status: 'ready', goodsPrice: 30, agreedAt: inToday, createdAt: inToday,
    items: [{ ...line('شاورما', 3, 10), itemId: shawarma }],
  });
  await textOrder(store, storeUser, buyer.user, { status: 'preparing', goodsPrice: 12.5, agreedAt: inToday, createdAt: inToday });
  await textOrder(store, storeUser, buyer.user, { status: 'refused', createdAt: inToday });
  await textOrder(store, storeUser, buyer.user, {
    status: 'ready', goodsPrice: 40, agreedAt: inToday, createdAt: inToday, returnedAt: inToday,
  });
  // Last month: one sold, with the same item.
  await textOrder(store, storeUser, buyer.user, {
    kind: 'cart', status: 'ready', goodsPrice: 20, agreedAt: inLastMonth, createdAt: inLastMonth,
    items: [{ ...line('شاورما', 2, 10), itemId: shawarma }],
  });
  // Another store's: never counted.
  const other = await makeStore('مخبز القدس');
  await textOrder(other.store, other.user, buyer.user, { status: 'ready', goodsPrice: 99, agreedAt: inToday, createdAt: inToday });

  const res = await bearer(request(app).get('/api/store-orders/store/sales'), storeToken).expect(200);
  assert.equal(res.body.today.orders, 2);
  assert.equal(res.body.today.sales, 42.5);
  assert.equal(res.body.today.notCompleted, 2);
  assert.deepEqual(res.body.today.topItems.map((item) => [item.name, item.quantity]), [['شاورما', 3]]);
  assert.equal(new Date(res.body.today.from).getTime(), today.from.getTime());
  // The month holds today (they are the same days at least).
  assert.ok(res.body.month.orders >= 2);
  assert.equal(new Date(res.body.month.from).getTime(), month.from.getTime());
  assert.equal(res.body.lastMonth.orders, 1);
  assert.equal(res.body.lastMonth.sales, 20);
  assert.equal(res.body.lastMonth.notCompleted, 0);
  assert.equal(new Date(res.body.lastMonth.to).getTime(), month.from.getTime());

  // A customer cannot read it.
  await bearer(request(app).get('/api/store-orders/store/sales'), buyer.token).expect(403);
});

// ------------------------------------------------------------------
// «صوّر التسليم»
// ------------------------------------------------------------------
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]), Buffer.alloc(200, 7)]);

async function deliveringOrder(extra = {}) {
  const buyer = await customer();
  const driverUser = await account('provider');
  const driverToken = await signIn(driverUser);
  const order = await Order.create({
    customerId: buyer.user._id,
    providerId: driverUser._id,
    type: 'goods',
    description: 'كرتونة',
    phone: '0599111222',
    status: 'fulfilling',
    ...extra,
  });
  return { order, buyer, driverUser, driverToken };
}

const sendPhoto = (token, orderId, buffer = JPEG, name = 'p.jpg') =>
  bearer(request(app).post(`/api/delivery-photos/${orderId}`), token).attach('photo', buffer, name);

test('delivery photo: the driver adds it while delivering; the customer sees it, others do not', async () => {
  const { order, buyer, driverToken } = await deliveringOrder();
  const sent = await sendPhoto(driverToken, order._id);
  assert.equal(sent.status, 201, sent.text);
  const saved = await Order.findById(order._id).lean();
  assert.ok(saved.deliveryPhotoAt);

  const seen = await bearer(request(app).get(`/api/delivery-photos/${order._id}`), buyer.token).expect(200);
  assert.equal(seen.headers['content-type'], 'image/jpeg');
  assert.equal(seen.headers['cache-control'], 'private, max-age=86400');
  assert.equal(Buffer.compare(seen.body, JPEG), 0);

  const stranger = await customer();
  await bearer(request(app).get(`/api/delivery-photos/${order._id}`), stranger.token).expect(404);

  // Kept 30 days.
  const photo = await DeliveryPhoto.findOne({ orderId: order._id }).lean();
  const days = (new Date(photo.expiresAt) - new Date(photo.createdAt)) / (24 * 3600 * 1000);
  assert.equal(Math.round(days), 30);

  // A second one replaces it.
  await sendPhoto(driverToken, order._id).expect(201);
  assert.equal(await DeliveryPhoto.countDocuments({ orderId: order._id }), 1);
});

test('delivery photo: not a picture, another driver, or long after: refused', async () => {
  const { order, driverToken } = await deliveringOrder();
  const notImage = await sendPhoto(driverToken, order._id, Buffer.from('<html>hello</html>'), 'p.jpg');
  assert.equal(notImage.status, 400);
  assert.equal(notImage.body.code, 'INVALID_DELIVERY_PHOTO');

  const other = await account('provider');
  await sendPhoto(await signIn(other), order._id).expect(404);

  const late = await deliveringOrder({ status: 'completed', completedAt: new Date(Date.now() - 2 * 3600 * 1000) });
  const closed = await sendPhoto(late.driverToken, late.order._id);
  assert.equal(closed.status, 409);
  assert.equal(closed.body.code, 'DELIVERY_PHOTO_CLOSED');

  const justDone = await deliveringOrder({ status: 'completed', completedAt: new Date(Date.now() - 10 * 60000) });
  await sendPhoto(justDone.driverToken, justDone.order._id).expect(201);

  // A customer cannot send one.
  await sendPhoto(justDone.buyer.token, justDone.order._id).expect(403);
});

// ------------------------------------------------------------------
// «طوارئ» and «شارك رحلتي»
// ------------------------------------------------------------------
test('emergency: the customer presses it; the team gets a «طوارئ» report with the order and the place', async () => {
  const { order, buyer, driverUser } = await deliveringOrder();
  await User.updateOne({ _id: driverUser._id }, { publicId: '55501' });
  const res = await bearer(request(app).post('/api/safety/sos'), buyer.token)
    .send({ orderId: String(order._id), lat: 31.9038, lng: 35.2034 });
  assert.equal(res.status, 201, res.text);

  const report = await Report.findOne({ reportId: res.body.reportId }).lean();
  assert.equal(report.category, 'طوارئ');
  assert.equal(report.reportType, 'driver');
  assert.equal(String(report.reportedUserId), String(driverUser._id));
  assert.match(report.content, new RegExp(String(order._id)));
  assert.match(report.content, /maps\.google\.com\/\?q=31\.903800,35\.203400/);
  assert.match(report.content, /الزبون/);

  // Pressed again at once: the same alert, not a second one.
  const again = await bearer(request(app).post('/api/safety/sos'), buyer.token).send({ orderId: String(order._id) });
  assert.equal(again.status, 200);
  assert.equal(await Report.countDocuments({ category: 'طوارئ' }), 1);
});

test('emergency: the driver too (about the customer); no place known says so; not on another\'s order', async () => {
  const { order, driverToken, buyer } = await deliveringOrder();
  const res = await bearer(request(app).post('/api/safety/sos'), driverToken).send({ orderId: String(order._id) });
  assert.equal(res.status, 201, res.text);
  const report = await Report.findOne({ reportId: res.body.reportId }).lean();
  assert.equal(report.reportType, 'user');
  assert.equal(String(report.reportedUserId), String(buyer.user._id));
  assert.match(report.content, /المكان: غير معروف/);

  const stranger = await customer();
  const refused = await bearer(request(app).post('/api/safety/sos'), stranger.token).send({ orderId: String(order._id) });
  assert.equal(refused.status, 404);
  assert.equal(refused.body.code, 'TRIP_NOT_ACTIVE');

  const done = await deliveringOrder({ status: 'completed', completedAt: new Date() });
  await bearer(request(app).post('/api/safety/sos'), done.buyer.token).send({ orderId: String(done.order._id) }).expect(404);
});

test('share my trip: one link; the page shows the driver, the plate and the place until the trip ends', async () => {
  const { order, buyer, driverUser, driverToken } = await deliveringOrder();
  await User.updateOne({ _id: driverUser._id }, {
    fullName: 'خالد يوسف',
    vehiclePlate: '1-2345-96',
    lastLatitude: 31.9,
    lastLongitude: 35.2,
    lastLocationUpdate: new Date(),
  });
  const shared = await bearer(request(app).post('/api/safety/share'), buyer.token).send({ orderId: String(order._id) }).expect(200);
  const url = new URL(shared.body.url);
  assert.match(url.pathname, /^\/trip\/[A-Za-z0-9_-]{24}$/);
  // The same link for the driver, and again.
  const fromDriver = await bearer(request(app).post('/api/safety/share'), driverToken).send({ orderId: String(order._id) }).expect(200);
  assert.equal(new URL(fromDriver.body.url).pathname, url.pathname);
  // The order never carries the secret.
  assert.equal((await Order.findById(order._id).lean()).shareToken, undefined);

  const page = await request(app).get(url.pathname).expect(200);
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.match(page.text, /خالد/);
  assert.doesNotMatch(page.text, /يوسف/);
  assert.match(page.text, /1-2345-96/);
  assert.match(page.text, /maps\.google\.com\/\?q=31\.900000,35\.200000/);
  assert.match(page.text, /http-equiv="refresh"/);

  await Order.updateOne({ _id: order._id }, { status: 'completed', completedAt: new Date() });
  const ended = await request(app).get(url.pathname).expect(200);
  assert.match(ended.text, /انتهت الرحلة/);
  assert.doesNotMatch(ended.text, /maps\.google/);

  await request(app).get('/trip/not-a-real-link-at-all-xyz').expect(404);
  await request(app).get('/trip/<script>').expect(404);
});

test('dashboard: «طوارئ» is first in «يحتاج إلى متابعة», not again under the reports; the order shows its safety', async () => {
  const { attentionSummary } = require('../src/services/adminAttention');
  const { safetyOfOrder } = require('../src/services/tripSafety');
  const { order, buyer, driverUser } = await deliveringOrder();
  await User.updateOne({ _id: driverUser._id }, { publicId: '55509' });
  await Report.create({
    reportId: 'RPT-plain', reportType: 'driver', reporter: 'x', reportedPublicId: '55509',
    category: 'الابلاغ عن سائق', content: 'تأخر',
  });
  const sos = await bearer(request(app).post('/api/safety/sos'), buyer.token)
    .send({ orderId: String(order._id), lat: 31.9, lng: 35.2 }).expect(201);
  await bearer(request(app).post('/api/safety/share'), buyer.token).send({ orderId: String(order._id) }).expect(200);

  const summary = await attentionSummary({ isOwner: true });
  assert.equal(summary.groups[0].key, 'sos');
  assert.equal(summary.groups[0].count, 1);
  const item = summary.groups[0].items[0];
  assert.equal(item.id, sos.body.reportId);
  assert.equal(item.reportType, 'driver');
  assert.equal(item.orderId, String(order._id));
  assert.equal(item.title, 'الزبون ضغط «طوارئ»');
  const driverReports = summary.groups.find((group) => group.key === 'driver-reports');
  assert.equal(driverReports.count, 1);
  assert.deepEqual(driverReports.items.map((r) => r.id), ['RPT-plain']);

  const safety = await safetyOfOrder(await Order.findById(order._id).lean());
  assert.equal(safety.shared, true);
  assert.equal(safety.sos.length, 1);
  assert.equal(safety.sos[0].by, 'customer');
  assert.equal(safety.sos[0].reportId, sos.body.reportId);

  const quiet = await deliveringOrder();
  assert.deepEqual(await safetyOfOrder(await Order.findById(quiet.order._id).lean()), { shared: false, sos: [] });
});
