// An order nobody offers on is not left waiting for good: 30 minutes after
// it was sent to the drivers (created, resent, or reopened) with no offer,
// its offer period ends like one every driver turned down. It leaves the
// drivers' lists, the customer is told once and may resend it, and unless
// resent it then closes. Orders with an open offer are left alone.
// Real HTTP, real lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-unanswered';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-unanswered';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-unanswered';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const lifecycle = require('../src/services/orderLifecycle');
const { endUnansweredOrdersAndNotify, notifyOrdersWithoutDrivers } = require('../src/services/unansweredOrders');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.101.${ip}`; };
const emitted = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_unanswered_orders'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Notification.createIndexes()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  // The admin session, CSRF and permission checks have their own tests.
  app.use('/admin/orders', (req, res, next) => {
    req.session = { admin: { id: new mongoose.Types.ObjectId(), role: 'admin' } };
    next();
  }, require('../src/routes/adminOrders'));
});

afterEach(async () => {
  emitted.length = 0;
  await Promise.all([User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), Notification.deleteMany({})]);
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
    publicId: String(61000 + n),
    phoneNumbers: [{ number: `05993000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}


const MINUTE = 60 * 1000;
const ago = (minutes) => new Date(Date.now() - minutes * MINUTE);

function openOrder(customer, { minutesAgo, description = 'Bread' }) {
  return Order.create({
    customerId: customer.id,
    type: 'product',
    description,
    phone: '0590000011',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
    createdAt: ago(minutesAgo),
  });
}

const sweep = (now = new Date()) => endUnansweredOrdersAndNotify({ io: app.get('io'), now });
const pendingFor = async (driver) => (await driver.as(request(app).get('/api/provider/pending-orders')).expect(200))
  .body.map((o) => o._id);

test('an order with no offer after 30 minutes ends its offer period, once, and the customer is told', async () => {
  const customer = await account('customer');
  const driver = await account('provider'); // available, but never answers
  const stale = await openOrder(customer, { minutesAgo: 31 });
  const fresh = await openOrder(customer, { minutesAgo: 10, description: 'Milk' });
  const withOffer = await openOrder(customer, { minutesAgo: 40, description: 'Eggs' });
  const other = await account('provider');
  await lifecycle.submitOffer({ orderId: withOffer._id, providerId: other.id, price: 20, estimatedTime: 15 });

  assert.ok((await pendingFor(driver)).includes(stale._id.toString()));

  assert.equal(await sweep(), 1);

  const ended = await Order.findById(stale._id).lean();
  assert.equal(ended.status, 'pending');
  assert.ok(ended.offerWindowExpiredAt, 'the customer sees the offer period ended');
  const left = ended.offerSuspendedUntil - ended.offerWindowExpiredAt;
  assert.equal(left, lifecycle.OFFER_SUSPENSION_MS, 'time to resend it');
  assert.equal((await Order.findById(fresh._id).lean()).offerSuspendedUntil, null);
  assert.equal((await Order.findById(withOffer._id).lean()).status, 'offered');

  // Gone from the driver's list, and no offer can be made on it now.
  const listed = await pendingFor(driver);
  assert.ok(!listed.includes(stale._id.toString()));
  assert.ok(listed.includes(fresh._id.toString()));
  await assert.rejects(
    lifecycle.submitOffer({ orderId: stale._id, providerId: driver.id, price: 20, estimatedTime: 15 }),
    (error) => error.code === 'ORDER_NOT_AVAILABLE',
  );

  const notes = await Notification.find({ userId: customer.id, type: 'order_no_offers' }).lean();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].orderId.toString(), stale._id.toString());
  assert.equal(notes[0].title, 'لم تصل عروض على طلبك');
  assert.match(notes[0].body, /«Bread»/);
  assert.match(notes[0].body, /30 دقيقة/);
  assert.ok(emitted.some((e) => e.room === `user:${customer.id}` && e.event === 'order_status_changed'
    && e.data.orderId === stale._id.toString()));

  // The next sweep finds nothing new and tells nobody again.
  assert.equal(await sweep(), 0);
  assert.equal(await Notification.countDocuments({ type: 'order_no_offers' }), 1);
});

test('resending starts the 30 minutes again; unanswered it then closes', async () => {
  const customer = await account('customer');
  await account('provider');
  const order = await openOrder(customer, { minutesAgo: 45 });

  await customer.as(request(app).post(`/api/offers/${order._id}/resend`)).expect(200);
  assert.ok((await Order.findById(order._id).lean()).sentToDriversAt);
  assert.equal(await sweep(), 0, 'just sent out again');
  assert.equal(await sweep(new Date(Date.now() + 29 * MINUTE)), 0);
  assert.equal(await sweep(new Date(Date.now() + 31 * MINUTE)), 1);

  // Not resent within the time left: the order closes.
  const late = await openOrder(customer, { minutesAgo: 60, description: 'Milk' });
  assert.equal(await sweep(ago(16)), 1);
  assert.equal(await lifecycle.finalizeExpiredOrders({ orderId: late._id }), 1);
  assert.equal((await Order.findById(late._id).lean()).status, 'expired');
});

test('an order reopened after the acceptance was taken back gets its full 30 minutes', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer, { minutesAgo: 50 });
  const { offer } = await lifecycle.submitOffer({ orderId: order._id, providerId: driver.id, price: 20, estimatedTime: 15 });
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: { mode: 'fixed', value: 2 } });
  await customer.as(request(app).post(`/api/offers/${order._id}/revoke-acceptance`)).expect(200);

  assert.equal((await Order.findById(order._id).lean()).status, 'pending');
  assert.equal(await sweep(), 0);
  assert.equal(await sweep(new Date(Date.now() + 31 * MINUTE)), 1);
});

