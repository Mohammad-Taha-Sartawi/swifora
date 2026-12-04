// Review finding 14 (2026-12-04): resending an order closed the drivers'
// open offers on it without a word, and those drivers could never offer on
// it again (the order stayed hidden from them, a new offer was refused).
// Owner decision: they may offer again. Now they are told their offer was
// closed, the order shows in their list again and a new offer is taken.
// Real HTTP, real lifecycle service, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-resend-offers';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-resend-offers';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-resend-offers';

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
const from = () => { ip += 1; return `198.51.105.${ip}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_resend_offers'));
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
    publicId: String(65000 + n),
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

test('a resent order tells the drivers their offer closed and takes a new offer from them', async () => {
  const driver = await account('provider');
  const other = await account('provider');
  const customer = await account('customer');
  const order = await openOrder(customer);
  const first = await offerOn(driver, order._id, 20);
  await offerOn(other, order._id, 25);

  const resent = await customer.as(request(app).post(`/api/offers/${order._id}/resend`));
  assert.equal(resent.status, 200, JSON.stringify(resent.body));
  assert.equal((await Offer.findById(first._id).lean()).rejectionReason, 'order_reset');

  // Each driver is told once.
  for (const who of [driver, other]) {
    const notices = await Notification.find({ userId: who.id, type: 'order_resent' }).lean();
    assert.equal(notices.length, 1);
    assert.equal(String(notices[0].orderId), String(order._id));
    assert.match(notices[0].body, /أعاد الزبون إرسال الطلب، فأُغلق عرض سعرك عليه/);
  }
  assert.equal(await Notification.countDocuments({ userId: customer.id, type: 'order_resent' }), 0);

  // The order is in the driver's list again and a new offer is taken.
  const listed = await driver.as(request(app).get('/api/provider/pending-orders'));
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const ids = (listed.body.orders || listed.body).map((o) => String(o._id));
  assert.ok(ids.includes(String(order._id)), 'the resent order shows to the driver again');
  const again = await offerOn(driver, order._id, 18);
  assert.equal(again.status, 'pending');
  assert.equal(again.price, 18);
  assert.equal(await Offer.countDocuments({ orderId: order._id, providerId: driver.id }), 1);
});

test('a driver whose offer closed on resend may still turn the order down', async () => {
  const driver = await account('provider');
  const customer = await account('customer');
  const order = await openOrder(customer);
  await offerOn(driver, order._id);
  assert.equal((await customer.as(request(app).post(`/api/offers/${order._id}/resend`))).status, 200);

  const declined = await driver.as(request(app).post(`/api/provider/orders/${order._id}/reject`));
  assert.ok(declined.status < 300, JSON.stringify(declined.body));
});
