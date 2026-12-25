// A group message with a day and a time, who read one, and its picture and
// button (the owner, 2026-12-24): services/broadcastSchedule.js,
// broadcastReads.js, broadcastButton.js. The dashboard, the app's own
// requests and the sweep, on a real MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const mongoose = require('mongoose');
const {
  account, dashboard, eventsTo, reset, start, stop, store, world,
} = require('./orderWindowHarness');
const Admin = require('../src/models/Admin');
const BroadcastMessage = require('../src/models/BroadcastMessage');
const BroadcastRecipient = require('../src/models/BroadcastRecipient');
const Notification = require('../src/models/Notification');
const PushToken = require('../src/models/PushToken');
const ScheduledBroadcast = require('../src/models/ScheduledBroadcast');
const Store = require('../src/models/Store');
const User = require('../src/models/User');
const { AD_UPLOAD_DIR } = require('../src/services/adImageStorage');
const { deleteAccount } = require('../src/services/accountDeletion');
const { deliver } = require('../src/services/broadcastDelivery');
const { LATE_LIMIT_MS, STOPPED_AFTER_MS, dropOldPictures, sendDue } = require('../src/services/broadcastSchedule');
const { formatDateTime, isoDay } = require('../src/services/displayTime');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');

const TEXT = { title: 'عرض العيد', body: 'توصيل بنص السعر لآخر النهار.' };
const HOUR = 60 * 60 * 1000;
const pushed = [];
const pictures = new Set();

before(async () => {
  await start('swifora_broadcast_later');
  await Promise.all([BroadcastMessage, BroadcastRecipient, ScheduledBroadcast, PushToken].map((Model) => Model.createIndexes()));
  setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      if (message.notification) pushed.push(...message.tokens.map((token) => ({ token, ...message.notification })));
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
});
after(async () => {
  setMessagingClientForTesting(null);
  for (const name of pictures) fs.rmSync(path.join(AD_UPLOAD_DIR, name), { force: true });
  await stop();
});
beforeEach(async () => { await reset(); pushed.length = 0; });

/** «2026-12-28T20:00» on Palestine's clock, [ms] from now. */
function clock(ms) {
  const [day, time] = formatDateTime(new Date(Date.now() + ms), '24h').split(' ');
  return `${day.split('/').reverse().join('-')}T${time}`;
}
const later = (extra = {}) => ({ ...TEXT, sendAt: clock(2 * HOUR), ...extra });
/** The sweep as if [ms] passed. */
const pass = (ms = 2 * HOUR + 60 * 1000) => sendDue({ io: world.app.get('io'), now: () => new Date(Date.now() + ms) });
const copies = (user) => Notification.find({ userId: user.id, type: 'broadcast' }).lean();
const waiting = async (admin, target = 'users') => (await admin.get(`/admin/broadcast/scheduled/${target}`).expect(200)).body.messages;

/** A picture's header: a JPEG [width] by [height]. */
function jpeg(width = 1200, height = 540) {
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([head, Buffer.alloc(200, 1)]);
}
const onDisk = (url) => { const name = path.basename(url); pictures.add(name); return fs.existsSync(path.join(AD_UPLOAD_DIR, name)); };

