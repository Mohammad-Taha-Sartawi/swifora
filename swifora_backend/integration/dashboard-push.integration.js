// Everything the dashboard sends to the apps also arrives as a push, so it
// reaches phones whose app is closed or in the background: broadcast
// messages, support replies, account freeze/activation, and orders the
// dashboard sends out again or cancels. Real HTTP and MongoDB (in-memory
// replica set, for the order transactions); Firebase is a recording stand-in.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-11-push';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-11-push';

// The admin session and CSRF checks have their own tests; here they let the
// stand-in admin through so the support-reply route can be called directly.
function stubModule(relativePath, exports) {
  const resolved = require.resolve(relativePath);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}
// The stand-in is the owner, who may do everything (the permission check
// has its own tests: test/admin-permissions, integration/staff-accounts).
stubModule('../src/middleware/requireAdminSession', (req, res, next) => {
  req.adminUser = req.adminUser || { id: '507f1f77bcf86cd799439011', isOwner: true, permissions: [] };
  next();
});
stubModule('../src/security/adminCsrf', { adminCsrfProtection: (req, res, next) => next() });

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const PushToken = require('../src/models/PushToken');
const Notification = require('../src/models/Notification');
const push = require('../src/services/pushNotifications');

let replSet;
let app;
const pushes = [];
const emitted = [];

