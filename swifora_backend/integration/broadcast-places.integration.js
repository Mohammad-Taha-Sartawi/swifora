// A group message to a governorate or to villages of it, and one changed or
// taken back after it was sent (the owner, 2026-12-24), also in the middle
// of sending. The real routes and permission check, and what the apps read,
// on an in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-broadcast-places';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-broadcast-places';

const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const BroadcastMessage = require('../src/models/BroadcastMessage');
const BroadcastRecipient = require('../src/models/BroadcastRecipient');
const Notification = require('../src/models/Notification');
const PlaceChange = require('../src/models/PlaceChange');
const PushToken = require('../src/models/PushToken');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const User = require('../src/models/User');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { invalidateLocationCache, seedLocationCatalog } = require('../src/services/locationCatalog');
const { fixPlace, loadPlaceChanges } = require('../src/services/placeChanges');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');
const { describeActivity } = require('../src/services/activitySentence');

const NABLUS = 'نابلس';
const RAMALLAH = 'رام الله والبيرة';
const id = () => new mongoose.Types.ObjectId().toString();
const OWNER = { id: id(), fullName: 'صاحب المنصة', email: 'owner@example.test', isOwner: true, permissions: [] };
const SENDER = { id: id(), fullName: 'موظف الرسائل', email: 'sender@example.test', isOwner: false, permissions: ['broadcast.users', 'broadcast.view'] };
const VIEWER = { id: id(), fullName: 'موظف', email: 'viewer@example.test', isOwner: false, permissions: ['broadcast.view'] };
const MESSAGE = { title: 'تنبيه من سويفورا', body: 'الطريق مسكّرة اليوم.' };
const MODELS = [BroadcastMessage, BroadcastRecipient, Notification, PlaceChange, PushToken, StaffActivity, Store, User];

let replSet;
let app;
let admin = OWNER;
const told = [];
const pushes = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_broadcast_places'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  await seedLocationCatalog();
  invalidateLocationCache();
  setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      pushes.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
  app = express();
  app.set('io', { to: (room) => ({ emit: (event, data) => told.push({ room, event, data }) }) });
  app.use(express.json());
  app.use('/api/notifications', require('../src/routes/notifications'));
  app.use('/admin/broadcast', (req, _res, next) => { req.adminUser = admin; next(); }, requireAdminPermission, require('../src/routes/adminBroadcast'));
});

afterEach(async () => {
  admin = OWNER;
  // The pushes go after the answer: they end before the next test begins.
  await new Promise((resolve) => setTimeout(resolve, 50));
  told.length = 0;
  pushes.length = 0;
  await Promise.all(MODELS.map((model) => model.deleteMany({})));
  await loadPlaceChanges();
});

