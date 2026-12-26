// The free month (the owner, 2026-12-19; services/freeMonth.js): every
// driver and store accepted from now on has 30 days without commission or
// subscription from its acceptance, then the system counts by itself; it is
// told 3 days before and on the day; the lists show when it started and
// its days since, and the owner may extend it. Real HTTP, real routes,
// in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-free-month';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-free-month';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-free-month';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const Notification = require('../src/models/Notification');
const CommissionSetting = require('../src/models/CommissionSetting');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const PendingProvider = require('../src/models/PendingProvider');
const PendingStore = require('../src/models/PendingStore');
const freeMonth = require('../src/services/freeMonth');
const { bookStoreCommission, chargeStoreSubscription } = require('../src/services/storeBilling');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const DAY = 24 * 60 * 60 * 1000;

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.102.${ip % 250}`; };
const adminId = new mongoose.Types.ObjectId().toString();

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_free_month'));
  await Promise.all([User, Order, Offer, Store, StoreBillingEntry, DriverSubscriptionCharge, PendingProvider, PendingStore]
    .map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/offers', require('../src/routes/offers'));
  const admin = express.Router();
  admin.use((req, res, next) => {
    req.session = { admin: { id: adminId, role: 'admin' } };
    req.adminUser = { id: String(adminId), isOwner: true, permissions: [] };
    next();
  });
  admin.use('/drivers', require('../src/routes/adminDrivers'));
  admin.use('/stores', require('../src/routes/adminStores'));
  app.use('/admin', admin);
});

afterEach(async () => {
  await Promise.all([
    User, Order, Offer, Store, StoreSection, StoreBillingEntry, Notification, CommissionSetting,
    DriverSubscriptionCharge, PendingProvider, PendingStore,
  ].map((model) => model.deleteMany({})));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role, extra = {}) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(82000 + n),
    phoneNumbers: [{ number: `05997000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

async function acceptedOrder(customer, driver, price = 20) {
  const order = await Order.create({
    customerId: customer.id, type: 'product', description: 'Bread', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'pending',
    sentToDriversAt: new Date(),
  });
  const offered = await driver.as(request(app).post('/api/offers'))
    .send({ orderId: order._id.toString(), price, estimatedTime: 15 });
  assert.equal(offered.status, 201, JSON.stringify(offered.body));
  const offer = await Offer.findOne({ orderId: order._id, providerId: driver.id }).lean();
  await customer.as(request(app).post(`/api/offers/${offer._id}/accept`)).expect(200);
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: null } });
  return Order.findById(order._id).lean();
}

const fresh = (id) => User.findById(id).lean();
const near = (date, expected, label) => assert.ok(
  Math.abs(new Date(date).getTime() - expected) < 60 * 1000,
  `${label}: ${new Date(date).toISOString()}`,
);

async function storeOf(extra = {}) {
  const section = await StoreSection.create({ name: `قسم ${n += 1}` });
  const owner = await account('store');
  return Store.create({
    userId: owner.id,
    name: `متجر ${n}`,
    sectionId: section._id,
    phone: '0599123456',
    governorate: GOVERNORATE,
    area: AREA,
    location: { lat: 31.9038, lng: 35.2034 },
    billing: { plan: 'commission', commissionType: 'percent', commissionValue: 10, enabled: true },
    ...extra,
  });
}

test('an approved driver starts a free month: no commission per order, no subscription month', async () => {
  // Per order, approved from a sign-up.
  await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق جديد', email: 'new.driver@example.test', password: PASSWORD, role: 'provider',
    phone: '0599700091', area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'], privacyPolicy: true,
  }).expect(201);
  const pending = await PendingProvider.findOne({ email: 'new.driver@example.test' }).lean();
  await request(app).post(`/admin/drivers/pending/${pending._id}/approve`).expect(200);
  const approved = await User.findOne({ email: 'new.driver@example.test' }).lean();
  near(approved.freeUntil, Date.now() + 30 * DAY, 'free for 30 days from the approval');

  // Its orders book nothing, marked as free.
  const customer = await account('customer');
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: 'new.driver@example.test', password: PASSWORD, role: 'provider' }).expect(200);
  // Its email confirmed, so it may make offers.
  await User.updateOne({ _id: approved._id }, { $set: { isAvailable: true, serviceTypes: ['product'], verified: true, emailVerificationRequired: false } });
  const driver = { id: approved._id, as: (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from()) };
  const order = await acceptedOrder(customer, driver, 20);
  assert.equal(order.platformCommission, 0);
  assert.equal(order.commissionFree, true);
  assert.equal(order.providerEarning, 20);

  // The day after it ends, the same driver pays per order again.
  await User.updateOne({ _id: approved._id }, { $set: { freeUntil: new Date(Date.now() - 1000) } });
  const later = await acceptedOrder(customer, driver, 20);
  assert.equal(later.platformCommission, 1.16);
  assert.equal(later.commissionFree, false);

  // A driver from before (no free month) pays from the first order.
  const old = await account('provider');
  assert.equal((await acceptedOrder(customer, old, 20)).platformCommission, 1.16);
});

