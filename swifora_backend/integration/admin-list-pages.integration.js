// The dashboard lists come one page at a time: every row can be reached
// (nothing hidden past a fixed limit), the filters keep working with the
// page, the usual order is kept across pages, and the page size is capped.
// Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-list-pages';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-list-pages';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-list-pages';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Feedback = require('../src/models/Feedback');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const BroadcastMessage = require('../src/models/BroadcastMessage');
const ChatMessage = require('../src/models/ChatMessage');
const DriverInvoice = require('../src/models/DriverInvoice');

const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const BASE = Date.parse('2026-11-01T08:00:00Z');
const at = (minutes) => new Date(BASE + minutes * 60 * 1000);
let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_admin_list_pages'));
  await Promise.all([
    User.createIndexes(), Order.createIndexes(), Feedback.createIndexes(),
    AccountDeletionRequest.createIndexes(), BroadcastMessage.createIndexes(),
    ChatMessage.createIndexes(), DriverInvoice.createIndexes(),
  ]);
  app = express();
  app.set('io', { to: () => ({ emit: () => {} }), in: () => ({ disconnectSockets: () => {} }) });
  app.use(express.json());
  // The admin session, CSRF and permission checks have their own tests.
  app.use('/admin/orders', require('../src/routes/adminOrders'));
  app.use('/admin/users', require('../src/routes/adminUsers'));
  app.use('/admin/drivers', require('../src/routes/adminDrivers'));
  app.use('/admin/feedback', require('../src/routes/adminFeedback'));
  app.use('/admin/deletion-requests', require('../src/routes/adminDeletionRequests'));
  app.use('/admin/broadcast', require('../src/routes/adminBroadcast'));
  app.use('/admin/chat', require('../src/routes/adminChat'));
  app.use('/admin/account-reports', require('../src/routes/adminAccountReports'));
});

