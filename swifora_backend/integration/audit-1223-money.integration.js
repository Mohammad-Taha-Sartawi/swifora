// The owner's money decisions of 2026-12-23: a payment takes off only what
// was paid, in whole shekels; nobody late moves to a subscription before
// paying; free days come after a month already charged; what was not sold is
// not in the store's sales or on its bill. Services and dashboard routes on
// a real MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-audit-money';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-audit-money';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StorePaymentCode = require('../src/models/StorePaymentCode');
const StoreInvoice = require('../src/models/StoreInvoice');
const PaymentCode = require('../src/models/PaymentCode');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionAction = require('../src/models/CommissionAction');
const CommissionSetting = require('../src/models/CommissionSetting');
const DriverInvoice = require('../src/models/DriverInvoice');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const Notification = require('../src/models/Notification');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const AppFeature = require('../src/models/AppFeature');
const AccountActivity = require('../src/models/AccountActivity');
const DeletedAccount = require('../src/models/DeletedAccount');
const billing = require('../src/services/commissionBilling');
const storeBilling = require('../src/services/storeBilling');
const insurance = require('../src/services/insurance');
const freeMonth = require('../src/services/freeMonth');
const { invoiceView, invoiceDetails } = require('../src/services/driverInvoices');
const { splitCommission } = require('../src/services/commissionLedger');
const { refuseReturn } = require('../src/services/storeReturns');
const { repairStoreOrderMoney } = require('../src/services/storeMoneyRepair');
const { salesFigures } = require('../src/services/storeCart');
const { reportPeriod } = require('../src/services/commissionReport');
const { restoreDeletedAccount } = require('../src/services/deletedAccounts');

const MODELS = [
  User, Order, Store, StoreOrder, StoreBillingEntry, StorePaymentCode, StoreInvoice, PaymentCode,
  CommissionPayment, CommissionAction, CommissionSetting, DriverInvoice, DriverSubscriptionCharge,
  Notification, InsuranceEntry, AppFeature, AccountActivity, DeletedAccount,
];
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms);
const inDays = (days) => new Date(Date.now() + days * DAY);

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_audit_money'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.use(express.json());
  // Stand-in for the owner's dashboard session.
  app.use('/admin', (req, res, next) => {
    req.session = { admin: { id: String(new mongoose.Types.ObjectId()), role: 'admin' } };
    req.adminUser = { id: req.session.admin.id, isOwner: true, permissions: [] };
    next();
  });
  app.use('/admin/drivers', require('../src/routes/adminDrivers'));
  app.use('/admin/stores', require('../src/routes/adminStores'));
  app.use('/admin/commissions', require('../src/routes/adminCommissions'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
  insurance.resetInsuranceCacheForTesting();
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 0 });
});

let n = 0;
function driver(extra = {}) {
  n += 1;
  return User.create({
    fullName: 'سائق التدقيق', email: `driver${n}@audit.example.test`, password: 'x', role: 'provider', status: 'active',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', publicId: String(60000 + n), idNumber: String(900000000 + n),
    phoneNumbers: [{ number: `05991${String(10000 + n)}`, primary: true }], ...extra,
  });
}

async function store(billingFields = {}, extra = {}) {
  n += 1;
  const user = await User.create({
    fullName: 'صاحب متجر', email: `store${n}@audit.example.test`, password: 'x', role: 'store', status: 'active',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', publicId: String(60000 + n),
  });
  const row = await Store.create({
    userId: user._id, name: 'متجر التدقيق', sectionId: new mongoose.Types.ObjectId(), phone: '0599123456',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', location: { lat: 31.9, lng: 35.2 },
    billing: { enabled: true, plan: 'commission', commissionType: 'fixed', commissionValue: 1, ...billingFields }, ...extra,
  });
  return { user, store: row };
}

const driverOrder = (driverId, commission, at = ago(HOUR), extra = {}) => Order.create({
  customerId: new mongoose.Types.ObjectId(), providerId: driverId, type: 'product', description: 'خبز',
  phone: '0590000001', location: 'الشارع', status: 'completed', price: 20, platformCommission: commission,
  acceptedAt: at, commissionBookedAt: at, completedAt: at, createdAt: at, ...extra,
});