test('later: it waits, is changed, and goes once at its time to whoever is in the group then', async () => {
  const owner = await dashboard();
  const first = await account('customer');
  const saved = await owner.post('/admin/broadcast/users/scheduled', later()).expect(201);
  assert.match(saved.body.message, /بتنبعت لحالها/);
  let [message] = await waiting(owner);
  assert.deepEqual([message.state, message.title, message.version, message.byName], ['waiting', TEXT.title, 1, 'صاحب المنصة']);
  assert.deepEqual(await waiting(owner, 'drivers'), [], 'each page its own');

  assert.equal(await pass(HOUR), 0, 'not yet');
  assert.equal((await copies(first)).length, 0);

  const url = `/admin/broadcast/users/scheduled/${message._id}`;
  await owner.put(url, later({ body: 'توصيل ببلاش اليوم.', seen: 1 })).expect(200);
  assert.equal((await owner.put(url, later({ seen: 1 })).expect(409)).body.code, 'CHANGED');
  [message] = await waiting(owner);
  assert.deepEqual([message.body, message.version], ['توصيل ببلاش اليوم.', 2]);

  const second = await account('customer');
  await PushToken.create({ userId: second.id, token: 'phone-of-second', platform: 'android' });
  // Two servers at the same moment.
  await Promise.all([pass(), pass()]);
  for (const user of [first, second]) {
    const got = await copies(user);
    assert.deepEqual(got.map((copy) => copy.body), ['توصيل ببلاش اليوم.']);
    assert.equal(eventsTo(user).filter(({ event }) => event === 'broadcast').length, 1);
  }
  assert.deepEqual(pushed.map((one) => one.body), ['توصيل ببلاش اليوم.']);
  assert.equal(await pass(3 * HOUR), 0);
  assert.deepEqual(await waiting(owner), []);
  const archive = (await owner.get('/admin/broadcast/archive/users').expect(200)).body.messages;
  assert.deepEqual(archive.map((one) => [one.title, one.recipientCount, one.canChange]), [[TEXT.title, 2, true]]);
  await owner.put(url, later({ seen: 2 })).expect(409);
  await owner.post(`${url}/cancel`).expect(409);
});

test('a wrong time or form is refused, and nothing waits', async () => {
  const owner = await dashboard();
  const send = (extra) => owner.post('/admin/broadcast/drivers/scheduled', later(extra));
  assert.match((await send({ sendAt: clock(-HOUR) }).expect(400)).body.message, /مرق/);
  assert.match((await send({ sendAt: clock(91 * 24 * HOUR) }).expect(400)).body.message, /90 يوم/);
  for (const sendAt of ['', 'tomorrow', '2026-13-40T10:00', undefined]) {
    assert.match((await send({ sendAt }).expect(400)).body.message, /اختر اليوم والساعة/);
  }
  await send({ title: 'x'.repeat(151) }).expect(400);
  await send({ audience: 'nobody' }).expect(400);
  await send({ governorate: 'القاهرة' }).expect(400);
  await owner.post('/admin/broadcast/everyone/scheduled', later()).expect(400);
  assert.equal(await ScheduledBroadcast.countDocuments(), 0);
});

test('cancelled: it never goes', async () => {
  const owner = await dashboard();
  const customer = await account('customer');
  const { id } = (await owner.post('/admin/broadcast/users/scheduled', later()).expect(201)).body;
  const answers = await Promise.all([1, 2].map(() => owner.post(`/admin/broadcast/users/scheduled/${id}/cancel`)));
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409], 'pressed twice');
  await owner.post(`/admin/broadcast/drivers/scheduled/${id}/cancel`).expect(409);
  assert.equal(await pass(), 0);
  assert.equal((await copies(customer)).length, 0);
});

