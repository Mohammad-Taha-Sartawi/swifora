// The search at the top of تسوّق (the owner, 2026-12-12): a customer finds
// a store by name in every shown section and every governorate, two
// letters at least, the Arabic letters written either way matching; open
// stores first, each with its section's name, in pages of 20. The real app
// routes (sign-in, /api/stores) on a real MongoDB in memory.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-search';

const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');
const { setStoresEnabled } = require('../src/services/storeFeature');

const PASSWORD = 'Fig!Garden2026#Search';
const RAMALLAH = 'رام الله والبيرة';

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_search'));
  await Promise.all([User.createIndexes(), Store.createIndexes(), StoreSection.createIndexes(), AppFeature.createIndexes()]);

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
  await Promise.all([
    User.collection.deleteMany({}),
    Store.collection.deleteMany({}),
    StoreSection.collection.deleteMany({}),
    AppFeature.collection.deleteMany({}),
  ]);
});

let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.9.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role, { status = 'active', deleted = false } = {}) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@search.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status,
    deleted,
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(80000 + accountCount),
  });
}

async function shop(section, name, { governorate = RAMALLAH, open, owner } = {}) {
  const user = owner || await account('store');
  return Store.create({
    userId: user._id,
    name,
    sectionId: section._id,
    phone: '0599123456',
    governorate,
    area: 'Al-Bireh',
    location: { lat: 31.9, lng: 35.2 },
    ...(open === undefined ? {} : { open }),
  });
}

async function signIn(user, role) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

const search = (token, query) => request(app).get('/api/stores/search').query(query).set('Authorization', `Bearer ${token}`);
const names = (res) => res.body.stores.map((store) => store.name);

test('a customer finds stores by name in every section and governorate, open ones first, each with its section', async () => {
  await setStoresEnabled(true);
  const food = await StoreSection.create({ name: 'مطاعم' });
  const sweets = await StoreSection.create({ name: 'حلويات' });
  const hidden = await StoreSection.create({ name: 'قسم مخفي', active: false });
  const ahmad = await shop(food, 'مطعم أحمد', { governorate: 'نابلس' });
  await shop(sweets, 'حلويات احمد', { open: true });
  await shop(food, 'مطعم الزيتون', { open: true });
  await shop(hidden, 'متجر أحمد المخفي', { open: true });
  await shop(food, 'مطعم أحمد الموقوف', { open: true, owner: await account('store', { status: 'blocked' }) });
  await shop(food, 'مطعم أحمد المحذوف', { open: true, owner: await account('store', { deleted: true }) });
  const token = await signIn(await account('customer'), 'customer');

  // أحمد finds احمد too; a hidden section's and a blocked or deleted
  // owner's stores are not shown; the open one first.
  const found = await search(token, { q: 'أحمد' }).expect(200);
  assert.equal(found.body.enabled, true);
  assert.equal(found.body.total, 2);
  assert.deepEqual(names(found), ['حلويات احمد', 'مطعم أحمد']);
  assert.deepEqual(found.body.stores.map((store) => store.sectionName), ['حلويات', 'مطاعم']);
  // The same store as the section's list shows it.
  const listed = await request(app).get('/api/stores/list').query({ sectionId: String(food._id), q: 'مطعم أحمد' })
    .set('Authorization', `Bearer ${token}`).expect(200);
  assert.deepEqual(found.body.stores[1], listed.body.stores.find((store) => store.id === String(ahmad._id)));

  // The other spellings, and case.
  assert.deepEqual(names(await search(token, { q: 'احمد' }).expect(200)), ['حلويات احمد', 'مطعم أحمد']);
  assert.deepEqual(names(await search(token, { q: '  الزيتون ' }).expect(200)), ['مطعم الزيتون']);
  assert.equal((await search(token, { q: 'لا يوجد' }).expect(200)).body.total, 0);
  // Typed text is never a pattern.
  assert.equal((await search(token, { q: '.*' }).expect(200)).body.total, 0);
});

test('letters people write either way match: ة/ه and ى/ي', async () => {
  await setStoresEnabled(true);
  const sweets = await StoreSection.create({ name: 'حلويات' });
  await shop(sweets, 'حلويات الزهرة');
  await shop(sweets, 'مخبز المستشفى');
  const token = await signIn(await account('customer'), 'customer');
  assert.deepEqual(names(await search(token, { q: 'الزهره' }).expect(200)), ['حلويات الزهرة']);
  assert.deepEqual(names(await search(token, { q: 'مستشفي' }).expect(200)), ['مخبز المستشفى']);
});

test('two letters at least; only a customer searches; nothing while the stores are off', async () => {
  await setStoresEnabled(true);
  const food = await StoreSection.create({ name: 'مطاعم' });
  const store = await shop(food, 'مطعم الزيتون', { open: true });
  const token = await signIn(await account('customer'), 'customer');

  for (const q of [undefined, '', ' م ', 'م']) {
    const short = await search(token, q === undefined ? {} : { q }).expect(400);
    assert.equal(short.body.code, 'SEARCH_TOO_SHORT');
  }
  assert.deepEqual(names(await search(token, { q: 'مط' }).expect(200)), ['مطعم الزيتون']);

  const storeToken = await signIn(await User.findById(store.userId), 'store');
  await search(storeToken, { q: 'مطعم' }).expect(403);
  await request(app).get('/api/stores/search').query({ q: 'مطعم' }).expect(401);

  await setStoresEnabled(false);
  const off = await search(token, { q: 'مطعم' }).expect(200);
  assert.deepEqual([off.body.enabled, off.body.stores], [false, []]);
});

test('the results come in pages of 20', async () => {
  await setStoresEnabled(true);
  const food = await StoreSection.create({ name: 'مطاعم' });
  const sweets = await StoreSection.create({ name: 'حلويات' });
  for (let n = 0; n < 21; n += 1) await shop(n % 2 ? food : sweets, `فرع ${String(n).padStart(2, '0')}`);
  const token = await signIn(await account('customer'), 'customer');
  const page1 = await search(token, { q: 'فرع' }).expect(200);
  assert.deepEqual([page1.body.stores.length, page1.body.total, page1.body.pages], [20, 21, 2]);
  const page2 = await search(token, { q: 'فرع', page: 2, pageSize: 100 }).expect(200);
  assert.deepEqual(names(page2), ['فرع 20']);
});
