// Working hours that act (owner 2026-12-16): a driver sets «مواعيد دوامي»
// and turns on «شغّل توفري تلقائياً»: available when a range starts,
// unavailable when it ends; a store does the same with its hours and
// «افتح وسكّر تلقائياً». Only the starts and ends act, so the account's own
// switch still works in between; a frozen or blocked account is never
// switched on. The real app routes and the sweep (services/workHours.js) on
// a real MongoDB (in-memory replica set), at fixed moments.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-work-hours';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-work-hours';

const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');
const { runWorkHoursSweep } = require('../src/services/workHours');

const PASSWORD = 'Cedar!River2026#Hours';
const RAMALLAH = 'رام الله والبيرة';

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_work_hours'));
  await Promise.all([User.createIndexes(), Store.createIndexes(), StoreSection.createIndexes(), AppFeature.createIndexes()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', { to: () => ({ emit: () => {} }), in: () => ({ disconnectSockets: () => {} }) });
  app.use(express.json());
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/stores', require('../src/routes/stores'));
});

afterEach(async () => {
  await Promise.all([User.deleteMany({}), Store.deleteMany({}), StoreSection.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.7.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role, extra = {}) {
  accountCount += 1;
  const user = await User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@work-hours.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(91000 + accountCount),
    ...(role === 'provider' ? { isAvailable: false } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role });
  assert.equal(login.status, 200, login.text);
  const as = (call) => call.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { user, as };
}

async function makeStore({ open = false } = {}) {
  const section = await StoreSection.create({ name: `مطاعم ${accountCount}` });
  const owner = await account('store');
  const store = await Store.create({
    userId: owner.user._id,
    name: 'مطعم الزيتون',
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open,
  });
  return { store, owner, as: owner.as };
}

const range = (start, end) => ({ from: start, to: end });
const week = (days = {}) => Array.from({ length: 7 }, (_, index) => days[index] || []);
// Every minute of every day (00:00–12:00 then 12:00–midnight).
const ALWAYS = week(Object.fromEntries(Array.from({ length: 7 }, (_, index) => [index, [range('00:00', '12:00'), range('12:00', '00:00')]])));
// Wednesday (index 4) 09:00–13:00 only.
const WEDNESDAY_MORNING = week({ 4: [range('09:00', '13:00')] });
// Moments on Wednesday 2026-12-16 in Palestine (UTC+2 in December).
const wednesday = (time) => new Date(`2026-12-16T${time}:00+02:00`);

const driverNow = async (id) => User.findById(id).select('isAvailable workHours').lean();
const storeNow = async (id) => Store.findById(id).select('open autoOpen').lean();

// ------------------------------------------------------------------
// Drivers
// ------------------------------------------------------------------
test('a driver saves hours; with auto on they apply at once', async () => {
  const driver = await account('provider');
  const fresh = await driver.as(request(app).get('/api/provider/work-hours')).expect(200);
  assert.deepEqual(fresh.body, { hours: null, auto: false, isAvailable: false });

  // Auto needs hours.
  const none = await driver.as(request(app).put('/api/provider/work-hours')).send({ hours: null, auto: true });
  assert.equal(none.status, 400);
  assert.equal(none.body.code, 'HOURS_REQUIRED');
  // Not valid hours, or no answer for auto: refused.
  assert.equal((await driver.as(request(app).put('/api/provider/work-hours')).send({ hours: [], auto: false })).status, 400);
  assert.equal((await driver.as(request(app).put('/api/provider/work-hours')).send({ hours: ALWAYS })).status, 400);

  // Saved without auto: only kept, the switch does not move.
  const kept = await driver.as(request(app).put('/api/provider/work-hours')).send({ hours: ALWAYS, auto: false }).expect(200);
  assert.equal(kept.body.auto, false);
  assert.equal(kept.body.isAvailable, false);

  // Auto on inside the hours: available now.
  const on = await driver.as(request(app).put('/api/provider/work-hours')).send({ hours: ALWAYS, auto: true }).expect(200);
  assert.deepEqual(on.body.hours[0], [range('00:00', '12:00'), range('12:00', '00:00')]);
  assert.equal(on.body.auto, true);
  assert.equal(on.body.isAvailable, true);

  // Every day closed, auto on: unavailable now.
  const off = await driver.as(request(app).put('/api/provider/work-hours')).send({ hours: week(), auto: true }).expect(200);
  assert.equal(off.body.isAvailable, false);

  // Only a driver.
  const customer = await account('customer');
  assert.equal((await customer.as(request(app).get('/api/provider/work-hours'))).status, 403);
});

test('the driver is switched at each start and end only; their own switch works in between', async () => {
  const driver = await account('provider', {
    workHours: { hours: WEDNESDAY_MORNING, auto: true, lastAuto: false },
  });

  // Before the start: nothing.
  await runWorkHoursSweep({ now: wednesday('08:59') });
  assert.equal((await driverNow(driver.user._id)).isAvailable, false);

  // The start: on.
  assert.deepEqual(await runWorkHoursSweep({ now: wednesday('09:00') }), { drivers: 1, stores: 0 });
  assert.equal((await driverNow(driver.user._id)).isAvailable, true);

  // The driver stops early; the next rounds leave it so.
  await driver.as(request(app).put('/api/provider/availability')).send({ available: false }).expect(200);
  assert.deepEqual(await runWorkHoursSweep({ now: wednesday('10:30') }), { drivers: 0, stores: 0 });
  assert.equal((await driverNow(driver.user._id)).isAvailable, false);

  // The end: off (already off), and the driver may turn on afterwards.
  await runWorkHoursSweep({ now: wednesday('13:00') });
  await driver.as(request(app).put('/api/provider/availability')).send({ available: true }).expect(200);
  await runWorkHoursSweep({ now: wednesday('15:00') });
  const after = await driverNow(driver.user._id);
  assert.equal(after.isAvailable, true);
  assert.equal(after.workHours.lastAuto, false);

  // Without auto nothing moves.
  await User.updateOne({ _id: driver.user._id }, { $set: { 'workHours.auto': false } });
  await runWorkHoursSweep({ now: wednesday('10:00') });
  await runWorkHoursSweep({ now: wednesday('14:00') });
  assert.equal((await driverNow(driver.user._id)).isAvailable, true);
});

test('a frozen or blocked driver is not switched on, but is switched off', async () => {
  const frozen = await account('provider', {
    workHours: { hours: WEDNESDAY_MORNING, auto: true, lastAuto: false },
    commissionBilling: { frozenAt: new Date('2026-12-10T00:00:00Z') },
  });
  const blocked = await account('provider', {
    workHours: { hours: WEDNESDAY_MORNING, auto: true, lastAuto: false },
  });
  await User.updateOne({ _id: blocked.user._id }, { $set: { status: 'blocked' } });

  await runWorkHoursSweep({ now: wednesday('09:00') });
  for (const id of [frozen.user._id, blocked.user._id]) {
    const now = await driverNow(id);
    assert.equal(now.isAvailable, false);
    // The start is counted: it does not come on later in the range.
    assert.equal(now.workHours.lastAuto, true);
  }

  await User.updateOne({ _id: frozen.user._id }, { $set: { isAvailable: true } });
  await runWorkHoursSweep({ now: wednesday('13:00') });
  assert.equal((await driverNow(frozen.user._id)).isAvailable, false);
});

// ------------------------------------------------------------------
// Stores
// ------------------------------------------------------------------
test('a store turns on auto with its hours: it opens or closes at once', async () => {
  const { store, as } = await makeStore({ open: false });

  const refused = await as(request(app).put('/api/stores/me/hours')).send({ hours: null, auto: true });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, 'HOURS_REQUIRED');
  assert.equal((await as(request(app).put('/api/stores/me/hours')).send({ hours: ALWAYS, auto: 'yes' })).status, 400);

  const on = await as(request(app).put('/api/stores/me/hours')).send({ hours: ALWAYS, auto: true }).expect(200);
  assert.equal(on.body.auto, true);
  assert.equal(on.body.open, true);
  const me = await as(request(app).get('/api/stores/me')).expect(200);
  assert.equal(me.body.store.autoOpen, true);
  assert.equal(me.body.store.open, true);

  // Hours sent again without auto: auto stays as it was.
  const again = await as(request(app).put('/api/stores/me/hours')).send({ hours: week() }).expect(200);
  assert.equal(again.body.auto, true);
  assert.equal(again.body.open, false);

  // Hours cleared: auto off, the switch left as it is.
  const cleared = await as(request(app).put('/api/stores/me/hours')).send({ hours: null }).expect(200);
  assert.deepEqual(cleared.body, { hours: null, auto: false, open: false });
  assert.equal((await storeNow(store._id)).autoOpen.enabled, false);
});

test('a store opens at the start and closes at the end; its own switch works in between', async () => {
  const { store, as } = await makeStore({ open: false });
  await Store.updateOne({ _id: store._id }, { $set: { hours: WEDNESDAY_MORNING, autoOpen: { enabled: true, lastAuto: false } } });

  const told = [];
  const io = { to: (room) => ({ emit: (event) => told.push(`${room} ${event}`) }) };
  assert.deepEqual(await runWorkHoursSweep({ now: wednesday('09:00'), io }), { drivers: 0, stores: 1 });
  assert.equal((await storeNow(store._id)).open, true);
  // Its app is told, and reloads the switch.
  assert.deepEqual(told, [`user:${store.userId} account_changed`]);

  // The store closes for a while; the next round leaves it closed.
  await as(request(app).put('/api/stores/me/open')).send({ open: false }).expect(200);
  await runWorkHoursSweep({ now: wednesday('11:00') });
  assert.equal((await storeNow(store._id)).open, false);
  await as(request(app).put('/api/stores/me/open')).send({ open: true }).expect(200);

  // The end: closed.
  assert.deepEqual(await runWorkHoursSweep({ now: wednesday('13:00') }), { drivers: 0, stores: 1 });
  assert.equal((await storeNow(store._id)).open, false);
});

test('a store frozen for its bill, or whose owner is blocked, is not opened', async () => {
  const billed = await makeStore({ open: false });
  await Store.updateOne({ _id: billed.store._id }, {
    $set: { hours: WEDNESDAY_MORNING, autoOpen: { enabled: true, lastAuto: false }, 'billing.frozenAt': new Date('2026-12-10T00:00:00Z') },
  });
  const blocked = await makeStore({ open: false });
  await Store.updateOne({ _id: blocked.store._id }, { $set: { hours: WEDNESDAY_MORNING, autoOpen: { enabled: true, lastAuto: false } } });
  await User.updateOne({ _id: blocked.owner.user._id }, { $set: { status: 'blocked' } });

  await runWorkHoursSweep({ now: wednesday('09:00') });
  assert.equal((await storeNow(billed.store._id)).open, false);
  assert.equal((await storeNow(blocked.store._id)).open, false);
  assert.equal((await storeNow(blocked.store._id)).autoOpen.lastAuto, true);
});