test('a subscription driver approved now owes nothing in the free month', async () => {
  await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق اشتراك', email: 'sub.driver@example.test', password: PASSWORD, role: 'provider',
    phone: '0599700092', area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'],
    commissionPlan: 'subscription', privacyPolicy: true,
  }).expect(201);
  const pending = await PendingProvider.findOne({ email: 'sub.driver@example.test' }).lean();
  await request(app).post(`/admin/drivers/pending/${pending._id}/approve`).expect(200);
  const driver = await User.findOne({ email: 'sub.driver@example.test' }).lean();
  assert.equal(driver.commissionPlan, 'subscription');
  assert.equal(driver.commissionBilling.enabled, true);
  assert.equal(driver.commissionAdjustment || 0, 0);
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver._id }), 0);
});

test('a driver added by hand starts a free month too', async () => {
  const added = await request(app).post('/admin/drivers').send({
    driverName: 'سائق باليد', driverEmail: 'hand.driver@example.test', driverPhone: '0599700093',
    driverGovernorate: GOVERNORATE, driverArea: AREA, driverPassword: PASSWORD, driverPasswordConfirm: PASSWORD,
  }).expect(200);
  assert.equal(added.body.success, true, JSON.stringify(added.body));
  near((await User.findOne({ email: 'hand.driver@example.test' }).lean()).freeUntil, Date.now() + 30 * DAY, 'added by hand');
});

test('the drivers list shows when it started and its free days, and filters those still free', async () => {
  const started = new Date(Date.now() - 7 * DAY);
  const free = await account('provider', { createdAt: started, freeUntil: new Date(started.getTime() + 30 * DAY) });
  await account('provider', { createdAt: new Date(Date.now() - 60 * DAY), freeUntil: new Date(Date.now() - 30 * DAY) });
  await account('provider', { createdAt: new Date(Date.now() - 90 * DAY) });

  const all = await request(app).get('/admin/drivers').expect(200);
  assert.equal(all.body.drivers.length, 3);
  const row = all.body.drivers.find((driver) => driver._id === String(free.id));
  assert.equal(row.freeMonth.days, 7);
  assert.equal(row.freeMonth.free, 'on');
  assert.equal(row.freeMonth.freeDaysLeft, 23);
  assert.deepEqual(all.body.drivers.map((driver) => driver.freeMonth.free).sort(), ['ended', 'none', 'on']);

  const onlyFree = await request(app).get('/admin/drivers?free=on').expect(200);
  assert.deepEqual(onlyFree.body.drivers.map((driver) => driver._id), [String(free.id)]);
});

test('the owner extends a driver\'s free month; the driver is told; bad days are refused', async () => {
  const end = new Date(Date.now() + 5 * DAY);
  const running = await account('provider', { freeUntil: end, freeSoonNoticeAt: new Date() });
  const extended = await request(app).put(`/admin/drivers/${running.id}/free-month`).send({ days: 10 }).expect(200);
  assert.equal(extended.body.success, true);
  near(extended.body.freeMonth.freeUntil, end.getTime() + 10 * DAY, 'from the end it had');
  const saved = await fresh(running.id);
  near(saved.freeUntil, end.getTime() + 10 * DAY, 'saved');
  assert.equal(saved.freeSoonNoticeAt, null, 'told again before the new end');
  const told = await Notification.findOne({ userId: running.id }).lean();
  assert.match(told.title, /تمدّد شهرك المجاني/);

  // Over, or never had one: from today.
  const old = await account('provider');
  await request(app).put(`/admin/drivers/${old.id}/free-month`).send({ days: 30 }).expect(200);
  near((await fresh(old.id)).freeUntil, Date.now() + 30 * DAY, 'from today');

  for (const days of [0, 400, 'abc', 2.5]) {
    const refused = await request(app).put(`/admin/drivers/${old.id}/free-month`).send({ days });
    assert.equal(refused.status, 400, String(days));
  }
  await request(app).put(`/admin/drivers/${new mongoose.Types.ObjectId()}/free-month`).send({ days: 5 }).expect(404);
  // A customer is not a driver.
  const customer = await account('customer');
  await request(app).put(`/admin/drivers/${customer.id}/free-month`).send({ days: 5 }).expect(404);
});

