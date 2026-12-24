// The order insurance and the wallets (services/insurance.js; the owner,
// 2026-12-13): a shekel on top of every price the customer accepts, credit
// once delivered, a debt the team sets when a customer refuses their order,
// paid from credit first and then in parts (at least 2 shekels) with the
// next orders, each part going at once to those harmed, split by what each
// is owed. Real HTTP, real lifecycle, in-memory MongoDB with transactions.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-insurance-wallet';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-insurance-wallet';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-insurance-wallet';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Report = require('../src/models/Report');
const Notification = require('../src/models/Notification');
const RejectedOrder = require('../src/models/RejectedOrder');
const DeliveryReturn = require('../src/models/DeliveryReturn');
const AccountActivity = require('../src/models/AccountActivity');
const AppFeature = require('../src/models/AppFeature');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const InsuranceCase = require('../src/models/InsuranceCase');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const lifecycle = require('../src/services/orderLifecycle');
const insurance = require('../src/services/insurance');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.107.${ip % 250}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_insurance_wallet'));
  await Promise.all([
    User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Report.createIndexes(),
    RejectedOrder.createIndexes(), DeliveryReturn.createIndexes(), Notification.createIndexes(),
    InsuranceEntry.createIndexes(), InsuranceCase.createIndexes(), StoreBillingEntry.createIndexes(),
    AccountActivity.init(),
  ]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/insurance', require('../src/routes/insurance'));
  app.use('/admin/commissions', require('../src/routes/adminCommissions'));
});

