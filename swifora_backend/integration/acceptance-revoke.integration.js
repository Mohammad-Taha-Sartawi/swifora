// The customer takes back an accepted offer before the driver starts the
// delivery: the order is open again, the platform commission and the
// driver's earning for it are gone, the driver is free and told at once,
// and every driver (the same one included) may offer again. Once the
// delivery has started it can no longer be taken back.
// Real HTTP, real lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-11-revoke';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-11-revoke';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-11-revoke';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const lifecycle = require('../src/services/orderLifecycle');
const { splitCommission } = require('../src/services/commissionLedger');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const COMMISSION = { mode: 'fixed', value: 2 };
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };
const emitted = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_acceptance_revoke'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Notification.createIndexes()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
});

afterEach(async () => {
  emitted.length = 0;
  await Promise.all([User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), Notification.deleteMany({})]);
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
    publicId: String(60000 + n),
    phoneNumbers: [{ number: `05992000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

async function acceptedOrder(customer, driver, rival) {
  const order = await Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'Bread',
    phone: '0590000011',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
  });
  const { offer } = await lifecycle.submitOffer({ orderId: order._id, providerId: driver.id, price: 20, estimatedTime: 15 });
  if (rival) await lifecycle.submitOffer({ orderId: order._id, providerId: rival.id, price: 25, estimatedTime: 15 });
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: COMMISSION });
  return order._id;
}

const driverOrders = (driverId) => Order.find({
  providerId: driverId,
  status: { $in: ['accepted', 'fulfilling', 'completed'] },
}).lean();
const ids = (res) => res.body.map((o) => String(o._id));

test('taking back an acceptance reopens the order and drops the commission and earning', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const rival = await account('provider');
  const orderId = await acceptedOrder(customer, driver, rival);

  const accepted = await Order.findById(orderId).lean();
  assert.equal(accepted.status, 'accepted');
  assert.equal(accepted.platformCommission, 2);
  const driverUser = await User.findById(driver.id).lean();
  assert.ok(driverUser.blockedUntil > new Date(), 'the accepted order holds the driver');
  assert.equal(splitCommission(await driverOrders(driver.id), driverUser).unpaid, 2);

  const res = await customer.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(200);
  assert.equal(res.body.success, true);

  const reopened = await Order.findById(orderId).lean();
  assert.equal(reopened.status, 'pending');
  assert.equal(reopened.providerId, null);
  assert.equal(reopened.platformCommission, 0);
  assert.equal(reopened.providerEarning, 0);
  assert.equal(reopened.price, 0);

  // The driver's report and dues no longer count it, and they are free.
  const freed = await User.findById(driver.id).lean();
  assert.equal(freed.blockedUntil, null);
  assert.deepEqual(await driverOrders(driver.id), []);
  assert.equal(splitCommission([], freed).unpaid, 0);

  // The driver is told: live event and a notification.
  const toDriver = emitted.filter((e) => e.room === `user:${driver.id}`).map((e) => e.event);
  assert.ok(toDriver.includes('acceptance_revoked'));
  assert.ok(toDriver.includes('order_status_changed'));
  const note = await Notification.findOne({ userId: driver.id, type: 'acceptance_revoked' }).lean();
  assert.ok(note, 'the driver gets a notification');
  assert.match(note.body, /20\.00 ₪/);

  // Both drivers see the order again and may send new offers.
  assert.deepEqual(ids(await driver.as(request(app).get('/api/provider/pending-orders')).expect(200)), [String(orderId)]);
  assert.deepEqual(ids(await rival.as(request(app).get('/api/provider/pending-orders')).expect(200)), [String(orderId)]);
  await lifecycle.submitOffer({ orderId, providerId: driver.id, price: 18, estimatedTime: 10 });
  await lifecycle.submitOffer({ orderId, providerId: rival.id, price: 22, estimatedTime: 10 });
  const offers = await Offer.find({ orderId, status: 'pending' }).lean();
  assert.deepEqual(offers.map((o) => o.price).sort(), [18, 22]);
  assert.equal((await Order.findById(orderId).lean()).status, 'offered');
});

// Security review 2026-12-04: accepting closes the driver's offers on
// other orders. Taken back (or cancelled) at once, they stayed closed and
// the driver could not offer on those orders again: a customer could shut
// a driver out of every order they had offered on.
async function openOrder(customer) {
  return Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'Milk',
    phone: '0590000012',
    location: 'Second street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
  });
}

for (const [how, undo] of [
  ['taken back', (customer, orderId) => customer.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`))],
  ['cancelled', (customer, orderId) => customer.as(request(app).post(`/api/offers/${orderId}/cancel`)).send({ reason: 'changed_mind' })],
]) {
  test(`an acceptance ${how} at once leaves the driver free to offer on their other orders`, async () => {
    const customer = await account('customer');
    const other = await account('customer');
    const driver = await account('provider');
    const elsewhere = await openOrder(other);
    await lifecycle.submitOffer({ orderId: elsewhere._id, providerId: driver.id, price: 30, estimatedTime: 20 });

    const orderId = await acceptedOrder(customer, driver);
    // Accepting closed the driver's offer on the other order.
    assert.equal((await Offer.findOne({ orderId: elsewhere._id, providerId: driver.id }).lean()).status, 'rejected');
    assert.deepEqual(ids(await driver.as(request(app).get('/api/provider/pending-orders')).expect(200)), []);

    assert.equal((await undo(customer, orderId)).status, 200);

    // With no live offer left the other order rested for a few minutes
    // (as any unanswered order does); once that is over it shows again
    // and takes a new offer from the driver.
    await Order.updateOne({ _id: elsewhere._id }, { $set: { offerSuspendedUntil: null } });
    assert.ok(ids(await driver.as(request(app).get('/api/provider/pending-orders')).expect(200)).includes(String(elsewhere._id)));
    await lifecycle.submitOffer({ orderId: elsewhere._id, providerId: driver.id, price: 28, estimatedTime: 15 });
    const offer = await Offer.findOne({ orderId: elsewhere._id, providerId: driver.id }).lean();
    assert.equal(offer.status, 'pending');
    assert.equal(offer.price, 28);
  });
}