test('a store in its free month books no commission and no subscription; the list and the extension', async () => {
  const freeStore = await storeOf({ freeUntil: new Date(Date.now() + 10 * DAY) });
  const paying = await storeOf();
  const storeOrder = (store) => ({ _id: new mongoose.Types.ObjectId(), storeId: store._id, goodsPrice: 100, agreedAt: new Date() });

  assert.equal(await bookStoreCommission(storeOrder(freeStore)), null);
  assert.equal(await StoreBillingEntry.countDocuments({ storeId: freeStore._id }), 0);
  const booked = await bookStoreCommission(storeOrder(paying));
  assert.equal(booked.amount, 11.6, '10% with 16% VAT');

  // A subscription month: only the days after the free month (20 of 30).
  const start = new Date(Date.now() - 1000);
  const subStore = await storeOf({
    freeUntil: new Date(start.getTime() + 10 * DAY),
    billing: { plan: 'subscription', subscriptionAmount: 150, enabled: true, cycleDays: 30, cycleStartedAt: start, cycleEndsAt: new Date(start.getTime() + 30 * DAY) },
  });
  const charged = await chargeStoreSubscription(subStore._id);
  assert.ok(Math.abs(charged - 100) < 0.01, String(charged));

  const list = await request(app).get('/admin/stores').expect(200);
  const row = list.body.stores.find((store) => store.id === String(freeStore._id));
  assert.equal(row.freeMonth.free, 'on');
  assert.equal(row.freeMonth.freeDaysLeft, 10);
  const onlyFree = await request(app).get('/admin/stores?free=on').expect(200);
  assert.deepEqual(onlyFree.body.stores.map((store) => store.id).sort(), [String(freeStore._id), String(subStore._id)].sort());

  await request(app).put(`/admin/stores/${paying._id}/free-month`).send({ days: 15 }).expect(200);
  near((await Store.findById(paying._id).lean()).freeUntil, Date.now() + 15 * DAY, 'store from today');
  assert.ok(await Notification.exists({ userId: paying.userId, type: 'account_status' }));
  await request(app).put(`/admin/stores/${paying._id}/free-month`).send({ days: 0 }).expect(400);
});

test('the free month ending: told 3 days before and on the day, once each', async () => {
  const soon = await account('provider', { freeUntil: new Date(Date.now() + 2 * DAY) });
  const ended = await account('provider', { freeUntil: new Date(Date.now() - 60 * 1000) });
  const far = await account('provider', { freeUntil: new Date(Date.now() + 20 * DAY) });
  const old = await account('provider');
  const store = await storeOf({ freeUntil: new Date(Date.now() + DAY) });

  assert.equal(await freeMonth.runFreeMonthNotices(), 3);
  assert.equal(await freeMonth.runFreeMonthNotices(), 0, 'once each');
  assert.match((await Notification.findOne({ userId: soon.id }).lean()).title, /قرّب يخلص/);
  assert.match((await Notification.findOne({ userId: ended.id }).lean()).title, /خلص شهرك المجاني/);
  assert.equal(await Notification.countDocuments({ userId: far.id }), 0);
  assert.equal(await Notification.countDocuments({ userId: old.id }), 0);
  assert.match((await Notification.findOne({ userId: store.userId }).lean()).body, /خطة متجرك/);

  // The month runs out: told it ended, once.
  await User.updateOne({ _id: soon.id }, { $set: { freeUntil: new Date(Date.now() - 1000) } });
  assert.equal(await freeMonth.runFreeMonthNotices(), 1);
  assert.equal(await Notification.countDocuments({ userId: soon.id }), 2);
});

