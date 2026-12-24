// A message to one account (owner 2026-12-16): from the account's page in
// the dashboard, the same message as «رسالة لكل السائقين / الزبائن /
// المتاجر», to this account only. Its app gets it as every broadcast (the
// notification, the live window, the push); it is listed on the account's
// page and not in the archive of messages to everyone. Real HTTP,
// in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-one-account-message';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-one-account-message';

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
  await mongoose.connect(replSet.getUri('swifora_one_account_message'));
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
    email: `${role}${n}@one-message.example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    publicId: String(81000 + n),
    ...extra,
  });
}

const send = (target, id, body) => request(app).post(`/admin/broadcast/${target}/to/${id}`).send(body);
const MESSAGE = { title: 'تنبيه من سويفورا', body: 'يرجى تحديث التطبيق لآخر نسخة.' };

test('the message reaches this account only, as a broadcast', async () => {
  const driver = await account('provider');
  const other = await account('provider');

  const res = await send('drivers', driver._id, MESSAGE).expect(200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.count, 1);
  assert.match(res.body.message, new RegExp(driver.fullName));

  // The same notification as a message to everyone: pinned, type broadcast.
  const notes = await Notification.find({}).lean();
  assert.equal(notes.length, 1);
  assert.equal(String(notes[0].userId), String(driver._id));
  assert.equal(notes[0].type, 'broadcast');
  assert.equal(notes[0].pinned, true);
  assert.equal(notes[0].title, MESSAGE.title);
  // Its open app shows the broadcast window; nobody else is told.
  assert.ok(told.includes(`user:${driver._id} broadcast`));
  assert.ok(!told.some((line) => line.startsWith(`user:${other._id}`)));

  // Listed on its page; not in the archive of messages to everyone.
  const list = await request(app).get(`/admin/broadcast/to/${driver._id}`).expect(200);
  assert.equal(list.body.messages.length, 1);
  assert.equal(list.body.messages[0].body, MESSAGE.body);
  assert.equal((await request(app).get(`/admin/broadcast/to/${other._id}`).expect(200)).body.messages.length, 0);
  await request(app).post('/admin/broadcast/drivers').send({ title: 'للجميع', body: 'رسالة لكل السائقين' }).expect(200);
  const archive = await request(app).get('/admin/broadcast/archive/drivers').expect(200);
  assert.deepEqual(archive.body.messages.map((message) => message.title), ['للجميع']);
  assert.equal((await request(app).get(`/admin/broadcast/to/${driver._id}`).expect(200)).body.messages.length, 1);
});

test('the account must be of that kind, active, and the message valid', async () => {
  const customer = await account('customer');
  const store = await account('store');
  const blocked = await account('customer', { status: 'blocked' });

  // The kind must match: a customer is not reached as a driver.
  assert.equal((await send('drivers', customer._id, MESSAGE)).status, 404);
  assert.equal((await send('stores', store._id, MESSAGE)).status, 200);
  assert.equal((await send('users', customer._id, MESSAGE)).status, 200);
  // A frozen account cannot open the app: refused, nothing kept.
  const frozen = await send('users', blocked._id, MESSAGE);
  assert.equal(frozen.status, 409);
  assert.equal(frozen.body.code, 'ACCOUNT_NOT_ACTIVE');
  // No title, too long, a bad id, an unknown kind.
  assert.equal((await send('users', customer._id, { body: 'نص' })).body.success, false);
  assert.equal((await send('users', customer._id, { title: 'ع', body: 'ن'.repeat(2001) })).status, 400);
  assert.equal((await send('users', 'not-an-id', MESSAGE)).status, 400);
  assert.equal((await send('everyone', customer._id, MESSAGE)).status, 400);
  assert.equal(await BroadcastMessage.countDocuments({}), 2);
});

test('a permission of its own, apart from a message to everyone of that kind', () => {
  const needs = (method, url) => {
    const matched = ruleFor(method, url);
    assert.ok(matched, url);
    return requiredPermission(matched);
  };
  const ID = '507f1f77bcf86cd799439011';
  assert.equal(needs('POST', `/admin/broadcast/drivers/to/${ID}`), 'broadcast.oneDriver');
  assert.equal(needs('POST', `/admin/broadcast/stores/to/${ID}`), 'broadcast.oneStore');
  assert.equal(needs('POST', `/admin/broadcast/users/to/${ID}`), 'broadcast.oneUser');
  assert.equal(ruleFor('POST', `/admin/broadcast/users/to/${ID}`).rule.action, 'إرسال رسالة لحساب واحد');
  assert.equal(needs('GET', `/admin/broadcast/to/${ID}`), 'broadcast.view');
});
