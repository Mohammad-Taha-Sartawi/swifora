// «رمز الاستلام» is a must (the owner, 2026-12-23), services/codeRequired.js:
// without the code an order never completes by itself when the driver's app
// has the box; an old app has a week, then takes no new orders before it is
// updated, and is never stuck with the order it has. Real HTTP and routes,
// in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-coderequired';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-coderequired';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-coderequired';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const RejectedOrder = require('../src/models/RejectedOrder');
const Notification = require('../src/models/Notification');
const PushToken = require('../src/models/PushToken');
const AppFeature = require('../src/models/AppFeature');
const codeRequired = require('../src/services/codeRequired');
const { alertUnconfirmedDeliveries, autoConfirmDeliveriesAndNotify } = require('../src/services/deliveryCompletion');

const PASSWORD = 'Cedar!River2026#Strong';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const later = (ms) => new Date(Date.now() + ms);

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_code_required'));
  await Promise.all([User.init(), Order.init(), Offer.init(), RejectedOrder.init(), PushToken.init(), AppFeature.init()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  const admin = express.Router();
  admin.use((req, res, next) => {
    req.session = { admin: { id: new mongoose.Types.ObjectId().toString(), role: 'admin' } };
    req.adminUser = { timeFormat: '24h', role: 'admin' };
    next();
  });
  admin.use('/orders', require('../src/routes/adminOrders'));
  admin.use('/code-deadline', require('../src/routes/adminCodeDeadline'));
  app.use('/admin', admin);
});