test('the owner extends every driver at once, and every store at once; each is told', async () => {
  const end = new Date(Date.now() + 5 * DAY);
  const running = await account('provider', { freeUntil: end });
  const old = await account('provider');
  const gone = await account('provider');
  await User.updateOne({ _id: gone.id }, { $set: { deleted: true } });
  const customer = await account('customer');

  for (const days of [0, 400, 'abc']) {
    await request(app).put('/admin/drivers/free-month').send({ days }).expect(400);
  }
  const drivers = await request(app).put('/admin/drivers/free-month').send({ days: 15 }).expect(200);
  assert.equal(drivers.body.success, true);
  assert.equal(drivers.body.count, 2, 'only the drivers still here');
  near((await fresh(running.id)).freeUntil, end.getTime() + 15 * DAY, 'running: from its own end');
  near((await fresh(old.id)).freeUntil, Date.now() + 15 * DAY, 'old: from today');
  assert.equal((await fresh(gone.id)).freeUntil ?? null, null, 'a deleted driver is left alone');
  assert.equal((await fresh(customer.id)).freeUntil ?? null, null, 'a customer is not a driver');
  for (const driver of [running, old]) {
    const told = await Notification.findOne({ userId: driver.id }).lean();
    assert.match(told.title, /تمدّد شهرك المجاني/);
  }

  const freeStore = await storeOf({ freeUntil: end });
  const oldStore = await storeOf();
  const stores = await request(app).put('/admin/stores/free-month').send({ days: 30 }).expect(200);
  assert.equal(stores.body.count, 2);
  near((await Store.findById(freeStore._id).lean()).freeUntil, end.getTime() + 30 * DAY, 'store: from its own end');
  near((await Store.findById(oldStore._id).lean()).freeUntil, Date.now() + 30 * DAY, 'old store: from today');
  const storeTold = await Notification.findOne({ userId: oldStore.userId }).lean();
  assert.match(storeTold.title, /تمدّد شهرك المجاني/);
  await request(app).put('/admin/stores/free-month').send({ days: 'x' }).expect(400);
});

test('a mistaken extension is undone: shortened, or the free month ended today; each is told', async () => {
  const end = new Date(Date.now() + 40 * DAY);
  const driver = await account('provider', { freeUntil: end });
  const cut = await request(app).put(`/admin/drivers/${driver.id}/free-month`).send({ mode: 'shorten', days: 30 }).expect(200);
  assert.equal(cut.body.told, 'changed');
  near((await fresh(driver.id)).freeUntil, end.getTime() - 30 * DAY, 'shortened');
  assert.match((await Notification.findOne({ userId: driver.id }).lean()).title, /تعدّل شهرك المجاني/);

  const ended = await request(app).put(`/admin/drivers/${driver.id}/free-month`).send({ mode: 'end' }).expect(200);
  assert.equal(ended.body.told, 'ended');
  const saved = await fresh(driver.id);
  near(saved.freeUntil, Date.now(), 'ended now');
  assert.equal(freeMonth.isFreeAt(saved, new Date()), false);
  assert.ok(saved.freeEndedNoticeAt, 'the sweep does not tell it again');
  assert.equal(await Notification.countDocuments({ userId: driver.id, title: /خلص شهرك المجاني/ }), 1);
  assert.equal(await freeMonth.runFreeMonthNotices({}), 0);

  // Nothing left to cut.
  const again = await request(app).put(`/admin/drivers/${driver.id}/free-month`).send({ mode: 'end' });
  assert.equal(again.status, 400);
  await request(app).put(`/admin/drivers/${driver.id}/free-month`).send({ mode: 'shorten' }).expect(400);

  const store = await storeOf({ freeUntil: new Date(Date.now() + 10 * DAY) });
  const storeEnded = await request(app).put(`/admin/stores/${store._id}/free-month`).send({ mode: 'shorten', days: 12 }).expect(200);
  assert.equal(storeEnded.body.told, 'ended', 'cut past today: ends today');
  assert.equal(freeMonth.isFreeAt(await Store.findById(store._id).lean(), new Date()), false);
  assert.match((await Notification.findOne({ userId: store.userId }).lean()).body, /خطة متجرك/);
});

