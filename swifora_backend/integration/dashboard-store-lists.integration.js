// The dashboard's stores pages (audit of 2026-12-23): the open and closed
// stores apart, an open store no phone of whose account gets the orders'
// notifications, the search over the stores' orders, and the customers
// behind the home page's cards. Real routes on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const PushToken = require('../src/models/PushToken');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const User = require('../src/models/User');

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_dashboard_store_lists'));
  app = express();
  app.use(express.json());
  const admin = { id: String(new mongoose.Types.ObjectId()), isOwner: true, permissions: [] };
  app.use((req, _res, next) => { req.adminUser = admin; req.session = { admin: { id: admin.id } }; next(); });
  app.use('/admin/stores', require('../src/routes/adminStores'));
  app.use('/admin/users', require('../src/routes/adminUsers'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(() => Promise.all([User, Store, StoreOrder, PushToken].map((model) => model.collection.deleteMany({}))));

let count = 0;
async function account(role, fullName, extra = {}) {
  count += 1;
  return User.create({
    fullName, email: `a${count}@example.test`, password: 'x', role, status: 'active', publicId: String(80000 + count), ...extra,
  });
}
const sectionId = new mongoose.Types.ObjectId();
async function store(name, { open = true, phone = false, owner = {} } = {}) {
  const user = await account('store', `صاحب ${name}`, owner);
  if (phone) await PushToken.create({ userId: user._id, token: `t-${name}`, platform: 'android' });
  const { insertedId } = await Store.collection.insertOne({
    name, userId: user._id, sectionId, open, phone: `05990000${String(count).padStart(2, '0')}`,
    governorate: 'نابلس', area: 'حوارة', location: { lat: 32.15, lng: 35.25 }, approvedAt: new Date(), createdAt: new Date(),
  });
  return { _id: insertedId, userId: user._id };
}
async function storeOrder(shop, customer, extra = {}) {
  const { insertedId } = await StoreOrder.collection.insertOne({
    storeId: shop._id, customerId: customer._id, description: 'خبز', phone: '059 911 2233', location: 'حوارة', status: 'pending', createdAt: new Date(), ...extra,
  });
  return String(insertedId);
}
const get = (url, query = {}) => request(app).get(url).query(query).expect(200).then((res) => res.body);

test('an open store without a phone for its notifications is marked, and stays open', async () => {
  const silent = await store('مشاوي');
  const reached = await store('مخبز', { phone: true });
  await store('مسكّر', { open: false });
  await store('متجر العرض', { owner: { demoKitId: new mongoose.Types.ObjectId() } });

  const { stores } = await get('/admin/stores');
  assert.deepEqual(Object.fromEntries(stores.map((row) => [row.name, row.openWithoutPhone])), {
    مشاوي: true, مخبز: false, مسكّر: false, 'متجر العرض': false,
  });
  const file = (await get(`/admin/stores/${silent._id}`)).store;
  assert.equal(file.openWithoutPhone, true);
  assert.equal(file.open, true);
  assert.equal((await get(`/admin/stores/${reached._id}`)).store.openWithoutPhone, false);
});

test('the open and the closed stores apart, as the home cards count them; with the search too', async () => {
  await store('مخبز الأمل');
  await store('مخبز النور', { open: false });
  await store('ملحمة');
  await store('مخبز العرض', { owner: { demoKitId: new mongoose.Types.ObjectId() } });
  const names = async (query) => (await get('/admin/stores', query)).stores.map((row) => row.name).sort();
  assert.deepEqual(await names({ open: 'open' }), ['مخبز الأمل', 'ملحمة'].sort());
  assert.deepEqual(await names({ open: 'closed' }), ['مخبز النور']);
  assert.deepEqual(await names({ open: 'open', q: 'مخبز' }), ['مخبز الأمل']);
  assert.equal((await names({})).length, 4);
});

test('the stores\' orders are found by number, customer, phone or store', async () => {
  const bakery = await store('مخبز الأمل');
  const butcher = await store('ملحمة');
  const sara = await account('customer', 'سارة أحمد', { phoneNumbers: [{ number: '0568111222', primary: true }] });
  const omar = await account('customer', 'عمر');
  const first = await storeOrder(bakery, sara);
  const second = await storeOrder(butcher, omar, { phone: '0522000111', status: 'refused' });
  const found = async (q, extra = {}) => (await get('/admin/stores/orders', { q, ...extra })).orders.map((row) => row.id);

  assert.deepEqual(await found(first.slice(-8)), [first]);
  assert.deepEqual(await found(`#${second.slice(-8).toUpperCase()}`), [second]);
  assert.deepEqual(await found('سارة'), [first]);
  assert.deepEqual(await found('0568111222'), [first]);
  assert.deepEqual(await found(sara.publicId), [first]);
  assert.deepEqual(await found('+970599112233'), [first], 'the phone on the order, however written');
  assert.deepEqual(await found('ملحمة'), [second]);
  assert.deepEqual(await found('.*'), []);
  // With the other filters, not instead of them.
  assert.deepEqual(await found('ملحمة', { status: 'pending' }), []);
  assert.deepEqual(await found('مخبز', { status: 'active' }), [first]);
  assert.equal((await found('')).length, 2);
});

test('the customers behind a home card are the ones it counts', async () => {
  await account('customer', 'شغّال');
  await account('customer', 'مجمّد', { status: 'inactive' });
  await account('customer', 'محذوف', { deleted: true });
  await account('customer', 'عرض', { demoKitId: new mongoose.Types.ObjectId() });
  const names = async (state) => (await get('/admin/users', state ? { state } : {})).users.map((row) => row.fullName).sort();
  assert.deepEqual(await names('active'), ['شغّال']);
  assert.deepEqual(await names('inactive'), ['مجمّد']);
  assert.deepEqual(await names('all'), ['شغّال', 'مجمّد'].sort());
  assert.equal((await names('')).length, 3);
});
