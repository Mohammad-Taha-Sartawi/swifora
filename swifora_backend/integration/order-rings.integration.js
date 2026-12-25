// A new order rings again every 15 seconds until it is opened (the owner,
// 2026-12-24), for drivers and stores whose app can stop it. Real HTTP,
// in-memory MongoDB, a fake push client.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-order-rings';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-order-rings';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-order-rings';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const RejectedOrder = require('../src/models/RejectedOrder');
const AccountActivity = require('../src/models/AccountActivity');
const PushToken = require('../src/models/PushToken');
const OrderRing = require('../src/models/OrderRing');
const StoreOrder = require('../src/models/StoreOrder');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');
const orderRings = require('../src/services/orderRings');
const maintenance = require('../src/services/maintenance');
const { announceOrderToDrivers } = require('../src/services/orderAnnouncement');
const { noticeWords } = require('../src/services/noticeTexts');
const { resetOwnerSettingsCacheForTesting, saveOwnerValue } = require('../src/services/ownerSettings');
const { forgetOtherPhones } = require('../src/services/pushDevices');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.109.${ip}`; };
const sent = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_order_rings'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Notification.createIndexes(),
    RejectedOrder.createIndexes(), AccountActivity.init(), PushToken.createIndexes(), OrderRing.createIndexes()]);
  setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {}, except: () => ({ emit: () => {} }) }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/users', require('../src/routes/users'));
});

afterEach(async () => {
  sent.length = 0;
  await Promise.all([User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), Notification.deleteMany({}),
    RejectedOrder.deleteMany({}), AccountActivity.deleteMany({}), PushToken.deleteMany({}), OrderRing.deleteMany({}),
    StoreOrder.collection.deleteMany({})]);
});

after(async () => {
  setMessagingClientForTesting(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role, { ringRepeat = null } = {}) {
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
    publicId: String(68000 + n),
    phoneNumbers: [{ number: `05996000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true, lastSeenAt: new Date() } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  if (ringRepeat !== null) {
    const res = await as(request(app).post('/api/users/push-token'))
      .send({ token: `token-${n}`, platform: 'android', soundSet: 2, ...(ringRepeat ? { ringRepeat: true } : {}) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  return { id: user._id, as, token: `token-${n}` };
}

const newOrder = (customer) => customer.as(request(app).post('/api/orders')).send({
  type: 'product', description: 'Bread', phone: '0599000011', location: 'Main street',
});

async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail('waited too long');
}

const later = (seconds) => new Date(Date.now() + seconds * 1000);
const tokensOf = (message) => message.tokens;

test('a new order rings again for a driver whose app can stop it, until he opens it', async () => {
  const fresh = await account('provider', { ringRepeat: true });
  const older = await account('provider', { ringRepeat: false });
  const customer = await account('customer');
  const created = await newOrder(customer);
  assert.equal(created.status, 201, JSON.stringify(created.body));

  // The first ring goes to both, with the order's tray key.
  await until(async () => (await OrderRing.countDocuments({})) > 0);
  const first = sent.find((message) => message.data.type === 'new_order');
  assert.ok(first, 'the first ring was sent');
  assert.deepEqual(tokensOf(first).sort(), [fresh.token, older.token].sort());
  assert.equal(first.android.notification.tag, `order-${created.body._id}`);

  // Only the new app rings again.
  const rings = await OrderRing.find({}).lean();
  assert.equal(rings.length, 1);
  assert.equal(String(rings[0].userId), String(fresh.id));

  sent.length = 0;
  assert.equal(await orderRings.runRingRound(new Date()), 0, 'not due yet');
  assert.equal(await orderRings.runRingRound(later(16)), 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(tokensOf(sent[0]), [fresh.token]);
  assert.equal(sent[0].data.ringRepeat, '1');
  assert.equal(sent[0].apns.headers['apns-collapse-id'], `order-${created.body._id}`);
  assert.equal(await orderRings.runRingRound(later(31)), 1, 'and again 15 seconds on');

  // He opens his new orders: no more.
  const seen = await fresh.as(request(app).post('/api/users/order-rings/seen')).send({ kind: 'order' });
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.equal(seen.body.stopped, 1);
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(120)), 0);
  assert.equal(sent.length, 0);
  assert.equal((await OrderRing.findOne({}).lean()).endReason, 'seen');
});