afterEach(async () => {
  insurance.resetInsuranceCacheForTesting();
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), Report.deleteMany({}),
    RejectedOrder.deleteMany({}), DeliveryReturn.deleteMany({}), Notification.deleteMany({}),
    AccountActivity.deleteMany({}), AppFeature.deleteMany({}), InsuranceEntry.deleteMany({}),
    InsuranceCase.deleteMany({}), Store.deleteMany({}), StoreBillingEntry.deleteMany({}),
  ]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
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
    publicId: String(67000 + n),
    phoneNumbers: [{ number: `05996000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

const switchOn = (fee = 1) => insurance.setInsuranceSettings({ enabled: true, fee });

function openOrder(customer, extra = {}) {
  return Order.create({
    customerId: customer.id, type: 'product', description: 'Bread', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'pending',
    sentToDriversAt: new Date(), ...extra,
  });
}

async function acceptedOrder(customer, driver, price = 20, extra = {}) {
  const order = await openOrder(customer, extra);
  const offered = await driver.as(request(app).post('/api/offers'))
    .send({ orderId: order._id.toString(), price, estimatedTime: 15 });
  assert.equal(offered.status, 201, JSON.stringify(offered.body));
  const listed = await customer.as(request(app).get(`/api/offers/order/${order._id}`));
  assert.equal(listed.status, 200);
  const offer = await Offer.findOne({ orderId: order._id, providerId: driver.id }).lean();
  const accepted = await customer.as(request(app).post(`/api/offers/${offer._id}/accept`))
    .send({ price, insuranceFee: listed.body[0].insuranceFee });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  return { orderId: order._id, shownFee: listed.body[0].insuranceFee };
}

/** [driver] takes an order that is open again, at the fee of now. */
async function driverTakes(orderId, customer, driver) {
  const { fee: insuranceFee } = await insurance.feeFor({ customerId: customer.id });
  const { offer } = await lifecycle.submitOffer({ orderId, providerId: driver.id, price: 20, estimatedTime: 15 });
  await lifecycle.acceptOffer({
    offerId: offer._id, customerId: customer.id, commissionConfig: { mode: 'fixed', value: 2 }, insuranceFee,
  });
}

async function deliver(orderId, driver) {
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });
  await lifecycle.completeWithDeliveryCode({ orderId, providerId: driver.id });
}

async function refused(orderId, driver) {
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });
  const res = await driver.as(request(app).post(`/api/orders/${orderId}/cannot-deliver`)).send({ reason: 'customer_refused' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return InsuranceCase.findOne({ orderId }).lean();
}

const owed = async (driver) => (await User.findById(driver.id).select('insuranceDue').lean()).insuranceDue || 0;
const wallet = async (customer) => (await customer.as(request(app).get('/api/insurance/me')).expect(200)).body;

test('switched off (as it ships): nothing is added and nothing is written', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, shownFee } = await acceptedOrder(customer, driver);
  assert.equal(shownFee, 0);
  await deliver(orderId, driver);
  assert.equal((await Order.findById(orderId).lean()).insuranceFee, 0);
  assert.equal(await InsuranceEntry.countDocuments(), 0);
  assert.equal(await owed(driver), 0);
  const mine = await wallet(customer);
  assert.equal(mine.enabled, false);
  assert.equal(mine.balance, 0);
});

test('on: the shekel waits at acceptance, becomes credit on delivery, and the driver owes it', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, shownFee } = await acceptedOrder(customer, driver, 20);
  assert.equal(shownFee, 1);
  const order = await Order.findById(orderId).lean();
  assert.equal(order.price, 20, 'the driver\'s price stays his');
  assert.equal(order.insuranceFee, 1);
  let mine = await wallet(customer);
  assert.equal(mine.pending, 1);
  assert.equal(mine.balance, 0);

  await deliver(orderId, driver);
  mine = await wallet(customer);
  assert.equal(mine.credit, 1);
  assert.equal(mine.pending, 0);
  assert.equal(await owed(driver), 1, 'the driver owes the platform the shekel he took');
  assert.equal(await InsuranceEntry.countDocuments({ accountId: driver.id, kind: 'collected' }), 1);

  // Settled once, whatever completes it again.
  await insurance.settleCompletedOrder(await Order.findById(orderId).lean());
  assert.equal(await owed(driver), 1);
});

test('a price accepted with an old fee on the screen is refused, so the customer sees the new total', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer);
  await driver.as(request(app).post('/api/offers')).send({ orderId: order._id.toString(), price: 20, estimatedTime: 15 }).expect(201);
  const offer = await Offer.findOne({ orderId: order._id }).lean();
  const res = await customer.as(request(app).post(`/api/offers/${offer._id}/accept`)).send({ price: 20, insuranceFee: 0 });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(await InsuranceEntry.countDocuments(), 0);
});

test('a cancelled order\'s waiting shekel is dropped', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await acceptedOrder(customer, driver);
  await Order.updateOne({ _id: orderId }, { $set: { status: 'cancelled' } });
  const mine = await wallet(customer);
  assert.equal(mine.pending, 0);
  assert.equal(mine.balance, 0);
  assert.equal((await InsuranceEntry.findOne({ orderId }).lean()).state, 'voided');
});

test('switched off before another driver takes the order: the first one\'s shekel is no credit', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const [first, second] = [await account('provider'), await account('provider')];
  const { orderId } = await acceptedOrder(customer, first);
  // The store's own fee on the same order is not the delivery's.
  const goods = await InsuranceEntry.create({
    accountId: customer.id, role: 'customer', kind: 'fee', source: 'store', amount: 1, state: 'pending', orderId,
  });
  await insurance.setInsuranceSettings({ enabled: false, fee: 1 });
  await customer.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(200);
  await driverTakes(orderId, customer, second);
  assert.equal((await InsuranceEntry.findOne({ orderId, source: 'delivery' }).lean()).state, 'voided');
  assert.equal((await InsuranceEntry.findById(goods._id).lean()).state, 'pending');
  await deliver(orderId, second);
  assert.equal(await insurance.settledBalance(customer.id), 0, 'nobody collected it');
  assert.equal(await owed(second), 0);

  // Switched on again in between: the last acceptance is what counts.
  await switchOn(1);
  const { orderId: again } = await acceptedOrder(customer, first);
  await insurance.setInsuranceSettings({ enabled: false, fee: 1 });
  await customer.as(request(app).post(`/api/offers/${again}/revoke-acceptance`)).expect(200);
  await driverTakes(again, customer, second);
  await customer.as(request(app).post(`/api/offers/${again}/revoke-acceptance`)).expect(200);
  await switchOn(1);
  await driverTakes(again, customer, second);
  await deliver(again, second);
  assert.equal(await insurance.settledBalance(customer.id), 1);
  assert.equal(await owed(second), 1);
});

test('refused: a case for the team; the debt is paid from credit first, then in parts with new orders, each part to the driver', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const harmed = await account('provider');
  const other = await account('provider');

  // 3 shekels of credit from three delivered orders.
  for (let i = 0; i < 3; i += 1) {
    const { orderId } = await acceptedOrder(customer, other);
    await deliver(orderId, other);
  }
  assert.equal((await wallet(customer)).credit, 3);
  const otherOwedBefore = await owed(other);
  assert.equal(otherOwedBefore, 3);

  const { orderId: refusedId } = await acceptedOrder(customer, harmed, 25);
  const insuranceCase = await refused(refusedId, harmed);
  assert.ok(insuranceCase, 'the team gets a case');
  assert.equal(insuranceCase.status, 'open');
  assert.equal(insuranceCase.order.price, 25);
  assert.equal(insuranceCase.order.insuranceFee, 1);
  assert.equal((await wallet(customer)).pending, 1, 'still under review: the shekel waits');

  const decided = await insurance.decideCase({
    caseId: insuranceCase._id, decision: 'debt', providerAmount: 10, reason: 'رفض الاستلام بلا سبب', admin: { name: 'Team' },
  });
  assert.equal(decided.status, 'debt');
  assert.equal(decided.total, 10);
  assert.equal(decided.paid, 3, 'the credit paid first');
  assert.equal(await owed(harmed), -3, 'the harmed driver owes 3 less (below zero: later commissions fill it)');
  let mine = await wallet(customer);
  assert.equal(mine.debt, 7);
  assert.equal(mine.pending, 0, 'the refused order\'s shekel is dropped');
  assert.equal(mine.debts.length, 1);
  assert.equal(mine.debts[0].left, 7);
  assert.equal(mine.toPay, 7);
  assert.equal(mine.minPayment, 2);

  // No new order without agreeing to pay a part (at least 2).
  const body = { type: 'product', description: 'Milk', phone: '0599123456', location: 'Home' };
  const blocked = await customer.as(request(app).post('/api/orders')).send(body);
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.code, 'INSURANCE_DEBT_UNPAID');
  assert.equal(blocked.body.debt, 7);
  assert.equal(blocked.body.minPayment, 2);
  assert.equal(blocked.body.reasons[0].left, 7);
  assert.equal((await customer.as(request(app).post('/api/orders')).send({ ...body, insuranceDebtPayment: 1 })).status, 409);
  assert.equal((await customer.as(request(app).post('/api/orders')).send({ ...body, insuranceDebtPayment: 8 })).status, 409);
  const made = await customer.as(request(app).post('/api/orders')).send({ ...body, insuranceDebtPayment: 3 });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.debtCharge, 3);

  // A second order while the first still carries its part: 4 are left.
  const second = await customer.as(request(app).post('/api/orders')).send({ ...body, description: 'Eggs' });
  assert.equal(second.status, 409);
  assert.equal(second.body.debt, 4);

  // Another driver takes it, collects price + shekel + 3, confirms with the code.
  const otherOwed = await owed(other);
  await Order.updateOne({ _id: made.body._id }, { $set: { sentToDriversAt: new Date() } });
  await other.as(request(app).post('/api/offers')).send({ orderId: made.body._id, price: 15, estimatedTime: 10 }).expect(201);
  const offer = await Offer.findOne({ orderId: made.body._id }).lean();
  await customer.as(request(app).post(`/api/offers/${offer._id}/accept`)).send({ price: 15, insuranceFee: 1 }).expect(200);
  await deliver(made.body._id, other);
  assert.equal(await owed(other), otherOwed + 1 + 3, 'the new driver owes the platform the shekel and the part');
  // The part (3) and the new shekel of credit (1) go to the harmed driver.
  assert.equal(await owed(harmed), -3 - 3 - 1);
  mine = await wallet(customer);
  assert.equal(mine.debt, 3);
  assert.equal(mine.credit, 0);
  const paid = await InsuranceCase.findById(insuranceCase._id).lean();
  assert.equal(paid.paid, 7);
  assert.equal(paid.status, 'debt');
});

test('a part is split between those harmed by what each is owed, in agorot', async () => {
  const customer = await account('customer');
  const a = await account('provider');
  const b = await account('provider');
  const c = await account('provider');
  const now = new Date();
  const caseOf = (driver, amount, i) => InsuranceCase.create({
    customerId: customer.id, orderId: new mongoose.Types.ObjectId(), providerId: driver.id, reason: 'customer_refused',
    status: 'debt', beneficiaries: [{ role: 'provider', accountId: driver.id, amount, paid: 0 }], total: amount, paid: 0,
    decidedAt: new Date(now.getTime() + i), createdAt: now,
  });
  await caseOf(a, 1, 0);
  await caseOf(b, 1, 1);
  await caseOf(c, 1, 2);
  const paid = await insurance.payDebts(customer.id, 1);
  assert.equal(paid, 1);
  const shares = await Promise.all([a, b, c].map(owed));
  assert.deepEqual(shares, [-0.34, -0.33, -0.33]);

  // Never more than is owed.
  assert.equal(await insurance.payDebts(customer.id, 50), 2);
  assert.deepEqual(await Promise.all([a, b, c].map(owed)), [-1, -1, -1]);
  assert.equal(await InsuranceCase.countDocuments({ status: 'paid' }), 3);
});

test('dropped by the team: nothing is owed and the shekel is dropped', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await acceptedOrder(customer, driver);
  const insuranceCase = await refused(orderId, driver);
  const decided = await insurance.decideCase({ caseId: insuranceCase._id, decision: 'waive', admin: { name: 'Team' } });
  assert.equal(decided.status, 'waived');
  const mine = await wallet(customer);
  assert.equal(mine.balance, 0);
  assert.equal(mine.pending, 0);
  await assert.rejects(
    insurance.decideCase({ caseId: insuranceCase._id, decision: 'waive' }),
    (error) => error.code === 'CASE_DECIDED',
  );
});

test('a debt needs an amount and a reason', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await acceptedOrder(customer, driver);
  const insuranceCase = await refused(orderId, driver);
  await assert.rejects(insurance.decideCase({ caseId: insuranceCase._id, decision: 'debt', reason: 'x' }), (e) => e.code === 'INVALID_AMOUNT');
  await assert.rejects(insurance.decideCase({ caseId: insuranceCase._id, decision: 'debt', providerAmount: 5 }), (e) => e.code === 'REASON_REQUIRED');
  assert.equal((await InsuranceCase.findById(insuranceCase._id).lean()).status, 'open');
});

test('another reason than the customer\'s (the car broke) opens no case', async () => {
  await switchOn(1);
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId } = await acceptedOrder(customer, driver);
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });
  await driver.as(request(app).post(`/api/orders/${orderId}/cannot-deliver`)).send({ reason: 'other' }).expect(200);
  assert.equal(await InsuranceCase.countDocuments(), 0);
});

test('the team credits a customer from a driver who let them down; it pays their debt first', async () => {
  const customer = await account('customer');
  const harmed = await account('provider');
  const careless = await account('provider');
  await InsuranceCase.create({
    customerId: customer.id, orderId: new mongoose.Types.ObjectId(), providerId: harmed.id, reason: 'customer_refused',
    status: 'debt', beneficiaries: [{ role: 'provider', accountId: harmed.id, amount: 2, paid: 0 }], total: 2, paid: 0,
    decidedAt: new Date(), createdAt: new Date(),
  });
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'debt', amount: -2, note: 'x' });
  const view = await insurance.creditCustomer({
    customerId: customer.id, fromAccountId: careless.id, amount: 5, reason: 'ألغى بعد ساعة', admin: { name: 'Team' },
  });
  assert.equal(await owed(careless), 5, 'the careless driver owes it to the platform');
  assert.equal(await owed(harmed), -2, 'the debt was paid to the harmed driver');
  assert.equal(view.balance, 3);
  assert.equal(view.credit, 3);

  const { refunded } = await insurance.refundCustomer({ customerId: customer.id, admin: { name: 'Team' } });
  assert.equal(refunded, 3);
  assert.equal((await wallet(customer)).balance, 0);
});

test('a store\'s compensation is taken off its billing', async () => {
  const customer = await account('customer');
  const owner = await account('store');
  const store = await Store.create({
    userId: owner.id, name: 'Shop', sectionId: new mongoose.Types.ObjectId(), phone: '0599123456',
    area: AREA, governorate: GOVERNORATE, location: { lat: 31.9, lng: 35.2 },
  });
  await InsuranceCase.create({
    customerId: customer.id, orderId: new mongoose.Types.ObjectId(), storeId: store._id, storeUserId: owner.id,
    reason: 'customer_refused', status: 'debt',
    beneficiaries: [{ role: 'store', accountId: owner.id, storeId: store._id, amount: 4, paid: 0 }], total: 4, paid: 0,
    decidedAt: new Date(), createdAt: new Date(),
  });
  await insurance.payDebts(customer.id, 4);
  const lines = await StoreBillingEntry.find({ storeId: store._id }).lean();
  assert.equal(lines.length, 1);
  assert.equal(lines[0].kind, 'adjustment');
  assert.equal(lines[0].amount, -4);
  const view = await insurance.accountInsurance(owner.id);
  assert.equal(view.summary.compensation, 4);
  assert.equal(view.cases.length, 1);
});

test('a store order: a shekel on the goods (the store owes it) and one on the delivery; both become credit', async () => {
  await switchOn(1);
  const StoreOrder = require('../src/models/StoreOrder');
  const storeOrders = require('../src/services/storeOrders');
  const { voidStoreCommission } = require('../src/services/storeBilling');
  const customer = await account('customer');
  const owner = await account('store');
  const driver = await account('provider');
  const store = await Store.create({
    userId: owner.id, name: 'Shop', sectionId: new mongoose.Types.ObjectId(), phone: '0599123456',
    area: AREA, governorate: GOVERNORATE, location: { lat: 31.9, lng: 35.2 }, open: true,
  });
  const placed = await StoreOrder.create({
    storeId: store._id, storeUserId: owner.id, customerId: customer.id, description: 'Two pizzas',
    phone: '0599123456', location: 'Home',
  });
  const priced = await storeOrders.priceStoreOrder({ io: null, storeUserId: owner.id, storeOrderId: placed._id, goodsPrice: 50 });
  assert.equal(priced.insuranceFee, 1);
  const agreed = await storeOrders.agreeToStoreOrder({ io: null, customerId: customer.id, storeOrderId: placed._id, seenPrice: 50 });
  assert.ok(agreed);
  const line = await StoreBillingEntry.findOne({ storeOrderId: placed._id, kind: 'insurance' }).lean();
  assert.equal(line.amount, 1, 'the store owes the platform the shekel on its goods');
  assert.equal((await wallet(customer)).pending, 1);

  const ready = await storeOrders.markStoreOrderReady({ io: null, storeUserId: owner.id, storeOrderId: placed._id });
  assert.ok(ready);
  const delivery = await Order.findById((await StoreOrder.findById(placed._id).lean()).orderId).lean();
  assert.equal(delivery.goodsPrice, 50);
  assert.equal(delivery.storeInsuranceFee, 1);
  assert.match(delivery.description, /وتأمين 1 ₪/);

  // A driver's price on it: 15 + 1; the customer pays 50 + 1 + 15 + 1.
  await driver.as(request(app).post('/api/offers')).send({ orderId: delivery._id.toString(), price: 15, estimatedTime: 10 }).expect(201);
  const offer = await Offer.findOne({ orderId: delivery._id }).lean();
  await customer.as(request(app).post(`/api/offers/${offer._id}/accept`)).send({ price: 15, insuranceFee: 1 }).expect(200);
  await deliver(delivery._id, driver);
  const mine = await wallet(customer);
  assert.equal(mine.credit, 2, 'both shekels are credit');
  assert.equal(mine.pending, 0);
  assert.equal(await owed(driver), 1, 'the driver owes only the delivery\'s shekel; he paid the store the other');

  // Not sold after all (an order ended by the team): the store's shekel goes with its commission.
  await voidStoreCommission(placed._id, 'test');
  assert.ok((await StoreBillingEntry.findOne({ storeOrderId: placed._id, kind: 'insurance' }).lean()).voidedAt);
});

// A payment or a reset of a driver's commission (routes/adminCommissions.js)
// must not wipe the insurance: what he owes is paid with the payment, a
// reset waives the commission only, and what customers' debts paid back to
// him stays his until later commissions use it.
const CommissionPayment = require('../src/models/CommissionPayment');
const { splitCommission } = require('../src/services/commissionLedger');

async function withCommission(driver, commission) {
  const customer = await account('customer');
  const now = new Date();
  await Order.create({
    customerId: customer.id, providerId: driver.id, type: 'product', description: 'Bread', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'completed', price: 20,
    platformCommission: commission, providerEarning: 20 - commission, acceptedAt: now, completedAt: now, commissionBookedAt: now,
  });
}
const dueOf = async (driver) => {
  const user = await User.findById(driver.id).lean();
  const orders = await Order.find({ providerId: driver.id }).lean();
  return splitCommission(orders, user).unpaid;
};

test('a payment keeps what customers\' debts paid back to the driver beyond his dues', async () => {
  const driver = await account('provider');
  await withCommission(driver, 2);
  await User.updateOne({ _id: driver.id }, { $set: { insuranceDue: -5 } });
  assert.equal(await dueOf(driver), 0, 'he owes nothing: the 2 come off his 5');
  const res = await request(app).put(`/admin/commissions/pay/${driver.id}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(await owed(driver), -3, 'the 3 left stay his');
  assert.equal(await CommissionPayment.countDocuments({ driverId: driver.id }), 0);
  // His next commission comes off them.
  await withCommission(driver, 1);
  assert.equal(await dueOf(driver), 0);
});

