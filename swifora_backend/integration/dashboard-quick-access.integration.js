// Quick access in the dashboard (the owner, 2026-12-18): the search in the
// top bar finds an order by its number (delivery orders, and the stores'
// orders only for an account allowed to see stores), one store order opens
// on its own in a popup, and a store's name with its owner's public ID (a
// report) finds its file. Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-quick-access';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-quick-access';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-quick-access';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');

let replSet;
let app;
// Who is signed in: the owner, or a staff account with these permissions.
let signedIn = { isOwner: true };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_dashboard_quick_access'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Store.createIndexes(), StoreOrder.createIndexes()]);
  app = express();
  app.set('io', { to: () => ({ emit: () => {} }), in: () => ({ disconnectSockets: () => {} }) });
  app.use(express.json());
  // The admin session, CSRF and permission checks have their own tests.
  app.use((req, _res, next) => { req.adminUser = signedIn; next(); });
  app.use('/admin/api', require('../src/routes/adminApi'));
  app.use('/admin/stores', require('../src/routes/adminStores'));
  app.use('/admin/orders', require('../src/routes/adminOrders'));
});

afterEach(async () => {
  signedIn = { isOwner: true };
  await Promise.all([User.deleteMany({}), Order.deleteMany({}), Store.deleteMany({}), StoreOrder.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let people = 0;
async function person(role, extra = {}) {
  people += 1;
  return User.create({
    fullName: `${role} ${people}`,
    email: `${role}${people}@example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    area: 'Al-Bireh',
    publicId: String(70000 + people),
    phoneNumbers: [{ number: `05991${String(people).padStart(5, '0')}`, primary: true }],
    ...extra,
  });
}

async function shop(name) {
  const owner = await person('store');
  const store = await Store.create({
    userId: owner._id,
    name,
    sectionId: new mongoose.Types.ObjectId(),
    phone: '0599111111',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    location: { lat: 31.9, lng: 35.2 },
  });
  return { store, owner };
}

async function storeOrder({ store, owner }, customer, fields = {}) {
  return StoreOrder.create({
    storeId: store._id,
    storeUserId: owner._id,
    customerId: customer._id,
    description: 'Shawarma',
    phone: '0599222222',
    location: 'Al-Bireh',
    status: 'preparing',
    goodsPrice: 40,
    ...fields,
  });
}

const lookup = async (q) => (await request(app).get('/admin/api/order-lookup').query({ q }).expect(200)).body;

test('an order\'s number, as the dashboard shows it, finds the order', async () => {
  const customer = await person('customer');
  const wanted = await Order.create({ customerId: customer._id, type: 'product', description: 'Bread', phone: '0598000000', area: 'Al-Bireh' });
  await Order.create({ customerId: customer._id, type: 'goods', description: 'Boxes', phone: '0598000000', area: 'Al-Bireh' });
  const short = String(wanted._id).slice(-8);

  for (const q of [short, short.toUpperCase(), `#${short}`, String(wanted._id)]) {
    const body = await lookup(q);
    assert.deepEqual(body.orders.map((order) => order._id), [String(wanted._id)], q);
    assert.equal(body.orders[0].customerName, customer.fullName);
    assert.equal(body.orders[0].type, 'product');
  }
  // Not an order number: nothing, and no error.
  for (const q of ['', 'bread', '12', 'zzzzzzzz', '.*']) {
    assert.deepEqual(await lookup(q), { success: true, orders: [], storeOrders: [] }, q);
  }
});

test('a store order\'s number: only for an account that may see stores', async () => {
  const customer = await person('customer');
  const place = await shop('Falafel House');
  const wanted = await storeOrder(place, customer);
  const short = String(wanted._id).slice(-8);

  const owner = await lookup(short);
  assert.deepEqual(owner.storeOrders.map((order) => order._id), [String(wanted._id)]);
  assert.equal(owner.storeOrders[0].storeName, 'Falafel House');
  assert.equal(owner.storeOrders[0].customerName, customer.fullName);
  assert.equal(owner.storeOrders[0].status, 'preparing');

  signedIn = { isOwner: false, permissions: ['orders.view'] };
  assert.deepEqual((await lookup(short)).storeOrders, []);
  signedIn = { isOwner: false, permissions: ['orders.view', 'stores.view'] };
  assert.equal((await lookup(short)).storeOrders.length, 1);
});

test('one store order opens on its own (its popup), with everything the list shows', async () => {
  const customer = await person('customer');
  const place = await shop('Sweets');
  const wanted = await storeOrder(place, customer, { status: 'refused', refuseReason: 'Closed early' });
  await storeOrder(place, customer);

  const body = (await request(app).get('/admin/stores/orders').query({ id: String(wanted._id) }).expect(200)).body;
  assert.equal(body.orders.length, 1);
  const [order] = body.orders;
  assert.equal(order.id, String(wanted._id));
  assert.equal(order.storeId, String(place.store._id));
  assert.equal(order.storeName, 'Sweets');
  assert.equal(order.customerPublicId, customer.publicId);
  assert.equal(order.refuseReason, 'Closed early');
  // By the store, or by the team for it: the list and the search both say.
  assert.equal(order.refusedBy, null);
  const short = String(wanted._id).slice(-8);
  assert.equal((await lookup(short)).storeOrders[0].refusedBy, null);
  await StoreOrder.updateOne({ _id: wanted._id }, { $set: { refusedBy: 'admin' } });
  assert.equal((await lookup(short)).storeOrders[0].refusedBy, 'admin');

  await request(app).get('/admin/stores/orders').query({ id: 'not-an-id' }).expect(400);
  const missing = (await request(app).get('/admin/stores/orders').query({ id: String(new mongoose.Types.ObjectId()) }).expect(200)).body;
  assert.deepEqual(missing.orders, []);
});

test('a store\'s name with its owner\'s public ID (a report) finds its file', async () => {
  const place = await shop('Corner Shop');
  await shop('Other Shop');
  // quick-access.js: the store search by the public ID, then the file by id.
  const found = (await request(app).get('/admin/stores').query({ q: place.owner.publicId }).expect(200)).body;
  assert.deepEqual(found.stores.map((store) => [store.id, store.publicId]), [[String(place.store._id), place.owner.publicId]]);
  const file = (await request(app).get(`/admin/stores/${found.stores[0].id}`).expect(200)).body;
  assert.equal(file.success, true);
  // A customer's public ID is not a store.
  const customer = await person('customer');
  assert.deepEqual((await request(app).get('/admin/stores').query({ q: customer.publicId }).expect(200)).body.stores, []);
});

test('the orders list counts each status for the same search (the chips)', async () => {
  const customer = await person('customer');
  const other = await person('customer');
  const driver = await person('provider', { serviceTypes: ['product'] });
  const make = (who, fields) => Order.create({ customerId: who._id, type: 'product', description: 'Bread', phone: '0598000000', area: 'Al-Bireh', ...fields });
  await make(customer, { status: 'pending' });
  await make(customer, { status: 'pending' });
  await make(customer, { status: 'completed', providerId: driver._id });
  // Taken 7 hours ago and not started: «طوّلت».
  await make(customer, { status: 'accepted', providerId: driver._id, acceptedAt: new Date(Date.now() - 7 * 3600000) });
  await make(other, { status: 'cancelled' });

  const all = (await request(app).get('/admin/orders').expect(200)).body;
  assert.deepEqual(all.counts, { pending: 2, offered: 0, accepted: 1, fulfilling: 0, completed: 1, cancelled: 1, expired: 0, overdue: 1 });
  // The counts follow the search, not the chip that is open.
  const mine = (await request(app).get('/admin/orders').query({ q: customer.publicId, status: 'pending' }).expect(200)).body;
  assert.equal(mine.total, 2);
  assert.deepEqual(mine.counts, { pending: 2, offered: 0, accepted: 1, fulfilling: 0, completed: 1, cancelled: 0, expired: 0, overdue: 1 });
  const goods = (await request(app).get('/admin/orders').query({ type: 'goods' }).expect(200)).body;
  assert.equal(Object.values(goods.counts).reduce((a, b) => a + b, 0), 0);
});
