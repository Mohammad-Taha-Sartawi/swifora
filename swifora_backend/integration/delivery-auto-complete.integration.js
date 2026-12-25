// An order is not left "in delivery" for good when the customer does not
// answer the driver's delivery confirmation: 15 minutes later it completes on
// its own, the driver is freed and both sides are told. The dashboard can
// complete an order the customer did not confirm, with a reason kept for the
// team. Real HTTP and MongoDB (in-memory replica set, for the transactions);
// Firebase is a recording stand-in.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-autocomplete';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-autocomplete';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const PushToken = require('../src/models/PushToken');
const Notification = require('../src/models/Notification');
const AccountActivity = require('../src/models/AccountActivity');
const push = require('../src/services/pushNotifications');
const lifecycle = require('../src/services/orderLifecycle');
const { autoConfirmDeliveriesAndNotify } = require('../src/services/deliveryCompletion');

const MINUTE = 60 * 1000;
const ago = (minutes) => new Date(Date.now() - minutes * MINUTE);
const ADMIN_ID = new mongoose.Types.ObjectId().toString();

let replSet;
let app;
const pushes = [];
const emitted = [];
const room = (name) => ({
  emit: (event, payload) => emitted.push({ room: name, event, payload }),
  except: () => room(name),
});
const io = {
  to: room,
  in: () => ({ disconnectSockets() {}, fetchSockets: async () => [] }),
};

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_delivery_auto_complete'));
  await Promise.all([User.init(), Order.init(), PushToken.init(), Notification.init(), AccountActivity.init()]);
  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      pushes.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
  app = express();
  app.use(express.json());
  app.set('io', io);
  // The admin session, CSRF and permission checks have their own tests.
  app.use((req, res, next) => {
    req.session = { admin: { id: ADMIN_ID, role: 'admin' } };
    next();
  });
  app.use('/admin/orders', require('../src/routes/adminOrders'));
});

after(async () => {
  push.setMessagingClientForTesting(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let driver;
let customer;
beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), PushToken.deleteMany({}),
    Notification.deleteMany({}), AccountActivity.deleteMany({}),
  ]);
  pushes.length = 0;
  emitted.length = 0;
  driver = await User.create({
    fullName: 'Driver One', email: 'driver@gmail.com', password: 'x', role: 'provider',
    status: 'active', isAvailable: true, area: 'Al-Bireh', publicId: '11111',
    phoneNumbers: [{ number: '0599123456', primary: true }],
    blockedUntil: new Date(Date.now() + 10 * MINUTE),
  });
  customer = await User.create({
    fullName: 'Customer One', email: 'customer@gmail.com', password: 'x', role: 'customer',
    status: 'active', area: 'Al-Bireh', publicId: '22222',
    phoneNumbers: [{ number: '0527123456', primary: true }],
  });
  await PushToken.create([
    { userId: driver._id, token: 'driver-phone', platform: 'android' },
    { userId: customer._id, token: 'customer-phone', platform: 'android' },
  ]);
});

function deliveryOrder(fields = {}) {
  return Order.create({
    customerId: customer._id, providerId: driver._id, type: 'goods', description: 'كرتونة ماء',
    phone: '0527123456', area: 'Al-Bireh', status: 'fulfilling', price: 20, platformCommission: 2,
    acceptedAt: ago(60), fulfillingAt: ago(40),
    ...fields,
  });
}