test('a payment settles the insurance he owes with the commission', async () => {
  const driver = await account('provider');
  await withCommission(driver, 3);
  await User.updateOne({ _id: driver.id }, { $set: { insuranceDue: 2 } });
  assert.equal(await dueOf(driver), 5);
  const res = await request(app).put(`/admin/commissions/pay/${driver.id}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(await owed(driver), 0);
  assert.equal((await CommissionPayment.findOne({ driverId: driver.id }).lean()).amount, 5);
});

test('a reset waives the commission only: the insurance he collected stays owed, or his', async () => {
  const driver = await account('provider');
  await withCommission(driver, 3);
  await User.updateOne({ _id: driver.id }, { $set: { insuranceDue: 2 } });
  const res = await request(app).put(`/admin/commissions/reset/${driver.id}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(await owed(driver), 2);
  assert.equal(await dueOf(driver), 2, 'the insurance is still owed');

  const other = await account('provider');
  await withCommission(other, 3);
  await User.updateOne({ _id: other.id }, { $set: { insuranceDue: -5 } });
  await request(app).put(`/admin/commissions/reset/${other.id}`).expect(200);
  assert.equal(await owed(other), -5, 'his credit is not lost');
});

// The store would not take the goods back and the driver keeps them: it
// was a sale for the store, so ending the order (a cancel by the team, or
// the delivery closing) keeps the store's commission and insurance. Only
// the store confirming it got them back voids them.
test('a store order whose goods stayed with the driver keeps the store\'s commission and insurance', async () => {
  const { voidStoreCommission } = require('../src/services/storeBilling');
  const owner = await account('store');
  const customer = await account('customer');
  const store = await Store.create({
    userId: owner.id, name: 'Shop', sectionId: new mongoose.Types.ObjectId(), phone: '0599123456',
    area: AREA, governorate: GOVERNORATE, location: { lat: 31.9, lng: 35.2 }, open: true,
  });
  const lines = async (storeOrderId) => {
    await StoreBillingEntry.create([
      { storeId: store._id, storeOrderId, kind: 'commission', amount: 5, at: new Date() },
      { storeId: store._id, storeOrderId, kind: 'insurance', amount: 1, at: new Date() },
    ]);
  };
  const voided = async (storeOrderId) => (await StoreBillingEntry.find({ storeOrderId }).lean())
    .map((line) => `${line.kind}:${line.voidedAt ? 'void' : 'due'}`).sort();

  const kept = new mongoose.Types.ObjectId();
  await lines(kept);
  await InsuranceCase.create({
    customerId: customer.id, orderId: new mongoose.Types.ObjectId(), storeOrderId: kept,
    reason: 'customer_refused', status: 'open', goodsKeptByDriver: true, goodsKeptAt: new Date(),
  });
  await voidStoreCommission(kept, 'delivery_cancelled');
  await voidStoreCommission(kept, 'delivery_closed');
  assert.deepEqual(await voided(kept), ['commission:due', 'insurance:due']);
  // The store took them back after all.
  await voidStoreCommission(kept, 'goods_returned');
  assert.deepEqual(await voided(kept), ['commission:void', 'insurance:void']);

  // Without the driver's report, a cancel voids them as before.
  const plain = new mongoose.Types.ObjectId();
  await lines(plain);
  await voidStoreCommission(plain, 'delivery_cancelled');
  assert.deepEqual(await voided(plain), ['commission:void', 'insurance:void']);
});

// The «التأمين» section (the owner, 2026-12-18).
test('strike off the rest of a debt: the customer owes nothing more; the platform pays the harmed driver, or not', async () => {
  const customer = await account('customer');
  const harmed = await account('provider');
  const [paidCase, unpaidCase] = await InsuranceCase.create([
    {
      customerId: customer.id, orderId: new mongoose.Types.ObjectId(), providerId: harmed.id, reason: 'customer_refused',
      status: 'debt', beneficiaries: [{ role: 'provider', accountId: harmed.id, amount: 10, paid: 4 }], total: 10, paid: 4,
      decidedAt: new Date(), createdAt: new Date(),
    },
    {
      customerId: customer.id, orderId: new mongoose.Types.ObjectId(), providerId: harmed.id, reason: 'customer_unreachable',
      status: 'debt', beneficiaries: [{ role: 'provider', accountId: harmed.id, amount: 3, paid: 0 }], total: 3, paid: 0,
      decidedAt: new Date(), createdAt: new Date(),
    },
  ]);
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'debt', amount: -9, note: 'x' });
  const before = await owed(harmed);

  await assert.rejects(insurance.forgiveDebt({ caseId: paidCase._id }), (e) => e.code === 'REASON_REQUIRED');
  const first = await insurance.forgiveDebt({ caseId: paidCase._id, payHarmed: true, reason: 'طلع العنوان غلط', admin: { name: 'Team' } });
  assert.equal(first.forgiven, 6);
  assert.equal(first.platformPaid, 6);
  assert.equal(first.case.status, 'forgiven');
  assert.equal(await owed(harmed), before - 6, 'the platform paid the driver the rest, off what he owes');
  assert.equal((await wallet(customer)).debt, 3, 'the other debt stays');

  const second = await insurance.forgiveDebt({ caseId: unpaidCase._id, payHarmed: false, reason: 'مسامحة', admin: { name: 'Team' } });
  assert.equal(second.platformPaid, 0);
  assert.equal(await owed(harmed), before - 6, 'without the platform, the driver gets nothing more');
  assert.equal((await wallet(customer)).debt, 0);
  await assert.rejects(insurance.forgiveDebt({ caseId: unpaidCase._id, reason: 'x' }), (e) => e.code === 'NO_DEBT_LEFT');

  const lines = await InsuranceEntry.find({ accountId: harmed.id, kind: 'compensation' }).lean();
  assert.equal(lines.length, 1);
  assert.equal(lines[0].byPlatform, true);
});

