// The owner's words over the automatic notices (services/noticeTexts.js):
// as before until he writes; what the app and the phone get after; who may;
// wrong texts, an old copy of the page, and two saves at once.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const {
  accept, account, dashboard, order, reset, start, stop, world,
} = require('./orderWindowHarness');
const Notification = require('../src/models/Notification');
const PushToken = require('../src/models/PushToken');
const StaffActivity = require('../src/models/StaffActivity');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');

const URL = '/admin/texts/notices';
const sent = [];

before(async () => {
  await start('swifora_owner_texts');
  setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      if (message.notification) sent.push(message.notification);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
});
after(async () => { setMessagingClientForTesting(null); await stop(); });
beforeEach(async () => { await reset(); sent.length = 0; });

const until = async (check) => {
  for (let i = 0; i < 100; i += 1) {
    const found = await check();
    if (found) return found;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return null;
};

async function ratedDriver() {
  const customer = await account('customer');
  const driver = await account('provider');
  await PushToken.create({ userId: driver.id, token: `phone-of-driver-${driver.publicId}`, platform: 'android' });
  const doc = await order(customer);
  await accept(doc._id, customer, driver);
  await doc.updateOne({ status: 'completed', completedAt: new Date() });
  return { customer, driver, order: doc };
}
const rate = ({ customer, order: doc }) => customer.post(`/api/orders/${doc._id}/rating`, { rating: 5 });

test('nothing written: every notice as before; the page lists them all for the owner alone', async () => {
  const owner = await dashboard();
  const page = (await owner.get(URL).expect(200)).body;
  assert.equal(page.version, 0);
  assert.ok(page.entries.length > 70);
  assert.ok(page.entries.every((entry) => !entry.changed && !entry.off && entry.title === entry.original.title));

  const staff = await dashboard(['settings.view', 'chat.view', 'broadcast.view']);
  await staff.get(URL).expect(403);
  await staff.put(`${URL}/new_rating`, { title: 'x', body: '{النجوم}', version: 0 }).expect(403);

  const work = await ratedDriver();
  assert.ok((await rate(work)).status < 300);
  const line = await until(() => Notification.findOne({ userId: work.driver.id, type: 'new_rating' }).lean());
  assert.equal(line.body, 'قيّم الزبون خدمتك بـ 5 من 5.');
  assert.ok(await until(() => sent.find((push) => push.body === line.body)));
});

test('reworded and its ring off: the app gets the new words, the phone nothing; then back to the usual', async () => {
  const owner = await dashboard();
  const saved = (await owner.put(`${URL}/new_rating`, { title: 'نجوم جديدة', body: 'أخذت {النجوم} نجوم', off: true, version: 0 }).expect(200)).body;
  assert.equal(saved.version, 1);
  assert.match(saved.message, /العنوان من «تقييم جديد» إلى «نجوم جديدة»/);
  assert.match(saved.message, /رنّة الجوال من «شغّالة» إلى «مطفية»/);
  assert.ok(await until(() => StaffActivity.findOne({ message: /نجوم جديدة/ }).lean()), 'in the staff log');

  const work = await ratedDriver();
  await rate(work);
  const line = await until(() => Notification.findOne({ userId: work.driver.id, type: 'new_rating' }).lean());
  assert.deepEqual([line.title, line.body], ['نجوم جديدة', 'أخذت 5 نجوم']);
  // What the app reads is as before: no key of the list in it.
  const seen = (await work.driver.get('/api/notifications').expect(200)).body.find((item) => item.type === 'new_rating');
  assert.equal(seen.noticeKey, undefined);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.equal(sent.some((push) => push.title === 'نجوم جديدة'), false);

  const back = (await owner.put(`${URL}/new_rating`, { reset: true, version: 1 }).expect(200)).body;
  assert.equal(back.entry.changed || back.entry.off, false);
});

test('refused: unknown or missing parts, an important one off, an old page, an unknown notice', async () => {
  const owner = await dashboard();
  const put = (key, body) => owner.put(`${URL}/${key}`, { version: 0, ...body });
  assert.match((await put('new_offer', { title: 'عرض', body: 'بـ {السعر} و{غريب}' }).expect(400)).body.message, /غريب/);
  assert.match((await put('new_offer', { title: 'عرض', body: 'إجاك عرض' }).expect(400)).body.message, /\{السعر\}/);
  const entry = (await owner.get(URL)).body.entries.find((item) => item.key === 'account_frozen');
  assert.match((await put('account_frozen', { title: entry.title, body: entry.body, off: true }).expect(400)).body.message, /ما بينطفي/);
  await put('no_such_notice', { title: 'x', body: 'y' }).expect(404);
  await put('constructor', { title: 'x', body: 'y' }).expect(404);

  const both = await Promise.all(['أ', 'ب'].map((title) => put('new_offer', { title, body: '{السعر}' })));
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  assert.equal(both.find((res) => res.status === 409).body.code, 'SETTING_CHANGED');
});

test('a freeze: the reworded notice, also in the open app, still goes when he is back; the sign-in keeps the usual words', async () => {
  const owner = await dashboard();
  const driver = await account('provider');
  await owner.put(`${URL}/account_frozen`, { title: 'حسابك موقوف', body: 'وقّفنا حسابك {لحد_متى}. {السبب_بجملة}', version: 0 }).expect(200);
  await owner.put(`/admin/drivers/${driver.id}/status`, { status: 'inactive', reason: 'سبب للتجربة' }).expect(200);
  const line = await until(() => Notification.findOne({ userId: driver.id, title: 'حسابك موقوف' }).select('+noticeKey').lean());
  assert.equal(line.body, 'وقّفنا حسابك. السبب: سبب للتجربة.');
  const live = world.emitted.find((item) => item.event === 'account_frozen');
  assert.deepEqual([live.data.title, live.data.message], ['حسابك موقوف', line.body]);

  await owner.put(`/admin/drivers/${driver.id}/status`, { status: 'active' }).expect(200);
  assert.ok(await until(() => Notification.findOne({ userId: driver.id, title: 'تم تفعيل حسابك' }).lean()));
  assert.equal(await Notification.countDocuments({ userId: driver.id, noticeKey: 'account_frozen', pinned: true }), 0);
});
