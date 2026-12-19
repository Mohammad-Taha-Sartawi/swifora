// The driver changes the delivery price (the owner, 2026-12-08):
// - before the customer accepts, the offer's price is replaced at once;
// - after, until "بدء التوصيل", the new price waits for the customer's
//   answer (30 minutes). Accepting it moves the commission with it;
//   refusing (or no answer) keeps the accepted price. "بدء التوصيل" waits.
// Real HTTP, real lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-driverprice';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-driverprice';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-driverprice';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const RejectedOrder = require('../src/models/RejectedOrder');
const Notification = require('../src/models/Notification');
const AccountActivity = require('../src/models/AccountActivity');
const { bookedCommission, getCommissionConfig, getPlanSettings } = require('../src/services/commissionSettings');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const MINUTE = 60 * 1000;

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };
const emitted = [];
const room = (name) => ({
  emit: (event, payload) => emitted.push({ room: name, event, payload }),
  except: () => room(name),
});

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_driver_price'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), RejectedOrder.createIndexes()]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: room,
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
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}),
    RejectedOrder.deleteMany({}), Notification.deleteMany({}), AccountActivity.deleteMany({}),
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
    publicId: String(93000 + n),
    phoneNumbers: [{ number: `05996000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

async function offeredOrder(customer, driver, price = 20) {
  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread and milk', phone: '0599123456', location: 'Main street',
  }).expect(201);
  const orderId = created.body._id;
  const offer = await driver.as(request(app).post('/api/offers'))
    .send({ orderId, price, estimatedTime: 15 }).expect(201);
  return { orderId, offerId: offer.body._id };
}

async function acceptedOrder(customer, driver, price = 20) {
  const { orderId, offerId } = await offeredOrder(customer, driver, price);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);
  return orderId;
}

const ask = (driver, orderId, body) =>
  driver.as(request(app).put(`/api/orders/${orderId}/price-change`)).send(body);
const answer = (customer, orderId, yes) =>
  customer.as(request(app).put(`/api/orders/${orderId}/price-change/${yes ? 'accept' : 'refuse'}`));
const sent = (event, userId) => emitted.filter((e) => e.event === event && e.room === `user:${userId}`);
const notified = (userId, type) => Notification.find({ userId, type }).lean();

test('before acceptance the driver writes a new offer price, the customer sees it at once', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, offerId } = await offeredOrder(customer, driver, 20);
  const before = await Offer.findById(offerId).lean();
  emitted.length = 0;

  const same = await driver.as(request(app).put(`/api/offers/${offerId}/price`)).send({ price: 20 });
  assert.equal(same.status, 400);
  assert.equal(same.body.code, 'SAME_PRICE');

  const changed = await driver.as(request(app).put(`/api/offers/${offerId}/price`)).send({ price: 25 }).expect(200);
  assert.equal(changed.body.price, 25);
  const offer = await Offer.findById(offerId).lean();
  assert.equal(offer.price, 25);
  assert.ok(offer.expiresAt > before.expiresAt, 'the offer gets its full time again');

  const live = sent('new_offer', customer.id);
  assert.equal(live.length, 1);
  assert.equal(live[0].payload.changed, true);
  assert.equal(live[0].payload.orderId, String(orderId));
  assert.equal((await notified(customer.id, 'offer_price_changed')).length, 1);
  const shown = sent('notification_new', customer.id);
  assert.ok(shown.some((e) => e.payload.type === 'offer_price_changed' && String(e.payload.orderId) === String(orderId)));

  // Someone else's offer, and an accepted one, cannot be changed.
  const other = await account('provider');
  const foreign = await other.as(request(app).put(`/api/offers/${offerId}/price`)).send({ price: 30 });
  assert.equal(foreign.status, 409);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);
  const late = await driver.as(request(app).put(`/api/offers/${offerId}/price`)).send({ price: 30 });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, 'OFFER_NOT_AVAILABLE');
  assert.equal((await Order.findById(orderId).lean()).price, 25, 'the customer accepted the changed price');
});

test('after acceptance the new price waits for the customer; yes moves the commission with it', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver, 20);
  emitted.length = 0;

  const asked = await ask(driver, orderId, { price: 30, note: 'الطريق أبعد' }).expect(200);
  assert.equal(asked.body.price, 20, 'the accepted price stays until the answer');
  assert.equal(asked.body.priceChange.price, 30);
  assert.equal(asked.body.priceChange.note, 'الطريق أبعد');
  assert.equal(sent('order_status_changed', customer.id).length, 1);
  assert.equal((await notified(customer.id, 'order_price_change')).length, 1);
  assert.ok(sent('notification_new', customer.id).some((e) => e.payload.type === 'order_price_change'));

  // Both sides see the waiting price in their lists.
  const mine = await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200);
  assert.equal(mine.body.priceChange.price, 30);
  const theirs = await driver.as(request(app).get('/api/provider/orders')).expect(200);
  const listed = theirs.body.find((o) => String(o._id) === String(orderId));
  assert.equal(listed.priceChange.price, 30);

  // "بدء التوصيل" waits for the answer.
  const early = await driver.as(request(app).put(`/api/orders/${orderId}/fulfilling`));
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'PRICE_CHANGE_PENDING');

  // Only the order's customer answers.
  const stranger = await account('customer');
  assert.equal((await answer(stranger, orderId, true)).status, 409);

  emitted.length = 0;
  const yes = await answer(customer, orderId, true).expect(200);
  // Per order, with the VAT on top (commission plans).
  const { platformCommission: commission } = bookedCommission(30, {
    config: await getCommissionConfig(),
    vatPercent: (await getPlanSettings()).vatPercent,
  });
  assert.equal(yes.body.price, 30);
  assert.equal(yes.body.previousPrice, 20);
  assert.equal(yes.body.priceNote, 'الطريق أبعد');
  assert.equal(yes.body.priceChange, null);
  const saved = await Order.findById(orderId).lean();
  assert.equal(saved.platformCommission, commission);
  assert.equal(saved.providerEarning, Math.round((30 - commission) * 100) / 100);
  assert.equal(saved.pendingPrice, null);
  assert.equal(sent('order_status_changed', driver.id).length, 1);
  assert.equal((await notified(driver.id, 'order_price_accepted')).length, 1);

  // Answered once: a second answer finds nothing waiting.
  assert.equal((await answer(customer, orderId, false)).status, 409);
  await driver.as(request(app).put(`/api/orders/${orderId}/fulfilling`)).expect(200);
  const started = await ask(driver, orderId, { price: 35 });
  assert.equal(started.status, 409, 'no change after the delivery started');
  assert.equal(started.body.code, 'ORDER_STATE_CHANGED');
});

test('refusing keeps the accepted price and commission', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver, 20);
  const accepted = await Order.findById(orderId).lean();

  assert.equal((await ask(driver, orderId, { price: 20 })).body.code, 'SAME_PRICE');
  assert.equal((await ask(driver, orderId, { price: 3 })).body.code, 'INVALID_OFFER_INPUT');
  assert.equal((await ask(driver, orderId, { price: 25, note: 'x'.repeat(201) })).body.code, 'INVALID_PRICE_NOTE');
  const other = await account('provider');
  assert.equal((await ask(other, orderId, { price: 25 })).status, 409, 'another driver cannot ask');

  await ask(driver, orderId, { price: 25 }).expect(200);
  const no = await answer(customer, orderId, false).expect(200);
  assert.equal(no.body.price, 20);
  assert.equal(no.body.priceChange, null);
  const saved = await Order.findById(orderId).lean();
  assert.equal(saved.platformCommission, accepted.platformCommission);
  assert.equal(saved.providerEarning, accepted.providerEarning);
  assert.equal(saved.previousPrice, null);
  assert.equal((await notified(driver.id, 'order_price_refused')).length, 1);
  await driver.as(request(app).put(`/api/orders/${orderId}/fulfilling`)).expect(200);
});

test('with no answer in 30 minutes the accepted price stays and the delivery can start', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver, 20);
  await ask(driver, orderId, { price: 25 }).expect(200);
  await Order.updateOne({ _id: orderId }, { $set: { pendingPriceAt: new Date(Date.now() - 31 * MINUTE) } });

  const mine = await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200);
  assert.equal(mine.body.priceChange, null);
  assert.equal((await answer(customer, orderId, true)).status, 409, 'too late to accept');
  const started = await driver.as(request(app).put(`/api/orders/${orderId}/fulfilling`)).expect(200);
  assert.equal(started.body.price, 20);
  const saved = await Order.findById(orderId).lean();
  assert.equal(saved.pendingPriceAt, null, 'starting clears the old request');
});

test('a commission already paid keeps the price', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver, 20);
  await User.updateOne({ _id: driver.id }, { $set: { commissionPaidAt: new Date(Date.now() + MINUTE) } });

  const settled = await ask(driver, orderId, { price: 25 });
  assert.equal(settled.status, 409);
  assert.equal(settled.body.code, 'ORDER_COMMISSION_SETTLED');
  assert.equal((await Order.findById(orderId).lean()).pendingPrice, null);
});

// Audit 2026-12-10: the customer agrees only to the price on their screen.
test('accepting an offer for a price the driver changed meanwhile accepts nothing', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, offerId } = await offeredOrder(customer, driver, 20);
  await driver.as(request(app).put(`/api/offers/${offerId}/price`)).send({ price: 28 }).expect(200);

  const bad = await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).send({ price: 'x' });
  assert.equal(bad.status, 400);
  const stale = await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).send({ price: 20 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'OFFER_PRICE_CHANGED');
  const waiting = await Order.findById(orderId).lean();
  assert.notEqual(waiting.status, 'accepted');
  assert.equal(waiting.providerId ?? null, null);
  assert.equal((await User.findById(driver.id).lean()).blockedUntil ?? null, null, 'the driver is not held');

  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).send({ price: 28 }).expect(200);
  assert.equal((await Order.findById(orderId).lean()).price, 28);
});

test('a new price after accepting: yes counts only for the price on the screen', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver, 20);
  await ask(driver, orderId, { price: 30 }).expect(200);
  await ask(driver, orderId, { price: 35 }).expect(200);

  const stale = await answer(customer, orderId, true).send({ price: 30 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'PRICE_CHANGED');
  let order = await Order.findById(orderId).lean();
  assert.equal(order.price, 20);
  assert.equal(order.pendingPrice, 35, 'the newer price still waits');

  await answer(customer, orderId, true).send({ price: 35 }).expect(200);
  order = await Order.findById(orderId).lean();
  assert.equal(order.price, 35);
});

test('a new price after accepting: the customer may choose another driver or cancel instead', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await acceptedOrder(customer, driver, 20);
  await ask(driver, orderId, { price: 30 }).expect(200);
  await customer.as(request(app).post(`/api/offers/${orderId}/revoke-acceptance`)).expect(200);
  let order = await Order.findById(orderId).lean();
  assert.equal(order.status, 'pending');
  assert.equal(order.providerId ?? null, null);
  assert.equal(order.platformCommission, 0, 'no commission on the driver');
  assert.equal((await notified(driver.id, 'acceptance_revoked')).length, 1);

  const second = await account('customer');
  const otherOrder = await acceptedOrder(second, driver, 20);
  await ask(driver, otherOrder, { price: 30 }).expect(200);
  await second.as(request(app).post(`/api/offers/${otherOrder}/cancel`)).send({ reason: 'changed_mind' }).expect(200);
  order = await Order.findById(otherOrder).lean();
  assert.equal(order.status, 'cancelled');
  assert.equal((await notified(driver.id, 'order_cancelled')).length, 1);
});