test('who may: as sending now; the owner is told when the one behind it may not any more', async () => {
  const owner = await dashboard();
  const customer = await account('customer');
  const reader = await dashboard(['broadcast.view', 'broadcast.drivers']);
  await reader.post('/admin/broadcast/users/scheduled', later()).expect(403);
  assert.deepEqual(await waiting(reader), []);
  const staff = await dashboard(['broadcast.view', 'broadcast.users']);
  const { id } = (await staff.post('/admin/broadcast/users/scheduled', later()).expect(201)).body;
  const by = await ScheduledBroadcast.findById(id).lean();
  await Admin.updateOne({ _id: by.responsibleId }, { $set: { permissions: ['broadcast.view'] } });

  await pass();
  assert.equal((await copies(customer)).length, 0);
  let [missed] = await waiting(owner);
  assert.equal(missed.state, 'missed');
  assert.match(missed.problem, /صلاحية/);
  const attention = (await owner.get('/admin/api/attention').expect(200)).body.groups.find((group) => group.key === 'broadcasts-missed');
  assert.deepEqual([attention.count, attention.items[0].target, attention.items[0].title], [1, 'users', TEXT.title]);
  await staff.post(`/admin/broadcast/users/scheduled/${id}/seen`).expect(403);

  // The owner gives it a new time: it is his now, and goes.
  await owner.put(`/admin/broadcast/users/scheduled/${id}`, later({ seen: missed.version })).expect(200);
  await pass();
  assert.equal((await copies(customer)).length, 1);
  assert.deepEqual(await waiting(owner), []);

  // Frozen: the same.
  const other = await dashboard(['broadcast.users', 'broadcast.view']);
  const frozen = (await other.post('/admin/broadcast/users/scheduled', later()).expect(201)).body.id;
  await Admin.updateOne({ _id: (await ScheduledBroadcast.findById(frozen).lean()).responsibleId }, { $set: { status: 'inactive' } });
  await pass();
  [missed] = await waiting(owner);
  assert.equal(missed._id, frozen);
  await owner.post(`/admin/broadcast/users/scheduled/${frozen}/seen`).expect(200);
  await owner.post(`/admin/broadcast/users/scheduled/${frozen}/seen`).expect(409);
  assert.deepEqual(await waiting(owner), []);
});

test('outside the hours of the one behind it: it goes; after his last day it does not', async () => {
  const owner = await dashboard();
  const customer = await account('customer');
  const staff = await dashboard(['broadcast.view', 'broadcast.users']);
  const [first, second] = [
    (await staff.post('/admin/broadcast/users/scheduled', later()).expect(201)).body.id,
    (await staff.post('/admin/broadcast/users/scheduled', later({ title: 'الثانية' })).expect(201)).body.id,
  ];
  const { responsibleId, sendAt } = await ScheduledBroadcast.findById(first).lean();
  // His only hour of the week is long before the message's time.
  const weekday = (new Date(`${isoDay(new Date(sendAt.getTime() + 3 * 24 * 60 * 60 * 1000))}T00:00:00Z`).getUTCDay() + 1) % 7;
  const workHours = Array.from({ length: 7 }, (_, day) => (day === weekday ? [{ from: '10:00', to: '11:00' }] : []));
  await Admin.updateOne({ _id: responsibleId }, { $set: { workHours } });
  await ScheduledBroadcast.updateOne({ _id: second }, { $set: { sendAt: new Date(sendAt.getTime() + 60 * 60 * 1000) } });
  await pass();
  assert.equal((await copies(customer)).length, 1);

  await Admin.updateOne({ _id: responsibleId }, { $set: { workHours: null, lastWorkDay: isoDay(new Date(Date.now() - 24 * 60 * 60 * 1000)) } });
  await ScheduledBroadcast.updateOne({ _id: second }, { $set: { sendAt } });
  await pass();
  assert.equal((await copies(customer)).length, 1);
  const [missed] = await waiting(owner);
  assert.deepEqual([missed._id, missed.state], [second, 'missed']);
  assert.match(missed.problem, /خلص آخر يوم إله/);
});

test('a staff member who may not send asks the owner; approved, it goes at its time', async () => {
  const owner = await dashboard();
  const customer = await account('customer');
  const staff = await dashboard(['broadcast.view']);
  const asked = await staff.post('/admin/broadcast/users/scheduled', later()).set('X-Owner-Request', '1');
  assert.equal(asked.status, 202, JSON.stringify(asked.body));
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  assert.equal((await waiting(owner)).length, 1);
  await pass();
  assert.equal((await copies(customer)).length, 1);
});

