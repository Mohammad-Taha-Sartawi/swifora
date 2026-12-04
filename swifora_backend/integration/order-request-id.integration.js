// Review finding 16 (2026-12-04): when the answer to a new order was lost
// and the customer sent it again, a second order was made. The app now sends
// one id per order (requestId); the same id again returns the order already
// made. Real HTTP, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-order-request-id';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-order-request-id';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-order-request-id';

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
const from = () => { ip += 1; return `198.51.106.${ip}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_order_request_id'));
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
    publicId: String(67000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

const newOrder = (customer, fields = {}) => customer.as(request(app).post('/api/orders')).send({
  type: 'product', description: 'Bread', phone: '0599000011', location: 'Main street', ...fields,
});

test('the same order sent again returns the one already made', async () => {
  const customer = await account('customer');
  const requestId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const first = await newOrder(customer, { requestId });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.clientRequestId, undefined, 'the id is not sent back');

  const again = await newOrder(customer, { requestId });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(String(again.body._id), String(first.body._id));
  assert.equal(await Order.countDocuments({ customerId: customer.id }), 1);

  // Another order (another id, or none) is a new one.
  assert.equal((await newOrder(customer, { requestId: 'ffffffffffffffffffffffffffffffff' })).status, 201);
  assert.equal((await newOrder(customer)).status, 201);
  assert.equal((await newOrder(customer)).status, 201);
  assert.equal(await Order.countDocuments({ customerId: customer.id }), 4);

  // Another customer's id is theirs alone.
  const other = await account('customer');
  assert.equal((await newOrder(other, { requestId })).status, 201);
});

test('two copies sent at once make one order', async () => {
  await Order.syncIndexes();
  const customer = await account('customer');
  const requestId = '0123456789abcdef0123456789abcdef';
  const answers = await Promise.all([newOrder(customer, { requestId }), newOrder(customer, { requestId })]);
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 201]);
  assert.equal(String(answers[0].body._id), String(answers[1].body._id));
  assert.equal(await Order.countDocuments({ customerId: customer.id }), 1);
});
