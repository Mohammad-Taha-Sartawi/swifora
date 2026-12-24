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

/**
 * What the drivers were told of [orderId]. It goes just after the answer (the
 * drivers left out are read first), so one of an earlier test may come late.
 */
async function announced(orderId) {
  const told = () => emitted.filter((e) => e.event === 'new_order' && String(e.payload._id) === String(orderId));
  for (let i = 0; i < 100 && told().length === 0; i += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return told();
}

test('only the customer and the accepted driver see the exact place', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const other = await account('provider');

  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread and milk', phone: '0599123456', location: 'Main street', dropoff: POINT,
  }).expect(201);
  const orderId = created.body._id;
  assert.deepEqual(created.body.dropoff, ROUNDED);
  const told = await announced(orderId);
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

// The new order form, one per type (the owner, 2026-12-18): a ride and
// goods say where from; the exact start point stays private like the
// delivery point. Older apps still send the description alone.
test('a ride and goods: where from, how many, how big; the start point stays private', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const other = await account('provider');
  const START = { lat: 31.91, lng: 35.21 };

  // A ride needs where from and how many ride.
  const ride = { type: 'people', description: 'من: البيرة\nإلى: رام الله', phone: '0599123456', location: 'رام الله', details: '', vehicleKind: 'any' };
  const noStart = await customer.as(request(app).post('/api/orders')).send({ ...ride, passengers: 2 });
  assert.equal(noStart.status, 400);
  assert.equal(noStart.body.code, 'PICKUP_REQUIRED');
  const noCount = await customer.as(request(app).post('/api/orders')).send({ ...ride, pickup: 'البيرة' });
  assert.equal(noCount.body.code, 'PASSENGERS_REQUIRED');
  const tooFar = await customer.as(request(app).post('/api/orders')).send({ ...ride, pickup: 'البيرة', passengers: 2, pickupPoint: { lat: 48.85, lng: 2.35 } });
  assert.equal(tooFar.body.code, 'INVALID_PICKUP');

  const created = await customer.as(request(app).post('/api/orders')).send({
    ...ride, pickup: 'البيرة، شارع القدس', pickupPoint: START, passengers: 3,
    // Not for a ride: dropped.
    goodsSize: 'large', shopName: 'x',
  }).expect(201);
  const orderId = created.body._id;
  assert.equal(created.body.pickup, 'البيرة، شارع القدس');
  assert.equal(created.body.passengers, 3);
  assert.equal(created.body.goodsSize, null);
  assert.equal(created.body.shopName, '');

  // Told to drivers with where from and how many, without the point (a
  // ride's announcement first looks up the cars left out: vehicleMatch.js).
  const told = await announced(orderId);
  assert.ok(told.length > 0);
  for (const e of told) {
    assert.equal(e.payload.pickup, 'البيرة، شارع القدس');
    assert.equal(e.payload.passengers, 3);
    assert.equal(JSON.stringify(e.payload).includes('pickupPoint'), false);
  }
  const hasStart = (body) => JSON.stringify(body).includes('"pickupPoint"');
  const pending = (await other.as(request(app).get('/api/provider/pending-orders')).expect(200)).body;
  const listed = JSON.stringify(pending);
  assert.ok(listed.includes('البيرة، شارع القدس'));
  assert.equal(hasStart(pending), false);
  assert.equal(hasStart((await driver.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body), false);

  // Accepted: that driver gets the start point too.
  const sent = await driver.as(request(app).post('/api/offers')).send({ orderId, price: 20, estimatedTime: 15 }).expect(201);
  await customer.as(request(app).post(`/api/offers/${sent.body._id}/accept`)).expect(200);
  const mine = (await driver.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body;
  assert.deepEqual(mine.pickupPoint, START);
  const list = (await driver.as(request(app).get('/api/provider/orders')).expect(200)).body;
  assert.deepEqual(list.find((order) => order._id === orderId).pickupPoint, START);

  // Goods need what, and how big (other customers: a few orders a minute).
  const mover = await account('customer');
  const buyer = await account('customer');
  const goods = { type: 'goods', description: 'من: جنين', phone: '0599123456', location: 'نابلس', pickup: 'جنين', details: 'ثلاجة' };
  const noSize = await mover.as(request(app).post('/api/orders')).send(goods);
  assert.equal(noSize.body.code, 'GOODS_SIZE_REQUIRED');
  const noWhat = await mover.as(request(app).post('/api/orders')).send({ ...goods, details: '', goodsSize: 'small' });
  assert.equal(noWhat.body.code, 'DESCRIPTION_REQUIRED');
  const load = await mover.as(request(app).post('/api/orders')).send({ ...goods, goodsSize: 'large', loadingHelp: true, passengers: 2 }).expect(201);
  assert.equal(load.body.goodsSize, 'large');
  assert.equal(load.body.loadingHelp, true);
  assert.equal(load.body.passengers, null);

  // A product: the shop, optional.
  const product = await buyer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'دوا\nمن محل: صيدلية', phone: '0599123456', location: 'الطيرة', details: 'دوا', shopName: 'صيدلية',
  }).expect(201);
  assert.equal(product.body.shopName, 'صيدلية');
  assert.equal(product.body.pickup, '');

  // An older app: the description alone, as before.
  const older = await buyer.as(request(app).post('/api/orders')).send({
    type: 'people', description: 'من البيرة لرام الله', phone: '0599123456', location: 'رام الله',
  }).expect(201);
  assert.equal(older.body.details, null);
  assert.equal(older.body.passengers, null);

  // The dashboard shows the answers.
  const admin = (await request(app).get(`/admin/orders/${orderId}`).expect(200)).body;
  const shown = JSON.stringify(admin);
  assert.ok(shown.includes('البيرة، شارع القدس'));
  assert.ok(shown.includes('"passengers":3'));
});
