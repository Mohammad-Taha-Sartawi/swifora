// A driver who cannot deliver an order says so, with a reason. Before the
// delivery starts the order goes back to the customer for new offers;
// after it, the team gets a report. Kept honest without anyone watching:
// the customer is asked whether the order arrived ("it did" completes it on
// that driver and reports him), the option is limited to 3 times in 7 days,
// and reaching the limit reports the driver to the team.
// Real HTTP, real lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-cannot-deliver';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-cannot-deliver';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-cannot-deliver';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Report = require('../src/models/Report');
const RejectedOrder = require('../src/models/RejectedOrder');
const DeliveryReturn = require('../src/models/DeliveryReturn');
const Notification = require('../src/models/Notification');
const AccountActivity = require('../src/models/AccountActivity');
const lifecycle = require('../src/services/orderLifecycle');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const COMMISSION = { mode: 'fixed', value: 2 };
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.102.${ip}`; };
const emitted = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_cannot_deliver'));
  await Promise.all([
    User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Report.createIndexes(),
    RejectedOrder.createIndexes(), DeliveryReturn.createIndexes(), Notification.createIndexes(),
  ]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
});

afterEach(async () => {
  emitted.length = 0;
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), Report.deleteMany({}),
    RejectedOrder.deleteMany({}), DeliveryReturn.deleteMany({}), Notification.deleteMany({}),
    AccountActivity.deleteMany({}),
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
    publicId: String(62000 + n),
    phoneNumbers: [{ number: `05994000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, publicId: user.publicId, as };
}

async function acceptedOrder(customer, driver, { description = 'Bread' } = {}) {
  const order = await Order.create({
    customerId: customer.id,
    type: 'product',
    description,
    phone: '0590000011',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
  });
  const { offer } = await lifecycle.submitOffer({ orderId: order._id, providerId: driver.id, price: 20, estimatedTime: 15 });
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: COMMISSION });
  return order._id;
}

const cannotDeliver = (driver, orderId, reason = 'customer_unreachable') => driver.as(
  request(app).post(`/api/orders/${orderId}/cannot-deliver`),
).send({ reason });
const answer = (customer, orderId, received) => customer.as(
  request(app).put(`/api/orders/${orderId}/delivery-return`),
).send(received === undefined ? {} : { received });
const status = async (driver) => (await driver.as(request(app).get('/api/provider/cannot-deliver-status')).expect(200)).body;
const myOrder = async (customer, orderId) => (await customer.as(request(app).get('/api/orders')).expect(200))
  .body.find((o) => String(o._id) === String(orderId));

test('before the start: the order goes back to the customer, the driver is freed and does not see it again', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const other = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  assert.ok((await User.findById(driver.id).lean()).blockedUntil > new Date(), 'the accepted order holds the driver');

  const res = await cannotDeliver(driver, orderId, 'vehicle_breakdown').expect(200);
  assert.equal(res.body.stage, 'before_start');
  assert.equal(res.body.cannotDeliverAllowed, true);
  assert.ok(res.body.message);

  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'pending');
  assert.equal(order.providerId, null);
  assert.equal(order.price, 0);
  assert.equal(order.platformCommission, 0);
  assert.ok(order.sentToDriversAt, 'the 30-minute wait starts again');
  assert.equal(await Offer.countDocuments({ orderId }), 0);

  const driverUser = await User.findById(driver.id).lean();
  assert.ok(!driverUser.blockedUntil || driverUser.blockedUntil <= new Date(), 'the driver is free for other orders');
  const pending = async (d) => (await d.as(request(app).get('/api/provider/pending-orders')).expect(200)).body.map((o) => String(o._id));
  assert.ok(!(await pending(driver)).includes(String(orderId)), 'not offered to the same driver again');
  assert.ok((await pending(other)).includes(String(orderId)), 'open to the other drivers');

  // The customer is told and asked.
  const note = await Notification.findOne({ userId: customer.id, type: 'delivery_returned' }).lean();
  assert.ok(note, 'the customer gets a notification');
  assert.ok(emitted.some((e) => e.room === `user:${customer.id}` && e.event === 'order_status_changed' && e.data.status === 'pending'));
  const listed = await myOrder(customer, orderId);
  assert.equal(listed.deliveryReturnQuestion.reason, 'vehicle_breakdown');

  // Recorded for the dashboard and the statements; no report needed yet.
  const record = await DeliveryReturn.findOne({ orderId }).lean();
  assert.equal(record.stage, 'before_start');
  assert.equal(record.price, 20);
  assert.equal(record.platformCommission, 2);
  assert.equal(await AccountActivity.countDocuments({ type: 'delivery_returned', orderId }), 1);
  assert.equal(await Report.countDocuments({}), 0);
  assert.deepEqual(await status(driver), { allowed: true, used: 1, limit: 3, days: 7 });
});