test('a customer cannot take acceptances back again and again', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer);
  for (let round = 1; round <= 7; round += 1) {
    await Offer.deleteMany({ orderId: order._id });
    const { offer } = await lifecycle.submitOffer({ orderId: order._id, providerId: driver.id, price: 20, estimatedTime: 15 });
    await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: COMMISSION });
    const res = await customer.as(request(app).post(`/api/offers/${order._id}/revoke-acceptance`));
    if (round <= 6) assert.equal(res.status, 200, `round ${round}: ${res.text}`);
    else {
      assert.equal(res.status, 429);
      assert.equal(res.body.code, 'RATE_LIMITED');
    }
  }
});

test('once the driver started the delivery it cannot be taken back', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });

  const res = await customer.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(409);
  assert.equal(res.body.code, 'DELIVERY_STARTED');
  assert.match(res.body.message, /بدأ السائق التوصيل/);
  const order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'fulfilling');
  assert.equal(String(order.providerId), String(driver.id));
  assert.equal(order.platformCommission, 2);
  assert.equal(emitted.filter((e) => e.event === 'acceptance_revoked').length, 0);
});

test('only the order\'s customer, and only an accepted order', async () => {
  const customer = await account('customer');
  const stranger = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver);

  const other = await stranger.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(409);
  assert.equal(other.body.code, 'ORDER_NOT_AVAILABLE');
  assert.equal((await Order.findById(orderId).lean()).status, 'accepted');

  await customer.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(200);
  // Already open: nothing left to take back.
  const again = await customer.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(409);
  assert.equal(again.body.code, 'ORDER_NOT_AVAILABLE');

  await driver.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(403);
});

test('the customer can cancel after accepting: the driver is freed and told, nobody else', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const rival = await account('provider');
  const orderId = await acceptedOrder(customer, driver, rival);
  emitted.length = 0;

  await customer.as(request(app).post(`/api/offers/${orderId}/cancel`))
    .send({ reason: 'found_alternative' }).expect(200);

  const order = await Order.findById(orderId).select('+cancelReason').lean();
  assert.equal(order.status, 'cancelled');
  assert.equal(order.cancelledBy, 'customer');
  assert.ok(order.cancelledAt);
  assert.equal(order.cancelReason, 'وجد الزبون طريقة أخرى للتوصيل');
  // The reason stays with the team: the order as read by default has none.
  assert.equal((await Order.findById(orderId).lean()).cancelReason, undefined);

  // The driver is free, and the commission is no longer due.
  const freed = await User.findById(driver.id).lean();
  assert.equal(freed.blockedUntil, null);
  assert.deepEqual(await driverOrders(driver.id), []);

  const note = await Notification.findOne({ userId: driver.id, type: 'order_cancelled' }).lean();
  assert.equal(note.title, 'ألغى الزبون الطلب');
  assert.match(note.body, /«Bread»/);
  const toDriver = emitted.filter((e) => e.room === `user:${driver.id}`).map((e) => e.event);
  assert.ok(toDriver.includes('order_status_changed'));
  // Not sent out again, and the driver not chosen earlier hears nothing.
  assert.equal(emitted.filter((e) => e.event === 'new_order').length, 0);
  assert.equal(await Notification.countDocuments({ userId: rival.id, type: 'order_cancelled' }), 0);
});

