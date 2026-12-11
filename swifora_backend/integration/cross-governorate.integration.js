// Drivers working outside their own governorate. A driver opts in (with
// consent to the GPS use); each location they send records the governorate
// they are in. The customer sees how many drivers of their governorate are
// in other governorates, and may order from one of them: the order goes
// only to drivers of the customer's governorate who are there right now,
// not to the drivers who work in that governorate. Real HTTP, in-memory
// MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-11-crossgov';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-11-crossgov';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-11-crossgov';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const lifecycle = require('../src/services/orderLifecycle');
const { seedLocationCatalog } = require('../src/services/locationCatalog');
const crossGovernorate = require('../src/services/crossGovernorate');
const PushToken = require('../src/models/PushToken');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');

// Firebase stand-in: records every message sent.
const pushes = [];
const fakeMessaging = {
  async sendEachForMulticast(message) {
    pushes.push(message);
    return { responses: message.tokens.map(() => ({ success: true })) };
  },
};
const silentPushTokens = () => pushes
  .filter((m) => m.data?.type === 'location_refresh')
  .flatMap((m) => m.tokens);

const PASSWORD = 'Cedar!River2026#Strong';
const RAMALLAH = 'رام الله والبيرة';
const NABLUS = 'نابلس';
// Points next to cities of each governorate (palestine-locations.json).
const IN_NABLUS = { latitude: 32.2519, longitude: 35.2476 };
const IN_RAMALLAH = { latitude: 31.9126, longitude: 35.2011 };

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };
const emitted = [];

function fakeIo() {
  const room = (name, except = []) => ({
    emit: (event, data) => emitted.push({ room: name, except, event, data }),
    except: (other) => room(name, [...except, other]),
  });
  return { to: (name) => room(name), in: () => ({ disconnectSockets: () => {} }) };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_cross_governorate'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes()]);
  await seedLocationCatalog();
  crossGovernorate.setRefreshWaitMs(0);
  setMessagingClientForTesting(fakeMessaging);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', fakeIo());
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/provider', require('../src/routes/provider'));
});

afterEach(async () => {
  emitted.length = 0;
  pushes.length = 0;
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), PushToken.deleteMany({}),
  ]);
  await mongoose.connection.collection('rejectedorders').deleteMany({});
});

