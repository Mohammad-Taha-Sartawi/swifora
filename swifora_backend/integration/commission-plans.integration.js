// The drivers' commission plans (the owner, 2026-12-09): picked at sign-up
// and applied on approval; per order books the commission with VAT on top,
// the monthly subscription books nothing per order and is charged when its
// 30-day cycle ends; the plan changes from the app only when nothing is
// owed, and leaving the subscription waits for the end of the paid cycle.
// Real HTTP, real routes, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-plans';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-plans';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-plans';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const PaymentCode = require('../src/models/PaymentCode');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionAction = require('../src/models/CommissionAction');
const CommissionSetting = require('../src/models/CommissionSetting');
const DriverInvoice = require('../src/models/DriverInvoice');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const PendingProvider = require('../src/models/PendingProvider');
const RejectedSignup = require('../src/models/RejectedSignup');
const billing = require('../src/services/commissionBilling');
const { monthEndAfter, periodPrice } = require('../src/services/billingMonth');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const DAY = 24 * 60 * 60 * 1000;

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.101.${ip % 250}`; };
const adminId = new mongoose.Types.ObjectId().toString();

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_commission_plans'));
  await Promise.all([User, Order, Offer, DriverSubscriptionCharge, PendingProvider].map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  const admin = express.Router();
  admin.use((req, res, next) => {
    req.session = { admin: { id: adminId, role: 'admin' } };
    req.adminUser = { id: String(adminId), isOwner: true, permissions: [] };
    next();
  });
  admin.use('/drivers', require('../src/routes/adminDrivers'));
  admin.use('/commissions', require('../src/routes/adminCommissions'));
  app.use('/admin', admin);
});

afterEach(async () => {
  await Promise.all([
    User, Order, Offer, Notification, PaymentCode, CommissionPayment, CommissionAction,
    CommissionSetting, DriverInvoice, DriverSubscriptionCharge, PendingProvider, RejectedSignup,
  ].map((model) => model.deleteMany({})));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role, extra = {}) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(81000 + n),
    phoneNumbers: [{ number: `05996000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

async function acceptedOrder(customer, driver, price = 20) {
  const order = await Order.create({
    customerId: customer.id, type: 'product', description: 'Bread', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'pending',
    sentToDriversAt: new Date(),
  });
  const offered = await driver.as(request(app).post('/api/offers'))
    .send({ orderId: order._id.toString(), price, estimatedTime: 15 });
  assert.equal(offered.status, 201, JSON.stringify(offered.body));
  const offer = await Offer.findOne({ orderId: order._id, providerId: driver.id }).lean();
  await customer.as(request(app).post(`/api/offers/${offer._id}/accept`)).expect(200);
  // The driver is held after an acceptance; free them for the next one.
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: null } });
  return Order.findById(order._id).lean();
}

const fresh = (id) => User.findById(id).lean();

test('the plans\' values are public; a driver\'s sign-up keeps the plan and approval applies it', async () => {
  const plans = await request(app).get('/api/auth/commission-plans').expect(200);
  assert.deepEqual(plans.body, { perOrder: { type: 'fixed', value: 1 }, subscriptionAmount: 149, vatPercent: 16, cycleDays: 30 });

  const signed = await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق الاشتراك', email: 'plan.driver@example.test', password: PASSWORD, role: 'provider',
    phone: '0599600099', area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'],
    commissionPlan: 'subscription', privacyPolicy: true,
  });
  assert.equal(signed.status, 201, JSON.stringify(signed.body));
  const pending = await PendingProvider.findOne({ email: 'plan.driver@example.test' }).lean();
  assert.equal(pending.commissionPlan, 'subscription');

  await request(app).post(`/admin/drivers/pending/${pending._id}/approve`).expect(200);
  const driver = await User.findOne({ email: 'plan.driver@example.test' }).lean();
  assert.equal(driver.commissionPlan, 'subscription');
  assert.equal(driver.commissionBilling.enabled, true);
  assert.equal(driver.commissionBilling.cycleDays, 30);
  assert.ok(driver.commissionBilling.cycleEndsAt > new Date(Date.now() + 29 * DAY));
  // Its first month is its free month (the owner, 2026-12-19): nothing owed;
  // the months after it are owed when they start (free-month.integration.js).
  assert.ok(driver.freeUntil > new Date(Date.now() + 29 * DAY));
  assert.equal(driver.commissionAdjustment || 0, 0);
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver._id }), 0);

  // A sign-up that picks nothing (an older app) is per order.
  await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق قديم', email: 'old.driver@example.test', password: PASSWORD, role: 'provider',
    phone: '0599600098', area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'], privacyPolicy: true,
  }).expect(201);
  assert.equal((await PendingProvider.findOne({ email: 'old.driver@example.test' }).lean()).commissionPlan, 'per_order');
});