test('the platform pays a driver or a store by hand; the section lists every wallet with the totals', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const owner = await account('store');
  const store = await Store.create({
    userId: owner.id, name: 'Corner Shop', sectionId: new mongoose.Types.ObjectId(), phone: '0599123456',
    area: AREA, governorate: GOVERNORATE, location: { lat: 31.9, lng: 35.2 },
  });
  const before = await owed(driver);
  await assert.rejects(insurance.compensateAccount({ accountId: customer.id, amount: 3, reason: 'x' }), (e) => e.code === 'ACCOUNT_NOT_FOUND');
  await assert.rejects(insurance.compensateAccount({ accountId: driver.id, amount: 3 }), (e) => e.code === 'REASON_REQUIRED');
  const view = await insurance.compensateAccount({ accountId: driver.id, amount: 7, reason: 'تعطّل الطلب من عنا', admin: { name: 'Team' } });
  assert.equal(view.summary.compensation, 7);
  assert.equal(await owed(driver), before - 7);
  await insurance.compensateAccount({ accountId: owner.id, amount: 2.5, reason: 'خطأ بالتطبيق', admin: { name: 'Team' } });
  const billing = await StoreBillingEntry.find({ storeId: store._id }).lean();
  assert.deepEqual(billing.map((b) => [b.kind, b.amount]), [['adjustment', -2.5]]);
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'debt', amount: -4, note: 'x' });

  const { accounts, totals } = await insurance.walletsOverview();
  const row = (id) => accounts.find((a) => a.id === String(id));
  assert.equal(row(driver.id).compensation, 7);
  assert.equal(row(owner.id).name, 'Corner Shop');
  assert.equal(row(owner.id).storeId, String(store._id));
  assert.equal(row(customer.id).debt, 4);
  assert.ok(totals.platformPaid >= 9.5);
  assert.ok(totals.debt >= 4);
});