const storeOrder = (row, extra = {}) => StoreOrder.create({
  storeId: row.store._id, storeUserId: row.user._id, customerId: new mongoose.Types.ObjectId(),
  description: 'كنافة', location: 'الشارع', phone: '0590000001', goodsPrice: 20, status: 'ready', agreedAt: ago(HOUR), readyAt: ago(HOUR), ...extra,
});

/** What the driver owes; below zero for credit. */
async function owed(id) {
  const user = await User.findById(id).lean();
  const orders = await Order.find({ providerId: id, status: { $in: ['accepted', 'fulfilling', 'completed'] } }).lean();
  const { unpaid } = splitCommission(orders, user);
  return unpaid > 0 || !(user.commissionAdjustment < 0) ? unpaid : user.commissionAdjustment;
}
const pay = async (id, extra = {}) => {
  const made = await billing.generatePaymentCode(id, { amount: await owed(id), ...extra });
  assert.equal(made.ok, true, made.error);
  return { made, used: await billing.confirmPaymentCode({ driverId: String(id), code: made.code }) };
};

test('a full driver code takes off what was paid: agorot and orders taken after it stay owed', async () => {
  const d = await driver({ commissionBilling: { enabled: true, cycleDays: 30, cycleStartedAt: ago(33 * DAY), cycleEndsAt: ago(3 * DAY), graceEndsAt: inDays(-0.01), frozenAt: ago(60000) }, isAvailable: false });
  await driverOrder(d._id, 48.84);
  const made = await billing.generatePaymentCode(d._id, { amount: 48.84 });
  assert.equal(made.amount, 48);
  assert.equal(made.remaining, 0.84);
  // Taken between the code and its confirmation: it was never paid.
  await driverOrder(d._id, 5, new Date());
  const used = await billing.confirmPaymentCode({ driverId: String(d._id), code: made.code });
  assert.equal(used.ok, true, used.error);
  assert.equal(await owed(d._id), 5.84);
  assert.equal((await User.findById(d._id).lean()).commissionBilling.frozenAt, null, 'the whole shekels lift the freeze');
  const payment = await CommissionPayment.findOne({ driverId: d._id }).lean();
  assert.equal(payment.amount, 48);
});

test('a code made before this change (exact amount) still works, and more than what is left becomes credit', async () => {
  const d = await driver();
  const taken = await driverOrder(d._id, 30.5);
  const made = await billing.generatePaymentCode(d._id, { amount: 30 });
  await PaymentCode.updateOne({ driverId: d._id }, { $set: { amount: 30.5 } });
  // Part of it is not owed any more when the code is typed.
  await Order.updateOne({ _id: taken._id }, { $set: { platformCommission: 10 } });
  const used = await billing.confirmPaymentCode({ driverId: String(d._id), code: made.code });
  assert.equal(used.ok, true, used.error);
  assert.equal((await User.findById(d._id).lean()).commissionAdjustment, -20.5);
});

test('under one shekel: no code, no notice, no freeze, and it blocks nothing', async () => {
  const d = await driver({ commissionBilling: { enabled: true, cycleDays: 30, cycleStartedAt: ago(31 * DAY), cycleEndsAt: ago(DAY) } });
  await driverOrder(d._id, 0.84, ago(5 * DAY));
  assert.equal((await billing.generatePaymentCode(d._id, { amount: 0.84 })).ok, false);
  await billing.runBillingSweep({});
  const swept = await User.findById(d._id).lean();
  assert.equal(billing.billingStage(swept), 'cycle');
  assert.ok(swept.commissionBilling.cycleEndsAt > new Date(), 'a new month began');
  assert.equal(await owed(d._id), 0.84);
  assert.equal((await billing.changeDriverPlan(d._id, 'subscription')).ok, true);

  const s = await store({ cycleDays: 30, cycleStartedAt: ago(31 * DAY), cycleEndsAt: ago(DAY) });
  await storeBilling.adjustStoreBalance(s.store._id, { amount: 0.6, note: 'رصيد قديم', now: ago(2 * DAY) });
  await storeBilling.runStoreBillingSweep({});
  assert.equal(storeBilling.billingStage(await Store.findById(s.store._id).lean()), 'cycle');
  await assert.rejects(storeBilling.generateStorePaymentCode(s.store._id), (error) => error.status === 409);
});

