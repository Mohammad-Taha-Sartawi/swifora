// The exact delivery place on the map (the owner, 2026-12-10): a customer
// may set it with a new order; only the customer and the driver whose offer
// was accepted ever see it (drivers still pricing the order see the written
// address only). A point outside Palestine is refused. Real HTTP, real
// routes, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-dropoff';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-dropoff';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-dropoff';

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
  await mongoose.connect(replSet.getUri('swifora_dropoff'));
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


const POINT = { lat: 31.9038412, lng: 35.2034199 };
const ROUNDED = { lat: 31.90384, lng: 35.20342 };
const hasDropoff = (body) => JSON.stringify(body).includes('"dropoff"');

test('only the customer and the accepted driver see the exact place', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const other = await account('provider');

  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread and milk', phone: '0599123456', location: 'Main street', dropoff: POINT,
  }).expect(201);
  const orderId = created.body._id;
  assert.deepEqual(created.body.dropoff, ROUNDED);
  const told = emitted.filter((e) => e.event === 'new_order');
  assert.ok(told.length > 0, 'the drivers were told');
  for (const e of told) assert.equal(hasDropoff(e.payload), false, 'the new-order event carries no point');

  // Drivers pricing it: the written address only.
  const pending = (await other.as(request(app).get('/api/provider/pending-orders')).expect(200)).body;
  assert.ok(JSON.stringify(pending).includes(orderId), 'the order is on the new-orders list');
  assert.equal(hasDropoff(pending), false);
  assert.equal(hasDropoff((await driver.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body), false);

  // Accepted: that driver gets the point, on the order and in their list.
  const sent = await driver.as(request(app).post('/api/offers')).send({ orderId, price: 20, estimatedTime: 15 }).expect(201);
  await customer.as(request(app).post(`/api/offers/${sent.body._id}/accept`)).expect(200);
  const mine = (await driver.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body;
  assert.deepEqual(mine.dropoff, ROUNDED);
  const list = (await driver.as(request(app).get('/api/provider/orders')).expect(200)).body;
  assert.deepEqual(list.find((order) => order._id === orderId).dropoff, ROUNDED);

  // The customer following the driver: the point beside the driver.
  const tracked = (await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body;
  assert.deepEqual(tracked.dropoff, ROUNDED);

  // Another driver never does.
  assert.equal((await other.as(request(app).get(`/api/orders/${orderId}`))).status, 403);
});

test('a point outside Palestine is refused; no point is fine', async () => {
  const customer = await account('customer');
  const send = (dropoff) => customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread', phone: '0599123456', location: 'Main street', dropoff,
  });
  for (const bad of [{ lat: 0, lng: 0 }, { lat: 35.2, lng: 31.9 }, 'here', [31.9, 35.2], { lat: 'x', lng: 35.2 }]) {
    const res = await send(bad);
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.body.code, 'INVALID_DROPOFF');
  }
  assert.equal(await Order.countDocuments({}), 0);

  // Another customer (new orders are limited per minute).
  const other = await account('customer');
  const plain = await other.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread', phone: '0599123456', location: 'Main street',
  }).expect(201);
  assert.equal(plain.body.dropoff, null);
  const stored = await Order.findById(plain.body._id).select('+dropoff').lean();
  assert.equal(stored.dropoff, null);
});
