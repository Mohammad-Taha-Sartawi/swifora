// A price offer stays open for three minutes. When it runs out the driver
// sees the order again and may send a new offer (owner decision); only the
// driver's own "reject" keeps them away from an order for good.
// Real HTTP, real lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-reoffer';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-reoffer';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-reoffer';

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
const RejectedOrder = require('../src/models/RejectedOrder');
const AccountActivity = require('../src/models/AccountActivity');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.102.${ip}`; };
const emitted = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_offer_reoffer'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Notification.createIndexes(),
    RejectedOrder.createIndexes(), AccountActivity.init()]);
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
  app.use('/api/orders', require('../src/routes/orders'));
});

afterEach(async () => {
  emitted.length = 0;
  await Promise.all([User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), Notification.deleteMany({}),
    RejectedOrder.deleteMany({}), AccountActivity.deleteMany({})]);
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
    publicId: String(62000 + n),
    phoneNumbers: [{ number: `05994000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}


function openOrder(customer) {
  return Order.create({
    customerId: customer.id, type: 'product', description: 'Bread', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'pending',
  });
}

const offerOn = (driver, orderId, price = 20) => driver.as(request(app).post('/api/offers'))
  .send({ orderId: orderId.toString(), price, estimatedTime: 15 });
const pendingFor = async (driver) => (await driver.as(request(app).get('/api/provider/pending-orders')).expect(200))
  .body.map((o) => o._id);

// Runs the expiry sweep as if the driver's open offer had just run out.
async function runOut(orderId, driverId) {
  await Offer.updateOne({ orderId, providerId: driverId, status: 'pending' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  await lifecycle.expireStaleOffers();
}

test('a price offer stays open for three minutes', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer);
  const before = Date.now();
  await offerOn(driver, order._id).expect(201);
  const offer = await Offer.findOne({ orderId: order._id }).lean();
  const open = offer.expiresAt.getTime() - before;
  assert.ok(open >= 3 * 60 * 1000 - 1000 && open <= 3 * 60 * 1000 + 5000, `open for ${open} ms`);
});

test('a driver whose offer ran out sees the order again and may offer again', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer);
  await offerOn(driver, order._id).expect(201);
  assert.ok(!(await pendingFor(driver)).includes(order._id.toString()), 'hidden while the offer is open');

  await runOut(order._id, driver.id);
  // Kept for the driver's report, but the order is open to them again and,
  // as they can still offer, the order is not closed for want of drivers.
  assert.equal((await RejectedOrder.findOne({ orderId: order._id, providerId: driver.id }).lean()).reason, 'offer_expired');
  const reopened = await Order.findById(order._id).lean();
  assert.equal(reopened.status, 'pending');
  assert.equal(reopened.offerSuspendedUntil, null);
  assert.ok((await pendingFor(driver)).includes(order._id.toString()));
  const detail = await driver.as(request(app).get(`/api/orders/${order._id}`)).expect(200);
  assert.equal(detail.body.rejected, false);

  await offerOn(driver, order._id, 18).expect(201);
  assert.equal((await Order.findById(order._id).lean()).status, 'offered');
  assert.equal(await RejectedOrder.countDocuments({ orderId: order._id }), 0, 'the new offer replaces the record');
  assert.equal((await Offer.findOne({ orderId: order._id, status: 'pending' }).lean()).price, 18);

  // Each run-out is logged once.
  await runOut(order._id, driver.id);
  assert.equal(await AccountActivity.countDocuments({ orderId: order._id, type: 'offer_expired' }), 2);
});

test('a driver who rejected the order is still kept away from it', async () => {
  const customer = await account('customer');
  const offered = await account('provider');
  const rejecting = await account('provider');
  const order = await openOrder(customer);

  await offerOn(offered, order._id).expect(201);
  await runOut(order._id, offered.id);
  // Rejecting after the offer ran out turns the record into a rejection.
  await offered.as(request(app).post(`/api/provider/orders/${order._id}/reject`)).expect(200);
  await rejecting.as(request(app).post(`/api/provider/orders/${order._id}/reject`)).expect(200);

  for (const driver of [offered, rejecting]) {
    assert.ok(!(await pendingFor(driver)).includes(order._id.toString()));
    const refused = await offerOn(driver, order._id).expect(409);
    assert.equal(refused.body.code, 'OFFER_NOT_AVAILABLE');
  }
  assert.equal((await RejectedOrder.findOne({ orderId: order._id, providerId: offered.id }).lean()).reason, 'driver_rejected');
});