test('per order books the commission with VAT; the subscription books none', async () => {
  const customer = await account('customer');
  const perOrder = await account('provider');
  const subscribed = await account('provider', { commissionPlan: 'subscription' });

  const first = await acceptedOrder(customer, perOrder, 20);
  assert.equal(first.platformCommission, 1.16);
  assert.equal(first.commissionVat, 0.16);
  assert.equal(first.commissionVatPercent, 16);
  assert.equal(first.commissionPlan, 'per_order');
  assert.equal(first.providerEarning, 18.84);

  const second = await acceptedOrder(customer, subscribed, 20);
  assert.equal(second.platformCommission, 0);
  assert.equal(second.commissionVat, 0);
  assert.equal(second.commissionPlan, 'subscription');
  assert.equal(second.providerEarning, 20);

  // The dashboard's values apply to the next orders.
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { vatPercent: 10 } }, { upsert: true });
  const third = await acceptedOrder(customer, perOrder, 20);
  assert.equal(third.platformCommission, 1.1);
});

test('a new general per-order amount: a driver in a month keeps the old one until it ends', async () => {
  const { keepDriversRateUntilMonthEnd } = require('../src/services/commissionSettings');
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { type: 'fixed', value: 1, vatPercent: 0 } }, { upsert: true });
  const customer = await account('customer');
  const monthEnd = new Date(Date.now() + 10 * DAY);
  const inMonth = await account('provider', {
    commissionBilling: { enabled: true, cycleDays: 30, cycleStartedAt: new Date(Date.now() - 20 * DAY), cycleEndsAt: monthEnd },
  });
  const noMonth = await account('provider');

  await keepDriversRateUntilMonthEnd({ type: 'fixed', value: 1 });
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { value: 2 } });
  assert.equal((await fresh(inMonth.id)).commissionBilling.lockedRateUntil.getTime(), monthEnd.getTime());
  // A second change in the same month keeps the first old amount.
  await keepDriversRateUntilMonthEnd({ type: 'fixed', value: 2 });
  assert.equal((await fresh(inMonth.id)).commissionBilling.lockedRateValue, 1);

  assert.equal((await acceptedOrder(customer, inMonth, 20)).platformCommission, 1, 'the month runs at the old amount');
  assert.equal((await acceptedOrder(customer, noMonth, 20)).platformCommission, 2, 'no month: the new one at once');

  // The month ended: the new amount.
  await User.updateOne({ _id: inMonth.id }, { $set: { 'commissionBilling.lockedRateUntil': new Date(Date.now() - 1000) } });
  assert.equal((await acceptedOrder(customer, inMonth, 20)).platformCommission, 2);
});