afterEach(async () => {
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Feedback.deleteMany({}),
    AccountDeletionRequest.deleteMany({}), BroadcastMessage.deleteMany({}),
    ChatMessage.deleteMany({}), DriverInvoice.deleteMany({}),
  ]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function accounts(role, count, extra = () => ({})) {
  const docs = [];
  for (let i = 0; i < count; i += 1) {
    n += 1;
    docs.push({
      fullName: `${role} ${n}`,
      email: `${role}${n}@example.test`,
      password: 'x'.repeat(60),
      role,
      status: 'active',
      area: AREA,
      governorate: GOVERNORATE,
      publicId: String(70000 + n),
      phoneNumbers: [{ number: `0599${String(n).padStart(6, '0')}`, primary: true }],
      createdAt: at(i),
      ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
      ...extra(i),
    });
  }
  return User.insertMany(docs);
}

async function allPages(url, key, query = {}) {
  const first = (await request(app).get(url).query(query).expect(200)).body;
  const rows = [...first[key]];
  for (let page = 2; page <= first.pages; page += 1) {
    const next = (await request(app).get(url).query({ ...query, page }).expect(200)).body;
    assert.equal(next.page, page);
    rows.push(...next[key]);
  }
  return { first, rows };
}

test('orders: 120 orders come in pages of 50, newest first, every one reachable', async () => {
  const [customer] = await accounts('customer', 1);
  await Order.insertMany(Array.from({ length: 120 }, (_, i) => ({
    customerId: customer._id,
    type: 'product',
    description: `Order ${i}`,
    phone: '0599000000',
    area: AREA,
    status: i % 2 === 0 ? 'pending' : 'completed',
    createdAt: at(i),
  })));

  const { first, rows } = await allPages('/admin/orders', 'orders');
  assert.equal(first.total, 120);
  assert.equal(first.page, 1);
  assert.equal(first.pages, 3);
  assert.equal(first.pageSize, 50);
  assert.equal(first.orders.length, 50);
  assert.equal(first.orders[0].description, 'Order 119', 'newest first');
  assert.equal(rows.length, 120);
  assert.equal(new Set(rows.map((order) => order._id)).size, 120, 'no order on two pages');
  assert.equal(rows.at(-1).description, 'Order 0');
  assert.equal(first.orders[0].customerId.fullName, customer.fullName, 'people still filled in');

  // The status filter and the page work together.
  const completed = await allPages('/admin/orders', 'orders', { status: 'completed' });
  assert.equal(completed.first.total, 60);
  assert.equal(completed.first.pages, 2);
  assert.equal(completed.rows.length, 60);
  assert.ok(completed.rows.every((order) => order.status === 'completed'));
  const second = (await request(app).get('/admin/orders').query({ status: 'completed', page: 2 }).expect(200)).body;
  assert.equal(second.orders.length, 10);

  // Search with a page.
  const searched = (await request(app).get('/admin/orders').query({ q: 'Order 11', page: 1 }).expect(200)).body;
  assert.equal(searched.total, 11, 'Order 11 and Order 110..119');
});

test('the page and its size are clamped; a page past the end is empty, not an error', async () => {
  const [customer] = await accounts('customer', 1);
  await Order.insertMany(Array.from({ length: 30 }, (_, i) => ({
    customerId: customer._id, type: 'people', description: `Trip ${i}`, phone: '0599000000', createdAt: at(i),
  })));

  const big = (await request(app).get('/admin/orders').query({ pageSize: 100000 }).expect(200)).body;
  assert.equal(big.pageSize, 100, 'at most 100 rows a page');
  assert.equal(big.orders.length, 30);

  const small = (await request(app).get('/admin/orders').query({ pageSize: 7, page: 5 }).expect(200)).body;
  assert.equal(small.orders.length, 2);
  assert.equal(small.pages, 5);

  for (const page of ['0', '-3', 'abc', '1e9']) {
    const body = (await request(app).get('/admin/orders').query({ page }).expect(200)).body;
    assert.ok(body.page >= 1 && body.page <= 10000, `${page} -> ${body.page}`);
  }
  const repeated = (await request(app).get('/admin/orders?page=1&page=2').expect(200)).body;
  assert.equal(repeated.page, 1);

  const past = (await request(app).get('/admin/orders').query({ page: 9 }).expect(200)).body;
  assert.deepEqual(past.orders, []);
  assert.equal(past.total, 30);
  assert.equal(past.pages, 1);
});

test('customers and drivers: every account is reachable; the driver counters filter as they count', async () => {
  await accounts('customer', 75);
  await accounts('customer', 2, () => ({ deleted: true }));
  const customers = await allPages('/admin/users', 'users');
  assert.equal(customers.first.total, 75, 'deleted accounts are not listed');
  assert.equal(customers.first.users.length, 50);
  assert.equal(new Set(customers.rows.map((user) => user._id)).size, 75);

  const working = await accounts('provider', 55, (i) => ({ createdAt: at(100 + i) }));
  await accounts('provider', 12, () => ({ isAvailable: false }));
  await accounts('provider', 3, () => ({ isAvailable: false, status: 'inactive' }));
  const drivers = await allPages('/admin/drivers', 'drivers');
  assert.equal(drivers.first.total, 70);
  assert.equal(drivers.rows.length, 70);
  assert.equal(new Set(drivers.rows.map((driver) => driver._id)).size, 70);
  assert.equal(drivers.first.drivers[0].fullName, working.at(-1).fullName, 'newest first');

  const available = (await request(app).get('/admin/drivers').query({ availability: 'available' }).expect(200)).body;
  assert.equal(available.total, 55);
  const unavailable = await allPages('/admin/drivers', 'drivers', { availability: 'unavailable' });
  assert.equal(unavailable.first.total, 12, 'active drivers who switched off new orders');
  assert.ok(unavailable.rows.every((driver) => driver.isAvailable === false && driver.status === 'active'));
});

test('feedback, deletion requests, broadcasts, chat and invoices are paged too', async () => {
  const people = await accounts('customer', 60);

  await Feedback.insertMany(people.map((user, i) => ({
    userId: user._id, role: 'customer', category: 'suggestion', message: `Idea ${i}`,
    status: i < 5 ? 'new' : 'read', implemented: i % 3 === 0, createdAt: at(i),
  })));
  const feedback = await allPages('/admin/feedback', 'items');
  assert.equal(feedback.first.total, 60);
  assert.equal(feedback.first.items.length, 50);
  assert.equal(feedback.first.newCount, 5);
  assert.equal(feedback.first.implementedCount, 20, 'counted over every page');
  assert.equal(feedback.rows.length, 60);
  const notDone = (await request(app).get('/admin/feedback').query({ implemented: 'false' }).expect(200)).body;
  assert.equal(notDone.total, 40);
  assert.equal(notDone.implementedCount, 0);

  // Open requests first on every page, newest first within each group.
  await AccountDeletionRequest.insertMany(people.map((user, i) => ({
    userId: user._id, role: 'customer', fullName: user.fullName, publicId: user.publicId,
    status: i % 10 === 0 ? 'pending' : 'cancelled', requestedAt: at(i),
  })));
  const deletions = await allPages('/admin/deletion-requests', 'requests');
  assert.equal(deletions.first.total, 60);
  assert.equal(deletions.rows.length, 60);
  assert.deepEqual(
    deletions.rows.slice(0, 6).map((row) => row.status),
    Array(6).fill('pending'),
  );
  assert.equal(deletions.rows[0].fullName, people[50].fullName);
  assert.ok(deletions.rows.slice(6).every((row) => row.status === 'cancelled'));

  await BroadcastMessage.insertMany(Array.from({ length: 55 }, (_, i) => ({
    target: 'drivers', title: `Notice ${i}`, body: 'Body', recipientCount: 3, sentAt: new Date(Date.now() - (60 - i) * 60000),
  })));
  const archive = await allPages('/admin/broadcast/archive/drivers', 'messages');
  assert.equal(archive.first.total, 55);
  assert.equal(archive.first.messages[0].title, 'Notice 54', 'newest first');
  assert.equal(archive.rows.length, 55);

  // A conversation opens on its newest messages; page 2 holds the older ones.
  const [driver] = await accounts('provider', 1);
  await ChatMessage.insertMany(Array.from({ length: 65 }, (_, i) => ({
    userId: driver._id, sender: i % 2 ? 'admin' : 'user', text: `Message ${i}`, createdAt: at(i),
  })));
  const newest = (await request(app).get(`/admin/chat/messages/driver/${driver._id}`).expect(200)).body;
  assert.equal(newest.total, 65);
  assert.equal(newest.pages, 2);
  assert.equal(newest.messages.length, 50);
  assert.equal(newest.messages.at(-1).text, 'Message 64', 'oldest first within the page');
  assert.equal(newest.messages[0].text, 'Message 15');
  const older = (await request(app).get(`/admin/chat/messages/driver/${driver._id}`).query({ page: 2 }).expect(200)).body;
  assert.deepEqual(older.messages.map((m) => m.text), Array.from({ length: 15 }, (_, i) => `Message ${i}`));

  await DriverInvoice.insertMany(Array.from({ length: 53 }, (_, i) => ({
    number: i + 1, code: `INV-${String(i + 1).padStart(6, '0')}`, driverId: driver._id,
    issuedAt: at(i), periodTo: at(i),
  })));
  const invoices = await allPages('/admin/account-reports/invoices', 'invoices', { driverId: String(driver._id) });
  assert.equal(invoices.first.total, 53);
  assert.equal(invoices.first.invoices[0].code, 'INV-000053');
  assert.equal(invoices.rows.length, 53);
});
