// The additions before the public launch (the owner, 2026-12-18): favourite
// stores, a store's preparation time, its sales report, the delivery photo,
// the emergency button and «شارك رحلتي». The real app routes on a real
// MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-launch-additions';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-launch-additions';

const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');

const PASSWORD = 'Olive!Branch2026#Launch';
const RAMALLAH = 'رام الله والبيرة';

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_launch_additions'));
  await Promise.all([User.createIndexes(), Store.createIndexes(), StoreSection.createIndexes(),
    StoreOrder.createIndexes(), AppFeature.createIndexes()]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/stores', require('../src/routes/stores'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all([User, Store, StoreSection, StoreOrder, AppFeature]
    .map((model) => model.collection.deleteMany({})));
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.18.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role, extra = {}) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@launch.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(70000 + accountCount),
    ...extra,
  });
}

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

async function makeStore(name = 'مطعم الزيتون', { open = true } = {}) {
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مطاعم' },
    { $setOnInsert: { name: 'مطاعم' } },
    { upsert: true, returnDocument: 'after' },
  );
  const user = await account('store');
  const store = await Store.create({
    userId: user._id,
    name,
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open,
  });
  return { store, user, section };
}

async function customer() {
  const user = await account('customer');
  return { user, token: await signIn(user) };
}

const bearer = (call, token) => call.set('Authorization', `Bearer ${token}`);

// ------------------------------------------------------------------
// Favourite stores
// ------------------------------------------------------------------
test('favourites: ♡ adds a store to the front, again keeps one copy, the page says so', async () => {
  const { token } = await customer();
  const first = await makeStore('مطعم الزيتون');
  const second = await makeStore('حلويات الأقصى');

  const empty = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(empty.body.stores, []);

  const page = await bearer(request(app).get(`/api/stores/${first.store._id}`), token).expect(200);
  assert.equal(page.body.store.favorite, false);

  for (const { store } of [first, second, first]) {
    const res = await bearer(request(app).put(`/api/stores/${store._id}/favorite`), token).expect(200);
    assert.equal(res.body.favorite, true);
  }
  const list = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(list.body.stores.map((store) => store.name), ['مطعم الزيتون', 'حلويات الأقصى']);
  assert.equal(list.body.stores[0].sectionName, 'مطاعم');

  const liked = await bearer(request(app).get(`/api/stores/${first.store._id}`), token).expect(200);
  assert.equal(liked.body.store.favorite, true);
});

test('favourites: ♡ again takes it out; a gone or unknown store is never listed', async () => {
  const { token } = await customer();
  const kept = await makeStore('مطعم الزيتون');
  const frozen = await makeStore('مخبز القدس');
  for (const { store } of [kept, frozen]) {
    await bearer(request(app).put(`/api/stores/${store._id}/favorite`), token).expect(200);
  }
  // The second store's account is frozen: hidden, still saved.
  await User.updateOne({ _id: frozen.user._id }, { status: 'blocked' });
  let list = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(list.body.stores.map((store) => store.name), ['مطعم الزيتون']);

  const removed = await bearer(request(app).delete(`/api/stores/${kept.store._id}/favorite`), token).expect(200);
  assert.equal(removed.body.favorite, false);
  list = await bearer(request(app).get('/api/stores/favorites'), token).expect(200);
  assert.deepEqual(list.body.stores, []);

  await bearer(request(app).put(`/api/stores/${new mongoose.Types.ObjectId()}/favorite`), token).expect(404);
  await bearer(request(app).put('/api/stores/not-an-id/favorite'), token).expect(404);
});

test('favourites: only customers; another customer has their own list', async () => {
  const { store, user: owner } = await makeStore();
  const storeToken = await signIn(owner);
  await bearer(request(app).put(`/api/stores/${store._id}/favorite`), storeToken).expect(403);
  await request(app).get('/api/stores/favorites').expect(401);

  const a = await customer();
  const b = await customer();
  await bearer(request(app).put(`/api/stores/${store._id}/favorite`), a.token).expect(200);
  const other = await bearer(request(app).get('/api/stores/favorites'), b.token).expect(200);
  assert.deepEqual(other.body.stores, []);
});