test('after the start: the order stays in delivery and the team gets a report from the driver', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });

  const res = await cannotDeliver(driver, orderId, 'item_unavailable').expect(200);
  assert.equal(res.body.stage, 'after_start');

  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'fulfilling');
  assert.equal(String(order.providerId), String(driver.id));
  assert.equal(order.price, 20);

  const report = await Report.findOne({ reportType: 'user' }).lean();
  assert.ok(report, 'a report reaches the team');
  assert.equal(String(report.reporterId), String(driver.id));
  assert.equal(report.reportedPublicId, customer.publicId);
  assert.equal(report.category, 'مشكلة في التوصيل');
  assert.ok(report.content.includes(String(orderId)));

  // The customer is not asked, but is told the team is following it.
  const mine = await myOrder(customer, orderId);
  assert.equal(mine.deliveryReturnQuestion, null);
  assert.equal(mine.deliveryIssue.reason, 'item_unavailable');
  const told = await Notification.findOne({ userId: customer.id, type: 'delivery_issue' }).lean();
  assert.ok(told, 'the customer is told');
  assert.match(told.body, /الغرض غير متوفر/);
  assert.match(told.body, /فريق سويفورا يتابع/);
  assert.equal(await AccountActivity.countDocuments({ type: 'delivery_issue_reported', orderId }), 1);
  assert.equal((await status(driver)).used, 1, 'counts toward the weekly limit');
});

test('three times in 7 days: the team is told, and a fourth is refused', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  for (let i = 0; i < 2; i += 1) {
    await cannotDeliver(driver, await acceptedOrder(customer, driver, { description: `Order ${i}` })).expect(200);
  }
  assert.equal(await Report.countDocuments({ reportType: 'driver' }), 0);

  const third = await cannotDeliver(driver, await acceptedOrder(customer, driver, { description: 'Order 2' })).expect(200);
  assert.equal(third.body.cannotDeliverAllowed, false);
  const report = await Report.findOne({ reportType: 'driver' }).lean();
  assert.ok(report, 'reaching the limit reports the driver');
  assert.equal(report.reporterId, null);
  assert.equal(report.reportedPublicId, driver.publicId);
  assert.equal(report.category, 'تكرار عدم التوصيل');
  assert.deepEqual(await status(driver), { allowed: false, used: 3, limit: 3, days: 7 });

  const fourthOrder = await acceptedOrder(customer, driver, { description: 'Order 3' });
  const fourth = await cannotDeliver(driver, fourthOrder).expect(409);
  assert.equal(fourth.body.code, 'RETURN_LIMIT_REACHED');
  assert.equal((await Order.findById(fourthOrder).lean()).status, 'accepted', 'the order stays with the driver');
  assert.equal(await DeliveryReturn.countDocuments({}), 3);

  // Returns older than 7 days no longer count.
  await DeliveryReturn.updateMany({}, { $set: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } });
  assert.equal((await status(driver)).allowed, true);
  await cannotDeliver(driver, fourthOrder).expect(200);
});

