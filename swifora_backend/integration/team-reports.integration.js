// A report the team opens for a complaint that came by phone or WhatsApp,
// and who on the team has a report (the owner, 2026-12-24):
// services/teamReports.js, services/reportHolders.js.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const {
  account, dashboard, notesTo, order, readyStoreOrder, reset, settle, start, stop, store,
} = require('./orderWindowHarness');
const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const Report = require('../src/models/Report');
const SupportImage = require('../src/models/SupportImage');
const User = require('../src/models/User');
const { hand } = require('../src/services/reportHolders');
const { resetForTesting, setSenderForTesting } = require('../src/services/adminAlerts');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const alerts = [];

before(async () => {
  process.env.WEB_PUSH_VAPID_PUBLIC_KEY = 'public';
  process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'private';
  await start('swifora_team_reports');
  await Report.createIndexes();
});
after(async () => { resetForTesting(); await stop(); });
beforeEach(async () => {
  await reset();
  alerts.length = 0;
  resetForTesting();
  setSenderForTesting(async (subscription, payload) => { alerts.push({ to: subscription.endpoint, ...JSON.parse(payload) }); });
});

let k = 0;
const key = () => { k += 1; return `1766570000000-abc${String(k).padStart(3, '0')}`; };
const form = (about, extra = {}) => ({
  key: key(), type: 'driver', aboutId: String(about.id), fromId: '', fromName: 'أم أحمد', cameBy: 'phone', category: 'تأخير', order: '', content: 'تأخر ساعة وما رد.', mine: '', ...extra,
});
const staffId = async () => (await Admin.findOne({ isOwner: { $ne: true } }).sort({ _id: -1 }).lean())._id;

test('for somebody without an account: like every report, marked as the team\'s, and nobody is told', async () => {
  const owner = await dashboard();
  const driver = await account('provider');
  const fields = form(driver);
  const first = (await owner.post('/admin/reports', fields).expect(201)).body;
  assert.equal((await owner.post('/admin/reports', fields).expect(200)).body.reportId, first.reportId, 'pressed twice');
  const [report] = (await owner.get('/admin/reports/driver').expect(200)).body.reports;
  assert.equal(await Report.countDocuments(), 1);
  assert.deepEqual(
    [report.reporter, report.reporterId, report.madeByTeam, report.openedByName, report.cameBy, report.reportedPublicId, report.status, report.holderName],
    ['أم أحمد', undefined, true, 'صاحب المنصة', 'phone', driver.publicId, 'in-review', undefined],
  );
  await settle();
  assert.deepEqual(await notesTo(driver), []);
  assert.deepEqual((await driver.get('/api/notifications').expect(200)).body, []);
  // It counts on his file as any other, and the answer goes to nobody by itself.
  assert.equal((await owner.get('/admin/api/stats').expect(200)).body.driverReportsPending, 1);
  assert.match((await owner.post(`/admin/reports/reply/${report.reportId}`, { text: 'شكراً' }).expect(400)).body.message, /اختار لمين/);
  await owner.put(`/admin/reports/${report.reportId}/status`, { status: 'resolved' }).expect(200);
  await settle();
  assert.deepEqual(await notesTo(driver), []);
  const { incident } = (await owner.get(`/admin/reports/detail/${report.reportId}`).expect(200)).body;
  assert.match(incident.timeline[0].text, /من أم أحمد/);
});

test('for an account: it is in his app, he hears of its state, and nothing of the team shows', async () => {
  const owner = await dashboard();
  const [customer, driver] = [await account('customer'), await account('provider')];
  const doc = await order(customer, { providerId: driver.id });
  const number = String(doc._id).slice(-8).toUpperCase();
  const sent = await owner.form('/admin/reports', form(driver, { fromId: String(customer.id), order: `#${number}` }), PNG, 'images')
    .attach('images', PNG, 'second.png').expect(201);
  const report = await Report.findOne({ reportId: sent.body.reportId }).lean();
  assert.equal(String(report.orderId), String(doc._id));
  assert.equal(report.moreImageIds.length, 1);
  await owner.get(`/admin/reports/images/${report.moreImageIds[0]}`).expect(200);

  const [mine] = (await customer.get('/api/reports/my').expect(200)).body;
  assert.equal(mine.content, 'تأخر ساعة وما رد.');
  assert.equal(mine.imageId, null);
  for (const field of ['madeByTeam', 'openedByName', 'openedById', 'cameBy', 'holderName', 'holderId', 'moreImageIds']) assert.equal(field in mine, false, field);
  await owner.put(`/admin/reports/${report.reportId}/status`, { status: 'resolved' }).expect(200);
  await settle();
  assert.equal((await notesTo(customer)).filter((note) => note.type === 'report_reply').length, 1);
  assert.deepEqual(await notesTo(driver), []);
  await owner.del(`/admin/reports/${report.reportId}`).expect(200);
  assert.equal(await SupportImage.countDocuments(), 0);
});