// Socket.IO stand-in: records events, has no connected sockets.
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
    binary: {
      version: '8.2.6',
      downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries'),
    },
  });
  await mongoose.connect(replSet.getUri('swifora_dashboard_push'));
  await Promise.all([User.init(), Order.init(), PushToken.init(), Notification.init()]);

  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      pushes.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });

  app = express();
  app.use(express.json());
  app.set('io', io);
  app.use((req, res, next) => {
    req.session = { admin: { id: new mongoose.Types.ObjectId().toString(), role: 'admin' } };
    next();
  });
  app.use('/admin/broadcast', require('../src/routes/adminBroadcast'));
  app.use('/admin/chat', require('../src/routes/adminChat'));
  app.use('/admin/drivers', require('../src/routes/adminDrivers'));
  app.use('/admin/users', require('../src/routes/adminUsers'));
  app.use('/admin/orders', require('../src/routes/adminOrders'));
  app.use('/api/chat', require('../src/routes/chat'));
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
    User.deleteMany({}), Order.deleteMany({}), PushToken.deleteMany({}), Notification.deleteMany({}),
  ]);
  pushes.length = 0;
  emitted.length = 0;
  driver = await User.create({
    fullName: 'Driver One', email: 'driver@gmail.com', password: 'x', role: 'provider',
    status: 'active', isAvailable: true, lastSeenAt: new Date(), area: 'Al-Bireh', publicId: '11111',
    phoneNumbers: [{ number: '0599123456', primary: true }],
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

/** Pushes sent to [token], waiting briefly (they are sent after the reply). */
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

test('a broadcast message reaches the closed apps of its audience only', async () => {
  const res = await request(app).post('/admin/broadcast/drivers')
    .send({ title: 'تنبيه للسائقين', body: 'تحديث جديد للتطبيق' }).expect(200);
  assert.equal(res.body.success, true);

  const [message] = await pushesTo('driver-phone');
  assert.ok(message, 'the driver gets a push');
  assert.deepEqual(message.notification, { title: 'تنبيه للسائقين', body: 'تحديث جديد للتطبيق' });
  assert.equal(message.data.type, 'broadcast');
  assert.equal(message.android.priority, 'high');
  assert.equal((await pushesTo('customer-phone', { ms: 300 })).length, 0, 'customers are not in a driver broadcast');
});

test('a broadcast goes only to active accounts, and says how many', async () => {
  const make = (n, fields) => User.create({
    fullName: `Driver ${n}`, email: `driver${n}@gmail.com`, password: 'x', role: 'provider',
    area: 'Al-Bireh', publicId: String(30000 + n),
    phoneNumbers: [{ number: `05991000${n}`, primary: true }],
    ...fields,
  });
  const deleted = await make(1, { status: 'active', deleted: true });
  const frozen = await make(2, { status: 'blocked' });
  const second = await make(3, { status: 'active' });
  await PushToken.create([
    { userId: frozen._id, token: 'frozen-phone', platform: 'android' },
    { userId: second._id, token: 'second-phone', platform: 'android' },
  ]);
  // An unread notice already there: the live badge counts it too.
  await Notification.create({ userId: second._id, type: 'broadcast', title: 'old', body: 'old' });

  const res = await request(app).post('/admin/broadcast/drivers')
    .send({ title: 'تنبيه', body: 'تحديث' }).expect(200);
  assert.equal(res.body.count, 2);
  assert.match(res.body.message, /إلى 2 سائق/);

  const notified = (await Notification.find({ title: 'تنبيه' }).lean()).map((n) => String(n.userId));
  assert.deepEqual(new Set(notified), new Set([String(driver._id), String(second._id)]));
  assert.equal(await Notification.countDocuments({ userId: { $in: [deleted._id, frozen._id] } }), 0);
  assert.equal((await pushesTo('second-phone')).length, 1);
  assert.equal((await pushesTo('frozen-phone', { ms: 300 })).length, 0);

  const badge = (id) => emitted.find((e) => e.room === `user:${id}` && e.event === 'notification_count');
  assert.deepEqual(badge(driver._id).payload, { unreadCount: 1 });
  assert.deepEqual(badge(second._id).payload, { unreadCount: 2 });
  assert.equal(badge(frozen._id), undefined);
});

test('a broadcast to more than 500 phones is sent in batches', async () => {
  const extra = [];
  for (let i = 0; i < 520; i += 1) {
    extra.push({ userId: customer._id, token: `customer-extra-${i}`, platform: 'android' });
  }
  await PushToken.insertMany(extra);
  await request(app).post('/admin/broadcast/users')
    .send({ title: 'عرض', body: 'خصم اليوم' }).expect(200);

  await pushesTo('customer-extra-519');
  const sizes = pushes.map((message) => message.tokens.length);
  assert.deepEqual(sizes.sort((a, b) => b - a), [500, 21]);
});

test('a support reply from either dashboard screen reaches the closed app', async () => {
  await request(app).post(`/admin/chat/send/driver/${driver._id}`)
    .send({ text: 'أهلاً، تم حل المشكلة' }).expect(200);
  const [fromChatPage] = await pushesTo('driver-phone');
  assert.equal(fromChatPage.notification.title, 'رد من فريق الدعم');
  assert.equal(fromChatPage.notification.body, 'أهلاً، تم حل المشكلة');
  assert.equal(fromChatPage.data.type, 'support_reply');

  await request(app).post(`/api/chat/admin/reply/${customer._id}`)
    .send({ text: 'x'.repeat(400) }).expect(201);
  const [fromSupportPage] = await pushesTo('customer-phone');
  assert.equal(fromSupportPage.data.type, 'support_reply');
  assert.ok(fromSupportPage.notification.body.length <= 180, 'long replies are shortened for the tray');
});

test('freezing and re-activating an account reaches the phone', async () => {
  await request(app).put(`/admin/drivers/${driver._id}/status`).send({ status: 'blocked' }).expect(200);
  const [frozen] = await pushesTo('driver-phone');
  assert.equal(frozen.notification.title, 'تم تجميد حسابك');

  await request(app).put(`/admin/users/${customer._id}/status`).send({ status: 'blocked' }).expect(200);
  await request(app).put(`/admin/users/${customer._id}/status`).send({ status: 'active' }).expect(200);
  const customerPushes = await pushesTo('customer-phone', { count: 2 });
  assert.deepEqual(customerPushes.map((message) => message.notification.title), ['تم تجميد حسابك', 'تم تفعيل حسابك']);
});

test('an order sent out again from the dashboard reaches the drivers like a new one', async () => {
  const order = await Order.create({
    customerId: customer._id, type: 'goods', description: 'كرتونة ماء', phone: '0527123456',
    area: 'Al-Bireh', status: 'pending',
  });
  await request(app).post(`/admin/orders/${order._id}/resend`).expect(200);

  const [message] = await pushesTo('driver-phone');
  assert.ok(message, 'the driver gets a push');
  assert.equal(message.notification.title, 'طلب جديد');
  assert.deepEqual(message.data, { type: 'new_order', orderId: order._id.toString() });
  const live = emitted.find((item) => item.event === 'new_order');
  assert.ok(live, 'open apps get the live event too');
  assert.equal(live.payload.phoneMasked, '0527123***', 'the full customer number is never broadcast');
});

test('cancelling an order from the dashboard tells the customer and the driver', async () => {
  const order = await Order.create({
    customerId: customer._id, providerId: driver._id, type: 'goods', description: 'كرتونة ماء',
    phone: '0527123456', area: 'Al-Bireh', status: 'accepted',
  });
  await request(app).post(`/admin/orders/${order._id}/cancel`).send({ reason: 'طلب الزبون بالهاتف' }).expect(200);

  const [toCustomer] = await pushesTo('customer-phone');
  const [toDriver] = await pushesTo('driver-phone');
  assert.equal(toCustomer.notification.title, 'تم إلغاء طلبك');
  assert.match(toCustomer.notification.body, /كرتونة ماء/);
  assert.deepEqual(toCustomer.data, { type: 'order_cancelled', orderId: order._id.toString() });
  assert.equal(toDriver.notification.title, 'تم إلغاء طلب');
  // Also in each app's notifications list.
  assert.equal(await Notification.countDocuments({ orderId: order._id, type: 'order_cancelled' }), 2);
});

test('a cancelled order without a driver only tells the customer', async () => {
  const order = await Order.create({
    customerId: customer._id, type: 'goods', description: 'خبز', phone: '0527123456',
    area: 'Al-Bireh', status: 'pending',
  });
  await request(app).post(`/admin/orders/${order._id}/cancel`).send({ reason: 'طلب الزبون بالهاتف' }).expect(200);
  const [toCustomer] = await pushesTo('customer-phone');
  assert.equal(toCustomer.notification.body, 'ألغت إدارة سويفورا طلبك «خبز». للاستفسار تواصل مع الدعم.');
  assert.equal((await pushesTo('driver-phone', { ms: 300 })).length, 0);
});

test('a cancel notice keeps the order text as written', async () => {
  // The old clean-up removed a Latin "s" and the letter after it.
  const order = await Order.create({
    customerId: customer._id, providerId: driver._id, type: 'goods', description: 'pizza slice and shoes',
    phone: '0527123456', area: 'Al-Bireh', status: 'accepted',
  });
  await request(app).post(`/admin/orders/${order._id}/cancel`).send({ reason: 'طلب الزبون بالهاتف' }).expect(200);
  const [toCustomer] = await pushesTo('customer-phone');
  const [toDriver] = await pushesTo('driver-phone');
  assert.equal(toCustomer.notification.body, 'ألغت إدارة سويفورا طلبك «pizza slice and shoes». للاستفسار تواصل مع الدعم.');
  assert.equal(toDriver.notification.body, 'ألغت إدارة سويفورا الطلب «pizza slice and shoes». لا حاجة لتوصيله.');
});

test('cancelling needs a reason, kept for the team and never sent to the apps', async () => {
  const order = await Order.create({
    customerId: customer._id, type: 'goods', description: 'خبز', phone: '0527123456',
    area: 'Al-Bireh', status: 'pending',
  });
  for (const body of [{}, { reason: '  ' }, { reason: 'لا' }, { reason: 'x'.repeat(301) }]) {
    const refused = await request(app).post(`/admin/orders/${order._id}/cancel`).send(body).expect(400);
    assert.equal(refused.body.code, 'CANCEL_REASON_REQUIRED');
  }
  assert.equal((await Order.findById(order._id).lean()).status, 'pending');
  assert.equal(await Notification.countDocuments({ orderId: order._id }), 0);

  await request(app).post(`/admin/orders/${order._id}/cancel`)
    .send({ reason: '  الزبون   طلب الإلغاء بالهاتف ' }).expect(200);
  const details = await request(app).get(`/admin/orders/${order._id}`).expect(200);
  assert.equal(details.body.order.status, 'cancelled');
  assert.equal(details.body.order.cancelReason, 'الزبون طلب الإلغاء بالهاتف');
  assert.ok(details.body.order.cancelledAt);

  // What the apps read about the order carries neither the reason nor who.
  const plain = await Order.findById(order._id).lean();
  assert.equal(plain.cancelReason, undefined);
  assert.equal(plain.cancelledByAdminId, undefined);
  const stored = await Order.findById(order._id).select('+cancelReason +cancelledByAdminId').lean();
  assert.ok(stored.cancelledByAdminId);
});

// Runs `meanwhile` after the cancel reads the order and before it writes.
function raceNextOrderRead(meanwhile) {
  const original = Order.findById;
  Order.findById = function patched(...args) {
    Order.findById = original;
    const query = original.apply(this, args);
    const exec = query.exec.bind(query);
    query.exec = async (...rest) => {
      const result = await exec(...rest);
      await meanwhile();
      return result;
    };
    return query;
  };
}

test('an order the driver completes meanwhile is not cancelled', async () => {
  const order = await Order.create({
    customerId: customer._id, providerId: driver._id, type: 'goods', description: 'خبز',
    phone: '0527123456', area: 'Al-Bireh', status: 'fulfilling',
  });
  const heldUntil = new Date(Date.now() + 60 * 60 * 1000);
  await User.updateOne({ _id: driver._id }, { $set: { blockedUntil: heldUntil } });

  raceNextOrderRead(() => Order.updateOne(
    { _id: order._id },
    { $set: { status: 'completed', completedAt: new Date() } },
  ));
  const res = await request(app).post(`/admin/orders/${order._id}/cancel`)
    .send({ reason: 'طلب الزبون بالهاتف' }).expect(409);
  assert.equal(res.body.code, 'ORDER_CHANGED');

  const after = await Order.findById(order._id).select('+cancelReason').lean();
  assert.equal(after.status, 'completed');
  assert.equal(after.cancelledAt, null);
  assert.equal(after.cancelReason, '');
  // Nothing else happened either.
  assert.equal(await Notification.countDocuments({ orderId: order._id }), 0);
  assert.equal((await pushesTo('customer-phone', { ms: 300 })).length, 0);
  assert.equal(
    new Date((await User.findById(driver._id).lean()).blockedUntil).getTime(),
    heldUntil.getTime(),
  );
});

test('an order the customer accepts meanwhile is not cancelled behind the driver', async () => {
  const order = await Order.create({
    customerId: customer._id, type: 'goods', description: 'خبز', phone: '0527123456',
    area: 'Al-Bireh', status: 'offered',
  });
  raceNextOrderRead(() => Order.updateOne(
    { _id: order._id },
    { $set: { status: 'accepted', providerId: driver._id, acceptedAt: new Date() } },
  ));
  const res = await request(app).post(`/admin/orders/${order._id}/cancel`)
    .send({ reason: 'طلب الزبون بالهاتف' }).expect(409);
  assert.equal(res.body.code, 'ORDER_CHANGED');
  assert.equal((await Order.findById(order._id).lean()).status, 'accepted');
  assert.equal(await Notification.countDocuments({ orderId: order._id }), 0);
});
