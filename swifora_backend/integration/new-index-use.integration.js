// The partial indexes made on 2026-12-24 (models Notification, User,
// AccountChange, DriverNameRequest) are really used: MongoDB leaves a partial
// index aside, and reads the whole collection, when a query does not say what
// the index's own filter says. The real services run here on a real MongoDB
// (in-memory) that writes down how it answered each of their queries.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const AccountChange = require('../src/models/AccountChange');
const BroadcastMessage = require('../src/models/BroadcastMessage');
const DriverNameRequest = require('../src/models/DriverNameRequest');
const Notification = require('../src/models/Notification');
const User = require('../src/models/User');
const { driverPhoneChanges, markPhoneChangesSeen } = require('../src/services/accountChanges');
const { changeText, deliver, withdraw } = require('../src/services/broadcastDelivery');
const { isoDay } = require('../src/services/displayTime');
const { expiredLicenceFilter, licenceSoonFilter, runLicenceReminders } = require('../src/services/driverLicence');
const { stoppedDriverIds } = require('../src/services/driverStops');
const { runPapersRound } = require('../src/services/papersDue');
const { driverPapersWaiting } = require('../src/services/driverWaiting');
const { requestName, waitingNameOf } = require('../src/services/driverNameRequests');
const { endTimedFreezes } = require('../src/services/timedFreeze');

const DAY = 24 * 60 * 60 * 1000;
const OTHERS = 300;
const id = () => new mongoose.Types.ObjectId();
let mongoServer;
let n = 0;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_new_index_use'));
  await Promise.all([AccountChange, BroadcastMessage, DriverNameRequest, Notification, User].map((model) => model.createIndexes()));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([AccountChange, BroadcastMessage, DriverNameRequest, Notification, User].map((model) => model.deleteMany({})));
});

function drivers(count, extra = {}) {
  return User.insertMany(Array.from({ length: count }, () => {
    n += 1;
    return {
      fullName: `سائق ${n}`, email: `driver${n}@example.test`, password: 'x', role: 'provider', status: 'active',
      publicId: String(70000 + n), governorate: 'نابلس', area: 'حوارة', ...extra,
    };
  }));
}

/** What [work] answers, and how MongoDB read [Model]'s collection for it: [{ how, read }]. */
async function watch(Model, work) {
  const { db } = mongoose.connection;
  await db.command({ profile: 0 });
  await db.dropCollection('system.profile').catch(() => {});
  await db.command({ profile: 2 });
  const answer = await work();
  await db.command({ profile: 0 });
  const rows = await db.collection('system.profile')
    .find({ ns: `${db.databaseName}.${Model.collection.name}`, planSummary: { $exists: true } }).toArray();
  return { answer, reads: rows.map((row) => ({ how: row.planSummary, read: row.docsExamined ?? 0 })) };
}

/** All of [reads] went through an index, one of them [index], and read [most] documents at most. */
function byIndex(reads, index, most) {
  const seen = JSON.stringify(reads);
  assert.ok(reads.some(({ how }) => how.includes(`{ ${index}`)), `${index} not used: ${seen}`);
  assert.ok(reads.every(({ how, read }) => !how.includes('COLLSCAN') && read <= most), seen);
}

/** A group message that 5 people got, among the notifications of others. */
async function sentMessage() {
  await Notification.insertMany(Array.from({ length: OTHERS }, () => ({ userId: id(), type: 'account_status', title: 'غيرها', body: 'غيرها' })));
  const message = await BroadcastMessage.create({ title: 'عنوان', body: 'نص', target: 'users', textVersion: 1 });
  await deliver(null, Array.from({ length: 5 }, () => ({ _id: id() })), message);
  return message;
}

test('a group message changed or taken back: only its own copies are read', async () => {
  const message = await sentMessage();
  const edited = await watch(Notification, () => changeText(message, { title: 'جديد', body: 'نص جديد', seen: 1 }));
  byIndex(edited.reads, 'broadcastId: 1', 5);
  assert.equal(await Notification.countDocuments({ title: 'جديد' }), 5);

  const back = await watch(Notification, () => withdraw(edited.answer, {}));
  assert.equal(back.answer, 5);
  byIndex(back.reads, 'broadcastId: 1', 5);
  assert.equal(await Notification.countDocuments(), OTHERS);
});

test('a group message taken back while it is being sent: the same', async () => {
  const message = await sentMessage();
  await BroadcastMessage.updateOne({ _id: message._id }, { $set: { withdrawnAt: new Date() } });
  const { answer, reads } = await watch(Notification, () => deliver(null, [{ _id: id() }], message));
  assert.equal(answer, false);
  byIndex(reads, 'broadcastId: 1', 5);
  assert.equal(await Notification.countDocuments(), OTHERS);
});