// Owner decision 2026-12-04 (finding 7): when an order's last offer is gone
// (it ran out, the driver withdrew it, the team rejected it) the order is
// waiting for offers again and gets a fresh 30 minutes from then, even when
// it was first sent more than 30 minutes ago. Otherwise the customer would
// be told at once that "no driver offered within 30 minutes", which is false.
async function offeredLongAgo() {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer, { minutesAgo: 40 });
  const { offer } = await lifecycle.submitOffer({ orderId: order._id, providerId: driver.id, price: 20, estimatedTime: 15 });
  assert.equal((await Order.findById(order._id).lean()).status, 'offered');
  return { customer, driver, order, offer };
}

async function assertFreshWindow(order) {
  assert.equal((await Order.findById(order._id).lean()).status, 'pending');
  assert.equal(await sweep(), 0, 'not ended right after its last offer was gone');
  assert.equal(await Notification.countDocuments({ type: 'order_no_offers' }), 0);
  const waiting = await Order.findById(order._id).lean();
  assert.equal(waiting.offerSuspendedUntil, null);
  assert.equal(await sweep(new Date(Date.now() + 29 * MINUTE)), 0);
  // Still no offer 30 minutes later: now the message is true.
  assert.equal(await sweep(new Date(Date.now() + 31 * MINUTE)), 1);
  assert.equal(await Notification.countDocuments({ type: 'order_no_offers' }), 1);
}

test('an offer that runs out after minute 30 gives the order a fresh 30 minutes', async () => {
  const { order, offer } = await offeredLongAgo();
  await Offer.updateOne({ _id: offer._id }, { $set: { expiresAt: ago(1) } });
  await lifecycle.expireStaleOffers();
  await assertFreshWindow(order);
});

test('a driver withdrawing the last offer after minute 30 gives a fresh 30 minutes', async () => {
  const { order, driver } = await offeredLongAgo();
  await lifecycle.withdrawOffer({ orderId: order._id, providerId: driver.id });
  await assertFreshWindow(order);
});

test('the team rejecting the last offer after minute 30 gives a fresh 30 minutes', async () => {
  const { order, offer } = await offeredLongAgo();
  await request(app).post(`/admin/orders/${order._id}/offers/${offer._id}/reject`).expect(200);
  await assertFreshWindow(order);
});

// Audit 2026-12-10: the team's refusal was silent.
test("the team rejecting an offer tells the driver, and the customer's offers list updates", async () => {
  const { customer, driver, order, offer } = await offeredLongAgo();
  const res = await request(app).post(`/admin/orders/${order._id}/offers/${offer._id}/reject`).expect(200);
  assert.match(res.body.message, /إشعار للسائق/);

  const toDriver = emitted.find((e) => e.room === `user:${driver.id}` && e.event === 'offer_not_selected');
  assert.deepEqual(toDriver.data, { orderId: String(order._id), price: 20, byAdmin: true });
  const toCustomer = emitted.find((e) => e.room === `user:${customer.id}` && e.event === 'offer_withdrawn');
  assert.deepEqual(toCustomer.data, { orderId: String(order._id), offerId: String(offer._id), orderStatus: 'pending', byAdmin: true });

  const notice = await Notification.findOne({ userId: driver.id, type: 'offer_not_selected' }).lean();
  assert.equal(notice.title, 'رفض فريق Swifora عرض السعر');
  assert.match(notice.body, /20\.00 ₪/);
  assert.ok(notice.expireAt, 'it goes away like the other notices');
  // Nothing for the customer: the offer only leaves the list.
  assert.equal(await Notification.countDocuments({ userId: customer.id }), 0);
});

test('an order reopened long ago, with no offer since, still ends', async () => {
  const customer = await account('customer');
  await account('provider');
  const order = await openOrder(customer, { minutesAgo: 90 });
  await Order.updateOne({ _id: order._id }, { $set: { offersWaitFrom: ago(31) } });
  assert.equal(await sweep(), 1);
});

// Audit 2026-12-10: suspended because no driver can take it (here the only
// driver turned it down), the customer is told at once, once, with 15
// minutes to resend (the owner, 2026-12-10).
test('the last driver turning an order down tells the customer, once, with 15 minutes to resend', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer, { minutesAgo: 2 });

  await driver.as(request(app).post(`/api/provider/orders/${order._id}/reject`)).send({}).expect(200);

  const suspended = await Order.findById(order._id).lean();
  assert.equal(suspended.status, 'pending');
  assert.equal(suspended.offerSuspendedUntil - suspended.offerWindowExpiredAt, 15 * MINUTE);
  const notes = await Notification.find({ userId: customer.id, type: 'order_no_drivers' }).lean();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'لا يوجد سائقون متاحون لطلبك');
  assert.match(notes[0].body, /«Bread»/);
  assert.match(notes[0].body, /15 دقيقة/);
  assert.ok(emitted.some((e) => e.room === `user:${customer.id}` && e.event === 'order_status_changed'
    && e.data.orderId === order._id.toString()));

  // The sweep tells nobody again.
  assert.equal(await notifyOrdersWithoutDrivers({ io: app.get('io') }), 0);
  assert.equal(await Notification.countDocuments({ type: 'order_no_drivers' }), 1);
});

test('an order told "no offers" is not told "no drivers" too', async () => {
  const customer = await account('customer');
  await account('provider');
  await openOrder(customer, { minutesAgo: 31 });
  assert.equal(await sweep(), 1);
  assert.equal(await notifyOrdersWithoutDrivers({ io: app.get('io') }), 0);
  assert.equal(await Notification.countDocuments({ type: 'order_no_drivers' }), 0);
});