test('it stops by itself once the order is not his to answer', async () => {
  const driver = await account('provider', { ringRepeat: true });
  const other = await account('provider', { ringRepeat: true });
  const customer = await account('customer');
  const created = await newOrder(customer);
  assert.equal(created.status, 201);
  await until(async () => (await OrderRing.countDocuments({})) === 2);

  // One offered: his ringing ends, the other's goes on.
  await Offer.create({
    orderId: created.body._id, providerId: other.id, customerId: customer.id, price: 10,
    status: 'pending', expiresAt: later(600),
  });
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(16)), 1);
  assert.deepEqual(tokensOf(sent[0]), [driver.token]);
  assert.equal((await OrderRing.findOne({ userId: other.id }).lean()).endReason, 'gone');

  // Taken by someone: it ends for everyone.
  await Order.updateOne({ _id: created.body._id }, { $set: { status: 'accepted' } });
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(31)), 0);
  assert.equal(sent.length, 0);
  assert.equal(await OrderRing.countDocuments({ nextAt: { $ne: null } }), 0);
});

test('a driver who stops receiving stops hearing it', async () => {
  const driver = await account('provider', { ringRepeat: true });
  const customer = await account('customer');
  assert.equal((await newOrder(customer)).status, 201);
  await until(async () => (await OrderRing.countDocuments({})) === 1);
  await User.updateOne({ _id: driver.id }, { $set: { isAvailable: false } });
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(16)), 0);
  assert.equal(sent.length, 0);
});

test('a store hears its new order again until it opens it or answers it', async () => {
  const store = await account('store', { ringRepeat: true });
  const { insertedId } = await StoreOrder.collection.insertOne({ status: 'pending', createdAt: new Date() });
  assert.equal(await orderRings.startRings({
    kind: 'store_order', refId: insertedId, userIds: [store.id], title: 'طلب جديد', body: 'خبز',
  }), 1);

  assert.equal(await orderRings.runRingRound(later(16)), 1);
  assert.equal(sent[0].data.type, 'store_new_order');
  assert.equal(sent[0].android.notification.tag, `store-order-${insertedId}`);

  // Priced (answered): it ends.
  await StoreOrder.collection.updateOne({ _id: insertedId }, { $set: { status: 'priced' } });
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(31)), 0);
  assert.equal(sent.length, 0);

  // A new one, opened by the store: it ends too.
  const second = await StoreOrder.collection.insertOne({ status: 'pending', createdAt: new Date() });
  await orderRings.startRings({ kind: 'store_order', refId: second.insertedId, userIds: [store.id] });
  const seen = await store.as(request(app).post('/api/users/order-rings/seen')).send({ kind: 'store_order' });
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.equal(seen.body.stopped, 1);
  assert.equal(await orderRings.runRingRound(later(60)), 0);
});

test('stopped by the team, frozen or with a licence that ran out: no more rings', async () => {
  const customer = await account('customer');
  const drivers = {
    team: await account('provider', { ringRepeat: true }),
    frozen: await account('provider', { ringRepeat: true }),
    licence: await account('provider', { ringRepeat: true }),
    dues: await account('provider', { ringRepeat: true }),
    signedOut: await account('provider', { ringRepeat: true }),
  };
  const created = await newOrder(customer);
  await until(async () => (await OrderRing.countDocuments({})) === 5);
  // Taken off the order by the team; frozen; licence over; dues; signed out of his phones.
  await RejectedOrder.create({ orderId: created.body._id, providerId: drivers.team.id, reason: 'released_by_team' });
  await User.updateOne({ _id: drivers.frozen.id }, { $set: { status: 'inactive' } });
  await User.updateOne({ _id: drivers.licence.id }, { $set: { licenseExpiresOn: '2026-01-01' } });
  await User.updateOne({ _id: drivers.dues.id }, { $set: { 'commissionBilling.frozenAt': new Date() } });
  await forgetOtherPhones(drivers.signedOut.id);
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(16)), 0);
  assert.equal(sent.length, 0);
  const ends = Object.fromEntries((await OrderRing.find({}).lean()).map((ring) => [String(ring.userId), ring.endReason]));
  assert.deepEqual(Object.values(drivers).map((driver) => ends[String(driver.id)]), ['gone', 'gone', 'gone', 'gone', 'no_device']);

  // Sent out again, the one the team took off does not hear it at all.
  await User.updateOne({ _id: drivers.frozen.id }, { $set: { status: 'active' } });
  await announceOrderToDrivers(null, await Order.findById(created.body._id).lean());
  assert.deepEqual((await OrderRing.find({ nextAt: { $ne: null } }).lean()).map((ring) => String(ring.userId)), [String(drivers.frozen.id)]);
});