test('the owner chooses that nobody is told: changed all the same, and the reminders before the end stay', async () => {
  const driver = await account('provider', { freeUntil: new Date(Date.now() + 40 * DAY) });
  const store = await storeOf({ freeUntil: new Date(Date.now() + 40 * DAY) });
  const accounts = [[`/admin/drivers/${driver.id}/free-month`, driver.id, () => fresh(driver.id)], [`/admin/stores/${store._id}/free-month`, store.userId, () => Store.findById(store._id).lean()]];
  for (const [url, userId, read] of accounts) {
    /* eslint-disable no-await-in-loop */
    const change = async (body) => (await request(app).put(url).send(body).expect(200)).body;
    const told = () => Notification.countDocuments({ userId });
    assert.equal((await change({ mode: 'extend', days: 10, tell: false })).notified, false);
    near((await read()).freeUntil, Date.now() + 50 * DAY, 'extended');
    await change({ mode: 'shorten', days: 48, tell: false });
    near((await read()).freeUntil, Date.now() + 2 * DAY, 'shortened');
    assert.equal(await told(), 0);
    // Two days are left: the reminder of every account, not of the change.
    await freeMonth.runFreeMonthNotices();
    assert.deepEqual((await Notification.find({ userId }).lean()).map((one) => one.title), ['شهرك المجاني قرّب يخلص']);
    assert.equal((await change({ mode: 'end', tell: false })).told, 'ended');
    assert.equal(freeMonth.isFreeAt(await read(), new Date()), false);
    await freeMonth.runFreeMonthNotices();
    assert.equal(await told(), 1, 'ended without a word, by the sweep too');
    // Said, or an open page from before the choice: told.
    assert.equal((await change({ mode: 'extend', days: 5, tell: true })).notified, true);
    assert.equal((await change({ mode: 'extend', days: 5 })).notified, true);
    assert.equal(await told(), 3);
    /* eslint-enable no-await-in-loop */
  }
  await Notification.deleteMany({});
  for (const [list, count] of [['drivers', 1], ['stores', 1]]) {
    // eslint-disable-next-line no-await-in-loop
    const all = await request(app).put(`/admin/${list}/free-month`).send({ days: 5, tell: false }).expect(200);
    assert.deepEqual([all.body.count, all.body.notified], [count, false]);
  }
  near((await fresh(driver.id)).freeUntil, Date.now() + 15 * DAY, 'everybody extended');
  assert.equal(await Notification.countDocuments({}), 0);
});

test('the free month is ended for all at once: only those in one, and the commission counts from then', async () => {
  const until = new Date(Date.now() + 20 * DAY);
  const over = new Date(Date.now() - 20 * DAY);
  const running = [await account('provider', { freeUntil: until }), await account('provider', { freeUntil: until })];
  const [ended, never, gone] = [await account('provider', { freeUntil: over }), await account('provider'), await account('provider', { freeUntil: until })];
  await User.updateOne({ _id: gone.id }, { $set: { deleted: true } });
  const customer = await account('customer');
  assert.equal((await acceptedOrder(customer, running[0], 20)).platformCommission, 0);
  const free = await storeOf({ freeUntil: until });
  const plain = await storeOf();
  // The subscription of a store in its free month: its month starts where the free days end.
  const start = new Date(Date.now() - 1000);
  const monthly = await storeOf({ freeUntil: until, billing: { plan: 'subscription', subscriptionAmount: 150, enabled: true, cycleDays: 30, cycleStartedAt: start, cycleEndsAt: new Date(start.getTime() + 30 * DAY) } });

  await request(app).put('/admin/drivers/free-month').send({ mode: 'drop', days: 3 }).expect(400);
  assert.equal(await User.countDocuments({ freeUntil: { $gt: new Date() } }), 3);

  const drivers = (await request(app).put('/admin/drivers/free-month').send({ mode: 'end' }).expect(200)).body;
  assert.deepEqual([drivers.count, drivers.mode, drivers.notified], [2, 'end', true]);
  for (const one of running) {
    /* eslint-disable no-await-in-loop */
    near((await fresh(one.id)).freeUntil, Date.now(), 'ended now');
    assert.deepEqual((await Notification.find({ userId: one.id, type: 'account_status' }).lean()).map((note) => note.title), ['خلص شهرك المجاني']);
    /* eslint-enable no-await-in-loop */
  }
  near((await fresh(ended.id)).freeUntil, over.getTime(), 'over long ago: as it was');
  assert.equal((await fresh(never.id)).freeUntil ?? null, null);
  near((await fresh(gone.id)).freeUntil, until.getTime(), 'a deleted driver is left alone');
  assert.equal((await acceptedOrder(customer, running[0], 20)).platformCommission, 1.16);
  assert.ok(await Store.exists({ _id: free._id, freeUntil: { $gt: new Date() } }), 'the stores are another button');

  const stores = (await request(app).put('/admin/stores/free-month').send({ mode: 'end', tell: false }).expect(200)).body;
  assert.deepEqual([stores.count, stores.notified], [2, false]);
  const order = (store) => ({ _id: new mongoose.Types.ObjectId(), storeId: store._id, goodsPrice: 100, agreedAt: new Date() });
  assert.equal((await bookStoreCommission(order(await Store.findById(free._id).lean()))).amount, 11.6);
  assert.equal((await Store.findById(plain._id).lean()).freeUntil ?? null, null);
  // The same as one ended by itself.
  const alone = await storeOf({ freeUntil: until, billing: monthly.billing.toObject ? monthly.billing.toObject() : monthly.billing });
  await request(app).put(`/admin/stores/${alone._id}/free-month`).send({ mode: 'end', tell: false }).expect(200);
  const [a, b] = [await Store.findById(monthly._id).lean(), await Store.findById(alone._id).lean()];
  near(a.billing.cycleStartedAt, new Date(b.billing.cycleStartedAt).getTime(), 'its month starts');
  near(a.billing.cycleEndsAt, new Date(b.billing.cycleEndsAt).getTime(), 'and ends');
  await freeMonth.runFreeMonthNotices();
  assert.equal(await Notification.countDocuments({ userId: { $in: [free.userId, monthly.userId] } }), 0, 'without a word');
  // Again: nobody is left in one.
  assert.equal((await request(app).put('/admin/drivers/free-month').send({ mode: 'end' }).expect(200)).body.count, 0);
});