after(async () => {
  setMessagingClientForTesting(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

/** The pushes go after the answer: waits for [count] phones, 5 seconds at most. */
async function phones(count) {
  for (let i = 0; i < 250 && pushes.flatMap((push) => push.tokens).length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

let n = 0;
async function account(role, governorate, area, extra = {}) {
  n += 1;
  const user = await User.create({
    fullName: `حساب ${n}`, email: `${role}${n}@places.example.test`, password: 'x'.repeat(60), role, status: 'active',
    governorate, area, publicId: String(84000 + n), ...extra,
  });
  const token = jwt.sign({ id: user.id, role, sessionVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  user.app = (method, url) => request(app)[method](`/api/notifications${url}`).set('Authorization', `Bearer ${token}`);
  return user;
}
const send = (target, extra = {}) => request(app).post(`/admin/broadcast/${target}`).send({ ...MESSAGE, ...extra });
const counts = (target, place) => request(app).get(`/admin/broadcast/counts/${target}`).query(place);
const change = (sentId, body, target = 'users') => request(app).put(`/admin/broadcast/${target}/messages/${sentId}`).send(body);
const pull = (sentId, target = 'users') => request(app).post(`/admin/broadcast/${target}/messages/${sentId}/withdraw`).send({});
const history = async (target = 'users') => (await request(app).get(`/admin/broadcast/archive/${target}`).expect(200)).body.messages;
const gotIt = async (users) => Promise.all(users.map((user) => Notification.countDocuments({ userId: user._id })));
async function placeKey(governorate, index) {
  const res = await request(app).get('/admin/broadcast/places').expect(200);
  return res.body.governorates.find((row) => row.name === governorate).places.filter((place) => /^[A-Z]/.test(place.key))[index];
}

test('customers: a governorate by any of its names, or chosen places of it; everyone stays the default', async () => {
  const [first, second, third] = [await placeKey(NABLUS, 1), await placeKey(NABLUS, 2), await placeKey(NABLUS, 3)];
  const users = [
    await account('customer', NABLUS, first.key, { accountVerified: true }),
    await account('customer', 'Nablus', second.key),
    // An account from before the governorate was kept beside the place.
    await account('customer', '', first.key),
    await account('customer', RAMALLAH, 'Al-Bireh'),
    await account('customer', NABLUS, first.key, { status: 'blocked' }),
  ];

  assert.deepEqual((await counts('users').expect(200)).body, { all: 4, verified: 1, unverified: 3 });
  assert.deepEqual((await counts('users', { governorate: NABLUS }).expect(200)).body, { all: 3, verified: 1, unverified: 2 });
  assert.deepEqual((await counts('users', { governorate: NABLUS, area: first.key }).expect(200)).body, { all: 2, verified: 1, unverified: 1 });
  assert.deepEqual((await counts('users', { governorate: NABLUS, area: [first.key, second.key] }).expect(200)).body, { all: 3, verified: 1, unverified: 2 });

  const village = await send('users', { governorate: NABLUS, areas: [first.key, first.key] }).expect(200);
  assert.equal(village.body.count, 2);
  assert.match(village.body.message, new RegExp(`نابلس: ${first.name}`));
  assert.deepEqual(await gotIt(users), [1, 0, 1, 0, 0]);

  // With «موثّق» together.
  assert.equal((await send('users', { governorate: NABLUS, audience: 'verified' }).expect(200)).body.count, 1);
  assert.deepEqual(await gotIt(users), [2, 0, 1, 0, 0]);
  assert.equal((await send('users').expect(200)).body.count, 4);

  const none = await send('users', { governorate: NABLUS, areas: [third.key] }).expect(409);
  assert.equal(none.body.code, 'NO_RECIPIENTS');
  assert.match(none.body.message, new RegExp(third.name));

  assert.deepEqual((await history()).map((m) => [m.where, m.audience, m.recipientCount]), [
    ['', 'all', 4], [`محافظة ${NABLUS}`, 'verified', 1], [`${NABLUS}: ${first.name}`, 'all', 2],
  ]);
});

test('drivers go by their work area, stores by the place of the store', async () => {
  const [first, second] = [await placeKey(NABLUS, 1), await placeKey(NABLUS, 2)];
  const here = await account('provider', NABLUS, first.key);
  const whole = await account('provider', NABLUS, second.key, { governorateLevel: true });
  const there = await account('provider', NABLUS, second.key);
  assert.equal((await send('drivers', { governorate: NABLUS, areas: [first.key] }).expect(200)).body.count, 2);
  assert.deepEqual(await gotIt([here, whole, there]), [1, 1, 0]);

  // The store moved; its owner's own record still says the old place.
  const owner = await account('store', RAMALLAH, 'Al-Bireh');
  await Store.collection.insertOne({ userId: owner._id, name: 'متجر تجربة', governorate: NABLUS, area: first.key });
  assert.equal((await counts('stores', { governorate: RAMALLAH }).expect(200)).body.all, 0);
  assert.equal((await send('stores', { governorate: NABLUS }).expect(200)).body.count, 1);
});

test('a wrong place is refused, and never becomes everyone', async () => {
  const first = await placeKey(NABLUS, 1);
  await account('customer', NABLUS, first.key);
  for (const place of [
    { governorate: 'مكان' }, { governorate: { $ne: '' } }, { areas: [first.key] },
    { governorate: RAMALLAH, areas: [first.key] }, { governorate: NABLUS, areas: 'x' }, { governorate: NABLUS, areas: [{ $gt: '' }] },
  ]) {
    const res = await send('users', place).expect(400);
    assert.match(res.body.message, /[ء-ي]/, JSON.stringify(place));
  }
  await counts('users', { governorate: 'مكان' }).expect(400);
  assert.equal(await BroadcastMessage.countDocuments(), 0);
  assert.equal(await Notification.countDocuments(), 0);
});

test('a place whose name is fixed keeps its messages in the history under the new name', async () => {
  const first = await placeKey(NABLUS, 1);
  const customer = await account('customer', NABLUS, first.key);
  await send('users', { governorate: NABLUS, areas: [first.key] }).expect(200);
  const fixed = await fixPlace({ governorate: NABLUS, key: first.key, seenName: first.name, name: 'خربة التجربة', englishName: 'Test Hamlet' });
  assert.equal(fixed.moved, 1, 'the account; the message is not counted');
  assert.deepEqual((await BroadcastMessage.findOne().lean()).areas, ['Test Hamlet']);
  assert.equal((await history())[0].where, `${NABLUS}: خربة التجربة`);
  // An open page that still has the old name reaches the same people.
  assert.equal((await send('users', { governorate: NABLUS, areas: [first.key] }).expect(200)).body.count, 1);
  assert.deepEqual(await gotIt([customer]), [2]);
});

test('the main city\'s Arabic name fixed: a message to it still reaches both of its stored names', async () => {
  const people = [await account('provider', NABLUS, NABLUS), await account('provider', NABLUS, 'Nablus'), await account('provider', '', NABLUS)];
  await fixPlace({ governorate: NABLUS, key: 'Nablus', seenName: 'نابلس', name: 'مدينة نابلس' });
  const city = (await request(app).get('/admin/broadcast/places').expect(200)).body.governorates
    .find((row) => row.name === NABLUS).places.find((place) => place.name === 'مدينة نابلس');
  for (const area of [city.key, NABLUS, 'Nablus']) {
    assert.equal((await counts('drivers', { governorate: NABLUS, area }).expect(200)).body.all, 3, area);
  }
  assert.equal((await send('drivers', { governorate: NABLUS, areas: [city.key] }).expect(200)).body.count, 3);
  assert.deepEqual(await gotIt(people), [1, 1, 1]);
  assert.equal((await history('drivers'))[0].where, `${NABLUS}: مدينة نابلس`);
});

test('«عدّل النص»: the new text in the app, still read, still confirmed, and no new push', async () => {
  const [reader, other] = [await account('customer', NABLUS, 'Nablus'), await account('customer', RAMALLAH, 'Al-Bireh')];
  await PushToken.create({ userId: reader._id, token: 'phone-1', platform: 'android' });
  const { archiveId } = (await send('users').expect(200)).body;
  await phones(1);
  assert.equal(pushes.length, 1);

  const mine = (await reader.app('get', '/').expect(200)).body[0];
  assert.equal(mine.broadcastId, undefined, 'the link stays on the server');
  assert.equal(mine.broadcastVersion, undefined);
  await reader.app('put', `/${mine._id}/ack`).expect(200);
  await Notification.updateOne({ _id: mine._id }, { $set: { read: true } });
  told.length = 0;

  const seen = (await history())[0].version;
  await change(archiveId, { title: 'عنوان جديد', body: 'نص مصحّح', seen }).expect(200);
  const after = (await reader.app('get', '/').expect(200)).body[0];
  assert.deepEqual([after._id, after.title, after.body, after.read], [mine._id, 'عنوان جديد', 'نص مصحّح', true]);
  assert.ok(after.acknowledgedAt, 'its window does not open again');
  assert.equal((await other.app('get', '/').expect(200)).body[0].body, 'نص مصحّح');
  assert.equal((await other.app('get', '/unread-count').expect(200)).body.count, 1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(pushes.length, 1);
  assert.equal(told.length, 0);

  // The same press twice, an older page, nothing changed, an empty text.
  assert.equal((await change(archiveId, { title: 'ثالث', body: 'x', seen }).expect(409)).body.code, 'CHANGED');
  await change(archiveId, { title: 'ثالث', body: 'x' }).expect(409);
  await change(archiveId, { title: 'عنوان جديد', body: 'نص مصحّح', seen: seen + 1 }).expect(400);
  await change(archiveId, { title: ' ', body: 'x', seen: seen + 1 }).expect(400);
  const [row] = await history();
  assert.equal(row.editedByName, OWNER.fullName);
  assert.ok(row.editedAt && !row.withdrawnAt && row.canChange);

  const line = await StaffActivity.findOne({ action: 'تعديل نص رسالة جماعية', success: true }).lean();
  assert.match(describeActivity(line).headline, /تعديل نص رسالة جماعية للزبائن: «عنوان جديد»/);
  assert.deepEqual(line.changes.map((c) => [c.label, c.from]), [['العنوان', MESSAGE.title], ['النص', MESSAGE.body]]);
});

test('«اسحب الرسالة»: gone from the app, the unread number right, nobody later sees it; twice is refused', async () => {
  const user = await account('customer', NABLUS, 'Nablus');
  await Notification.create({ userId: user._id, type: 'order_edited', title: 'غيرها', body: 'بتضل', push: false });
  const { archiveId } = (await send('users').expect(200)).body;
  const kept = (await send('users', { title: 'ثانية' }).expect(200)).body.archiveId;
  assert.equal((await user.app('get', '/unread-count').expect(200)).body.count, 3);
  told.length = 0;

  const both = await Promise.all([pull(archiveId), pull(archiveId)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  assert.deepEqual((await user.app('get', '/').expect(200)).body.map((row) => row.title).sort(), ['ثانية', 'غيرها'].sort());
  assert.deepEqual(told.filter((e) => e.event === 'notification_count').at(-1), { room: `user:${user._id}`, event: 'notification_count', data: { unreadCount: 2 } });
  assert.equal(told.some((e) => e.event === 'broadcast'), false);

  const later = await account('customer', NABLUS, 'Nablus');
  assert.equal((await later.app('get', '/').expect(200)).body.length, 0);
  assert.equal((await change(archiveId, { title: 'أ', body: 'ب', seen: 1 }).expect(409)).body.code, 'WITHDRAWN');
  const row = (await history()).find((m) => m._id === archiveId);
  assert.equal(row.withdrawnByName, OWNER.fullName);
  assert.equal(row.canChange, false);
  assert.equal((await history()).find((m) => m._id === kept).canChange, true);
  assert.ok(await StaffActivity.exists({ action: 'سحب رسالة جماعية', success: true }));
});

test('messages from before, old ones, another group\'s and one account\'s are not offered', async () => {
  const user = await account('customer', NABLUS, 'Nablus');
  const old = await BroadcastMessage.collection.insertOne({ target: 'users', recipientId: null, ...MESSAGE, recipientCount: 1, sentAt: new Date() });
  await Notification.create({ userId: user._id, type: 'broadcast', ...MESSAGE, pinned: true, push: false });
  assert.equal((await history())[0].canChange, false);
  assert.equal((await history())[0].where, '');
  assert.equal((await pull(old.insertedId).expect(409)).body.code, 'TOO_OLD');
  assert.deepEqual(await gotIt([user]), [1]);

  const { archiveId } = (await send('users').expect(200)).body;
  await pull(archiveId, 'drivers').expect(404);
  await BroadcastMessage.updateOne({ _id: archiveId }, { $set: { sentAt: new Date(Date.now() - (7 * 24 + 1) * 60 * 60 * 1000) } });
  assert.equal((await pull(archiveId).expect(409)).body.code, 'TOO_OLD');

  const alone = await request(app).post(`/admin/broadcast/users/to/${user._id}`).send(MESSAGE).expect(200);
  await pull(alone.body.archiveId).expect(404);
  await pull('x').expect(404);
});

/** Runs [act] just after a group of copies was written, while the rest wait. */
async function whileSending(act) {
  const people = Array.from({ length: 1100 }, (_, i) => ({
    fullName: `ز ${i}`, email: `crowd${i}@places.example.test`, password: 'x', role: 'customer', status: 'active', governorate: NABLUS, area: 'Nablus', publicId: String(700000 + i),
  }));
  await User.collection.insertMany(people);
  await PushToken.collection.insertMany([0, 1099].map((i) => ({ userId: people[i]._id, token: `crowd-${i}`, platform: 'android' })));
  const original = Notification.insertMany;
  let groups = 0;
  Notification.insertMany = async function insertMany(...args) {
    const result = await original.apply(this, args);
    groups += 1;
    if (groups === 2) await act(String((await BroadcastMessage.findOne().lean())._id));
    return result;
  };
  try {
    const res = await send('users');
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { res, groups };
  } finally {
    Notification.insertMany = original;
  }
}

test('taken back in the middle of sending: it stops, and no copy is left', async () => {
  const { res, groups } = await whileSending((sentId) => pull(sentId).expect(200));
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'WITHDRAWN');
  assert.equal(groups, 2, 'the last group was never written');
  assert.equal(await Notification.countDocuments(), 0);
  assert.equal(pushes.length, 0);
});

test('taken back in the middle: the ones who had it already get their unread number back, whoever removes the copies', async () => {
  // The removal has marked the message and not reached the copies yet; the
  // sending meets the mark first and removes them itself.
  let mark;
  const { res } = await whileSending((sentId) => {
    mark = sentId;
    return BroadcastMessage.updateOne({ _id: sentId }, { $set: { withdrawnAt: new Date() } });
  });
  assert.equal(res.body.code, 'WITHDRAWN');
  assert.equal(await Notification.countDocuments({ broadcastId: mark }), 0);
  const last = new Map(told.filter((e) => e.event === 'notification_count').map((e) => [e.room, e.data.unreadCount]));
  assert.equal(last.size, 1000, 'everyone it had reached');
  assert.deepEqual([...new Set(last.values())], [0]);
  assert.equal(pushes.length, 0);
});

test('taken back just after the last group: no push goes, and it is not said to be sent', async () => {
  const user = await account('customer', NABLUS, 'Nablus');
  await PushToken.create({ userId: user._id, token: 'phone-9', platform: 'android' });
  // The mark lands after the unread numbers were read, before they are told.
  const original = Notification.aggregate;
  let first = true;
  Notification.aggregate = async function aggregate(...args) {
    const rows = await original.apply(this, args);
    if (first) await BroadcastMessage.updateMany({}, { $set: { withdrawnAt: new Date() } });
    first = false;
    return rows;
  };
  try {
    assert.equal((await send('users').expect(409)).body.code, 'WITHDRAWN');
  } finally {
    Notification.aggregate = original;
  }
  assert.deepEqual(await gotIt([user]), [0]);
  assert.equal(told.filter((e) => e.event === 'notification_count').at(-1).data.unreadCount, 0);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(pushes.length, 0);
});

test('changed in the middle of sending: everyone has the new text, once, and the push has it too', async () => {
  const { res } = await whileSending((sentId) => change(sentId, { title: 'المصحّح', body: 'النص الصحيح', seen: 1 }).expect(200));
  assert.equal(res.status, 200);
  assert.equal(res.body.count, 1100);
  assert.equal(await Notification.countDocuments(), 1100);
  assert.equal(await Notification.countDocuments({ title: 'المصحّح', body: 'النص الصحيح' }), 1100);
  await phones(2);
  assert.deepEqual([...new Set(pushes.map((push) => push.notification.title))], ['المصحّح']);
  assert.equal(pushes.flatMap((push) => push.tokens).length, 2);
});

test('who may: as sending to that group; the list of names is for everyone signed in', async () => {
  await account('customer', NABLUS, 'Nablus');
  await account('provider', NABLUS, 'Nablus');
  const customers = (await send('users').expect(200)).body.archiveId;
  const drivers = (await send('drivers').expect(200)).body.archiveId;
  admin = VIEWER;
  await request(app).get('/admin/broadcast/places').expect(200);
  await pull(customers).expect(403);
  await change(customers, { title: 'أ', body: 'ب', seen: 1 }).expect(403);
  admin = SENDER;
  await pull(drivers, 'drivers').expect(403);
  await change(customers, { title: 'أ', body: 'ب', seen: 1 }).expect(200);
  await pull(customers).expect(200);
  assert.equal(await Notification.countDocuments(), 1);
});