after(async () => {
  setMessagingClientForTesting(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role, { governorate = RAMALLAH, area = 'Al-Bireh', ...extra } = {}) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area,
    governorate,
    publicId: String(90000 + n),
    phoneNumbers: [{ number: `05993000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...extra,
  });
  await PushToken.create({ userId: user._id, token: `device-${n}`, platform: 'android' });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as, login: login.body };
}

const optIn = (driver, body = { enabled: true, batteryConsent: true }) =>
  driver.as(request(app).put('/api/users/cross-governorate')).send(body);
const sendLocation = (who, point) =>
  who.as(request(app).put('/api/users/location')).send({ ...point, accuracy: 20, isMocked: false });

async function awayDriver(point = IN_NABLUS) {
  const driver = await account('provider');
  await optIn(driver).expect(200);
  await sendLocation(driver, point).expect(200);
  return driver;
}

async function waitForDispatch(orderId) {
  for (let i = 0; i < 50; i += 1) {
    const order = await Order.findById(orderId).lean();
    if (order.crossGovernorateDispatchedAt) return order;
    await new Promise((r) => { setTimeout(r, 20); });
  }
  throw new Error('order was not dispatched');
}

const ids = (res) => res.body.map((o) => String(o._id));

// The order is saved as dispatched a moment before the drivers are told.
async function waitForNewOrderEvent() {
  for (let i = 0; i < 50; i += 1) {
    if (emitted.some((e) => e.event === 'new_order')) return;
    await new Promise((r) => { setTimeout(r, 20); });
  }
}

test('the opt-in needs consent, and only drivers have it', async () => {
  const driver = await account('provider');
  const customer = await account('customer');
  assert.equal(driver.login.user.crossGovernorateOptIn, false);

  const refused = await optIn(driver, { enabled: true }).expect(400);
  assert.equal(refused.body.code, 'CONSENT_REQUIRED');
  await optIn(customer).expect(403);

  const on = await optIn(driver).expect(200);
  assert.equal(on.body.enabled, true);
  const stored = await User.findById(driver.id).lean();
  assert.equal(stored.crossGovernorateOptIn, true);
  assert.ok(stored.crossGovernorateConsentAt);
  assert.equal((await driver.as(request(app).get('/api/auth/me')).expect(200)).body.user.crossGovernorateOptIn, true);

  // A location says which governorate the driver is in.
  await sendLocation(driver, IN_NABLUS).expect(200);
  assert.equal((await User.findById(driver.id).lean()).currentGovernorate, NABLUS);
  // An hour later (an instant jump between cities is refused as fake).
  await User.updateOne({ _id: driver.id }, { $set: { lastLocationUpdate: new Date(Date.now() - 3600000) } });
  await sendLocation(driver, IN_RAMALLAH).expect(200);
  assert.equal((await User.findById(driver.id).lean()).currentGovernorate, RAMALLAH);

  // Off: no longer counted anywhere.
  await optIn(driver, { enabled: false }).expect(200);
  const off = await User.findById(driver.id).lean();
  assert.equal(off.crossGovernorateOptIn, false);
  assert.equal(off.currentGovernorate, '');
});

test('the customer sees the drivers of their governorate who are elsewhere', async () => {
  const customer = await account('customer');
  await awayDriver(IN_NABLUS);
  await awayDriver(IN_NABLUS);
  await awayDriver(IN_RAMALLAH); // at home: not elsewhere

  // Not counted: no opt-in, unavailable, location too old, another home.
  const notOptedIn = await account('provider');
  await sendLocation(notOptedIn, IN_NABLUS).expect(200);
  const unavailable = await awayDriver(IN_NABLUS);
  await User.updateOne({ _id: unavailable.id }, { $set: { isAvailable: false } });
  const stale = await awayDriver(IN_NABLUS);
  await User.updateOne(
    { _id: stale.id },
    { $set: { currentGovernorateAt: new Date(Date.now() - crossGovernorate.FRESH_LOCATION_MS - 60000) } },
  );
  const fromNablus = await account('provider', { governorate: NABLUS, area: 'Asira ash-Shamaliya' });
  await optIn(fromNablus).expect(200);
  await sendLocation(fromNablus, IN_RAMALLAH).expect(200);

  const res = await customer.as(request(app).get('/api/users/away-drivers')).expect(200);
  assert.equal(res.body.homeGovernorate, RAMALLAH);
  assert.equal(res.body.homeNameEn, 'Ramallah');
  assert.equal(res.body.total, 6, 'every active driver registered in Ramallah');
  assert.equal(res.body.awayTotal, 2);
  assert.deepEqual(res.body.away, [{ governorate: NABLUS, nameEn: 'Nablus', count: 2 }]);

  const driver = await account('provider');
  await driver.as(request(app).get('/api/users/away-drivers')).expect(403);
});

test('an order from another governorate goes only to the customer\'s drivers there', async () => {
  const customer = await account('customer');
  const target = await awayDriver(IN_NABLUS);
  const atHome = await awayDriver(IN_RAMALLAH);
  const nablusDriver = await account('provider', {
    governorate: NABLUS,
    area: 'Asira ash-Shamaliya',
    governorateLevel: true,
  });

  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product',
    description: 'A parcel from Nablus',
    phone: '0599123456',
    location: 'Old city',
    pickupGovernorate: NABLUS,
  }).expect(201);
  assert.equal(created.body.crossGovernorate, true);
  assert.equal(created.body.governorate, NABLUS);
  assert.equal(created.body.customerGovernorate, RAMALLAH);

  // Not judged before its drivers are chosen.
  assert.equal(await lifecycle.suspendIfUnanswered({ ...created.body, _id: created.body._id }), null);

  const order = await waitForDispatch(created.body._id);
  assert.deepEqual(order.targetProviderIds.map(String), [String(target.id)]);
  await waitForNewOrderEvent();

  // The opted-in drivers of Ramallah were asked for a fresh location first.
  const refreshed = emitted.filter((e) => e.event === 'location_refresh_requested').map((e) => e.room);
  assert.ok(refreshed.includes(`user:${target.id}`));
  assert.ok(refreshed.includes(`user:${atHome.id}`));
  // Only the chosen driver is told about the order.
  const told = emitted.filter((e) => e.event === 'new_order').map((e) => e.room);
  assert.deepEqual(told, [`user:${target.id}`]);

  assert.deepEqual(ids(await target.as(request(app).get('/api/provider/pending-orders')).expect(200)), [String(order._id)]);
  assert.deepEqual(ids(await nablusDriver.as(request(app).get('/api/provider/pending-orders')).expect(200)), []);
  assert.deepEqual(ids(await atHome.as(request(app).get('/api/provider/pending-orders')).expect(200)), []);

  await target.as(request(app).get(`/api/orders/${order._id}`)).expect(200);
  await nablusDriver.as(request(app).get(`/api/orders/${order._id}`)).expect(403);

  await assert.rejects(
    lifecycle.submitOffer({ orderId: order._id, providerId: nablusDriver.id, price: 20, estimatedTime: 30 }),
    { code: 'ORDER_NOT_AVAILABLE' },
  );
  await lifecycle.submitOffer({ orderId: order._id, providerId: target.id, price: 25, estimatedTime: 40 });
  assert.equal((await Order.findById(order._id).lean()).status, 'offered');
});

test('the own governorate or a bad one: no cross-governorate order', async () => {
  const customer = await account('customer');
  const own = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread', phone: '0599123456', location: 'Home', pickupGovernorate: RAMALLAH,
  }).expect(201);
  assert.equal(own.body.crossGovernorate, false);
  assert.equal(own.body.area, 'Al-Bireh');

  const bad = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread', phone: '0599123456', location: 'Home', pickupGovernorate: 'Atlantis',
  }).expect(400);
  assert.equal(bad.body.code, 'INVALID_PICKUP_GOVERNORATE');
});

test('nobody of the customer\'s governorate there: the order has no drivers', async () => {
  const customer = await account('customer');
  await awayDriver(IN_RAMALLAH);
  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'From Nablus', phone: '0599123456', location: 'X', pickupGovernorate: NABLUS,
  }).expect(201);
  const order = await waitForDispatch(created.body._id);
  assert.deepEqual(order.targetProviderIds, []);
  assert.equal(emitted.filter((e) => e.event === 'new_order').length, 0);
});

test('closed apps are woken by a silent push for the location', async () => {
  const customer = await account('customer');
  const target = await awayDriver(IN_NABLUS);
  const notOptedIn = await account('provider');
  const deviceOf = async (who) => (await PushToken.findOne({ userId: who.id }).lean()).token;

  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'From Nablus', phone: '0599123456', location: 'X', pickupGovernorate: NABLUS,
  }).expect(201);
  await waitForDispatch(created.body._id);

  // Before choosing the drivers: every opted-in driver of the customer's
  // governorate, data only (nothing shown).
  const silent = pushes.filter((m) => m.data?.type === 'location_refresh');
  assert.ok(silent.length > 0);
  for (const message of silent) {
    assert.equal(message.notification, undefined);
    assert.equal(message.apns.headers['apns-push-type'], 'background');
  }
  assert.ok(silentPushTokens().includes(await deviceOf(target)));
  assert.ok(!silentPushTokens().includes(await deviceOf(notOptedIn)));

  // The 10-minute round wakes only drivers whose location is not fresh.
  pushes.length = 0;
  const stale = await awayDriver(IN_NABLUS);
  await User.updateOne(
    { _id: stale.id },
    { $set: { currentGovernorateAt: new Date(Date.now() - crossGovernorate.LOCATION_REFRESH_INTERVAL_MS) } },
  );
  const neverSent = await account('provider');
  await optIn(neverSent).expect(200);
  assert.equal(await crossGovernorate.refreshStaleDriverLocations(), 2);
  const woken = silentPushTokens();
  assert.ok(woken.includes(await deviceOf(stale)));
  assert.ok(woken.includes(await deviceOf(neverSent)));
  assert.ok(!woken.includes(await deviceOf(target)), 'fresh location: not woken');
  assert.ok(!woken.includes(await deviceOf(notOptedIn)));
});

test('only working drivers are woken for their location, not those off duty', async () => {
  const deviceOf = async (who) => (await PushToken.findOne({ userId: who.id }).lean()).token;
  const longAgo = new Date(Date.now() - 2 * crossGovernorate.LOCATION_REFRESH_INTERVAL_MS);
  const optedInDriver = async (set = {}) => {
    const driver = await account('provider');
    await optIn(driver).expect(200);
    await User.updateOne({ _id: driver.id }, { $set: { currentGovernorateAt: longAgo, ...set } });
    return driver;
  };
  const working = await optedInDriver();
  const offDuty = await optedInDriver({ isAvailable: false });
  const frozen = await optedInDriver({ 'commissionBilling.frozenAt': new Date() });
  const blocked = await optedInDriver({ blockedUntil: new Date(Date.now() + 60 * 60 * 1000) });
  const away = await optedInDriver({ lastSeenAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });
  const notWoken = [offDuty, frozen, blocked, away];

  // The 10-minute round.
  assert.equal(await crossGovernorate.refreshStaleDriverLocations(), 1);
  assert.deepEqual(silentPushTokens(), [await deviceOf(working)]);

  // An order from another governorate asks for fresh locations: the same
  // drivers only, by push and by the live event.
  pushes.length = 0;
  emitted.length = 0;
  assert.equal(await crossGovernorate.requestLocationRefresh(fakeIo(), RAMALLAH), 1);
  assert.deepEqual(silentPushTokens(), [await deviceOf(working)]);
  const asked = emitted.filter((e) => e.event === 'location_refresh_requested').map((e) => e.room);
  assert.deepEqual(asked, [`user:${working.id}`]);
  for (const driver of notWoken) assert.ok(!asked.includes(`user:${driver.id}`));

  // Back on duty: woken again.
  pushes.length = 0;
  await User.updateOne({ _id: offDuty.id }, { $set: { isAvailable: true } });
  assert.equal(await crossGovernorate.refreshStaleDriverLocations(), 2);
  assert.ok(silentPushTokens().includes(await deviceOf(offDuty)));
});

// Review finding 11 (2026-12-04): the drivers of an order from another
// governorate are chosen after a 15-second wait in memory. A restart (or a
// failure) in between left it with no drivers: nobody saw it, and after 30
// minutes the customer was told nobody offered.
async function orderNeverSent(customer, minutesAgo) {
  const at = new Date(Date.now() - minutesAgo * 60 * 1000);
  return Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'A parcel from Nablus',
    phone: '0599123456',
    location: 'Old city',
    area: '',
    governorate: NABLUS,
    customerGovernorate: RAMALLAH,
    crossGovernorate: true,
    status: 'pending',
    createdAt: at,
    sentToDriversAt: at,
  });
}

test('an order from another governorate never sent is sent by the sweep, with its full 30 minutes', async () => {
  const customer = await account('customer');
  const target = await awayDriver(IN_NABLUS);
  const lost = await orderNeverSent(customer, 40);
  const fresh = await orderNeverSent(customer, 0);
  assert.deepEqual(ids(await target.as(request(app).get('/api/provider/pending-orders')).expect(200)), []);

  const sent = await crossGovernorate.dispatchLateCrossGovernorateOrders(fakeIo());
  assert.equal(sent, 1, 'only the one past its first try');

  const order = await Order.findById(lost._id).lean();
  assert.ok(order.crossGovernorateDispatchedAt);
  assert.deepEqual(order.targetProviderIds.map(String), [String(target.id)]);
  assert.ok(order.offersWaitFrom >= order.crossGovernorateDispatchedAt);
  assert.deepEqual(emitted.filter((e) => e.event === 'new_order').map((e) => e.room), [`user:${target.id}`]);
  assert.deepEqual(ids(await target.as(request(app).get('/api/provider/pending-orders')).expect(200)), [String(lost._id)]);

  // Made 40 minutes ago, but its drivers only saw it now: not ended.
  await lifecycle.endUnansweredOrders();
  assert.equal((await Order.findById(lost._id).lean()).offerSuspendedUntil, null);
  // The order still in its first try is left to it.
  assert.equal((await Order.findById(fresh._id).lean()).crossGovernorateDispatchedAt, null);
  // Sent once only.
  assert.equal(await crossGovernorate.dispatchLateCrossGovernorateOrders(fakeIo()), 0);
});