test('days are taken from all at once: from the end of each, and those with no more of them end today', async () => {
  const inDays = (days) => new Date(Date.now() + days * DAY);
  const [long, short, exact] = [await account('provider', { freeUntil: inDays(20) }), await account('provider', { freeUntil: inDays(4) }), await account('provider', { freeUntil: inDays(7) })];
  const [never, over] = [await account('provider'), await account('provider', { freeUntil: inDays(-3) })];
  for (const days of [0, 400, 'x', undefined]) await request(app).put('/admin/drivers/free-month').send({ mode: 'shorten', days }).expect(400); // eslint-disable-line no-await-in-loop
  near((await fresh(long.id)).freeUntil, inDays(20).getTime(), 'nothing yet');

  const cut = (await request(app).put('/admin/drivers/free-month').send({ mode: 'shorten', days: 7 }).expect(200)).body;
  assert.deepEqual([cut.count, cut.ended, cut.failed, cut.mode, cut.days, cut.notified], [3, 2, 0, 'shorten', 7, true]);
  near((await fresh(long.id)).freeUntil, inDays(13).getTime(), 'seven less');
  near((await fresh(short.id)).freeUntil, Date.now(), 'ended today, not before');
  near((await fresh(exact.id)).freeUntil, Date.now(), 'ended today');
  near((await fresh(over.id)).freeUntil, inDays(-3).getTime(), 'over: as it was');
  assert.equal((await fresh(never.id)).freeUntil ?? null, null);
  const titles = async (one) => (await Notification.find({ userId: one.id }).lean()).map((note) => note.title);
  assert.deepEqual([await titles(long), await titles(short), await titles(never), await titles(over)], [['تعدّل شهرك المجاني'], ['خلص شهرك المجاني'], [], []]);

  const [store, small] = [await storeOf({ freeUntil: inDays(20) }), await storeOf({ freeUntil: inDays(2) })];
  const stores = (await request(app).put('/admin/stores/free-month').send({ mode: 'shorten', days: 5, tell: false }).expect(200)).body;
  assert.deepEqual([stores.count, stores.ended, stores.notified], [2, 1, false]);
  near((await Store.findById(store._id).lean()).freeUntil, inDays(15).getTime(), 'store');
  assert.equal(freeMonth.isFreeAt(await Store.findById(small._id).lean(), new Date()), false);
  assert.equal(await Notification.countDocuments({ userId: { $in: [store.userId, small.userId] } }), 0);
});

test('one that cannot be saved is left as it was, and the rest go on', async (t) => {
  const until = new Date(Date.now() + 20 * DAY);
  const [bad, good] = [await account('provider', { freeUntil: until }), await account('provider', { freeUntil: until })];
  const save = User.updateOne.bind(User);
  t.mock.method(User, 'updateOne', (filter, ...rest) => { if (String(filter._id) === String(bad.id)) throw new Error('no'); return save(filter, ...rest); });
  t.mock.method(console, 'error', () => {});
  assert.deepEqual(await freeMonth.cutAllFreeMonths('drivers', 'shorten', 5), { count: 1, ended: 0, failed: 1 });
  near((await fresh(bad.id)).freeUntil, until.getTime(), 'as it was');
  near((await fresh(good.id)).freeUntil, until.getTime() - 5 * DAY, 'shortened');
  assert.equal(await Notification.countDocuments({ userId: bad.id }), 0);
});