test('the dashboard payment: a whole shekel by default, the exact amount when written', async () => {
  const d = await driver();
  await driverOrder(d._id, 12.75);
  const first = await request(app).put(`/admin/commissions/pay/${d._id}`).expect(200);
  assert.equal(first.body.amount, 12);
  assert.equal(await owed(d._id), 0.75);
  await driverOrder(d._id, 3.5, new Date());
  await request(app).put(`/admin/commissions/pay/${d._id}`).send({ amount: 3 }).expect(409);
  const exact = await request(app).put(`/admin/commissions/pay/${d._id}`).send({ amount: 4.25 }).expect(200);
  assert.equal(exact.body.amount, 4.25);
  assert.equal(await owed(d._id), 0);
});

test('a store pays whole shekels too: the code, the month and the invoice line add up', async () => {
  const s = await store({ cycleDays: 30, cycleStartedAt: ago(33 * DAY), cycleEndsAt: ago(3 * DAY), graceEndsAt: ago(60000), frozenAt: ago(50000) });
  await storeBilling.adjustStoreBalance(s.store._id, { amount: 48.84, note: 'مستحقات', now: ago(4 * DAY) });
  const made = await storeBilling.generateStorePaymentCode(s.store._id);
  assert.equal(made.amount, 48);
  const used = await storeBilling.confirmStorePaymentCode({ storeUserId: s.user._id, code: made.code });
  assert.ok(used);
  assert.equal(await storeBilling.balanceOf(s.store._id), 0.84);
  assert.equal((await Store.findById(s.store._id).lean()).billing.frozenAt, null);

  await storeBilling.adjustStoreBalance(s.store._id, { amount: 10, note: 'طلب' });
  await storeBilling.recordStorePayment({ storeId: s.store._id, amount: 10.84, method: 'manual_admin' });
  assert.equal(await storeBilling.balanceOf(s.store._id), 0, 'an exact fraction recorded by hand is taken as it is');
  const invoice = storeBilling.invoiceView((await StoreInvoice.find({ storeId: s.store._id }).sort({ issuedAt: -1 }).limit(1).lean())[0]);
  assert.equal(Math.round(invoice.lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100, invoice.totalDue);
});

test('a store code is given back when another payment is being recorded', async () => {
  const s = await store();
  await storeBilling.adjustStoreBalance(s.store._id, { amount: 20, note: 'مستحقات' });
  const made = await storeBilling.generateStorePaymentCode(s.store._id);
  await Store.updateOne({ _id: s.store._id }, { $set: { 'billing.paymentInFlightUntil': inDays(1) } });
  await assert.rejects(
    storeBilling.confirmStorePaymentCode({ storeUserId: s.user._id, code: made.code }),
    (error) => error.code === 'PAYMENT_IN_PROGRESS',
  );
  assert.equal(await storeBilling.balanceOf(s.store._id), 20);
  await Store.updateOne({ _id: s.store._id }, { $set: { 'billing.paymentInFlightUntil': null } });
  await storeBilling.confirmStorePaymentCode({ storeUserId: s.user._id, code: made.code });
  assert.equal(await storeBilling.balanceOf(s.store._id), 0);
});

test('late dues are paid before a move to the subscription, and the move starts a fresh month', async () => {
  const late = { enabled: true, cycleDays: 30, cycleStartedAt: ago(32 * DAY), cycleEndsAt: ago(2 * DAY), graceEndsAt: inDays(1) };
  const d = await driver({ commissionBilling: late });
  await driverOrder(d._id, 9, ago(10 * DAY));
  const refused = await billing.setDriverPlanByAdmin(d._id, 'subscription');
  assert.equal(refused.status, 409);
  assert.equal(refused.code, 'COMMISSION_DUE');
  assert.match(refused.error, /9\.00 ₪/);
  assert.equal((await User.findById(d._id).lean()).commissionPlan || 'per_order', 'per_order');
  await pay(d._id);
  assert.equal((await billing.setDriverPlanByAdmin(d._id, 'subscription')).ok, true);
  const moved = await User.findById(d._id).lean();
  assert.ok(moved.commissionBilling.cycleStartedAt > ago(60000));

  const s = await store(late);
  await storeBilling.adjustStoreBalance(s.store._id, { amount: 9, note: 'مستحقات', now: ago(10 * DAY) });
  const input = { plan: 'subscription', subscriptionAmount: 50, enabled: true };
  await assert.rejects(storeBilling.configureStoreBilling(s.store._id, input), (error) => error.code === 'COMMISSION_DUE');
  await storeBilling.recordStorePayment({ storeId: s.store._id, method: 'manual_admin' });
  await Store.updateOne({ _id: s.store._id }, { $set: { 'billing.cycleStartedAt': ago(20 * DAY), 'billing.cycleEndsAt': inDays(10) } });
  const changed = await storeBilling.configureStoreBilling(s.store._id, input);
  assert.ok(changed.billing.cycleStartedAt > ago(60000), 'a store already enabled starts a fresh month too');
  const charges = await StoreBillingEntry.find({ storeId: s.store._id, kind: 'subscription' }).lean();
  assert.equal(charges.length, 1);
  assert.ok(charges[0].periodFrom > ago(60000));
});

test('a plan asked for in the app while late waits, and applies after the payment', async () => {
  const d = await driver({
    pendingCommissionPlan: 'subscription',
    commissionBilling: { enabled: true, cycleDays: 30, cycleStartedAt: ago(32 * DAY), cycleEndsAt: ago(2 * DAY), graceEndsAt: inDays(1) },
  });
  await driverOrder(d._id, 9, ago(10 * DAY));
  await pay(d._id);
  await billing.applyPendingPlans(new Date());
  const user = await User.findById(d._id).lean();
  assert.equal(user.commissionPlan === 'subscription' || user.pendingCommissionPlan === 'subscription', true, 'never lost');
});

// A calendar month goes on after a payment (the owner, 2026-12-24), so its
// amount does too; a cycle in days starts again with the payment.
test('a new general rate starts with a month opened by a payment, not in a month that goes on', async () => {
  const kept = await store({ ownRate: false, cycleDays: 30, cycleStartedAt: ago(20 * DAY), cycleEndsAt: inDays(10) });
  await storeBilling.adjustStoreBalance(kept.store._id, { amount: 5, note: 'مستحقات' });
  const s = await store({ ownRate: false, cycleDays: 60, cycleStartedAt: ago(20 * DAY), cycleEndsAt: inDays(40) });
  await storeBilling.adjustStoreBalance(s.store._id, { amount: 5, note: 'مستحقات' });
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { value: 3 } });
  assert.equal((await Store.findById(s.store._id).lean()).billing.commissionValue, 1);
  await storeBilling.recordStorePayment({ storeId: s.store._id, method: 'manual_admin' });
  const paid = await Store.findById(s.store._id).lean();
  assert.ok(paid.billing.cycleStartedAt > ago(60000));
  assert.equal(paid.billing.commissionValue, 3);
  await storeBilling.recordStorePayment({ storeId: kept.store._id, method: 'manual_admin' });
  const same = await Store.findById(kept.store._id).lean();
  assert.equal(same.billing.cycleEndsAt.getTime(), kept.store.billing.cycleEndsAt.getTime());
  assert.equal(same.billing.commissionValue, 1);
});