test('cancelling while offers are open tells each driver who offered', async () => {
  const customer = await account('customer');
  const first = await account('provider');
  const second = await account('provider');
  const order = await Order.create({
    customerId: customer.id, type: 'product', description: 'Bread', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'pending',
  });
  await lifecycle.submitOffer({ orderId: order._id, providerId: first.id, price: 20, estimatedTime: 15 });
  await lifecycle.submitOffer({ orderId: order._id, providerId: second.id, price: 22, estimatedTime: 15 });
  assert.equal((await Order.findById(order._id).lean()).status, 'offered');

  await customer.as(request(app).post(`/api/offers/${order._id}/cancel`))
    .send({ reason: 'changed_mind' }).expect(200);

  assert.equal((await Order.findById(order._id).lean()).status, 'cancelled');
  assert.equal(await Offer.countDocuments({ orderId: order._id, status: 'pending' }), 0);
  for (const driver of [first, second]) {
    const note = await Notification.findOne({ userId: driver.id, type: 'order_cancelled' }).lean();
    assert.ok(note, 'each driver who offered is told');
    assert.equal(note.title, 'أُلغي طلب قدّمت عليه عرضاً');
  }
});

test('no cancelling once the delivery started; reasons are checked; older apps send none', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const started = await acceptedOrder(customer, driver);
  await lifecycle.transitionOrder({ orderId: started, providerId: driver.id, from: 'accepted', to: 'fulfilling' });

  const late = await customer.as(request(app).post(`/api/offers/${started}/cancel`))
    .send({ reason: 'changed_mind' }).expect(409);
  assert.equal(late.body.code, 'DELIVERY_STARTED');
  assert.match(late.body.message, /بدأ السائق التوصيل/);
  assert.equal((await Order.findById(started).lean()).status, 'fulfilling');

  const open = await Order.create({
    customerId: customer.id, type: 'product', description: 'Milk', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'pending',
  });
  const bad = await customer.as(request(app).post(`/api/offers/${open._id}/cancel`))
    .send({ reason: 'because' }).expect(400);
  assert.equal(bad.body.code, 'CANCEL_REASON_INVALID');
  assert.equal((await Order.findById(open._id).lean()).status, 'pending');

  await customer.as(request(app).post(`/api/offers/${open._id}/cancel`)).expect(200);
  const cancelled = await Order.findById(open._id).select('+cancelReason').lean();
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.cancelReason, '');
});

// 2026-12-18 audit (the owner's choice): commission the driver already paid
// on an order that is then cancelled or taken back comes back as a credit.
test('a commission already paid comes back as a credit when the order is cancelled or taken back', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const first = await acceptedOrder(customer, driver);
  // He pays everything due now (this order's 2 ₪ included).
  await User.updateOne({ _id: driver.id }, { $set: { commissionPaid: true, commissionPaidAt: new Date(Date.now() + 1000) } });
  await customer.as(request(app).post(`/api/offers/${first}/cancel`)).send({ reason: 'found_alternative' }).expect(200);
  let user = await User.findById(driver.id).lean();
  assert.equal(user.commissionAdjustment, -2, 'the 2 ₪ he paid come back');
  assert.equal(splitCommission(await driverOrders(driver.id), user).unpaid, 0, 'nothing due; the credit waits for his next orders');
  const third = await acceptedOrder(customer, driver);
  assert.equal(splitCommission(await driverOrders(driver.id), await User.findById(driver.id).lean()).unpaid, 0, 'the next 2 ₪ are covered by it');
  await customer.as(request(app).post(`/api/offers/${third}/revoke-acceptance`)).expect(200);

  // Not paid yet: it simply stops counting, no credit.
  await User.updateOne({ _id: driver.id }, { $set: { commissionAdjustment: 0, commissionPaidAt: new Date(Date.now() - 60000) } });
  const second = await acceptedOrder(customer, driver);
  await customer.as(request(app).post(`/api/offers/${second}/revoke-acceptance`)).expect(200);
  user = await User.findById(driver.id).lean();
  assert.equal(user.commissionAdjustment || 0, 0);
});
