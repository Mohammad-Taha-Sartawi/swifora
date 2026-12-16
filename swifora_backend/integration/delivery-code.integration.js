// The customer's delivery code ("رمز الاستلام", services/deliveryCode.js):
// given when the delivery of a product or goods order starts, shown to the
// customer only, typed by the driver to finish (a right code completes the
// order at once). Five wrong codes pause typing for 15 minutes; a customer
// without the code is asked to confirm as before, and the team sees the
// order was delivered without it. Passenger orders have no code. Real HTTP,
// real routes and lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-deliverycode';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-deliverycode';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-deliverycode';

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
const AccountActivity = require('../src/models/AccountActivity');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };
const adminId = new mongoose.Types.ObjectId().toString();
const emitted = [];
const room = (name) => ({
  emit: (event, payload) => emitted.push({ room: name, event, payload }),
  except: () => room(name),
});

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_delivery_code'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), RejectedOrder.createIndexes()]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: room,
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  const admin = express.Router();
  admin.use((req, res, next) => {
    req.session = { admin: { id: adminId, role: 'admin' } };
    req.adminUser = { timeFormat: '24h' };
    next();
  });
  admin.use('/orders', require('../src/routes/adminOrders'));
  app.use('/admin', admin);
});

afterEach(async () => {
  emitted.length = 0;
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}),
    RejectedOrder.deleteMany({}), Notification.deleteMany({}), AccountActivity.deleteMany({}),
  ]);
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
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(90000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

// A customer's order of [type], accepted by the driver and started.
async function startedOrder(customer, driver, type = 'product') {
  const created = await customer.as(request(app).post('/api/orders')).send({
    type, description: 'Bread and milk', phone: '0599123456', location: 'Main street',
  }).expect(201);
  const orderId = created.body._id;
  const sent = await driver.as(request(app).post('/api/offers'))
    .send({ orderId, price: 20, estimatedTime: 15 }).expect(201);
  await customer.as(request(app).post(`/api/offers/${sent.body._id}/accept`)).expect(200);
  const started = await driver.as(request(app).put(`/api/orders/${orderId}/fulfilling`)).expect(200);
  return { orderId, started: started.body };
}

const complete = (driver, orderId, body) => driver.as(request(app).put(`/api/orders/${orderId}/complete`)).send(body || {});

async function customerCode(customer, orderId) {
  const detail = await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200);
  return detail.body.deliveryCode;
}

function assertNoCode(body, where) {
  assert.ok(!JSON.stringify(body).includes('"deliveryCode"'), `${where} carries no delivery code`);
}

test('the customer gets the code; the driver never sees it and finishes with it', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, started } = await startedOrder(customer, driver);

  // The driver is told a code is needed, never the code itself.
  assert.equal(started.deliveryCodeRequired, true);
  assertNoCode(started, 'the start answer');
  assertNoCode((await driver.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body, 'the driver order page');
  assertNoCode((await driver.as(request(app).get('/api/provider/orders')).expect(200)).body, 'the driver orders list');

  // The customer has it on the order, in the list and in the notification.
  const code = await customerCode(customer, orderId);
  assert.match(code, /^\d{4}$/);
  const listed = (await customer.as(request(app).get('/api/orders')).expect(200)).body;
  assert.equal(listed.find((order) => order._id === orderId).deliveryCode, code);
  const notice = await Notification.findOne({ userId: customer.id, type: 'order_pending' }).lean();
  assert.equal(notice.title, 'السائق في الطريق إليك');
  assert.match(notice.body, new RegExp(`رمز الاستلام: ${code}`));

  // An empty code, a wrong code: not finished.
  const none = await complete(driver, orderId, { code: '' });
  assert.equal(none.status, 400);
  assert.equal(none.body.code, 'DELIVERY_CODE_REQUIRED');
  const wrong = code === '0000' ? '1111' : '0000';
  const bad = await complete(driver, orderId, { code: wrong });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'DELIVERY_CODE_INVALID');
  assert.equal(bad.body.attemptsLeft, 4);
  assert.equal((await Order.findById(orderId).lean()).status, 'fulfilling');

  // The right code: completed at once, no confirmation asked.
  const done = await complete(driver, orderId, { code });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, 'completed');
  assertNoCode(done.body, 'the completion answer');
  const order = await Order.findById(orderId).select('+deliveryCode').lean();
  assert.equal(order.status, 'completed');
  assert.ok(order.deliveryCodeConfirmedAt);
  assert.ok(order.deliveryConfirmedAt);
  assert.equal(order.completionRequestedAt, null);
  assert.equal(order.deliveredWithoutCode, false);
  assert.ok(emitted.some((e) => e.room === `user:${customer.id}` && e.event === 'order_status_changed' && e.payload.status === 'completed'));
  assert.ok(await Notification.exists({ userId: customer.id, type: 'order_completed' }));
  const confirmed = await AccountActivity.findOne({ orderId, type: 'delivery_confirmed' }).lean();
  assert.equal(confirmed.reason, 'delivery_code');
  // Completed: the customer no longer gets the code.
  assert.equal(await customerCode(customer, orderId), undefined);

  // The team sees it was confirmed with the code, not the code itself.
  const adminView = (await request(app).get(`/admin/orders/${orderId}`).expect(200)).body.order;
  assert.ok(adminView.deliveryCodeConfirmedAt);
  assertNoCode(adminView, 'the dashboard order');
});

