// The figures of the dashboard's home (GET /admin/api/stats, audit of
// 2026-12-23): «المستحق» is the commissions page's own total, the orders are
// counted in Palestine days, everybody shares one answer for a while and
// «fresh» reads it again; each part only for who may see it. Real routes on
// a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Feedback = require('../src/models/Feedback');
const { computeStats } = require('../src/services/dashboardStats');

let mongoServer;
let app;
let adminUser;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_dashboard_stats'));
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.adminUser = adminUser;
    req.session = { admin: { id: adminUser.id } };
    next();
  });
  app.use('/admin/api', require('../src/routes/adminApi'));
  app.use('/admin/commissions', require('../src/routes/adminCommissions'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

let count = 0;
function driver(extra = {}) {
  count += 1;
  return User.create({
    fullName: `سائق ${count}`, email: `driver${count}@example.test`, password: 'x', role: 'provider',
    status: 'active', publicId: String(50000 + count), ...extra,
  });
}
let buyer;
function order(provider, commission, extra = {}) {
  return Order.create({
    customerId: buyer._id, providerId: provider._id, type: 'product', description: 'طلب',
    phone: '0599000000', pickup: 'حوارة', dropoff: { lat: 32.2, lng: 35.2 }, status: 'completed',
    price: 20, platformCommission: commission,
    acceptedAt: new Date('2026-12-10T10:00:00Z'), completedAt: new Date('2026-12-10T11:00:00Z'), ...extra,
  });
}
const stats = (query = '?fresh=1') => request(app).get(`/admin/api/stats${query}`).expect(200).then((res) => res.body);

beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), Order.collection.deleteMany({}), Feedback.collection.deleteMany({})]);
  adminUser = { id: String(new mongoose.Types.ObjectId()), isOwner: true, permissions: [] };
  count += 1;
  buyer = await User.create({ fullName: 'زبون', email: `buyer${count}@example.test`, password: 'x', role: 'customer', status: 'active' });
});

test('«المستحق» and its count are the commissions page\'s: no credit of one driver lowers another', async () => {
  const owes = await driver();
  await order(owes, 1.5);
  await order(owes, 2.35);
  // Paid once: only what was booked afterwards is due.
  const paid = await driver({ commissionPaidAt: new Date('2026-12-11T00:00:00Z') });
  await order(paid, 9);
  await order(paid, 1, { acceptedAt: new Date('2026-12-12T10:00:00Z') });
  // Owed by the platform: nothing of it is taken off the others.
  await driver({ commissionAdjustment: -30 });
  // Dues that are not orders: the subscription and the insurance collected.
  await driver({ commissionAdjustment: 49.5 });
  await driver({ insuranceDue: 3 });
  // Not on the page: a deleted driver and a «حساب عرض».
  await order(await driver({ deleted: true }), 100);
  await order(await driver({ demoKitId: new mongoose.Types.ObjectId() }), 200);

  const home = await stats();
  const page = (await request(app).get('/admin/commissions').expect(200)).body;
  assert.equal(home.pendingAmount, 57.35);
  assert.equal(home.pendingDrivers, 4);
  assert.equal(home.pendingAmount, Math.round(page.totalUnpaid * 100) / 100);
  assert.equal(home.pendingDrivers, page.unpaidDrivers);
});

test('an order after midnight in Palestine is counted today and in the new month', async () => {
  const provider = await driver();
  // 1 December, 00:30 in Palestine: 30 November, 22:30 UTC.
  const ids = [await order(provider, 1), await order(provider, 1), await order(provider, 1)].map((o) => o._id);
  for (const [i, at] of ['2026-11-30T22:30:00Z', '2026-11-30T21:30:00Z', '2026-11-30T23:00:00Z'].entries()) {
    await Order.collection.updateOne({ _id: ids[i] }, { $set: { createdAt: new Date(at) } });
  }
  const { accounts } = await computeStats(new Date('2026-12-01T05:00:00Z'));
  assert.deepEqual(accounts.orderTypeCounts.product, { today: 2, month: 2, accepted: 2, notAccepted: 0 });
});

test('one answer for everybody until «fresh»; what the badges count is always as it is now', async () => {
  await driver();
  assert.equal((await stats()).totalDrivers, 1);
  await driver();
  await Feedback.collection.insertOne({ status: 'new', createdAt: new Date() });
  const kept = await stats('');
  assert.equal(kept.totalDrivers, 1);
  assert.equal(kept.feedbackNew, 1);
  assert.equal((await stats()).totalDrivers, 2);
  assert.equal((await stats('')).totalDrivers, 2);

  // The shared answer still gives each account only its own part.
  adminUser = { id: adminUser.id, isOwner: false, permissions: ['dashboard.view'] };
  const staff = await stats('');
  assert.equal(staff.totalDrivers, 2);
  for (const hidden of ['pendingAmount', 'monthCommission', 'totalStores', 'feedbackNew', 'overdueOrders']) {
    assert.equal(staff[hidden], undefined, hidden);
  }
});