test('about a store and a store order; the accounts are found by name, store name, ID and phone', async () => {
  const owner = await dashboard();
  const [customer, shop] = [await account('customer'), await store()];
  const { storeOrderId } = await readyStoreOrder(customer, shop);
  const find = async (type, q) => (await owner.get(`/admin/reports/find/people?type=${type}&q=${encodeURIComponent(q)}`).expect(200)).body.people;
  assert.deepEqual((await find('store', shop.storeName)).map((person) => person.name), [shop.storeName]);
  assert.deepEqual((await find('', customer.publicId)).map((person) => person.id), [String(customer.id)]);
  assert.deepEqual(await find('driver', customer.publicId), []);
  assert.deepEqual(await find('user', 'x'), []);
  assert.equal('phone' in (await find('', customer.publicId))[0], false);
  const made = await owner.post('/admin/reports', form(shop, { type: 'store', order: String(storeOrderId).slice(-8) }));
  assert.equal(made.status, 201, made.body.message);
  const { reportId } = made.body;
  assert.equal(String((await Report.findOne({ reportId }).lean()).storeOrderId), String(storeOrderId));
});

test('refused: who may not, and what is missing or wrong; no picture stays', async () => {
  const owner = await dashboard();
  const [driver, customer] = [await account('provider'), await account('customer')];
  const demo = await account('provider');
  await User.updateOne({ _id: demo.id }, { $set: { demoKitId: demo.id } });
  const other = await order(customer);
  const wrong = [
    [{ type: 'x' }, /على مين/], [{ key: 'x' }, /حدّث/], [{ content: ' ' }, /شو صار/], [{ content: 'ا'.repeat(2001) }, /2000/],
    [{ category: 'كلام' }, /نوع/], [{ cameBy: '' }, /كيف وصلت/], [{ aboutId: String(customer.id) }, /من القائمة/], [{ aboutId: String(demo.id) }, /من القائمة/],
    [{ fromName: '' }, /مين اشتكى/], [{ fromName: 'ا'.repeat(61) }, /60/], [{ fromId: 'nobody' }, /مش موجود/], [{ fromId: String(driver.id) }, /نفس الحساب/],
    [{ order: 'zz' }, /مش مزبوط/], [{ order: String(other._id).slice(-8) }, /ما لقينا طلب/],
  ];
  for (const [extra, words] of wrong) {
    const res = await owner.form('/admin/reports', form(driver, extra), PNG, 'images');
    assert.equal(res.status, 400, JSON.stringify(extra));
    assert.match(res.body.message, words);
  }
  assert.match((await owner.form('/admin/reports', form(driver), Buffer.from('text'), 'images').expect(400)).body.message, /JPG/);
  const many = owner.form('/admin/reports', form(driver), PNG, 'images');
  for (let i = 0; i < 4; i += 1) many.attach('images', PNG, `${i}.png`);
  assert.match((await many.expect(400)).body.message, /4 صور/);
  assert.deepEqual([await Report.countDocuments(), await SupportImage.countDocuments()], [0, 0]);

  const staff = await dashboard(['reports.view']);
  await staff.get('/admin/reports/find/people?q=11').expect(403);
  assert.equal((await staff.post('/admin/reports', form(driver)).expect(403)).body.requestable, true);
});

test('a staff member without the permission asks the owner for that report, pictures too', async () => {
  const owner = await dashboard();
  const driver = await account('provider');
  const staff = await dashboard(['reports.view']);
  const asked = await staff.form('/admin/reports', form(driver), PNG, 'images').set('X-Owner-Request', '1');
  assert.equal(asked.status, 202, JSON.stringify(asked.body));
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  const report = await Report.findOne().lean();
  assert.ok(report.imageId);
  assert.match(report.openedByName, /^موظف/);
});

async function madeReport(owner) {
  const driver = await account('provider');
  return (await owner.post('/admin/reports', form(driver)).expect(201)).body.reportId;
}