test('a restored driver on the subscription starts a new month that day', async () => {
  const d = await driver({
    commissionPlan: 'subscription',
    commissionBilling: { enabled: true, cycleDays: 30, cycleStartedAt: ago(80 * DAY), cycleEndsAt: ago(50 * DAY) },
  });
  const account = await User.collection.findOne({ _id: d._id });
  const archive = await DeletedAccount.collection.insertOne({ account, role: 'provider', userId: d._id, supportMessages: [] });
  await User.collection.deleteOne({ _id: d._id });
  await restoreDeletedAccount(archive.insertedId);
  await billing.runBillingSweep({});
  const back = await User.findById(d._id).lean();
  assert.ok(back.commissionBilling.cycleStartedAt > ago(60000));
  const charges = await DriverSubscriptionCharge.find({ driverId: d._id }).lean();
  assert.equal(charges.length <= 1, true, 'the months it was gone are not charged');
  assert.ok(charges.every((charge) => charge.periodFrom > ago(60000)));
});

test('free days given after a subscription month was charged start when that month ends', async () => {
  const until = inDays(20);
  const cycle = { enabled: true, cycleDays: 30, cycleStartedAt: ago(10 * DAY), cycleEndsAt: until };
  const charged = await driver({ commissionPlan: 'subscription', commissionBilling: cycle });
  await DriverSubscriptionCharge.create({ driverId: charged._id, amount: 50, periodFrom: ago(10 * DAY), periodTo: until });
  const perOrder = await driver();
  const res = await request(app).put(`/admin/drivers/${charged._id}/free-month`).send({ mode: 'extend', days: 10 }).expect(200);
  assert.equal(new Date(res.body.freeFrom).getTime(), until.getTime());
  assert.equal((await User.findById(charged._id).lean()).freeUntil.getTime(), until.getTime() + 10 * DAY);
  const notice = await Notification.findOne({ userId: charged._id }).lean();
  assert.match(notice.body, /بعد ما يخلص شهر الاشتراك/);

  const s = await store({ plan: 'subscription', subscriptionAmount: 50, ...cycle });
  await StoreBillingEntry.create({ storeId: s.store._id, kind: 'subscription', amount: 50, periodFrom: ago(10 * DAY), periodTo: until });
  const now = new Date();
  await freeMonth.extendAllFreeMonths('stores', 5, { now });
  await freeMonth.extendAllFreeMonths('drivers', 5, { now });
  assert.equal((await Store.findById(s.store._id).lean()).freeUntil.getTime(), until.getTime() + 5 * DAY);
  assert.equal((await User.findById(charged._id).lean()).freeUntil.getTime(), until.getTime() + 15 * DAY);
  assert.equal((await User.findById(perOrder._id).lean()).freeUntil.getTime(), now.getTime() + 5 * DAY, 'from today, as before');
});