test('quiet, not over: during maintenance, and while he has another order with him', async () => {
  const [driver, customer] = [await account('provider', { ringRepeat: true }), await account('customer')];
  await newOrder(customer);
  await until(async () => (await OrderRing.countDocuments({})) === 1);
  sent.length = 0;
  await maintenance.setMaintenance({ enabled: true, text: '' });
  assert.equal(await orderRings.runRingRound(later(16)), 0);
  await maintenance.setMaintenance({ enabled: false, text: '' });
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: later(600) } });
  assert.equal(await orderRings.runRingRound(later(31)), 0, 'his app does not show it now');
  assert.equal(sent.length, 0);
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: null } });
  assert.equal(await orderRings.runRingRound(later(62)), 1);
});

test('a store the team froze stops hearing its order', async () => {
  const store = await account('store', { ringRepeat: true });
  const { insertedId } = await StoreOrder.collection.insertOne({ status: 'pending', createdAt: new Date() });
  await orderRings.startRings({ kind: 'store_order', refId: insertedId, userIds: [store.id] });
  await User.updateOne({ _id: store.id }, { $set: { status: 'inactive' } });
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(16)), 0);
  assert.equal(sent.length, 0);
});

test('a notice the owner switched off does not ring again; one on rings in its own words', async () => {
  const store = await account('store', { ringRepeat: true });
  const ring = { kind: 'store_order', refId: new mongoose.Types.ObjectId(), userIds: [store.id], notice: 'own_delivery_done', parts: { المتجر: 'مخبز البلد' } };
  assert.equal(await orderRings.startNoticeRings(ring), 1);
  const { title } = await noticeWords('own_delivery_done', ring.parts);
  assert.equal((await OrderRing.findOne({}).lean()).title, title);
  await OrderRing.deleteMany({});
  await saveOwnerValue('noticeTexts', { own_delivery_done: { off: true } }, { version: 0 });
  try {
    assert.equal(await orderRings.startNoticeRings(ring), 0);
    assert.equal(await OrderRing.countDocuments({}), 0);
  } finally {
    await saveOwnerValue('noticeTexts', {}, { version: 1 });
    resetOwnerSettingsCacheForTesting();
  }
});

test('an order sent out again starts ringing again', async () => {
  const driver = await account('provider', { ringRepeat: true });
  const orderId = new mongoose.Types.ObjectId();
  await orderRings.startRings({ kind: 'order', refId: orderId, userIds: [driver.id] });
  await orderRings.markSeen(driver.id);
  assert.equal(await OrderRing.countDocuments({ nextAt: { $ne: null } }), 0);
  await orderRings.startRings({ kind: 'order', refId: orderId, userIds: [driver.id] });
  assert.equal(await OrderRing.countDocuments({ nextAt: { $ne: null } }), 1);
  assert.equal(await OrderRing.countDocuments({}), 1, 'the same row, not a second one');
});

test('moved to another town, or given another vehicle: the order is not in his list, so it does not ring', async () => {
  const customer = await account('customer');
  const moved = await account('provider', { ringRepeat: true });
  const wide = await account('provider', { ringRepeat: true });
  const stays = await account('provider', { ringRepeat: true });
  assert.equal((await newOrder(customer)).status, 201);
  await until(async () => (await OrderRing.countDocuments({})) === 3);
  await User.updateOne({ _id: moved.id }, { $set: { area: 'Beitunia' } });
  // In another town of the governorate, and he takes all of it: still his.
  await User.updateOne({ _id: wide.id }, { $set: { area: 'Beitunia', governorateLevel: true } });
  sent.length = 0;
  assert.equal(await orderRings.runRingRound(later(16)), 2);
  assert.deepEqual(sent.flatMap(tokensOf).sort(), [wide.token, stays.token].sort());
  assert.equal((await OrderRing.findOne({ userId: moved.id }).lean()).endReason, 'gone');

  // A people order for a private car only.
  await Order.updateMany({}, { $set: { type: 'people', vehicleKind: 'private' } });
  await User.updateOne({ _id: stays.id }, { $set: { vehicleType: 'motorcycle' } });
  sent.length = 0;
  await orderRings.runRingRound(later(31));
  assert.ok(!sent.flatMap(tokensOf).includes(stays.token));
});
