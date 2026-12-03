// The dashboard's orders search finds an order by its short number (as the
// list shows it), by its customer's or driver's ID, by a phone number
// written any way (the order's phone or one on the customer's / driver's
// account), and still by its description, together with the filters and
// the page. Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-order-search';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-order-search';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-order-search';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_admin_order_search'));
  await Promise.all([User.createIndexes(), Order.createIndexes()]);
  app = express();
  app.set('io', { to: () => ({ emit: () => {} }), in: () => ({ disconnectSockets: () => {} }) });
  app.use(express.json());
  // The admin session, CSRF and permission checks have their own tests.
  app.use('/admin/orders', require('../src/routes/adminOrders'));
});

afterEach(async () => {
  await Promise.all([User.deleteMany({}), Order.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

async function person(role, publicId, phone, extra = {}) {
  return User.create({
    fullName: `${role} ${publicId}`,
    email: `${role}${publicId}@example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    area: 'Al-Bireh',
    publicId,
    phoneNumbers: [{ number: phone, primary: true }],
    ...extra,
  });
}

let minute = 0;
async function order(customer, extra = {}) {
  minute += 1;
  return Order.create({
    customerId: customer._id,
    type: 'product',
    description: 'Bread and milk',
    phone: '0598000000',
    area: 'Al-Bireh',
    createdAt: new Date(Date.parse('2026-11-01T08:00:00Z') + minute * 60000),
    ...extra,
  });
}

const search = async (q, query = {}) => (await request(app).get('/admin/orders').query({ q, ...query }).expect(200)).body;
const ids = (body) => body.orders.map((o) => o._id).sort();

test('the short order number shown in the list finds the order', async () => {
  const customer = await person('customer', '41001', '0599111111');
  const wanted = await order(customer, { description: 'Groceries' });
  await order(customer);
  const short = String(wanted._id).slice(-8);

  for (const q of [short, short.toUpperCase(), `#${short}`, `طلب #${short}`]) {
    assert.deepEqual(ids(await search(q)), [String(wanted._id)], q);
  }
  // The full id still works.
  assert.deepEqual(ids(await search(String(wanted._id))), [String(wanted._id)]);
  // Part of the short number is not the short number.
  assert.equal((await search(short.slice(1))).total, 0);
});

test('the customer\'s or the driver\'s ID finds their orders', async () => {
  const customer = await person('customer', '41002', '0599222222');
  const other = await person('customer', '41003', '0599333333');
  const driver = await person('provider', '52001', '0569444444', { serviceTypes: ['product'] });
  const mine = await order(customer);
  const delivered = await order(other, { providerId: driver._id, status: 'completed' });
  await order(other);

  assert.deepEqual(ids(await search('41002')), [String(mine._id)]);
  assert.deepEqual(ids(await search('ID 41002')), [String(mine._id)]);
  assert.deepEqual(ids(await search('52001')), [String(delivered._id)]);
  assert.deepEqual(ids(await search('id:52001')), [String(delivered._id)]);
  assert.equal((await search('4100')).total, 0, 'the whole ID, not a part of it');
});

test('a phone number written any way finds the order and the accounts\' orders', async () => {
  const customer = await person('customer', '41004', '+970599555555');
  const driver = await person('provider', '52002', '0568 777 777', { serviceTypes: ['product'] });
  const stranger = await person('customer', '41005', '0599666666');
  const byOrderPhone = await order(stranger, { phone: '0597123123' });
  const byCustomer = await order(customer);
  const byDriver = await order(stranger, { providerId: driver._id, status: 'accepted' });

  for (const q of ['0597123123', '0597 123 123', '+970597123123', '00972-597-123-123', '٠٥٩٧١٢٣١٢٣']) {
    assert.deepEqual(ids(await search(q)), [String(byOrderPhone._id)], q);
  }
  for (const q of ['0599555555', '+972 599 555 555', '599555555']) {
    assert.deepEqual(ids(await search(q)), [String(byCustomer._id)], q);
  }
  for (const q of ['0568777777', '+970568777777']) {
    assert.deepEqual(ids(await search(q)), [String(byDriver._id)], q);
  }
  assert.equal((await search('0599555556')).total, 0, 'another number');
});

test('the search works with the filters and the page; text stays literal', async () => {
  const customer = await person('customer', '41006', '0599888888');
  for (let i = 0; i < 60; i += 1) {
    await order(customer, { status: i < 55 ? 'pending' : 'completed', description: `Item ${i}` });
  }
  const pending = await search('41006', { status: 'pending' });
  assert.equal(pending.total, 55);
  assert.equal(pending.orders.length, 50);
  assert.equal((await search('41006', { status: 'pending', page: 2 })).orders.length, 5);
  assert.equal((await search('0599888888', { status: 'completed' })).total, 5);
  assert.equal((await search('Item 5', { status: 'completed' })).total, 5, 'Item 55-59');

  // A 12-character text is text, not a database id.
  await order(customer, { description: 'Bread & Milk' });
  assert.equal((await search('Bread & Milk')).total, 1);
  for (const q of ['(', '(a+)+$', '.*', '[', 'a'.repeat(5000), '#.*', 'ID .*']) {
    const started = Date.now();
    const body = await search(q);
    assert.equal(body.total, 0, q.slice(0, 20));
    assert.ok(Date.now() - started < 3000, `${q.slice(0, 20)} took too long`);
  }
});