test('the store would not take the goods back: the commission the driver had paid comes back as credit', async () => {
  const d = await driver({ commissionPaid: true, commissionPaidAt: ago(HOUR) });
  const s = await store();
  const order = await driverOrder(d._id, 2, ago(2 * HOUR), { status: 'fulfilling', completedAt: null });
  const row = await storeOrder(s, {
    orderId: order._id, pickedUpAt: ago(HOUR), returnStartedAt: ago(1000), returnCode: '1234',
  });
  assert.ok(await refuseReturn({ storeUserId: s.user._id, storeOrderId: row._id }));
  assert.equal((await User.findById(d._id).lean()).commissionAdjustment, -2);
  assert.equal(await owed(d._id), -2);
});

test('orders whose delivery was cancelled or found no driver are not in the store\'s sales', async () => {
  const s = await store();
  await storeOrder(s, { goodsPrice: 100, deliveredAt: ago(60000), deliveryClosedAt: ago(60000) });
  await storeOrder(s, { goodsPrice: 40, deliveryCancelledAt: ago(60000) });
  await storeOrder(s, { goodsPrice: 30, deliveryClosedAt: ago(60000) });
  await storeOrder(s, { goodsPrice: 20, returnRefusedAt: ago(60000), deliveryClosedAt: ago(60000) });
  const figures = await salesFigures(s.user._id, reportPeriod('month'));
  const text = JSON.stringify(figures);
  assert.equal(figures.sales ?? figures.monthSales, 120, text);
  assert.equal(figures.notCompleted, 2, text);
});

test('the sweep books an agreed order left without its money, and voids what an unsold one kept', async () => {
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const s = await store();
  const missing = await storeOrder(s, { status: 'preparing', moneyPending: true, insuranceFee: 1, agreedAt: ago(5 * 60000) });
  const justNow = await storeOrder(s, { status: 'preparing', moneyPending: true, agreedAt: new Date() });
  const unsold = await storeOrder(s, { deliveryCancelledAt: ago(5 * 60000), deliveryClosedAt: ago(5 * 60000) });
  await StoreBillingEntry.create({ storeId: s.store._id, kind: 'commission', amount: 1, storeOrderId: unsold._id });
  const delivered = await storeOrder(s, { deliveredAt: ago(5 * 60000), deliveryClosedAt: ago(5 * 60000) });
  await StoreBillingEntry.create({ storeId: s.store._id, kind: 'commission', amount: 1, storeOrderId: delivered._id });

  assert.deepEqual(await repairStoreOrderMoney(), { booked: 1, voided: 1 });
  const lines = await StoreBillingEntry.find({ storeOrderId: missing._id }).lean();
  assert.ok(lines.some((line) => line.kind === 'commission' && line.amount === 1));
  assert.equal((await StoreOrder.findById(missing._id).lean()).moneyPending, undefined);
  assert.equal(await StoreBillingEntry.countDocuments({ storeOrderId: justNow._id }), 0, 'the request itself is still at it');
  assert.ok((await StoreBillingEntry.findOne({ storeOrderId: unsold._id }).lean()).voidedAt);
  assert.equal((await StoreBillingEntry.findOne({ storeOrderId: delivered._id }).lean()).voidedAt, null);
  // Done once.
  assert.deepEqual(await repairStoreOrderMoney(), { booked: 0, voided: 0 });
});