async function pushesTo(token, { count = 1, ms = 3000 } = {}) {
  const started = Date.now();
  let hits = [];
  while (Date.now() - started < ms) {
    hits = pushes.filter((message) => message.tokens.includes(token));
    if (hits.length >= count) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  return hits;
}

test('a delivery left unconfirmed for 15 minutes completes on its own, once', async () => {
  const unanswered = await deliveryOrder({ completionRequestedAt: ago(16) });
  const recent = await deliveryOrder({ completionRequestedAt: ago(10), description: 'خبز' });
  const notAsked = await deliveryOrder({ description: 'حليب' });
  const turnedDown = await deliveryOrder({
    description: 'بيض', completionRequestedAt: null, deliveryRejectedAt: ago(20), deliveryRejectionReason: 'لم يصل',
  });

  assert.equal(await autoConfirmDeliveriesAndNotify({ io }), 1);

  const done = await Order.findById(unanswered._id).lean();
  assert.equal(done.status, 'completed');
  assert.equal(done.completedBy, 'system');
  assert.ok(done.completedAt);
  assert.equal(done.deliveryConfirmedAt, null, 'the customer did not confirm it');
  for (const other of [recent, notAsked, turnedDown]) {
    assert.equal((await Order.findById(other._id).lean()).status, 'fulfilling');
  }

  // The driver is free again, as on a confirmation.
  assert.equal((await User.findById(driver._id).lean()).blockedUntil, null);

  const [toCustomer] = await pushesTo('customer-phone');
  const [toDriver] = await pushesTo('driver-phone');
  assert.equal(toCustomer.notification.title, 'اكتمل طلبك');
  assert.match(toCustomer.notification.body, /«كرتونة ماء» تلقائياً/);
  assert.match(toCustomer.notification.body, /15 دقيقة/);
  assert.deepEqual(toCustomer.data, { type: 'order_completed', notice: 'completed_by_itself', orderId: unanswered._id.toString() });
  assert.equal(toDriver.notification.title, 'اكتمل الطلب');
  assert.equal(toDriver.data.type, 'delivery_confirmed');
  assert.ok(emitted.some((e) => e.room === `user:${customer._id}` && e.event === 'order_status_changed'
    && e.payload.status === 'completed'));
  assert.ok(emitted.some((e) => e.room === `user:${driver._id}` && e.event === 'earnings_changed'));

  const logged = await AccountActivity.find({ orderId: unanswered._id, type: 'order_completed' }).lean();
  assert.equal(logged.length, 1);
  assert.equal(logged[0].by, 'system');
  assert.equal(logged[0].reason, 'auto_confirmed');

  // The next sweep has nothing to do and tells nobody again.
  assert.equal(await autoConfirmDeliveriesAndNotify({ io }), 0);
  assert.equal(await Notification.countDocuments({ orderId: unanswered._id }), 2);
});

test('a customer who answers just before the sweep is not overruled', async () => {
  const order = await deliveryOrder({ completionRequestedAt: ago(16) });
  // The sweep has read the order; the customer turns the delivery down.
  const original = Order.find;
  Order.find = function patched(...args) {
    Order.find = original;
    const query = original.apply(this, args);
    const exec = query.exec.bind(query);
    query.exec = async (...rest) => {
      const result = await exec(...rest);
      await lifecycle.rejectDelivery({ orderId: order._id, customerId: customer._id, reason: 'لم يصل' });
      return result;
    };
    return query;
  };

  assert.equal(await autoConfirmDeliveriesAndNotify({ io }), 0);
  const kept = await Order.findById(order._id).lean();
  assert.equal(kept.status, 'fulfilling');
  assert.equal(kept.completedBy, null);
  assert.equal(await Notification.countDocuments({ orderId: order._id }), 0);
});

test('the dashboard completes an unconfirmed order with a reason kept for the team', async () => {
  const order = await deliveryOrder({
    completionRequestedAt: null, deliveryRejectedAt: ago(20), deliveryRejectionReason: 'لم يصل',
  });
  for (const body of [{}, { reason: '  ' }, { reason: 'لا' }, { reason: 'x'.repeat(301) }]) {
    const refused = await request(app).post(`/admin/orders/${order._id}/complete`).send(body).expect(400);
    assert.equal(refused.body.code, 'COMPLETE_REASON_REQUIRED');
  }
  assert.equal((await Order.findById(order._id).lean()).status, 'fulfilling');

  await request(app).post(`/admin/orders/${order._id}/complete`)
    .send({ reason: '  اتصلنا بالزبون   وأكد الاستلام ' }).expect(200);

  const details = await request(app).get(`/admin/orders/${order._id}`).expect(200);
  assert.equal(details.body.order.status, 'completed');
  assert.equal(details.body.order.completedBy, 'admin');
  assert.equal(details.body.order.completeReason, 'اتصلنا بالزبون وأكد الاستلام');
  // What the apps read carries neither the reason nor who.
  const plain = await Order.findById(order._id).lean();
  assert.equal(plain.completeReason, undefined);
  assert.equal(plain.completedByAdminId, undefined);
  const stored = await Order.findById(order._id).select('+completedByAdminId').lean();
  assert.equal(stored.completedByAdminId.toString(), ADMIN_ID);

  assert.equal((await User.findById(driver._id).lean()).blockedUntil, null);
  const [toCustomer] = await pushesTo('customer-phone');
  const [toDriver] = await pushesTo('driver-phone');
  assert.equal(toCustomer.notification.body, 'أكملت الإدارة الطلب «كرتونة ماء». إذا كانت لديك مشكلة فيه تواصل مع الدعم.');
  assert.equal(toDriver.notification.body, 'أكملت الإدارة الطلب «كرتونة ماء».');
  assert.doesNotMatch(toCustomer.notification.body, /اتصلنا/);

  const logged = await AccountActivity.findOne({ orderId: order._id, type: 'order_completed' }).lean();
  assert.equal(logged.by, 'admin');
  assert.equal(logged.reason, 'admin_completed');
  assert.equal(logged.note, '', 'the reason is not copied into the account statement');
});

test('only an order a driver has can be completed from the dashboard', async () => {
  const open = await Order.create({
    customerId: customer._id, type: 'goods', description: 'خبز', phone: '0527123456',
    area: 'Al-Bireh', status: 'pending',
  });
  const finished = await deliveryOrder({ status: 'completed', completedAt: ago(5) });
  for (const order of [open, finished]) {
    const refused = await request(app).post(`/admin/orders/${order._id}/complete`)
      .send({ reason: 'تجربة الإكمال' }).expect(409);
    assert.equal(refused.body.code, 'ORDER_CHANGED');
  }
  assert.equal((await Order.findById(open._id).lean()).status, 'pending');
  assert.equal((await Order.findById(finished._id).lean()).completedBy, null);
  assert.equal(await Notification.countDocuments({}), 0);

  // An accepted order the driver never marked as started can be completed.
  const accepted = await deliveryOrder({ status: 'accepted', fulfillingAt: null, description: 'حليب' });
  await request(app).post(`/admin/orders/${accepted._id}/complete`)
    .send({ reason: 'وصل الطلب دون بدء التوصيل' }).expect(200);
  assert.equal((await Order.findById(accepted._id).lean()).status, 'completed');
});