test('the two indexes keep only what they are for: the other notifications and accounts are not in them', async () => {
  await sentMessage();
  await drivers(3);
  await drivers(2, { status: 'blocked', frozenUntil: new Date() });
  const kept = async (Model) => (await mongoose.connection.db.command({ validate: Model.collection.name })).keysPerIndex;
  assert.equal((await kept(Notification)).broadcastId_1, 5);
  assert.equal((await kept(User)).frozenUntil_1, 2);
});

test('the round of the timed freezes reads the accounts whose time is over, and no other', async () => {
  await drivers(OTHERS);
  await drivers(5, { status: 'blocked', frozenUntil: new Date(Date.now() + DAY) });
  await drivers(2, { status: 'blocked', frozenUntil: new Date(Date.now() - DAY) });
  const { answer, reads } = await watch(User, () => endTimedFreezes());
  assert.equal(answer, 2);
  byIndex(reads, 'frozenUntil: 1', 2);
});

test('the licences: who is told, whose ran out and the lists read the written days alone', async () => {
  const now = new Date();
  await drivers(OTHERS);
  await drivers(3, { licenseExpiresOn: '2020-01-01', licenseNoticeStage: 'expired' });
  await drivers(4, { licenseExpiresOn: isoDay(new Date(now.getTime() + 20 * DAY)) });
  const real = { role: 'provider', deleted: { $ne: true }, demoKitId: null };
  for (const [work, found] of [
    [() => User.find({ ...real, ...expiredLicenceFilter(now) }).sort({ licenseExpiresOn: 1, _id: 1 }).lean(), 3],
    [() => User.find({ ...real, ...licenceSoonFilter(now) }).sort({ licenseExpiresOn: 1, _id: 1 }).lean(), 4],
  ]) {
    const { answer, reads } = await watch(User, work);
    assert.equal(answer.length, found);
    byIndex(reads, 'licenseExpiresOn: 1', found);
  }
  const told = await watch(User, () => runLicenceReminders({ now }));
  assert.equal(told.answer, 4);
  byIndex(told.reads, 'licenseExpiresOn: 1', 7);
});

test('the papers\' day: who it stops, the round and the stopped list read those with a day alone', async () => {
  const now = new Date();
  await drivers(OTHERS);
  await drivers(2, { licenseExpiresOn: '2020-01-01' });
  const due = { day: isoDay(new Date(now.getTime() + 20 * DAY)), kinds: ['driver_license'], setAt: now, toldAt: now };
  await drivers(4, { papersDue: due });
  await drivers(3, { papersDue: { ...due, frozenAt: now }, papersNewAt: now });
  const stopped = await watch(User, () => stoppedDriverIds(now));
  assert.equal(stopped.answer.length, 5);
  byIndex(stopped.reads, 'papersDue.frozenAt: 1', 5);
  const round = await watch(User, () => runPapersRound({ now }));
  assert.equal(round.answer, 0);
  byIndex(round.reads, 'papersDue.day: 1', 7);
  const waiting = await watch(User, () => driverPapersWaiting());
  assert.equal(waiting.answer, 3);
  byIndex(waiting.reads, 'papersNewAt: 1', 3);
});

test('the numbers drivers changed: the ones not looked at and the last days, not the whole history', async () => {
  const [driver] = await drivers(1);
  const change = (extra) => ({ userId: driver._id, field: 'phone', from: '1', to: '2', by: 'self', ...extra });
  const old = new Date(Date.now() - 200 * DAY);
  await AccountChange.insertMany([
    ...Array.from({ length: OTHERS }, () => change({ at: old })),
    change({ at: old, unseen: true }), change({ unseen: true }), change({}), change({}),
  ]);
  const list = await watch(AccountChange, () => driverPhoneChanges());
  assert.deepEqual(list.answer.map((row) => row.unseen), [true, true, false, false]);
  byIndex(list.reads, 'unseen: ', 4);
  const seen = await watch(AccountChange, () => markPhoneChangesSeen());
  assert.equal(seen.answer, 2);
  byIndex(seen.reads, 'unseen: ', 2);
});

test('a new name: the one that waits is found among the driver\'s old ones, and one waits at a time', async () => {
  const [driver] = await drivers(1);
  await DriverNameRequest.insertMany(Array.from({ length: 40 }, (_, i) => ({ userId: i % 2 ? driver._id : id(), name: 'قديم', status: 'rejected' })));
  const asked = await watch(DriverNameRequest, async () => {
    await requestName({ driver, name: 'اسم أول' });
    await requestName({ driver, name: 'اسم ثاني' });
    return waitingNameOf(driver);
  });
  assert.equal(asked.answer.name, 'اسم ثاني');
  byIndex(asked.reads, 'userId: 1 }', 1);
  assert.equal(await DriverNameRequest.countDocuments({ status: 'pending' }), 1);
});
