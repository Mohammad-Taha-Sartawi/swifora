// A driver counts as available, and is sent new orders, only with
// "receiving orders" on AND the app used in the last 24 hours (owner
// decision, 2026-12). Signing out switches the driver to unavailable; a
// driver who has not opened the app for 24 hours drops out of the
// customer's "available drivers" count and gets no new-order pushes, and is
// back as soon as the app is opened again. Real HTTP, in-memory MongoDB
// replica set; Firebase is a recording stand-in.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-presence';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-presence';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-presence';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const PushToken = require('../src/models/PushToken');
const push = require('../src/services/pushNotifications');
const { announceOrderToDrivers } = require('../src/services/orderAnnouncement');
const Notification = require('../src/models/Notification');
const { backfillDriverLastSeen, sendSeenReminders } = require('../src/services/driverPresence');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const HOUR = 60 * 60 * 1000;
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };
const pushes = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_driver_availability'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), PushToken.createIndexes()]);
  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      pushes.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
});

afterEach(async () => {
  pushes.length = 0;
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), PushToken.deleteMany({}), Notification.deleteMany({}),
  ]);
});

after(async () => {
  push.setMessagingClientForTesting(null);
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
    publicId: String(70000 + n),
    phoneNumbers: [{ number: `05993000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  await PushToken.create({ userId: user._id, token: `phone-${n}`, platform: 'android' });
  return { id: user._id, as, phone: `phone-${n}` };
}

const lastSeen = async (id) => (await User.findById(id).select('lastSeenAt').lean()).lastSeenAt;
const setLastSeen = (id, at) => User.updateOne({ _id: id }, { $set: { lastSeenAt: at } });

async function availableCount(customer) {
  return (await customer.as(request(app).get('/api/users/available-providers')).expect(200)).body.count;
}

/** Announces a new order and returns the phones that got its push. */
async function phonesTold(customer) {
  pushes.length = 0;
  const order = await Order.create({
    customerId: customer.id, type: 'goods', description: 'كرتونة ماء', phone: '0527123456',
    area: AREA, status: 'pending',
  });
  await announceOrderToDrivers(null, order);
  return pushes.flatMap((message) => message.tokens);
}

/**
 * The phones told so far, once [count] pushes arrived (or after [ms]): a
 * notification's push is sent without waiting (mobileNotifications.js),
 * so on a busy machine it lands a moment after the call returns.
 */
async function pushedPhones(count, ms = 3000) {
  const started = Date.now();
  while (pushes.length < count && Date.now() - started < ms) {
    await new Promise((r) => setTimeout(r, 25));
  }
  return pushes.flatMap((message) => message.tokens);
}

/** Waits for the fire-and-forget "seen" write after a request. */
async function seenAfter(id, moment, ms = 3000) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const at = await lastSeen(id);
    if (at && at.getTime() > moment.getTime()) return at;
    await new Promise((r) => setTimeout(r, 25));
  }
  return lastSeen(id);
}

test('signing in marks the driver as seen; signing out switches them to unavailable', async () => {
  const customer = await account('customer');
  const before = Date.now();
  const driver = await account('provider');
  const seen = await lastSeen(driver.id);
  assert.ok(seen && seen.getTime() >= before - 1000, 'signing in counts as using the app');
  assert.equal(await availableCount(customer), 1);
  assert.deepEqual(await phonesTold(customer), [driver.phone]);

  await driver.as(request(app).post('/api/auth/logout')).expect(200);
  const after = await User.findById(driver.id).select('isAvailable').lean();
  assert.equal(after.isAvailable, false, 'a signed-out driver is not receiving orders');
  assert.equal(await availableCount(customer), 0);
  assert.deepEqual(await phonesTold(customer), [], 'no new orders after signing out');

  // A customer signing out has nothing to switch off.
  const customerBefore = (await User.findById(customer.id).lean()).isAvailable;
  await customer.as(request(app).post('/api/auth/logout')).expect(200);
  assert.equal((await User.findById(customer.id).lean()).isAvailable, customerBefore);
});

test('a driver who has not opened the app for 24 hours drops out, and is back on opening it', async () => {
  const customer = await account('customer');
  const away = await account('provider');
  const around = await account('provider');
  await setLastSeen(away.id, new Date(Date.now() - 25 * HOUR));
  await setLastSeen(around.id, new Date(Date.now() - 23 * HOUR));

  assert.equal(await availableCount(customer), 1, 'only the driver seen in the last 24 hours');
  assert.deepEqual(await phonesTold(customer), [around.phone]);

  // Opening the app (any signed-in request) brings the driver back.
  const moment = new Date();
  await away.as(request(app).get('/api/auth/me')).expect(200);
  const seen = await seenAfter(away.id, moment);
  assert.ok(seen && seen.getTime() > moment.getTime(), 'the request marks the driver as seen');
  assert.equal(await availableCount(customer), 2);
  assert.deepEqual((await phonesTold(customer)).sort(), [around.phone, away.phone].sort());
});

test('the "seen" mark is written at most every 10 minutes', async () => {
  const driver = await account('provider');
  const recent = new Date(Date.now() - 5 * 60 * 1000);
  await setLastSeen(driver.id, recent);
  await driver.as(request(app).get('/api/auth/me')).expect(200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await lastSeen(driver.id)).getTime(), recent.getTime(), 'seen 5 minutes ago: not written again');

  const older = new Date(Date.now() - 11 * 60 * 1000);
  await setLastSeen(driver.id, older);
  const moment = new Date();
  await driver.as(request(app).get('/api/auth/me')).expect(200);
  assert.ok((await seenAfter(driver.id, moment)).getTime() > moment.getTime(), 'seen 11 minutes ago: written');
});

test('drivers from before this rule get a "last seen" on start, so nobody drops out at once', async () => {
  const now = new Date();
  const legacy = await User.create({
    fullName: 'Legacy Driver', email: 'legacy@example.test', password: 'x', role: 'provider',
    status: 'active', isAvailable: true, area: AREA, publicId: '79991',
    phoneNumbers: [{ number: '0599399991', primary: true }],
  });
  const lastWeek = new Date(now.getTime() - 7 * 24 * HOUR);
  const away = await User.create({
    fullName: 'Away Driver', email: 'away@example.test', password: 'x', role: 'provider',
    status: 'active', isAvailable: true, area: AREA, publicId: '79992', lastSeenAt: lastWeek,
    phoneNumbers: [{ number: '0599399992', primary: true }],
  });
  const customer = await User.create({
    fullName: 'Customer', email: 'c@example.test', password: 'x', role: 'customer',
    status: 'active', area: AREA, publicId: '79993',
    phoneNumbers: [{ number: '0599399993', primary: true }],
  });

  assert.equal(await backfillDriverLastSeen({ now }), 1);
  assert.equal((await lastSeen(legacy._id)).getTime(), now.getTime());
  assert.equal((await lastSeen(away._id)).getTime(), lastWeek.getTime(), 'a real "last seen" is kept');
  assert.equal(await lastSeen(customer._id), null, 'customers are left alone');
  assert.equal(await backfillDriverLastSeen({ now }), 0, 'running it again changes nothing');
});

test('a driver is warned once, 2 hours before dropping out; seen again, a later absence warns again', async () => {
  const due = await account('provider');
  const fresh = await account('provider');
  const gone = await account('provider');
  const off = await account('provider');
  const now = new Date();
  await setLastSeen(due.id, new Date(now.getTime() - 22.5 * HOUR));
  await setLastSeen(fresh.id, new Date(now.getTime() - 20 * HOUR));
  await setLastSeen(gone.id, new Date(now.getTime() - 25 * HOUR));
  await setLastSeen(off.id, new Date(now.getTime() - 23 * HOUR));
  await User.updateOne({ _id: off.id }, { $set: { isAvailable: false } });
  pushes.length = 0;

  assert.equal(await sendSeenReminders({ now }), 1, 'only the driver 22 to 24 hours away who still receives orders');
  const notes = await Notification.find({ type: 'availability_expiring' }).lean();
  assert.equal(notes.length, 1);
  assert.equal(String(notes[0].userId), String(due.id));
  assert.match(notes[0].body, /خلال ساعتين/);
  assert.deepEqual(await pushedPhones(1), [due.phone], 'a push reaches the phone too');

  // The next round does not warn again.
  assert.equal(await sendSeenReminders({ now: new Date(now.getTime() + 10 * 60 * 1000) }), 0);

  // Opening the app clears the warning; a new absence is warned again.
  const moment = new Date();
  await due.as(request(app).get('/api/auth/me')).expect(200);
  await seenAfter(due.id, moment);
  assert.equal((await User.findById(due.id).lean()).seenReminderAt, null);
  const later = new Date(Date.now() + 22.5 * HOUR);
  assert.equal(await sendSeenReminders({ now: later }), 1);
});
