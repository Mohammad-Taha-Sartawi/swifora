// A store owner orders a driver directly, like a customer (the owner,
// 2026-12-17): the order goes out from the store's place, drivers see the
// store's name, section, photo and stars, the store follows its offers and
// accepts one, and a store may send 10 orders in 10 minutes (customers 5).
// Real HTTP, real lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-direct';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-direct';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-store-direct';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const Notification = require('../src/models/Notification');
const lifecycle = require('../src/services/orderLifecycle');

const PASSWORD = 'Cedar!River2026#Strong';
const STORE_AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };
const emitted = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_direct_order'));
  await Promise.all([
    User.createIndexes(), Order.createIndexes(), Offer.createIndexes(),
    Store.createIndexes(), StoreSection.createIndexes(), Notification.createIndexes(),
  ]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: (room) => ({
      emit: (event, data) => emitted.push({ room, event, data }),
      except: () => ({ emit: (event, data) => emitted.push({ room, event, data }) }),
    }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
});

afterEach(async () => {
  emitted.length = 0;
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}),
    Store.deleteMany({}), StoreSection.deleteMany({}), Notification.deleteMany({}),
  ]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role, fields = {}) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: STORE_AREA,
    governorate: GOVERNORATE,
    publicId: String(70000 + n),
    phoneNumbers: [{ number: `05993000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...fields,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

/** A store account with its approved store («روما», حلويات, a photo). */
async function storeAccount(fields = {}) {
  const owner = await account('store', fields);
  const section = await StoreSection.create({ name: 'حلويات' });
  const store = await Store.create({
    userId: owner.id,
    name: 'روما',
    sectionId: section._id,
    phone: '0599123456',
    governorate: GOVERNORATE,
    area: STORE_AREA,
    location: { lat: 31.9038, lng: 35.2034 },
    logo: { url: 'https://cdn.example.test/roma.jpg' },
    ratingSum: 9,
    ratingCount: 2,
  });
  return { ...owner, store };
}

const ORDER = Object.freeze({
  type: 'product',
  description: '2 جرّة غاز و3 كرتونة حليب',
  phone: '0599123456',
  location: 'متجر روما - بديا',
  dropoff: { lat: 31.9038, lng: 35.2034 },
});

test('a store orders a driver: from its place, with its name and photo for drivers', async () => {
  // The store owner's account has no place of its own: the store's is used.
  const store = await storeAccount({ area: '', governorate: '' });
  const driver = await account('provider');

  const created = await store.as(request(app).post('/api/orders')).send(ORDER).expect(201);
  assert.equal(created.body.area, STORE_AREA);
  assert.equal(created.body.byStore.name, 'روما');
  assert.equal(created.body.byStore.sectionName, 'حلويات');
  assert.equal(String(created.body.byStore.storeId), String(store.store._id));

  // Drivers of the area are told, with the store's name (just after the
  // answer: the drivers left out are read first).
  for (let i = 0; i < 50 && !emitted.some((e) => e.event === 'new_order'); i += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  const live = emitted.find((e) => e.event === 'new_order');
  assert.ok(live, 'the order is announced to drivers');
  assert.equal(live.data.byStore.name, 'روما');

  // The driver's list: the store's photo and stars.
  const pending = await driver.as(request(app).get('/api/provider/pending-orders')).expect(200);
  const seen = pending.body.find((o) => String(o._id) === String(created.body._id));
  assert.ok(seen, 'the driver sees the order');
  assert.equal(seen.byStore.name, 'روما');
  assert.equal(seen.byStore.logoUrl, 'https://cdn.example.test/roma.jpg');
  assert.deepEqual(seen.byStore.rating, { average: 4.5, count: 2 });

  // The store lists it, sees the offer and accepts it, like a customer.
  const mine = await store.as(request(app).get('/api/orders')).expect(200);
  assert.deepEqual(mine.body.map((o) => String(o._id)), [String(created.body._id)]);
  const { offer } = await lifecycle.submitOffer({
    orderId: created.body._id, providerId: driver.id, price: 15, estimatedTime: 20,
  });
  const offers = await store.as(request(app).get(`/api/offers/order/${created.body._id}`)).expect(200);
  assert.equal(offers.body.length, 1);
  await store.as(request(app).post(`/api/offers/${offer._id}/accept`)).send({ price: 15 }).expect(200);
  const accepted = await Order.findById(created.body._id).lean();
  assert.equal(accepted.status, 'accepted');
  assert.equal(String(accepted.providerId), String(driver.id));

  // Its details, as the order's owner.
  const details = await store.as(request(app).get(`/api/orders/${created.body._id}`)).expect(200);
  assert.equal(details.body.byStore.name, 'روما');
});

test('a customer\'s order carries no store', async () => {
  const customer = await account('customer');
  const created = await customer.as(request(app).post('/api/orders')).send(ORDER).expect(201);
  assert.equal(created.body.byStore, null);
});

test('a store account without a store cannot order', async () => {
  const owner = await account('store');
  const res = await owner.as(request(app).post('/api/orders')).send(ORDER);
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'STORE_NOT_FOUND');
});

test('a store may send 10 orders in 10 minutes, a customer 5', async () => {
  const store = await storeAccount();
  for (let i = 0; i < 10; i += 1) {
    await store.as(request(app).post('/api/orders'))
      .send({ ...ORDER, description: `طلب ${i}` }).expect(201);
  }
  await store.as(request(app).post('/api/orders')).send({ ...ORDER, description: 'طلب 11' }).expect(429);

  const customer = await account('customer');
  for (let i = 0; i < 5; i += 1) {
    await customer.as(request(app).post('/api/orders'))
      .send({ ...ORDER, description: `طلب ${i}` }).expect(201);
  }
  await customer.as(request(app).post('/api/orders')).send({ ...ORDER, description: 'طلب 6' }).expect(429);
});
