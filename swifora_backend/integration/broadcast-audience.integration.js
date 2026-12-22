// Group messages by «موثّق» (the owner, 2026-12-22): to all drivers,
// customers or stores, to the verified ones (blue badge) only, or to the
// others only. Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-broadcast-audience';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-broadcast-audience';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Notification = require('../src/models/Notification');
const BroadcastMessage = require('../src/models/BroadcastMessage');
const { ruleFor, requiredPermission } = require('../src/services/adminPermissions');

let replSet;
let app;
const told = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_broadcast_audience'));
  await Promise.all([User.createIndexes(), Notification.createIndexes(), BroadcastMessage.createIndexes()]);
  app = express();
  app.set('io', { to: (room) => ({ emit: (event) => told.push(`${room} ${event}`) }) });
  app.use(express.json());
  // The admin session, CSRF and permission checks have their own tests.
  app.use('/admin/broadcast', require('../src/routes/adminBroadcast'));
});

afterEach(async () => {
  told.length = 0;
  await Promise.all([User.deleteMany({}), Notification.deleteMany({}), BroadcastMessage.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role, extra = {}) {
  n += 1;
  return User.create({
    fullName: `حساب ${n}`,
    email: `${role}${n}@audience.example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    publicId: String(81000 + n),
    ...extra,
  });
}

const MESSAGE = { title: 'تنبيه من سويفورا', body: 'يرجى تحديث التطبيق لآخر نسخة.' };
const toAll = (target, extra = {}) => request(app).post(`/admin/broadcast/${target}`).send({ ...MESSAGE, ...extra });
const received = async (user) => Notification.countDocuments({ userId: user._id, type: 'broadcast' });

test('drivers: everyone, the verified only, or the others only', async () => {
  const blue = await account('provider', { accountVerified: true });
  const plain = await account('provider');
  const frozen = await account('provider', { accountVerified: true, status: 'blocked' });
  const customer = await account('customer', { accountVerified: true });

  const counts = await request(app).get('/admin/broadcast/counts/drivers').expect(200);
  assert.deepEqual(counts.body, { all: 2, verified: 1, unverified: 1 });

  const verified = await toAll('drivers', { audience: 'verified' }).expect(200);
  assert.equal(verified.body.count, 1);
  assert.equal(verified.body.audience, 'verified');
  assert.match(verified.body.message, /موثّق/);
  assert.deepEqual([await received(blue), await received(plain), await received(frozen), await received(customer)], [1, 0, 0, 0]);

  const unverified = await toAll('drivers', { audience: 'unverified' }).expect(200);
  assert.equal(unverified.body.count, 1);
  assert.deepEqual([await received(blue), await received(plain)], [1, 1]);

  // As before: no choice = everyone.
  const all = await toAll('drivers').expect(200);
  assert.equal(all.body.count, 2);
  assert.deepEqual([await received(blue), await received(plain)], [2, 2]);

  const archive = await request(app).get('/admin/broadcast/archive/drivers').expect(200);
  assert.deepEqual(archive.body.messages.map((m) => [m.audience, m.recipientCount]), [['all', 2], ['unverified', 1], ['verified', 1]]);
});

test('customers and stores have the same three choices', async () => {
  await account('customer', { accountVerified: true });
  await account('customer');
  await account('customer');
  await account('store');
  const users = await request(app).get('/admin/broadcast/counts/users').expect(200);
  assert.deepEqual(users.body, { all: 3, verified: 1, unverified: 2 });
  assert.equal((await toAll('users', { audience: 'unverified' }).expect(200)).body.count, 2);
  const stores = await request(app).get('/admin/broadcast/counts/stores').expect(200);
  assert.deepEqual(stores.body, { all: 1, verified: 0, unverified: 1 });
});

test('nobody in the group: nothing is sent or archived; a wrong choice is refused', async () => {
  await account('store');
  const none = await toAll('stores', { audience: 'verified' }).expect(409);
  assert.equal(none.body.code, 'NO_RECIPIENTS');
  assert.equal(await BroadcastMessage.countDocuments(), 0);
  assert.equal(await Notification.countDocuments(), 0);

  for (const audience of ['everyone', { $ne: 'x' }, 5]) {
    await toAll('stores', { audience }).expect(400);
  }
  assert.equal(await Notification.countDocuments(), 0);
});

test('the counts need the archive permission', () => {
  assert.equal(requiredPermission(ruleFor('GET', '/admin/broadcast/counts/drivers')), 'broadcast.view');
});