test('the server was down: sent when it is back, unless it is much later; nobody in the group is told too', async () => {
  const owner = await dashboard();
  const customer = await account('customer');
  await owner.post('/admin/broadcast/users/scheduled', later()).expect(201);
  await pass(2 * HOUR + LATE_LIMIT_MS - 5 * 60 * 1000);
  assert.equal((await copies(customer)).length, 1);
  await owner.post('/admin/broadcast/users/scheduled', later()).expect(201);
  await pass(2 * HOUR + LATE_LIMIT_MS + 5 * 60 * 1000);
  assert.equal((await copies(customer)).length, 1);
  await owner.post('/admin/broadcast/stores/scheduled', later()).expect(201);
  await pass();
  assert.match((await waiting(owner))[0].problem, /3 ساعات/);
  assert.match((await waiting(owner, 'stores'))[0].problem, /ولا حساب/);
});

test('a server that stopped in the middle: the next goes on, and nobody gets it twice', async () => {
  const owner = await dashboard();
  const people = [await account('customer'), await account('customer'), await account('customer')];
  await PushToken.insertMany(people.map((user, i) => ({ userId: user.id, token: `phone-${i}`, platform: 'android' })));
  const { id } = (await owner.post('/admin/broadcast/users/scheduled', later()).expect(201)).body;
  // As the first server left it: taken, the message made, one person reached
  // (his copy written, not yet marked) and one marked before his copy.
  const messageId = new mongoose.Types.ObjectId();
  const when = new Date(Date.now() + 2 * HOUR);
  await ScheduledBroadcast.updateOne({ _id: id }, { $set: { state: 'sending', messageId, worker: new mongoose.Types.ObjectId(), beatAt: when } });
  const message = await BroadcastMessage.create({ _id: messageId, target: 'users', ...TEXT, textVersion: 1, readsCounted: true, recipientCount: 3 });
  const [line] = await BroadcastRecipient.insertMany([people[0], people[1]].map((user) => ({ broadcastId: messageId, userId: user.id, expireAt: message.expireAt })));
  await Notification.create({ _id: line._id, userId: people[0].id, type: 'broadcast', ...TEXT, broadcastId: messageId, broadcastVersion: 1, pinned: true });

  assert.equal(await pass(2 * HOUR + STOPPED_AFTER_MS - 1000), 0, 'it may still be at it');
  assert.equal(await pass(2 * HOUR + STOPPED_AFTER_MS + 60 * 1000), 1);
  for (const user of people) assert.equal((await copies(user)).length, 1);
  assert.deepEqual(pushed.map((one) => one.token).sort(), ['phone-0', 'phone-1', 'phone-2']);
  assert.equal(await BroadcastMessage.countDocuments(), 1);
  assert.equal((await ScheduledBroadcast.findById(id).lean()).state, 'sent');

  // The same message over the same people again: nothing more.
  await deliver(world.app.get('io'), people.map((user) => ({ _id: user.id })), message.toObject(), { waitForPhones: true });
  assert.equal(await Notification.countDocuments({ broadcastId: messageId }), 3);
  assert.equal(pushed.length, 3);
});