test('the customer says it arrived: completed on that driver with its commission, and the driver is reported', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await cannotDeliver(driver, orderId).expect(200);
  // Another driver offered meanwhile: the offer is turned down.
  const other = await account('provider');
  await lifecycle.submitOffer({ orderId, providerId: other.id, price: 25, estimatedTime: 10 });

  const res = await answer(customer, orderId, true).expect(200);
  assert.equal(res.body.completed, true);

  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'completed');
  assert.equal(String(order.providerId), String(driver.id));
  assert.equal(order.price, 20);
  assert.equal(order.platformCommission, 2);
  assert.ok(order.deliveryConfirmedAt);
  assert.equal((await Offer.findOne({ orderId, providerId: other.id }).lean()).status, 'rejected');

  const report = await Report.findOne({ reportType: 'driver', reportedPublicId: driver.publicId }).lean();
  assert.ok(report, 'the driver is reported');
  assert.equal(report.category, 'أبلغ أنه لا يستطيع التوصيل والزبون استلم الطلب');
  assert.ok(await Notification.findOne({ userId: driver.id, type: 'delivery_confirmed', orderId }).lean());
  assert.equal(await AccountActivity.countDocuments({ type: 'delivery_confirmed', orderId }), 1);
  assert.equal((await DeliveryReturn.findOne({ orderId }).lean()).customerAnswer, 'received');

  // Answered once only.
  assert.equal((await myOrder(customer, orderId)).deliveryReturnQuestion, null);
  assert.equal((await answer(customer, orderId, true).expect(409)).body.code, 'QUESTION_NOT_OPEN');
});

// Review finding 9 (2026-12-04): the order's commission was taken off when
// it was returned. A payment the driver makes before the customer says it
// arrived must not count that commission as paid.
test('it arrived after the driver paid: the commission is due again, from the answer', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await cannotDeliver(driver, orderId).expect(200);
  let stats = (await driver.as(request(app).get('/api/provider/stats')).expect(200)).body;
  assert.equal(stats.totalCommissionDue, 0, 'returned: nothing due');

  // The driver pays everything due meanwhile (a payment code, a staff "paid").
  await User.updateOne({ _id: driver.id }, { $set: { commissionPaidAt: new Date() } });
  await new Promise((resolve) => setTimeout(resolve, 5));

  const before = Date.now();
  await answer(customer, orderId, true).expect(200);
  stats = (await driver.as(request(app).get('/api/provider/stats')).expect(200)).body;
  assert.equal(stats.totalCommissionDue, 2, 'its commission is due, not counted as paid');
  assert.equal(stats.dailyCommission, 2, "and in today's figures");

  const order = await Order.findById(orderId).lean();
  assert.ok(order.commissionBookedAt >= new Date(before), 'booked at the answer');
  assert.ok(order.acceptedAt < order.commissionBookedAt, 'the acceptance time is kept');
});

test('the customer says it did not arrive: the order stays open, nobody is reported', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await cannotDeliver(driver, orderId).expect(200);

  assert.equal((await answer(customer, orderId).expect(400)).body.code, 'ANSWER_REQUIRED');
  const stranger = await account('customer');
  assert.equal((await answer(stranger, orderId, false).expect(409)).body.code, 'QUESTION_NOT_OPEN');

  const res = await answer(customer, orderId, false).expect(200);
  assert.equal(res.body.completed, false);
  assert.equal((await Order.findById(orderId).lean()).status, 'pending');
  assert.equal(await Report.countDocuments({}), 0);
  assert.equal((await DeliveryReturn.findOne({ orderId }).lean()).customerAnswer, 'not_received');
  assert.equal((await myOrder(customer, orderId)).deliveryReturnQuestion, null);
});