test('handing it to a staff member: he alone is told, takes it back or gives it up, and two at once is one', async () => {
  const owner = await dashboard();
  const id = await madeReport(owner);
  const samir = await dashboard(['reports.view']);
  const samirId = await staffId();
  const lina = await dashboard(['reports.view', 'reports.assign']);
  const linaId = await staffId();
  await dashboard(['orders.view']);
  const blind = await staffId();
  await AdminPushSubscription.create([samirId, linaId].map((adminId) => ({ adminId, endpoint: `https://fcm.googleapis.com/${adminId}`, keys: { p256dh: 'x', auth: 'y' }, sessionVersion: 0 })));

  const choice = (await owner.get('/admin/reports/find/staff').expect(200)).body.staff.map((person) => person.id);
  assert.ok(choice.includes(String(samirId)) && !choice.includes(String(blind)));
  await owner.put(`/admin/reports/${id}/holder`, { to: String(blind), seen: '' }).expect(400);
  await samir.put(`/admin/reports/${id}/holder`, { to: String(samirId), seen: '' }).expect(403);

  await lina.put(`/admin/reports/${id}/holder`, { to: String(samirId), seen: '' }).expect(200);
  await settle();
  assert.deepEqual(alerts.map((alert) => [alert.to.endsWith(String(samirId)), alert.page]), [[true, 'driver-reports']]);
  assert.match(alerts[0].body, new RegExp(`سلّمك الشكوى ${id}`));
  // Somebody looking at an old page.
  assert.match((await lina.put(`/admin/reports/${id}/holder`, { to: String(linaId), seen: '' }).expect(409)).body.message, /صارت مع موظف/);
  assert.match((await lina.post(`/admin/reports/${id}/holder/mine`).expect(409)).body.message, /صارت مع/);
  await lina.del(`/admin/reports/${id}/holder/mine`).expect(409);
  await samir.del(`/admin/reports/${id}/holder/mine`).expect(200);

  const both = await Promise.all([samir, lina].map((staff) => staff.post(`/admin/reports/${id}/holder/mine`)));
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  await settle();
  assert.equal(alerts.length, 1, 'no alert for taking it himself');

  await owner.put(`/admin/reports/${id}/status`, { status: 'resolved' }).expect(200);
  const closed = await Report.findOne({ reportId: id }).lean();
  assert.ok(closed.holderName, 'it stays known who had it');
  assert.match((await owner.put(`/admin/reports/${id}/holder`, { to: String(samirId), seen: String(closed.holderId) }).expect(409)).body.message, /مسكّر/);
  await owner.put('/admin/reports/RPT-0/holder', { to: String(samirId), seen: '' }).expect(404);
});

test('frozen, deleted, or without the reports permission: his open reports are free again', async () => {
  const owner = await dashboard();
  for (const change of [
    (id) => owner.post(`/admin/staff/${id}/freeze`),
    (id) => owner.del(`/admin/staff/${id}`),
    (id) => owner.put(`/admin/staff/${id}`, { permissions: ['orders.view'] }),
  ]) {
    await dashboard(['reports.view']);
    const holder = String(await staffId());
    const [open, closed] = [await madeReport(owner), await madeReport(owner)];
    for (const id of [open, closed]) await owner.put(`/admin/reports/${id}/holder`, { to: holder, seen: '' }).expect(200);
    await owner.put(`/admin/reports/${closed}/status`, { status: 'rejected' }).expect(200);
    await change(holder).expect(200);
    assert.equal((await Report.findOne({ reportId: open }).lean()).holderId, null);
    assert.equal(String((await Report.findOne({ reportId: closed }).lean()).holderId), holder);
    await assert.rejects(hand(open, holder, { by: { id: 'x' } }), /موظف شغّال/);
  }
  // A new name alone frees nothing.
  await dashboard(['reports.view']);
  const holder = String(await staffId());
  const id = await madeReport(owner);
  await owner.put(`/admin/reports/${id}/holder`, { to: holder, seen: '' }).expect(200);
  await owner.put(`/admin/staff/${holder}`, { fullName: 'اسم جديد' }).expect(200);
  assert.equal(String((await Report.findOne({ reportId: id }).lean()).holderId), holder);
});

test('closed with him, then he may not have it any more: opened again it is free', async () => {
  const owner = await dashboard();
  const reopenedAfter = async (change) => {
    await dashboard(['reports.view']);
    const holder = String(await staffId());
    const id = await madeReport(owner);
    await owner.put(`/admin/reports/${id}/holder`, { to: holder, seen: '' }).expect(200);
    await owner.put(`/admin/reports/${id}/status`, { status: 'resolved' }).expect(200);
    await change(holder);
    await owner.put(`/admin/reports/${id}/status`, { status: 'in-review' }).expect(200);
    const report = await Report.findOne({ reportId: id }).lean();
    return [String(report.holderId) === holder, Boolean(report.holderName)];
  };
  assert.deepEqual(await reopenedAfter((id) => owner.post(`/admin/staff/${id}/freeze`).expect(200)), [false, false]);
  assert.deepEqual(await reopenedAfter((id) => owner.del(`/admin/staff/${id}`).expect(200)), [false, false]);
  assert.deepEqual(await reopenedAfter(() => {}), [true, true], 'one who still may keeps it');
});

test('an app\'s own report is as it was', async () => {
  const [customer, driver] = [await account('customer'), await account('provider')];
  const res = await customer.post('/api/reports', { reportedPublicId: driver.publicId, reportType: 'driver', content: 'تأخر' }).expect(201);
  for (const field of ['madeByTeam', 'openedByName', 'cameBy', 'holderId', 'moreImageIds']) assert.equal(field in res.body.report, false, field);
  assert.equal((await customer.get('/api/reports/my').expect(200)).body[0].content, 'تأخر');
});