test('who read it: «تم» or opened from the list; who is left by name; an account that is gone is not counted', async () => {
  const owner = await dashboard();
  const [reader, opener, cleaner, gone] = [await account('customer', { fullName: 'سامي قارئ' }), await account('customer', { fullName: 'منى فاتحة' }), await account('customer', { fullName: 'أحمد ماسح' }), await account('customer')];
  const { archiveId } = (await owner.post('/admin/broadcast/users', TEXT).expect(200)).body;
  const [copy] = await copies(reader);
  const reads = async () => (await owner.get('/admin/broadcast/archive/users').expect(200)).body.messages[0].reads;
  assert.deepEqual(await reads(), { state: 'counted', read: 0, total: 4 });

  // What every app since 2026-11-16 sends for «تم», twice.
  const seen = (await reader.put(`/api/notifications/${copy._id}/ack`).expect(200)).body;
  assert.deepEqual(Object.keys(seen), ['acknowledgedAt']);
  await reader.put(`/api/notifications/${copy._id}/ack`).expect(200);
  await opener.put(`/api/notifications/${(await copies(opener))[0]._id}/read`).expect(200);
  await opener.put(`/api/notifications/${copy._id}/ack`).expect(404);
  await cleaner.put('/api/notifications/read-all').expect(200);
  assert.deepEqual(await reads(), { state: 'counted', read: 2, total: 4 });

  await deleteAccount(await User.findById(gone.id), { source: 'users_page' });
  assert.deepEqual(await reads(), { state: 'counted', read: 2, total: 3 });

  const url = `/admin/broadcast/users/messages/${archiveId}/unread`;
  let list = (await owner.get(url).expect(200)).body;
  assert.deepEqual([list.total, list.people.map((person) => [person.name, person.publicId])], [1, [['أحمد ماسح', cleaner.publicId]]]);
  assert.equal((await owner.get(`${url}?q=${encodeURIComponent('سامي')}`).expect(200)).body.total, 0, 'he read it');
  list = (await owner.get(`${url}?q=${encodeURIComponent('احمد')}`).expect(200)).body;
  assert.equal(list.total, 1);
  // Names need the permission of that list of accounts.
  const staff = await dashboard(['broadcast.view']);
  await staff.get(url).expect(403);
  await (await dashboard(['users.view'])).get(url).expect(200);
  await owner.get(`/admin/broadcast/drivers/messages/${archiveId}/unread`).expect(404);
});

test('pinned 7 days: read it stays, is counted once as read, and is still changed and taken back on day 6', async () => {
  const owner = await dashboard();
  const [reader, cleaner] = [await account('customer'), await account('customer')];
  const { archiveId } = (await owner.post('/admin/broadcast/users', TEXT).expect(200)).body;
  const [copy] = await copies(reader);
  assert.ok(Math.abs(copy.expireAt - Date.now() - 7 * 24 * HOUR) < 60 * 1000);
  await reader.put(`/api/notifications/${copy._id}/read`).expect(200);
  await reader.put(`/api/notifications/${copy._id}/read`).expect(200);
  await cleaner.put('/api/notifications/read-all').expect(200);
  for (const person of [reader, cleaner]) {
    assert.deepEqual((await person.get('/api/notifications').expect(200)).body.map((row) => [row.title, row.pinned, row.read]), [[TEXT.title, true, true]]);
    assert.equal((await person.get('/api/notifications/unread-count').expect(200)).body.count, 0);
  }
  const row = async () => (await owner.get('/admin/broadcast/archive/users').expect(200)).body.messages[0];
  assert.deepEqual((await row()).reads, { state: 'counted', read: 1, total: 2 });

  // Six days on it is still in the apps: so it can still be put right.
  await BroadcastMessage.updateOne({ _id: archiveId }, { $set: { sentAt: new Date(Date.now() - 6 * 24 * HOUR) } });
  const { version, canChange } = await row();
  assert.equal(canChange, true);
  await owner.put(`/admin/broadcast/users/messages/${archiveId}`, { title: TEXT.title, body: 'نص مصحّح', seen: version }).expect(200);
  assert.deepEqual((await copies(reader)).map((mine) => [mine.body, mine.read, mine.pinned]), [['نص مصحّح', true, true]]);
  await owner.post(`/admin/broadcast/users/messages/${archiveId}/withdraw`).expect(200);
  assert.deepEqual([await copies(reader), await copies(cleaner)], [[], []], 'pinned or not, it goes');
});

test('a message from before the counting says only what is known', async () => {
  const owner = await dashboard();
  const customer = await account('customer');
  const old = await BroadcastMessage.create({ target: 'users', ...TEXT, recipientCount: 5, textVersion: 1 });
  await Notification.create({ userId: customer.id, type: 'broadcast', ...TEXT, broadcastId: old._id, pinned: true, acknowledgedAt: new Date() });
  await BroadcastMessage.create({ target: 'users', ...TEXT, recipientCount: 5, sentAt: new Date(Date.now() - 100 * HOUR) });
  const { messages } = (await owner.get('/admin/broadcast/archive/users').expect(200)).body;
  assert.deepEqual(messages.map((message) => message.reads), [{ state: 'atLeast', read: 1 }, { state: 'unknown' }]);
  await owner.get(`/admin/broadcast/users/messages/${old._id}/unread`).expect(409);
});

