// Review finding 13 (2026-12-04): a customer could accept the open offer of
// a driver who had since switched off or been frozen for unpaid commission:
// the acceptance only checked that the account was active, so the order went
// to a driver who was not working. Now such an offer is hidden from the
// customer and cannot be accepted while the driver is away; it counts again
// when they come back. Real HTTP, real lifecycle service, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-unavailable-driver';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-unavailable-driver';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-unavailable-driver';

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
const { deleteAccount } = require('../src/services/accountDeletion');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.104.${ip}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_unavailable_driver'));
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
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/provider', require('../src/routes/provider'));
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
    publicId: String(64000 + n),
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

const listed = async (customer, orderId) => {
  const res = await customer.as(request(app).get(`/api/offers/order/${orderId}`));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const switchTo = async (driver, available) => {
  const res = await driver.as(request(app).put('/api/provider/availability')).send({ available });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};

test('the offer of a driver who switched off is hidden and cannot be accepted until they switch on', async () => {
  const driver = await account('provider');
  const customer = await account('customer');
  const order = await openOrder(customer);
  const offer = await offerOn(driver, order._id);
  assert.equal((await listed(customer, order._id)).length, 1);

  await switchTo(driver, false);
  const refused = await accept(customer, offer);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'PROVIDER_UNAVAILABLE');
  assert.equal((await orderState(order._id)).status, 'offered', 'the order is not given to the driver');
  assert.equal((await Offer.findById(offer._id).lean()).status, 'pending', 'the offer waits for the driver');
  assert.equal((await User.findById(driver.id).lean()).blockedUntil, null, 'the driver is not held');
  assert.deepEqual(await listed(customer, order._id), [], 'the customer does not see it');

  await switchTo(driver, true);
  const shown = await listed(customer, order._id);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].providerId.isAvailable, undefined, 'the driver\'s state is not sent to the customer');
  assert.equal(shown[0].providerId.commissionBilling, undefined);
  const accepted = await accept(customer, offer);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal((await orderState(order._id)).status, 'accepted');
});

test('the offer of a driver frozen for unpaid commission is hidden and cannot be accepted', async () => {
  const driver = await account('provider');
  const customer = await account('customer');
  const order = await openOrder(customer);
  const offer = await offerOn(driver, order._id);
  // Frozen the way the billing cycle does it: still active and switched on.
  await User.updateOne({ _id: driver.id }, { $set: { 'commissionBilling.frozenAt': new Date() } });

  assert.deepEqual(await listed(customer, order._id), []);
  const refused = await accept(customer, offer);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.code, 'PROVIDER_UNAVAILABLE');
  assert.equal((await orderState(order._id)).status, 'offered');

  // Paid and unfrozen: the offer counts again.
  await User.updateOne({ _id: driver.id }, { $set: { 'commissionBilling.frozenAt': null } });
  assert.equal((await listed(customer, order._id)).length, 1);
  assert.equal((await accept(customer, offer)).status, 200);
});

// Full-app review (2026-12-09): the driver's number never reached the
// customer, because the offer read a "phone" field drivers do not have.
test('the customer sees the driver\'s main number, hidden in part until they accept the offer', async () => {
  const driver = await account('provider');
  const customer = await account('customer');
  const order = await openOrder(customer);
  const offer = await offerOn(driver, order._id);
  const number = (await User.findById(driver.id).lean()).phoneNumbers[0].number;

  const before = (await listed(customer, order._id))[0].providerId;
  assert.equal(before.phone, `${number.slice(0, -3)}***`);
  assert.equal(before.phoneNumbers, undefined, 'the driver\'s other numbers are not sent');

  const accepted = await accept(customer, offer);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal((await listed(customer, order._id))[0].providerId.phone, number);
});

// Full-app review (2026-12-09): cancelled orders were left out of the
// customer's list, so «لم تتم» never showed them.
test('the customer\'s orders list keeps their cancelled orders', async () => {
  const customer = await account('customer');
  const open = await openOrder(customer);
  const cancelled = await Order.create({
    customerId: customer.id, type: 'product', description: 'Milk', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'cancelled',
  });
  const res = await customer.as(request(app).get('/api/orders'));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const byId = new Map(res.body.map((o) => [String(o._id), o.status]));
  assert.equal(byId.get(String(open._id)), 'pending');
  assert.equal(byId.get(String(cancelled._id)), 'cancelled');
});
