// An order whose last open offer disappears must not stay 'offered'
// ("offers received") forever. That happened when the driver became busy
// with another order (their other offers are cancelled), when the customer
// tried to accept a driver who had just become busy, and when the driver's
// account was deleted: the customer waited for offers that no longer existed
// and no sweep ever ended the order. Now such an order goes back to 'pending'
// and follows its normal path; the 30-second sweep also reopens any order
// already stuck. Real HTTP, real lifecycle service, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-stuck-offered';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-stuck-offered';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-stuck-offered';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const RejectedOrder = require('../src/models/RejectedOrder');
const AccountActivity = require('../src/models/AccountActivity');
const lifecycle = require('../src/services/orderLifecycle');
const { permanentlyDeleteAccount } = require('../src/services/accountDeletion');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.103.${ip}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_stuck_offered'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Notification.createIndexes(),
    RejectedOrder.createIndexes(), AccountActivity.init()]);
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
});

afterEach(async () => {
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
    publicId: String(63000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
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
    sentToDriversAt: new Date(),
  });
}

async function offerOn(driver, orderId, price = 20) {
  const res = await driver.as(request(app).post('/api/offers'))
    .send({ orderId: orderId.toString(), price, estimatedTime: 15 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return Offer.findOne({ orderId, providerId: driver.id }).lean();
}

const accept = (customer, offer) => customer.as(request(app).post(`/api/offers/${offer._id}/accept`));
const orderState = (id) => Order.findById(id).select('status offerSuspendedUntil').lean();

test('accepting a driver elsewhere reopens their other order when it has no other offer', async () => {
  const driver = await account('provider');
  await account('provider'); // another driver can still answer, so no suspension
  const firstCustomer = await account('customer');
  const secondCustomer = await account('customer');
  const first = await openOrder(firstCustomer);
  const second = await openOrder(secondCustomer);

  const firstOffer = await offerOn(driver, first._id);
  await offerOn(driver, second._id);
  assert.equal((await orderState(second._id)).status, 'offered');

  await accept(firstCustomer, firstOffer).expect(200);

  const after = await orderState(second._id);
  assert.equal(after.status, 'pending');
  assert.equal(after.offerSuspendedUntil, null);
  assert.equal((await orderState(first._id)).status, 'accepted');
});

test('the other order stays offered while another driver still has an open offer on it', async () => {
  const driver = await account('provider');
  const otherDriver = await account('provider');
  const firstCustomer = await account('customer');
  const secondCustomer = await account('customer');
  const first = await openOrder(firstCustomer);
  const second = await openOrder(secondCustomer);

  const firstOffer = await offerOn(driver, first._id);
  await offerOn(driver, second._id);
  await offerOn(otherDriver, second._id, 25);

  await accept(firstCustomer, firstOffer).expect(200);

  assert.equal((await orderState(second._id)).status, 'offered');
});

test('accepting a driver who just became busy reopens the order', async () => {
  const driver = await account('provider');
  await account('provider');
  const customer = await account('customer');
  const order = await openOrder(customer);
  const offer = await offerOn(driver, order._id);
  // The driver is held by an order accepted elsewhere.
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: new Date(Date.now() + 60 * 60 * 1000) } });

  const res = await accept(customer, offer);
  assert.equal(res.status, 409);

  assert.equal((await Offer.findById(offer._id).lean()).status, 'rejected');
  assert.equal((await orderState(order._id)).status, 'pending');
});

test('deleting the only driver who offered reopens the order', async () => {
  const driver = await account('provider');
  await account('provider');
  const customer = await account('customer');
  const order = await openOrder(customer);
  await offerOn(driver, order._id);

  await permanentlyDeleteAccount(await User.findById(driver.id));

  assert.equal((await orderState(order._id)).status, 'pending');
});

test('the sweep reopens orders already stuck in offered and leaves live ones', async () => {
  const driver = await account('provider');
  await account('provider');
  const customer = await account('customer');
  const live = await openOrder(customer);
  await offerOn(driver, live._id);
  // Stuck before this fix: 'offered' with only a cancelled offer left.
  const stuck = await Order.create({
    customerId: customer.id, type: 'product', description: 'Milk', phone: '0590000012',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'offered',
    sentToDriversAt: new Date(),
  });
  await Offer.create({
    orderId: stuck._id, providerId: driver.id, price: 30, status: 'rejected',
    rejectionReason: 'provider_unavailable', rejectedAt: new Date(),
  });

  const reopened = await lifecycle.reopenOrdersWithoutLiveOffers();

  assert.deepEqual(reopened.map(String), [stuck._id.toString()]);
  assert.equal((await orderState(stuck._id)).status, 'pending');
  assert.equal((await orderState(live._id)).status, 'offered');
  // A second sweep finds nothing more to do.
  assert.deepEqual(await lifecycle.reopenOrdersWithoutLiveOffers(), []);
});

test('with no driver left to answer, the stuck order is suspended instead', async () => {
  const driver = await account('provider');
  const customer = await account('customer');
  const stuck = await Order.create({
    customerId: customer.id, type: 'product', description: 'Milk', phone: '0590000012',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'offered',
    sentToDriversAt: new Date(),
  });
  // The only driver is busy with another order.
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: new Date(Date.now() + 60 * 60 * 1000) } });

  await lifecycle.reopenOrdersWithoutLiveOffers();

  const after = await orderState(stuck._id);
  assert.equal(after.status, 'pending');
  assert.ok(after.offerSuspendedUntil instanceof Date);
});