test('the sweep voids a pickup cancelled while preparing; one closed at the counter is not its own', async () => {
  const s = await store();
  const old = ago(5 * 60000);
  const pickup = (extra) => storeOrder(s, { fulfillment: 'pickup', status: 'cancelled', cancelledAt: old, cancelledBy: 'store', ...extra });
  const line = (row) => StoreBillingEntry.create({ storeId: s.store._id, kind: 'commission', amount: 1, storeOrderId: row._id });
  const cancelled = await pickup();
  const atCounter = await pickup({ deliveryClosedAt: old });
  await line(cancelled);
  await line(atCounter);

  assert.deepEqual(await repairStoreOrderMoney(), { booked: 0, voided: 1 });
  const voided = await StoreBillingEntry.findOne({ storeOrderId: cancelled._id }).lean();
  assert.ok(voided.voidedAt);
  assert.equal((await StoreBillingEntry.findOne({ storeOrderId: atCounter._id }).lean()).voidedAt, null);
});

test('the driver\'s invoice says what was paid before, so its lines add up', async () => {
  const d = await driver({ commissionBilling: { enabled: true, cycleDays: 30, cycleStartedAt: ago(33 * DAY), cycleEndsAt: ago(3 * DAY), graceEndsAt: inDays(1) } });
  await User.collection.updateOne({ _id: d._id }, { $set: { createdAt: ago(60 * DAY) } });
  await driverOrder(d._id, 50, ago(5 * DAY));
  await pay(d._id, { kind: 'partial', amount: 20, graceDays: 2 });
  await pay(d._id);
  const invoice = await DriverInvoice.findOne({ driverId: d._id, method: { $ne: 'code_partial' } }).sort({ issuedAt: -1 }).lean();
  const view = invoiceView(await invoiceDetails(invoice));
  assert.equal(view.partialPaid, 20, JSON.stringify(view));
  assert.equal(view.commission + view.subscription + view.adjustment + view.insurance - view.partialPaid, view.totalDue, JSON.stringify(view));
  assert.equal(view.totalDue, 30);
});

test('the commissions list says who is late and until when, and the due typed on the profile is guarded', async () => {
  const graceEndsAt = inDays(2);
  const late = await driver({ commissionBilling: { enabled: true, cycleDays: 30, cycleStartedAt: ago(31 * DAY), cycleEndsAt: ago(DAY), graceEndsAt } });
  await driverOrder(late._id, 7.4, ago(3 * DAY));
  const plain = await driver();
  const list = (await request(app).get('/admin/commissions').expect(200)).body;
  const rowOf = (user) => list.driverRows.find((row) => row._id === String(user._id));
  assert.equal(rowOf(late).billingStage, 'grace');
  assert.equal(new Date(rowOf(late).graceEndsAt).getTime(), graceEndsAt.getTime());
  assert.equal(rowOf(plain).billingStage, '');

  // Saved with the due as shown: nothing is written on it.
  await User.updateOne({ _id: late._id }, { $set: { commissionAdjustment: 0 } });
  const profile = {
    fullName: 'سائق آخر', email: late.email, phone: '0599155555', idNumber: late.idNumber, publicId: late.publicId,
    governorate: late.governorate, area: late.area, status: 'active',
  };
  const same = await request(app).put(`/admin/drivers/${late._id}/profile`).send({ ...profile, commissionDue: 7.4 });
  assert.equal(same.status, 200, same.text);
  assert.equal((await User.findById(late._id).lean()).commissionAdjustment, 0);
  // A driver with credit: the typed due is what he owes, exactly.
  await User.updateOne({ _id: late._id }, { $set: { commissionAdjustment: -20 } });
  const typed = await request(app).put(`/admin/drivers/${late._id}/profile`).send({ ...profile, commissionDue: 3 });
  assert.equal(typed.status, 200, typed.text);
  assert.equal(await owed(late._id), 3);
});
