// «ابدأ العدّ من صفر» for «إجمالي العمولات المدفوعة» (owner, 2026-12-23):
// the number starts over, nothing else changes, and it can be undone. Real
// routes, real permission gate, real MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-paid-counter';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-paid-counter';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionAction = require('../src/models/CommissionAction');
const DriverInvoice = require('../src/models/DriverInvoice');
const PaidCounter = require('../src/models/PaidCounter');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');

const adminId = new mongoose.Types.ObjectId().toString();
let replSet;
let app;
let account;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_paid_counter'));
  app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = { admin: { id: adminId, role: 'admin' } };
    req.adminUser = account;
    next();
  });
  app.use('/admin/commissions', requireAdminPermission, require('../src/routes/adminCommissions'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
beforeEach(async () => {
  account = { _id: adminId, isOwner: true, permissions: [] };
  await Promise.all([User, Order, CommissionPayment, CommissionAction, DriverInvoice, PaidCounter]
    .map((model) => model.collection.deleteMany({})));
});

async function driver(fields = {}) {
  n += 1;
  return User.create({
    fullName: `Driver ${n}`, email: `d${n}@example.test`, password: 'x', role: 'provider', status: 'active',
    publicId: String(60000 + n), phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...fields,
  });
}

// Straight to the collection: only what the commission sums read.
async function order(who, platformCommission, at = new Date()) {
  await Order.collection.insertOne({
    providerId: who._id, status: 'completed', platformCommission, providerEarning: 10,
    acceptedAt: at, commissionBookedAt: at, completedAt: at, createdAt: at,
  });
}

const ago = (hours) => new Date(Date.now() - hours * 3600 * 1000);
const page = async () => (await request(app).get('/admin/commissions').expect(200)).body;
const pay = (who) => request(app).put(`/admin/commissions/pay/${who._id}`).send({}).expect(200);
const start = () => request(app).post('/admin/commissions/paid-counter/start').send({});
const undo = (version) => request(app).post('/admin/commissions/paid-counter/undo').send({ version });

test('the number starts from zero, and nothing about the driver changes', async () => {
  const a = await driver();
  await order(a, 5, ago(3));
  await pay(a);
  await order(a, 2);
  const before = await page();
  assert.equal(before.totalPaid, 5);
  assert.equal(before.paidDrivers, 1);
  assert.equal(before.paidCounterStart, null);
  const kept = async () => JSON.stringify([
    await User.find().lean(), await Order.find().lean(), await CommissionPayment.find().lean(),
    await CommissionAction.find().lean(), await DriverInvoice.find().lean(),
  ]);
  const data = await kept();

  const res = await start().expect(200);
  assert.equal(res.body.amount, 5);

  const now = await page();
  assert.equal(now.totalPaid, 0);
  assert.equal(now.paidDrivers, 0);
  assert.equal(now.totalUnpaid, 2, 'what he owes stays');
  assert.equal(now.driverRows[0].paidCommission, 5, 'his own line keeps what he paid');
  assert.equal(now.paidCounterStart.amount, 5);
  assert.equal(now.paidCounterStart.version, 1);
  assert.equal(await kept(), data);
});

test('only what is paid afterwards counts, orders from before included', async () => {
  const a = await driver();
  const b = await driver();
  await order(a, 5, ago(4));
  await pay(a);
  // Owed before the start, paid after it.
  await order(a, 3);
  await order(b, 7, ago(2));
  await start().expect(200);
  assert.equal((await page()).totalPaid, 0);

  await pay(a);
  let now = await page();
  assert.equal(now.totalPaid, 3);
  assert.equal(now.paidDrivers, 1);
  await pay(b);
  now = await page();
  assert.equal(now.totalPaid, 10);
  assert.equal(now.paidDrivers, 2);

  // A driver who joined later counts too.
  const c = await driver();
  await order(c, 4);
  await pay(c);
  assert.equal((await page()).totalPaid, 14);
});

test('an old account marked paid without a date starts from zero, then counts', async () => {
  const old = await driver({ commissionPaid: true });
  await order(old, 6, ago(5));
  assert.equal((await page()).totalPaid, 6);
  await start().expect(200);
  assert.equal((await page()).totalPaid, 0);
});

test('undo brings the old number back with what was paid since; twice goes back twice', async () => {
  const a = await driver();
  await order(a, 5, ago(3));
  await pay(a);
  await start().expect(200);
  await order(a, 2);
  await pay(a);
  await start().expect(200);
  let now = await page();
  assert.equal(now.totalPaid, 0);
  assert.equal(now.paidCounterStart.amount, 2);

  await undo(now.paidCounterStart.version).expect(200);
  now = await page();
  assert.equal(now.totalPaid, 2);
  assert.equal(now.paidCounterStart.amount, 5);

  await undo(now.paidCounterStart.version).expect(200);
  now = await page();
  assert.equal(now.totalPaid, 7);
  assert.equal(now.paidCounterStart, null);
  // Nothing left to undo.
  await undo(4).expect(409);
  // And it can start again after everything was undone.
  await start().expect(200);
  assert.equal((await page()).totalPaid, 0);
});

test('an old payment undone after the start counts once it is really paid', async () => {
  const a = await driver();
  await order(a, 5, ago(3));
  await pay(a);
  await start().expect(200);
  const action = await CommissionAction.findOne({ driverId: a._id }).lean();
  await request(app).post(`/admin/commissions/undo/${action._id}`).expect(200);
  let now = await page();
  assert.equal(now.totalPaid, 0);
  assert.equal(now.totalUnpaid, 5);
  await pay(a);
  now = await page();
  assert.equal(now.totalPaid, 5);
  assert.equal(now.totalUnpaid, 0);
});

// As services/commissionBilling.js confirmPartialPayment leaves it.
async function payPart(who, amount) {
  const { snapshot, recordAction } = require('../src/services/commissionActions');
  const previous = snapshot(await User.findById(who._id));
  const payment = await CommissionPayment.create({ driverId: who._id, amount, method: 'driver_code_partial' });
  const commissionAdjustment = previous.commissionAdjustment - amount;
  await User.updateOne({ _id: who._id }, { $set: { commissionAdjustment } });
  return recordAction({
    driverId: who._id, type: 'payment', at: new Date(), amount, previous,
    after: { ...previous, billing: undefined, commissionAdjustment }, paymentId: payment._id, createdBy: adminId,
  });
}

// Something was paid before, so the count can start.
async function somethingPaid() {
  const other = await driver();
  await order(other, 1, ago(6));
  await pay(other);
}

test('a part paid before the start is not counted when the rest is paid after it', async () => {
  await somethingPaid();
  const a = await driver();
  await order(a, 15, ago(3));
  await payPart(a, 10);
  await start().expect(200);
  assert.equal((await page()).totalPaid, 0);
  await pay(a);
  assert.equal((await page()).totalPaid, 5, 'only what came in since');
  // Taken off once: his next payment counts in full.
  await order(a, 4);
  await pay(a);
  assert.equal((await page()).totalPaid, 9);
});

test('a part payment undone after the start: the whole amount counts when paid', async () => {
  await somethingPaid();
  const a = await driver();
  await order(a, 15, ago(3));
  const part = await payPart(a, 10);
  await start().expect(200);
  await request(app).post(`/admin/commissions/undo/${part._id}`).expect(200);
  await pay(a);
  assert.equal((await page()).totalPaid, 15);
});

test('«تصفير العداد» after a part payment: later payments count in full', async () => {
  await somethingPaid();
  const a = await driver();
  await order(a, 15, ago(3));
  await payPart(a, 10);
  await start().expect(200);
  await request(app).put(`/admin/commissions/reset/${a._id}`).expect(200);
  assert.equal((await page()).totalPaid, 0);
  await order(a, 3);
  await pay(a);
  assert.equal((await page()).totalPaid, 3);
});

test('starting or undoing refreshes the other open dashboards', () => {
  const { COLLECTION_TOPICS } = require('../src/services/liveUpdates');
  assert.deepEqual(COLLECTION_TOPICS[PaidCounter.collection.collectionName], ['commissions']);
});

test('zero is refused, and two clicks start it once', async () => {
  await driver();
  await start().expect(409);
  assert.equal(await PaidCounter.countDocuments(), 0);

  const a = await driver();
  await order(a, 5, ago(3));
  await pay(a);
  const answers = await Promise.all([start(), start(), start()]);
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409, 409]);
  assert.equal((await PaidCounter.findById('drivers').lean()).starts.length, 1);

  const undone = await Promise.all([undo(1), undo(1)]);
  assert.deepEqual(undone.map((res) => res.status).sort(), [200, 409]);
  await undo('x').expect(409);
  await undo({ $gt: 0 }).expect(409);
  assert.equal((await page()).totalPaid, 5);
});

test('only the owner may start or undo it', async () => {
  const a = await driver();
  await order(a, 5, ago(3));
  await pay(a);
  account = { _id: adminId, isOwner: false, permissions: ['commissions.view', 'dashboard.money'] };
  assert.equal((await start()).status, 403);
  assert.equal((await undo(1)).status, 403);
  assert.equal((await page()).totalPaid, 5);
});