test('only the order\'s driver, only while it is his, and only a listed reason', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const stranger = await account('provider');
  const orderId = await acceptedOrder(customer, driver);

  assert.equal((await cannotDeliver(driver, orderId, 'tired').expect(400)).body.code, 'RETURN_REASON_INVALID');
  assert.equal((await cannotDeliver(stranger, orderId).expect(409)).body.code, 'ORDER_NOT_AVAILABLE');
  await customer.as(request(app).post(`/api/orders/${orderId}/cannot-deliver`)).send({ reason: 'other' }).expect(403);
  assert.equal(await DeliveryReturn.countDocuments({}), 0, 'refused attempts do not count');

  await cannotDeliver(driver, orderId).expect(200);
  assert.equal((await cannotDeliver(driver, orderId).expect(409)).body.code, 'ORDER_NOT_AVAILABLE');
  assert.equal(await DeliveryReturn.countDocuments({}), 1);
});

test('after the start, unreachable: the customer is asked to answer the phone; another driver later carries no note', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });
  await cannotDeliver(driver, orderId, 'customer_unreachable').expect(200);

  const told = await Notification.findOne({ userId: customer.id, type: 'delivery_issue' }).lean();
  assert.match(told.body, /ردّ على هاتفك/);
  assert.equal((await myOrder(customer, orderId)).deliveryIssue.reason, 'customer_unreachable');

  // Once the order is no longer in delivery with that driver, no note.
  await Order.updateOne({ _id: orderId }, { $set: { status: 'completed' } });
  assert.equal((await myOrder(customer, orderId)).deliveryIssue, null);
});

// «سبب آخر» (the owner, 2026-12-18): the driver writes the reason; the
// team reads it in the report and the order's details, the customer is
// told «سبب آخر» only.
test('«سبب آخر» carries the driver\'s words to the team, not to the customer', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });

  const tooLong = await driver.as(request(app).post(`/api/orders/${orderId}/cannot-deliver`))
    .send({ reason: 'other', reasonNote: 'x'.repeat(201), returnFlow: 2 });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.body.code, 'RETURN_REASON_NOTE_TOO_LONG');

  await driver.as(request(app).post(`/api/orders/${orderId}/cannot-deliver`))
    .send({ reason: 'other', reasonNote: '  الشارع مسكّر بسبب حادث  ', returnFlow: 2 }).expect(200);
  const saved = await DeliveryReturn.findOne({ orderId }).lean();
  assert.equal(saved.reasonNote, 'الشارع مسكّر بسبب حادث');
  const report = await Report.findOne({ reportType: 'user' }).lean();
  assert.match(report.content, /السبب: سبب آخر: «الشارع مسكّر بسبب حادث»/);
  const told = await Notification.findOne({ userId: customer.id, type: 'delivery_issue' }).lean();
  assert.match(told.body, /سبب آخر/);
  assert.equal(told.body.includes('الشارع مسكّر'), false);
});

// 2026-12-18 audit (the owner's choice «أ»): the customer's word closes the
// order but moves no insurance money: the driver is charged nothing for the
// insurance or a debt he never took, and the customer's debt stays.
test('it arrived, on the customer\'s word: no insurance or debt is charged to the driver', async () => {
  const InsuranceEntry = require('../src/models/InsuranceEntry');
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await Order.updateOne({ _id: orderId }, { $set: { insuranceFee: 1, debtCharge: 20 } });
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'debt', amount: -20, note: 'x' });
  await cannotDeliver(driver, orderId).expect(200);
  await Order.updateOne({ _id: orderId }, { $set: { insuranceFee: 1, debtCharge: 20 } });

  const res = await answer(customer, orderId, true).expect(200);
  assert.equal(res.body.completed, true);
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'completed');
  assert.ok(order.insuranceSettledAt, 'never settled later either');
  assert.equal((await User.findById(driver.id).lean()).insuranceDue || 0, 0);
  assert.equal(await InsuranceEntry.countDocuments({ accountId: driver.id, kind: 'collected' }), 0);
  assert.equal(await InsuranceEntry.countDocuments({ accountId: customer.id, kind: 'debt_payment' }), 0);
});