test('the stores: by the name of the store', async () => {
  const owner = await dashboard();
  const shop = await store();
  const { archiveId } = (await owner.post('/admin/broadcast/stores', TEXT).expect(200)).body;
  const { people } = (await owner.get(`/admin/broadcast/stores/messages/${archiveId}/unread`).expect(200)).body;
  assert.deepEqual(people.map((person) => person.name), [shop.storeName]);
});

test('a picture and a button: kept, sent to the app, changed, and gone from the disk when replaced', async () => {
  const owner = await dashboard();
  const shop = await store();
  const customer = await account('customer');
  const link = `store:${shop.storeId}`;
  await owner.form('/admin/broadcast/users', { ...TEXT, link, buttonLabel: ' افتح   المتجر ' }, jpeg(), 'images').expect(200);
  const [entry] = (await owner.get('/admin/broadcast/archive/users').expect(200)).body.messages;
  assert.deepEqual([entry.link, entry.buttonLabel], [link, 'افتح المتجر']);
  assert.match(entry.image, /^\/uploads\/ads\/[\w-]+\.jpg$/);
  assert.ok(onDisk(entry.image));
  const inApp = async () => {
    const [copy] = (await customer.get('/api/notifications').expect(200)).body;
    return [copy.title, copy.body, copy.image, copy.link, copy.buttonLabel];
  };
  assert.deepEqual(await inApp(), [TEXT.title, TEXT.body, entry.image, link, 'افتح المتجر']);
  const [copy] = await customer.get('/api/notifications').then((res) => res.body);
  assert.equal(copy.broadcastId, undefined);

  // A dashboard opened before: title and text only, the rest stays.
  const url = `/admin/broadcast/users/messages/${entry._id}`;
  await owner.put(url, { title: TEXT.title, body: 'نص جديد', seen: 1 }).expect(200);
  assert.deepEqual(await inApp(), [TEXT.title, 'نص جديد', entry.image, link, 'افتح المتجر']);
  // Another picture, no button.
  await owner.putForm(url, { title: TEXT.title, body: 'نص جديد', seen: '2', link: '', buttonLabel: '' }, jpeg(1200, 500), 'images').expect(200);
  const [, , image, noLink, noLabel] = await inApp();
  assert.deepEqual([noLink, noLabel], ['', '']);
  assert.notEqual(image, entry.image);
  assert.deepEqual([onDisk(entry.image), onDisk(image)], [false, true]);
  await owner.put(url, { title: TEXT.title, body: 'نص جديد', seen: 3, removePicture: true }).expect(200);
  assert.equal((await inApp())[2], '');
  assert.equal(onDisk(image), false);
  await owner.post(`${url}/withdraw`).expect(200);
  assert.deepEqual((await customer.get('/api/notifications').expect(200)).body, []);
});

test('changed by a form that does not say what it saw: refused, not broken', async () => {
  const owner = await dashboard();
  const { id } = (await owner.post('/admin/broadcast/users/scheduled', later()).expect(201)).body;
  for (const seen of [undefined, 'x', 1.5]) {
    assert.equal((await owner.put(`/admin/broadcast/users/scheduled/${id}`, later({ seen })).expect(409)).body.code, 'CHANGED');
  }
});

