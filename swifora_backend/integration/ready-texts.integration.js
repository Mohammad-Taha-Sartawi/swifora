// The ready reasons and messages (the owner, 2026-12-24): services/
// readyTexts.js. The usual ones until he writes; what staff get after; who
// may; an old copy of the page; and old records.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const { account, dashboard, reset, start, stop } = require('./orderWindowHarness');
const { offeredFrom } = require('../src/services/readyTexts');
const Report = require('../src/models/Report');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');

before(() => start('swifora_ready_texts'));
after(stop);
beforeEach(reset);

const URL = '/admin/ready-texts';
const listOf = async (owner, key) => {
  const page = (await owner.get(`${URL}/manage`).expect(200)).body;
  const items = page.lists.find((list) => list.key === key).items.map(({ id, label, text, hidden }) => ({ id, label, text, hidden }));
  return { items, version: page.version };
};

test('nothing written: staff get the usual lists; only the owner sees the page and changes one', async () => {
  const staff = await dashboard(['orders.view']);
  assert.deepEqual((await staff.get(URL).expect(200)).body.lists, offeredFrom({}));
  await staff.get(`${URL}/manage`).expect(403);
  await staff.put(`${URL}/order-cancel`, { reset: true, version: 0 }).expect(403);
  const owner = await dashboard();
  await owner.put(`${URL}/nothing`, { reset: true, version: 0 }).expect(404);
});

test('a changed list reaches the staff at once and the log says what changed; then back to the usual', async () => {
  const owner = await dashboard();
  const staff = await dashboard(['orders.view']);
  const { items, version } = await listOf(owner, 'order-cancel');
  items[0].text = 'الزبون غيّر رأيه';
  items[1].hidden = true;
  const next = [...items.slice(1), items[0], { id: '', text: 'عنوان مش واضح' }];
  const saved = (await owner.put(`${URL}/order-cancel`, { items: next, version }).expect(200)).body;
  assert.match(saved.message, /غيّر «بطلب من الزبون» إلى «الزبون غيّر رأيه»/);
  assert.match(saved.message, /أخفى «الطلب مكرر»/);
  assert.match(saved.message, /ضاف «عنوان مش واضح»/);
  assert.match(saved.message, /غيّر الترتيب/);
  const offered = (await staff.get(URL).expect(200)).body.lists;
  assert.deepEqual(offered['order-cancel'].map((item) => item.text), ['ما قدرنا نتواصل مع الزبون', 'ما في سائق متاح للطلب', 'الزبون غيّر رأيه', 'عنوان مش واضح']);
  assert.deepEqual(saved.lists, offered);
  let logged = null;
  for (let i = 0; i < 100 && !logged; i += 1) {
    logged = await StaffActivity.findOne({ message: /الزبون غيّر رأيه/ }).lean();
    if (!logged) await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  assert.ok(logged);
  await owner.put(`${URL}/order-cancel`, { reset: true, version: saved.version }).expect(200);
  assert.deepEqual((await staff.get(URL)).body.lists, offeredFrom({}));
});

test('refused: an old copy of the page, two saves at once, and a list left with nothing', async () => {
  const owner = await dashboard();
  const { items, version } = await listOf(owner, 'picture');
  const added = (text) => owner.put(`${URL}/picture`, { items: [...items, { id: '', text }], version });
  const both = await Promise.all([added('أولى جديدة'), added('ثانية جديدة')]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  assert.equal((await added('ثالثة جديدة').expect(409)).body.code, 'SETTING_CHANGED');
  const now = await listOf(owner, 'picture');
  const hidden = now.items.map((item) => ({ ...item, hidden: true }));
  assert.match((await owner.put(`${URL}/picture`, { items: hidden, version: now.version }).expect(400)).body.message, /واحد ظاهر/);
});

test('the kinds of a report the team opens follow the list; the old report keeps its words', async () => {
  const owner = await dashboard();
  const driver = await account('provider');
  const report = (category, key) => owner.post('/admin/reports', {
    type: 'driver', aboutId: String(driver.id), fromName: 'أم أحمد', cameBy: 'phone', category, content: 'تأخر ساعة', key,
  });
  assert.equal((await report('تأخير', '1766570000000-abc123')).status, 201);
  const { items, version } = await listOf(owner, 'report-kinds');
  items[0].text = 'تأخر بالوصول';
  await owner.put(`${URL}/report-kinds`, { items, version }).expect(200);
  assert.equal((await owner.get('/admin/reports/find/kinds').expect(200)).body.kinds[0], 'تأخر بالوصول');
  assert.equal((await report('تأخير', '1766570000000-abc124')).status, 400);
  assert.equal((await report('تأخر بالوصول', '1766570000000-abc125')).status, 201);
  assert.deepEqual((await Report.find().sort({ _id: 1 }).lean()).map((one) => one.category), ['تأخير', 'تأخر بالوصول']);
});

test('the fixed money reason still hides itself from staff who may not see money', async () => {
  const owner = await dashboard();
  const driver = await account('provider');
  const { items, version } = await listOf(owner, 'freeze-driver');
  const unpaid = items.find((item) => item.text === 'عدم دفع عمولة المنصة');
  assert.match((await owner.put(`${URL}/freeze-driver`, { items: items.map((item) => (item === unpaid ? { ...item, text: 'سبب ثاني', label: 'سبب ثاني' } : item)), version }).expect(400)).body.message, /ثابت/);
  await owner.put(`/admin/drivers/${driver.id}/status`, { status: 'blocked', reason: unpaid.text }).expect(200);
  assert.equal((await User.findById(driver.id).lean()).freezeReason, unpaid.text);
  const { publicId } = await User.findById(driver.id).lean();
  const seen = async (person) => JSON.stringify((await person.get(`/admin/drivers/search?id=${publicId}`)).body);
  assert.match(await seen(owner), /عدم دفع عمولة المنصة/);
  assert.doesNotMatch(await seen(await dashboard(['drivers.view'])), /عدم دفع عمولة المنصة/);
});