test('five wrong codes pause typing; "no code" asks the customer and flags the order', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await startedOrder(customer, driver, 'goods');
  const code = await customerCode(customer, orderId);
  const wrong = code === '0000' ? '1111' : '0000';

  for (let i = 0; i < 4; i += 1) assert.equal((await complete(driver, orderId, { code: wrong })).status, 400);
  const fifth = await complete(driver, orderId, { code: wrong });
  assert.equal(fifth.status, 429);
  assert.equal(fifth.body.code, 'DELIVERY_CODE_LOCKED');
  assert.ok(fifth.body.lockedUntil);
  // Paused: even the right code waits.
  assert.equal((await complete(driver, orderId, { code })).status, 429);

  // The customer has no code: they are asked to confirm, the team is told.
  const without = await complete(driver, orderId, { withoutCode: true });
  assert.equal(without.status, 200, JSON.stringify(without.body));
  assert.equal(without.body.status, 'fulfilling');
  assert.ok(without.body.completionRequestedAt);
  assert.equal(without.body.deliveredWithoutCode, true);
  assertNoCode(without.body, 'the no-code answer');
  const asked = await Notification.findOne({ userId: customer.id, type: 'delivery_confirmation' }).lean();
  assert.match(asked.body, /بدون رمز الاستلام/);
  assert.ok(emitted.some((e) => e.room === `user:${customer.id}` && e.event === 'delivery_confirmation_requested'));
  assert.equal((await AccountActivity.findOne({ orderId, type: 'completion_requested' }).lean()).reason, 'without_delivery_code');

  await customer.as(request(app).put(`/api/orders/${orderId}/confirm-delivery`)).expect(200);
  const adminView = (await request(app).get(`/admin/orders/${orderId}`).expect(200)).body.order;
  assert.equal(adminView.status, 'completed');
  assert.equal(adminView.deliveredWithoutCode, true);
  assert.equal(adminView.deliveryCodeConfirmedAt, null);
  const listed = (await request(app).get('/admin/orders').expect(200)).body.orders;
  assert.equal(listed[0].deliveredWithoutCode, true);
  assertNoCode(listed, 'the dashboard list');
});

test('the customer finds the code while asked to confirm; the code still completes', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await startedOrder(customer, driver);
  const code = await customerCode(customer, orderId);
  await complete(driver, orderId, { withoutCode: true }).expect(200);
  const done = await complete(driver, orderId, { code });
  assert.equal(done.status, 200);
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'completed');
  assert.equal(order.deliveredWithoutCode, false, 'confirmed with the code after all');
});

test('a passenger order has no code: finishing asks the customer as before', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, started } = await startedOrder(customer, driver, 'people');
  assert.equal(started.deliveryCodeRequired, false);
  assert.equal(await customerCode(customer, orderId), undefined);
  const notice = await Notification.findOne({ userId: customer.id, type: 'order_pending' }).lean();
  assert.equal(notice.body, 'بدأ السائق العمل على طلبك.');

  const asked = await complete(driver, orderId);
  assert.equal(asked.status, 200);
  assert.ok(asked.body.completionRequestedAt);
  assert.equal(asked.body.deliveredWithoutCode, false);
});

test('an order started before codes is finished as before', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await startedOrder(customer, driver);
  await Order.updateOne({ _id: orderId }, { $set: { deliveryCode: null, deliveryCodeRequired: false } });
  const asked = await complete(driver, orderId);
  assert.equal(asked.status, 200);
  assert.ok(asked.body.completionRequestedAt);
});

test('an old driver app (no code box) is not stuck: finished as before codes, the customer confirms', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await startedOrder(customer, driver, 'product');
  assert.match(await customerCode(customer, orderId), /^\d{4}$/);

  // The old app sends no body at all.
  const old = await complete(driver, orderId);
  assert.equal(old.status, 200, JSON.stringify(old.body));
  assert.notEqual(old.body.status, 'completed', 'not completed by the driver alone');
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'fulfilling');
  assert.ok(order.completionRequestedAt, 'the customer is asked to confirm, as before codes');
  assert.ok(emitted.some((e) => e.room === `user:${customer.id}` && e.event === 'delivery_confirmation_requested'));
  assert.ok(await Notification.exists({ userId: customer.id, type: 'delivery_confirmation' }));
});