afterEach(async () => {
  await Promise.all([User, Order, Offer, RejectedOrder, Notification, PushToken, AppFeature].map((M) => M.deleteMany({})));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`, email, password: await bcrypt.hash(PASSWORD, 4), role, status: 'active',
    area: 'Al-Bireh', governorate: 'رام الله والبيرة', publicId: String(90000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

const phone = (driver, platform, appBuild, updatedAt = new Date()) => PushToken.create({
  userId: driver.id, token: `t-${driver.id}-${platform}-${appBuild}`, platform, appBuild, updatedAt,
});

async function newOrder(customer) {
  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread', phone: '0599123456', location: 'Main street',
  }).expect(201);
  return created.body._id;
}
const offer = (driver, orderId, extra = {}) => driver.as(request(app).post('/api/offers'))
  .send({ orderId, price: 20, estimatedTime: 15, ...extra });
async function started(customer, driver) {
  const orderId = await newOrder(customer);
  const sent = await offer(driver, orderId).expect(201);
  await customer.as(request(app).post(`/api/offers/${sent.body._id}/accept`)).expect(200);
  await driver.as(request(app).put(`/api/orders/${orderId}/fulfilling`)).expect(200);
  return orderId;
}
const complete = (driver, orderId, body) => driver.as(request(app).put(`/api/orders/${orderId}/complete`)).send(body || {});
const statusOf = async (orderId) => (await Order.findById(orderId).lean()).status;

test('no code from a new app: never completes by itself; the team is told once and completes it', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await started(customer, driver);
  const asked = await complete(driver, orderId, { withoutCode: true }).expect(200);
  assert.equal(asked.body.customerMustConfirm, true);
  const notice = await Notification.findOne({ userId: customer.id, type: 'delivery_confirmation' }).lean();
  assert.match(notice.body, /ما بيكتمل بدون تأكيدك/);
  assert.doesNotMatch(notice.body, /تلقائياً/);

  // Before 15 minutes nobody is bothered; after, and even a day later, open.
  assert.equal(await alertUnconfirmedDeliveries({ now: later(14 * MINUTE) }), 0);
  assert.equal(await autoConfirmDeliveriesAndNotify({ now: later(DAY) }), 0);
  assert.equal(await statusOf(orderId), 'fulfilling');
  assert.equal(await alertUnconfirmedDeliveries({ now: later(16 * MINUTE) }), 1);
  assert.equal(await alertUnconfirmedDeliveries({ now: later(17 * MINUTE) }), 0, 'told once');

  // Under «طوّلت» for the team, who complete it with a reason.
  await Order.updateOne({ _id: orderId }, { $set: { completionRequestedAt: later(-16 * MINUTE) } });
  const list = (await request(app).get('/admin/orders?status=overdue').expect(200)).body;
  assert.deepEqual(list.orders.map((order) => order._id), [orderId]);
  assert.equal(list.counts.overdue, 1);
  await request(app).post(`/admin/orders/${orderId}/complete`).send({ reason: 'الزبون أكّد بالتلفون' }).expect(200);
  assert.equal(await statusOf(orderId), 'completed');
});

test('while waiting: the customer confirms, or turns it down and the driver finishes with the code', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const first = await started(customer, driver);
  await complete(driver, first, { withoutCode: true }).expect(200);
  await customer.as(request(app).put(`/api/orders/${first}/confirm-delivery`)).expect(200);
  assert.equal(await statusOf(first), 'completed');

  const second = await started(customer, driver);
  await complete(driver, second, { withoutCode: true }).expect(200);
  await customer.as(request(app).put(`/api/orders/${second}/reject-delivery`)).send({ reason: 'ما وصل' }).expect(200);
  assert.equal((await Order.findById(second).lean()).customerMustConfirm, false);
  const { deliveryCode } = await Order.findById(second).select('+deliveryCode').lean();
  assert.equal((await complete(driver, second, { code: deliveryCode }).expect(200)).body.status, 'completed');
});

test('an old app before the deadline: finishes as before, completes by itself after 15 minutes', async () => {
  await codeRequired.startCodeGrace();
  const customer = await account('customer');
  const driver = await account('provider');
  await phone(driver, 'android', 3016);
  const orderId = await started(customer, driver);
  assert.equal((await complete(driver, orderId).expect(200)).body.customerMustConfirm, false);
  assert.equal(await autoConfirmDeliveriesAndNotify({ now: later(16 * MINUTE) }), 1);
  assert.equal(await statusOf(orderId), 'completed');
});

test('going back to an old app does not get around the code', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  // This driver once typed a code (a wrong one is enough to know the app).
  const first = await started(customer, driver);
  await complete(driver, first, { code: '' }).expect(400);
  assert.ok((await User.findById(driver.id).lean()).codeAppAt);
  assert.equal((await complete(driver, first).expect(200)).body.customerMustConfirm, true);
  assert.equal(await autoConfirmDeliveriesAndNotify({ now: later(DAY) }), 0);
});

test('a phone known to have the box is held to it before its first code', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await phone(driver, 'android', 3020);
  const orderId = await started(customer, driver);
  assert.equal((await complete(driver, orderId).expect(200)).body.customerMustConfirm, true);
});

test('after the deadline an old app takes no new orders; the one it has is finished', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await phone(driver, 'ios', 11);
  const mine = await started(customer, driver);
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: later(-MINUTE) });
  await Order.updateOne({ _id: mine }, { $set: { fulfillingAt: later(-10 * MINUTE) } });
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: null } });

  const open = await newOrder(customer);
  const refused = await offer(driver, open);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'APP_UPDATE_REQUIRED');
  assert.match(refused.body.error, /حدّث التطبيق/);
  // Started before the deadline: finished the old way, never stuck.
  assert.equal((await complete(driver, mine).expect(200)).body.customerMustConfirm, false);

  // Updated: the same offer goes through.
  await PushToken.updateMany({ userId: driver.id }, { $set: { appBuild: 15 } });
  await offer(driver, open).expect(201);
});

test('after the deadline a delivery from an unknown app is not refused, but needs the confirmation', async () => {
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: later(-MINUTE) });
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await started(customer, driver);
  assert.equal((await complete(driver, orderId).expect(200)).body.customerMustConfirm, true);
});

test('the app that takes several orders of a store is known as new', async () => {
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: later(-MINUTE) });
  const customer = await account('customer');
  const driver = await account('provider');
  await phone(driver, 'android', null);
  const orderId = await newOrder(customer);
  await offer(driver, orderId).expect(409);
  await offer(driver, orderId, { multiOrder: true }).expect(201);
  assert.ok((await User.findById(driver.id).lean()).codeAppAt);
});

test('the grace starts once; only drivers on old apps are told, once', async () => {
  assert.equal(await codeRequired.notifyOldDriverApps({ force: true }), 0, 'nothing before the grace starts');
  await codeRequired.startCodeGrace();
  const deadline = await codeRequired.codeDeadline();
  assert.ok(Math.abs(deadline.getTime() - Date.now() - 7 * DAY) < MINUTE);
  await codeRequired.startCodeGrace({ now: later(3 * DAY) });
  assert.equal((await codeRequired.codeDeadline()).getTime(), deadline.getTime(), 'a restart keeps the date');

  const old = await account('provider');
  const updated = await account('provider');
  const both = await account('provider');
  await account('provider'); // no phone at all: not told
  const away = await account('provider');
  await phone(old, 'android', 3016);
  await phone(updated, 'android', 3020);
  await phone(both, 'android', 3016);
  await phone(both, 'ios', 15);
  await phone(away, 'android', 3016, later(-20 * DAY));
  assert.equal(await codeRequired.notifyOldDriverApps({ force: true }), 1);
  assert.equal(await codeRequired.notifyOldDriverApps({ force: true }), 0);
  const told = await Notification.find({ type: 'account_status' }).lean();
  assert.deepEqual(told.map((row) => String(row.userId)), [String(old.id)]);
  assert.match(told[0].body, /رمز بيعطيك إياه الزبون/);
});

// ---- The day in the owner's hands (the dashboard, 2026-12-24) ----

const deadlinePage = async () => (await request(app).get('/admin/code-deadline').expect(200)).body;
/** [days] from today on Palestine's calendar, as the page sends it. */
const dayAhead = (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hebron', year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(later(days * DAY));
async function change(body, seen) {
  const { enabled, deadline } = seen || await deadlinePage();
  return request(app).put('/admin/code-deadline').send({ ...body, seen: { enabled, deadline } });
}

test('the owner sees the day, the days left and how many drivers are on an old app', async () => {
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: new Date(`${dayAhead(6)}T10:00:00Z`) });
  const old = await account('provider');
  const fresh = await account('provider');
  await account('provider');
  await phone(old, 'android', 3016);
  await phone(fresh, 'android', 3020);
  const page = await deadlinePage();
  assert.equal(page.enabled, true);
  assert.equal(page.passed, false);
  assert.equal(page.daysLeft, 6);
  assert.deepEqual(page.drivers, { total: 3, old: 1, unknown: 1, new: 1 });
});

test('put off after it passed: old apps offer again until the new day; a restart keeps it', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await phone(driver, 'android', 3016);
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: later(-DAY) });
  const orderId = await newOrder(customer);
  await offer(driver, orderId).expect(409);
  assert.equal((await deadlinePage()).passed, true);

  const seen = await deadlinePage();
  const saved = await change({ action: 'postpone', day: dayAhead(10) }, seen);
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.body.daysLeft, 10);
  assert.equal(await Notification.countDocuments({ type: 'account_status' }), 0, 'nobody is told without the tick');
  await offer(driver, orderId).expect(201);
  // Two presses together: one is saved.
  const both = await Promise.all([change({ action: 'postpone', day: dayAhead(11) }, saved.body), change({ action: 'stop' }, saved.body)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  await AppFeature.updateOne({ key: 'deliveryCode' }, { $set: { enabled: true, deadline: new Date(saved.body.deadline) } });
  // The same press again, from the page as it was.
  assert.equal((await change({ action: 'postpone', day: dayAhead(20) }, seen)).status, 409);
  await codeRequired.startCodeGrace();
  assert.equal((await codeRequired.codeDeadline()).toISOString(), saved.body.deadline);
});

test('stopped: as before the deadline, a restart does not revive it, and it starts again on a chosen day', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await phone(driver, 'android', 3016);
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: later(-DAY) });
  assert.equal((await change({ action: 'stop' })).status, 200);
  await codeRequired.startCodeGrace();
  assert.equal(await codeRequired.codeDeadline(), null);
  assert.equal((await deadlinePage()).enabled, false);
  assert.equal(await codeRequired.notifyOldDriverApps({ force: true }), 0);
  // An old app offers, and finishes as it always did.
  const orderId = await started(customer, driver);
  assert.equal((await complete(driver, orderId).expect(200)).body.customerMustConfirm, false);

  assert.equal((await change({ action: 'stop' })).status, 409);
  assert.equal((await change({ action: 'postpone', day: dayAhead(5) })).status, 409);
  const again = await change({ action: 'start', day: dayAhead(5) });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.body.enabled, true);
  assert.equal(again.body.daysLeft, 5);
});

test('the tick: drivers on an old app hear the new day once more, with it in the words', async () => {
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: later(2 * DAY) });
  const old = await account('provider');
  const fresh = await account('provider');
  await phone(old, 'android', 3016);
  await phone(fresh, 'android', 3020);
  assert.equal(await codeRequired.notifyOldDriverApps({ force: true }), 1);
  const saved = await change({ action: 'postpone', day: dayAhead(12), tell: true });
  assert.equal(saved.status, 200, saved.text);
  assert.match(saved.body.message, /وصل الخبر لـ 1 سائق/);
  const told = await Notification.find({ type: 'account_status' }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(told.map((row) => String(row.userId)), [String(old.id), String(old.id)]);
  const [year, month, day] = dayAhead(12).split('-');
  assert.ok(told[1].body.includes(`${day}/${month}/${year}`), told[1].body);
  assert.equal(await codeRequired.notifyOldDriverApps({ force: true }), 0);
});

test('a wrong day or action is refused', async () => {
  await AppFeature.create({ key: 'deliveryCode', enabled: true, deadline: later(20 * DAY) });
  for (const body of [
    { action: 'postpone' },
    { action: 'postpone', day: '30/12/2026' },
    { action: 'postpone', day: dayAhead(0) },
    { action: 'postpone', day: dayAhead(-3) },
    { action: 'postpone', day: dayAhead(5) },
    { action: 'postpone', day: dayAhead(92) },
    { action: 'delete' },
  ]) assert.equal((await change(body)).status, 400, JSON.stringify(body));
  assert.equal((await deadlinePage()).daysLeft, 20);
});
