// What the driver owes, line by line (the owner, 2026-12-23): commission,
// its VAT, the order insurance, compensation, the subscription. The lines
// add up to the one figure the app always showed (totalCommissionDue).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-driver-dues';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-driver-dues';

const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const AppFeature = require('../src/models/AppFeature');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionSetting = require('../src/models/CommissionSetting');
const PaymentCode = require('../src/models/PaymentCode');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const billing = require('../src/services/commissionBilling');
const insurance = require('../src/services/insurance');

const MODELS = [User, Order, AppFeature, InsuranceEntry, CommissionPayment, CommissionSetting, PaymentCode, DriverSubscriptionCharge];
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (ms) => new Date(Date.now() - ms);

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_driver_dues'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.use(express.json());
  app.use('/api/provider', require('../src/routes/provider'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
  insurance.resetInsuranceCacheForTesting();
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 16, subscriptionAmount: 149 });
});

let n = 0;
function driver(extra = {}) {
  n += 1;
  return User.create({
    fullName: 'سائق', email: `dues${n}@example.test`, password: 'x', role: 'provider', status: 'active',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', publicId: String(71000 + n), idNumber: String(910000000 + n),
    phoneNumbers: [{ number: `05981${String(10000 + n)}`, primary: true }], ...extra,
  });
}

/** A delivered order; with [fee] the driver collected its insurance. */
async function delivered(d, { commission = 1.16, vat = 0.16, fee = 1, at = ago(HOUR) } = {}) {
  const order = await Order.create({
    customerId: new mongoose.Types.ObjectId(), providerId: d._id, type: 'product', description: 'خبز',
    phone: '0590000001', location: 'الشارع', status: 'completed', price: 20, insuranceFee: fee,
    platformCommission: commission, commissionVat: vat, commissionVatPercent: vat > 0 ? 16 : 0,
    acceptedAt: at, commissionBookedAt: at, completedAt: at, createdAt: at,
  });
  if (fee > 0) await insurance.settleCompletedOrder(order, { now: at });
  return order;
}

/** GET /stats as the app sends it; the lines always add up to the figure. */
async function stats(d) {
  const user = await User.findById(d._id).lean();
  const token = jwt.sign({ id: String(d._id), role: 'provider', tokenVersion: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const { body } = await request(app).get('/api/provider/stats').set('Authorization', `Bearer ${token}`).expect(200);
  const { dues } = body;
  const sum = dues.commission + dues.vat + dues.subscription + dues.insurance + dues.charged
    + dues.other - dues.compensation - dues.partialPaid;
  assert.equal(Math.round((sum - (dues.total - dues.credit)) * 100), 0, JSON.stringify(dues));
  assert.equal(dues.total, body.totalCommissionDue);
  return dues;
}

test('commission, VAT and insurance each on its own line, with the terms to explain them', async () => {
  await AppFeature.create({ key: 'insurance', enabled: true, amount: 1 });
  const d = await driver();
  for (let i = 0; i < 3; i += 1) await delivered(d);
  const dues = await stats(d);
  assert.deepEqual(
    [dues.commission, dues.commissionOrders, dues.vat, dues.vatPercent, dues.insurance, dues.insuranceOrders, dues.other, dues.total],
    [3, 3, 0.48, 16, 3, 3, 0, 6.48],
  );
  assert.deepEqual(dues.terms, {
    plan: 'per_order', freeUntil: null, commissionType: 'fixed', commissionValue: 1,
    vatPercent: 16, subscriptionAmount: 149, insuranceFee: 1,
  });
});

test('the free month: no commission, the insurance is still owed', async () => {
  const until = new Date(Date.now() + 5 * DAY);
  const d = await driver({ freeUntil: until });
  await delivered(d, { commission: 0, vat: 0 });
  const dues = await stats(d);
  assert.deepEqual([dues.commission, dues.commissionOrders, dues.vat, dues.insurance, dues.total], [0, 0, 0, 1, 1]);
  assert.equal(new Date(dues.terms.freeUntil).getTime(), until.getTime());
  assert.equal(dues.terms.insuranceFee, 0, 'the insurance is off now');
});

test('compensation and what the team charged are lines of their own; more than he owes is his credit', async () => {
  const d = await driver();
  await delivered(d);
  const line = (kind, amount) => InsuranceEntry.create({ accountId: d._id, role: 'provider', kind, amount, at: new Date() });
  await line('compensation', 15);
  await line('charged', -4);
  await User.updateOne({ _id: d._id }, { $inc: { insuranceDue: -15 + 4 } });
  const dues = await stats(d);
  assert.deepEqual([dues.insurance, dues.compensation, dues.charged, dues.other], [1, 15, 4, 0]);
  assert.equal(dues.total, 0);
  assert.equal(dues.credit, 8.84);
});

test('after a whole-shekel payment only the agorot are left, as a rest from before', async () => {
  const d = await driver();
  for (let i = 0; i < 4; i += 1) await delivered(d);
  const made = await billing.generatePaymentCode(d._id, { amount: 8.64 });
  assert.equal(made.amount, 8);
  const used = await billing.confirmPaymentCode({ driverId: String(d._id), code: made.code });
  assert.equal(used.ok, true, used.error);
  const dues = await stats(d);
  assert.deepEqual([dues.commission, dues.vat, dues.insurance, dues.partialPaid, dues.other, dues.total], [0, 0, 0, 0, 0.64, 0.64]);
});

test('a part payment and a subscription month are said as such', async () => {
  const d = await driver({ commissionPlan: 'subscription', commissionAdjustment: 149 });
  await DriverSubscriptionCharge.create({ driverId: d._id, amount: 149, periodFrom: ago(31 * DAY), periodTo: ago(DAY), bookedAt: ago(DAY) });
  const made = await billing.generatePaymentCode(d._id, { kind: 'partial', amount: 49 });
  assert.equal(made.ok, true, made.error);
  const used = await billing.confirmPaymentCode({ driverId: String(d._id), code: made.code });
  assert.equal(used.ok, true, used.error);
  const dues = await stats(d);
  assert.deepEqual([dues.commission, dues.subscription, dues.partialPaid, dues.other, dues.total], [0, 149, 49, 0, 100]);
  assert.equal(dues.terms.plan, 'subscription');
});