test('the plan changes only with nothing owed; the subscription is charged when each month starts', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await acceptedOrder(customer, driver, 20);

  // Owing 1.16: refused, with the amount.
  const refused = await driver.as(request(app).put('/api/provider/commission-plan')).send({ plan: 'subscription' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'COMMISSION_DUE');
  assert.equal(refused.body.amount, 1.16);
  assert.equal((await driver.as(request(app).put('/api/provider/commission-plan')).send({ plan: 'gold' })).status, 400);

  // Paid from the dashboard: the invoice shows the VAT.
  await request(app).put(`/admin/commissions/pay/${driver.id}`).send({ amount: 1.16 }).expect(200);
  const invoice = await DriverInvoice.findOne({ driverId: driver.id }).lean();
  assert.equal(invoice.vat, 0.16);
  assert.equal(invoice.vatPercent, 16);
  assert.equal(invoice.plan, 'per_order');

  // Nothing owed: the subscription starts now, and its month is owed at once.
  const moved = await driver.as(request(app).put('/api/provider/commission-plan')).send({ plan: 'subscription' }).expect(200);
  assert.equal(moved.body.plan, 'subscription');
  let saved = await fresh(driver.id);
  assert.equal(saved.commissionPlan, 'subscription');
  assert.equal(saved.commissionBilling.enabled, true);
  const month = saved.commissionBilling.cycleStartedAt;
  // Begun inside the calendar month: only the days left in it.
  const part = periodPrice(149, month, saved.commissionBilling.cycleEndsAt, 30);
  assert.ok(part > 0 && part <= 149);
  assert.equal(moved.body.owed, part);
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver.id }), 1);
  const shown = await driver.as(request(app).get('/api/provider/commission-plan')).expect(200);
  assert.equal(shown.body.plan, 'subscription');
  assert.equal(shown.body.owed, part);
  assert.equal(shown.body.canChange, false);
  assert.equal(shown.body.settings.subscriptionAmount, 149);

  // The month not paid yet: no move back.
  const unpaid = await driver.as(request(app).put('/api/provider/commission-plan')).send({ plan: 'per_order' });
  assert.equal(unpaid.status, 409);
  assert.equal(unpaid.body.code, 'COMMISSION_DUE');
  assert.equal(unpaid.body.amount, part);

  // Paid early: the invoice has the month, and the cycle does not move.
  await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200);
  const second = await DriverInvoice.findOne({ driverId: driver.id }).sort({ issuedAt: -1 }).lean();
  assert.equal(second.subscription, part);
  assert.equal(second.adjustment, 0);
  assert.equal(second.vat, 0);
  assert.equal(second.totalDue, part);
  saved = await fresh(driver.id);
  assert.equal(saved.commissionBilling.cycleStartedAt.getTime(), month.getTime());
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver.id }), 1);

  // The month ends: the next one is owed at once, with no notice (paid).
  const end = new Date(saved.commissionBilling.cycleEndsAt.getTime() + 1000);
  await billing.runBillingSweep({ now: end });
  await billing.runBillingSweep({ now: end });
  saved = await fresh(driver.id);
  assert.equal(saved.commissionPlan, 'subscription');
  assert.equal(saved.commissionAdjustment, 149);
  assert.equal(saved.commissionBilling.graceEndsAt, null);
  assert.ok(saved.commissionBilling.cycleStartedAt > month, 'a new month');
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver.id }), 2);

  // Paid: the move to per order is made at once, in the month it is in.
  await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200);
  const back = await driver.as(request(app).put('/api/provider/commission-plan')).send({ plan: 'per_order' }).expect(200);
  assert.equal(back.body.plan, 'per_order');
  assert.equal(back.body.pendingPlan, null);
  saved = await fresh(driver.id);
  assert.equal(saved.commissionPlan, 'per_order');

  // Its end charges no subscription.
  await billing.runBillingSweep({ now: new Date(saved.commissionBilling.cycleEndsAt.getTime() + 1000) });
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver.id }), 2);
  assert.equal((await fresh(driver.id)).commissionAdjustment, 0);
});