test('the picture of one that was never sent goes with it, and not before', async () => {
  const owner = await dashboard();
  const { id } = (await owner.form('/admin/broadcast/stores/scheduled', later(), jpeg(), 'images').expect(201)).body;
  await pass();
  const { image, state, expireAt } = await ScheduledBroadcast.findById(id).lean();
  assert.equal(state, 'missed');
  await dropOldPictures();
  assert.equal(onDisk(image), true);
  await dropOldPictures(new Date(expireAt.getTime() - 60 * 1000));
  assert.equal(onDisk(image), false);
  assert.equal((await ScheduledBroadcast.findById(id).lean()).image, '');
});

test('a plain message is as it was for the app', async () => {
  const owner = await dashboard();
  const driver = await account('provider');
  await owner.post('/admin/broadcast/drivers', TEXT).expect(200);
  const [copy] = (await driver.get('/api/notifications').expect(200)).body;
  assert.deepEqual([copy.type, copy.title, copy.body, copy.pinned, copy.image, copy.link], ['broadcast', TEXT.title, TEXT.body, true, '', '']);
});

test('refused: a picture that does not fit, and a button that opens nothing safe; no file stays', async () => {
  const owner = await dashboard();
  await account('customer');
  await account('provider');
  const before = fs.readdirSync(AD_UPLOAD_DIR).length;
  const form = (fields, picture, target = 'users') => owner.form(`/admin/broadcast/${target}`, { ...TEXT, ...fields }, picture, 'images').expect(400);
  assert.match((await form({}, jpeg(500, 500))).body.message, /بالعرض/);
  assert.match((await form({}, Buffer.from('not a picture'))).body.message, /JPG/);
  // The picture is fine, the button is not.
  for (const [fields, words] of [
    [{ link: 'http://example.com', buttonLabel: 'افتح' }, /https/],
    [{ link: 'javascript:alert(1)', buttonLabel: 'افتح' }, /https/],
    [{ link: 'https://user:secret@example.com', buttonLabel: 'افتح' }, /https/],
    [{ link: 'https://example.com' }, /الكلام اللي على الزر/],
    [{ buttonLabel: 'افتح' }, /شو بيفتح/],
    [{ link: 'app:support', buttonLabel: 'ا'.repeat(31) }, /30/],
    [{ link: `store:${new mongoose.Types.ObjectId()}`, buttonLabel: 'افتح' }, /مش موجود/],
  ]) assert.match((await form(fields, jpeg())).body.message, words, JSON.stringify(fields));
  assert.match((await form({ link: 'app:create_order', buttonLabel: 'اطلب' }, jpeg(), 'drivers')).body.message, /بتطبيقهم/);
  const shop = await store();
  assert.match((await form({ link: `store:${shop.storeId}`, buttonLabel: 'افتح' }, jpeg(), 'drivers')).body.message, /الزبائن بس/);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.equal(fs.readdirSync(AD_UPLOAD_DIR).length, before);
  assert.equal(await BroadcastMessage.countDocuments(), 0);
});

test('later with a picture and a store: it goes with them; the store deleted meanwhile stops it', async () => {
  const owner = await dashboard();
  const shop = await store();
  const customer = await account('customer');
  const fields = { ...later(), link: `store:${shop.storeId}`, buttonLabel: 'افتح', governorate: '', areas: '' };
  await owner.form('/admin/broadcast/users/scheduled', fields, jpeg(), 'images').expect(201);
  await pass();
  const [copy] = await copies(customer);
  assert.deepEqual([copy.link, copy.buttonLabel, onDisk(copy.image)], [fields.link, 'افتح', true]);

  const { id } = (await owner.form('/admin/broadcast/users/scheduled', fields, jpeg(), 'images').expect(201)).body;
  const { image } = await ScheduledBroadcast.findById(id).lean();
  await Store.deleteOne({ _id: shop.storeId });
  await pass();
  assert.equal((await copies(customer)).length, 1);
  assert.match((await waiting(owner))[0].problem, /المتجر/);
  assert.ok(onDisk(image), 'it may be given a new time');
  await owner.post(`/admin/broadcast/users/scheduled/${id}/cancel`).expect(200);
  assert.equal(onDisk(image), false);
});