test('a month not paid: the notice in its last days, frozen as the next starts, the months go on; paying keeps the dates', async () => {
  const driver = await account('provider');
  // From the first of a month: a whole one.
  const start = monthEndAfter(new Date());
  assert.equal((await billing.changeDriverPlan(driver.id, 'subscription', start)).ok, true);
  let saved = await fresh(driver.id);
  const month = saved.commissionBilling.cycleStartedAt;

  await billing.runBillingSweep({ now: new Date(saved.commissionBilling.cycleEndsAt.getTime() - 3 * DAY + 1000) });
  saved = await fresh(driver.id);
  assert.equal(saved.commissionBilling.graceEndsAt.getTime(), saved.commissionBilling.cycleEndsAt.getTime(), 'told to pay');
  assert.equal(saved.commissionAdjustment, 149);
  const end = new Date(saved.commissionBilling.cycleEndsAt.getTime() + 1000);
  await billing.runBillingSweep({ now: end });
  saved = await fresh(driver.id);
  // The months go on (the owner, 2026-12-10): the next one is owed too.
  assert.equal(saved.commissionAdjustment, 298);
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver.id }), 2);
  const second = saved.commissionBilling.cycleStartedAt;
  assert.equal(second.getTime(), end.getTime() - 1000, 'the next month starts when the last one ended');

  // Not paid: frozen as the next month starts. Frozen, the months still go on.
  assert.ok(saved.commissionBilling.frozenAt, 'frozen');
  const twoMonthsOn = new Date(monthEndAfter(saved.commissionBilling.cycleEndsAt).getTime() + 1000);
  await billing.runBillingSweep({ now: twoMonthsOn });
  saved = await fresh(driver.id);
  assert.ok(saved.commissionBilling.frozenAt, 'still frozen');
  assert.equal(saved.commissionAdjustment, 149 * 4);
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver.id }), 4);

  // Paid in full with a code: unfrozen; the months keep their dates.
  const code = await billing.generatePaymentCode(driver.id, { now: twoMonthsOn, amount: 149 * 4 });
  assert.equal(code.ok, true, JSON.stringify(code));
  const paid = await billing.confirmPaymentCode({ driverId: driver.id, code: code.code, now: new Date(twoMonthsOn.getTime() + 1000) });
  assert.equal(paid.ok, true, JSON.stringify(paid));
  const after = await fresh(driver.id);
  assert.equal(after.commissionBilling.frozenAt, null);
  assert.equal(after.commissionBilling.graceEndsAt, null);
  assert.equal(after.commissionBilling.cycleStartedAt.getTime(), saved.commissionBilling.cycleStartedAt.getTime());
  assert.equal(after.commissionAdjustment, 0);
  assert.ok(month < second);
  const invoice = await DriverInvoice.findOne({ driverId: driver.id }).sort({ issuedAt: -1 }).lean();
  assert.equal(invoice.subscription, 149 * 4);
  assert.equal(invoice.totalDue, 149 * 4);
});

test('the dashboard sets a driver\'s plan whatever is owed', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await acceptedOrder(customer, driver, 20);
  await request(app).put(`/admin/drivers/${driver.id}/commission-billing`)
    .send({ enabled: true, cycleDays: 30, plan: 'subscription' }).expect(200);
  const saved = await fresh(driver.id);
  assert.equal(saved.commissionPlan, 'subscription');
  assert.equal(saved.commissionBilling.enabled, true);
  assert.equal(await DriverSubscriptionCharge.countDocuments({ driverId: driver.id }), 1);
});

// Audit 2026-12-10: a refused driver was told "wrong password".
test('a refused driver is told why when signing in, and can sign up again', async () => {
  const signUp = () => request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق مرفوض', email: 'refused.driver@example.test', password: PASSWORD, role: 'provider',
    phone: '0599600088', area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'], privacyPolicy: true,
  });
  const signIn = (password = PASSWORD) => request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: 'refused.driver@example.test', password, role: 'provider' });
  assert.equal((await signUp()).status, 201);
  const pending = await PendingProvider.findOne({ email: 'refused.driver@example.test' }).lean();

  // No reason, no refusal.
  await request(app).delete(`/admin/drivers/pending/${pending._id}/reject`).send({ reason: ' ' }).expect(400);
  assert.equal(await PendingProvider.countDocuments(), 1);
  const refused = await request(app).delete(`/admin/drivers/pending/${pending._id}/reject`)
    .send({ reason: 'صورة الرخصة غير واضحة' }).expect(200);
  assert.match(refused.body.message, /بيشوف السبب لما يدخل التطبيق/);
  assert.equal(await PendingProvider.countDocuments(), 0);
  const kept = await RejectedSignup.findOne({ email: 'refused.driver@example.test' }).select('+password').lean();
  assert.equal(kept.role, 'provider');
  assert.ok(kept.password.startsWith('$2'), 'only the hash is kept');

  const told = await signIn();
  assert.equal(told.status, 403);
  assert.equal(told.body.code, 'SIGNUP_REJECTED');
  assert.match(told.body.error, /تم رفض طلب تسجيلك. السبب: صورة الرخصة غير واضحة/);
  // Someone without the password learns nothing.
  const stranger = await signIn('Wrong!Password2026#x');
  assert.equal(stranger.status, 400);
  assert.notEqual(stranger.body.code, 'SIGNUP_REJECTED');

  // Signing up again: waiting for review, the refusal is gone.
  assert.equal((await signUp()).status, 201);
  assert.equal((await signIn()).body.code, 'ACCOUNT_PENDING_APPROVAL');
  assert.equal(await RejectedSignup.countDocuments(), 0);
});
