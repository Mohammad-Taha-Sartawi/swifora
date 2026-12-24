// «طلبات مرفوضة»: a refused sign-up is kept with who refused it, and «رجّعه»
// puts it back among the waiting ones.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const harness = require('./orderWindowHarness');
const PendingProvider = require('../src/models/PendingProvider');
const PendingStore = require('../src/models/PendingStore');
const RejectedSignup = require('../src/models/RejectedSignup');
const StoreSection = require('../src/models/StoreSection');
const User = require('../src/models/User');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { archiveAccount, purgeDeletedAccount } = require('../src/services/deletedAccounts');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');

const { AREA, GOVERNORATE } = harness;
const PAGE = '/admin/refused-signups';
const REASON = 'الصورة غير واضحة';
let n = 0;

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  await harness.start('refused_signups');
  harness.world.app.use(PAGE, requireAdminSession, adminCsrfProtection, requireAdminPermission, require('../src/routes/adminRefusedSignups'));
  await Promise.all([PendingProvider, PendingStore, RejectedSignup].map((Model) => Model.createIndexes()));
});
beforeEach(harness.reset);
after(harness.stop);

async function driverSignup(extra = {}) {
  n += 1;
  const form = {
    fullName: 'سائق جديد', email: `new.driver${n}@example.test`, password: 'Olive!Tree2026', role: 'provider',
    phone: `0597${String(100000 + n)}`, area: AREA, governorate: GOVERNORATE, pushToken: 'device-1', pushPlatform: 'android', ...extra,
  };
  const res = await request(harness.world.app).post('/api/auth/register').set('X-Forwarded-For', `198.51.201.${n}`).send(form);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...form, id: String((await PendingProvider.findOne({ email: form.email }).lean())._id) };
}

const rejectDriver = (admin, id) => admin.del(`/admin/drivers/pending/${id}/reject`).send({ reason: REASON });

test('a refused driver shows with who, when, why and until when, and goes back as he was', async () => {
  const owner = await harness.dashboard();
  const form = await driverSignup();
  const before = await PendingProvider.findById(form.id).select('+password +signupPush').lean();
  assert.equal((await rejectDriver(owner, form.id)).status, 200);

  const list = await owner.get(PAGE).expect(200);
  assert.equal(list.body.total, 1);
  const [row] = list.body.rows;
  assert.equal(row.name, 'سائق جديد');
  assert.equal(row.phone, form.phone);
  assert.equal(row.reason, REASON);
  assert.equal(row.by, 'صاحب المنصة');
  assert.equal(row.canReturn, true);
  assert.equal(new Date(row.keptUntil) - new Date(row.rejectedAt), 30 * 24 * 60 * 60 * 1000);
  assert.doesNotMatch(JSON.stringify(list.body), /password|device-1|application/);
  for (const [search, found] of [['سائق', 1], [form.phone.slice(-6), 1], [form.email, 1], ['غير موجود', 0]]) {
    assert.equal((await owner.get(`${PAGE}?search=${encodeURIComponent(search)}`)).body.total, found, search);
  }

  // Two presses: one goes back.
  const back = await Promise.all([owner.post(`${PAGE}/drivers/${row.id}/return`), owner.post(`${PAGE}/drivers/${row.id}/return`)]);
  assert.equal(back.filter((res) => res.status === 200).length, 1, JSON.stringify(back.map((res) => res.body)));
  const waiting = await PendingProvider.findById(form.id).select('+password +signupPush').lean();
  assert.equal(waiting.password, before.password);
  assert.equal(waiting.signupPush.token, 'device-1');
  assert.equal(waiting.createdAt.getTime(), before.createdAt.getTime());
  assert.equal(waiting.returned.reason, REASON);
  assert.equal(await RejectedSignup.countDocuments(), 0);
  assert.equal(await User.countDocuments({ role: 'provider' }), 0, 'not approved by itself');

  // Signing in says it waits, and approving it works.
  const approved = await owner.post(`/admin/drivers/pending/${form.id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(await User.countDocuments({ role: 'provider', email: form.email }), 1);
});

test('it does not go back when the phone has an account or a new application meanwhile', async () => {
  const owner = await harness.dashboard();
  const form = await driverSignup();
  await rejectDriver(owner, form.id);
  const { _id: id } = await RejectedSignup.findOne().lean();
  const customer = await harness.account('customer', { phoneNumbers: [{ number: form.phone, primary: true }] });
  const taken = await owner.post(`${PAGE}/drivers/${id}/return`);
  assert.equal(taken.status, 409);
  assert.match(taken.body.message, new RegExp(`حساب زبون \\(ID ${customer.publicId}\\)`));
  await User.deleteOne({ _id: customer.id });

  const again = await driverSignup({ email: 'other.mail@example.test', phone: form.phone });
  const waiting = await owner.post(`${PAGE}/drivers/${id}/return`);
  assert.equal(waiting.status, 409);
  assert.match(waiting.body.message, /قيد المراجعة/);
  assert.equal(await RejectedSignup.countDocuments(), 1);
  assert.ok(again.id);
  // A new sign-up with the same email ends the refusal, as before.
  await PendingProvider.deleteMany({});
  await driverSignup({ email: form.email, phone: '0597999111' });
  assert.equal((await owner.post(`${PAGE}/drivers/${id}/return`)).status, 404);
});

test('a store goes back; its picture and its deleted section are said', async () => {
  const owner = await harness.dashboard();
  const section = await StoreSection.create({ name: 'مطاعم', icon: 'store' });
  const pending = await PendingStore.create({
    ownerName: 'صاحب متجر', email: 'shop@example.test', password: 'hash', storeName: 'متجر الزيتون', sectionId: section._id,
    logoUrl: '/uploads/ads/none.jpg', phone: '0597000001', governorate: GOVERNORATE, area: AREA, location: harness.PLACE,
  });
  await owner.del(`/admin/stores/requests/${pending._id}/reject`).send({ reason: REASON }).expect(200);
  await StoreSection.deleteOne({ _id: section._id });
  const { body } = await owner.get(`${PAGE}?role=store`);
  assert.equal(body.rows[0].storeName, 'متجر الزيتون');
  assert.equal(body.rows[0].lostFiles, 1);
  // The driver's address does not open a store's.
  assert.equal((await owner.post(`${PAGE}/drivers/${body.rows[0].id}/return`)).status, 404);
  const back = await owner.post(`${PAGE}/stores/${body.rows[0].id}/return`);
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.match(back.body.message, /انمسحت وقت الرفض/);
  assert.match(back.body.message, /القسم اللي كان مختاره انحذف/);
  const waiting = await PendingStore.findById(pending._id).lean();
  assert.equal(waiting.sectionId, null);
  assert.equal(waiting.logoUrl, '');
  assert.deepEqual(waiting.location, harness.PLACE);
  assert.equal((await owner.get('/admin/stores/requests')).body[0].returned.reason, REASON);
});

test('a refusal from before is only read; each kind needs its own permission', async () => {
  await RejectedSignup.collection.insertOne({ email: 'old@example.test', role: 'provider', password: 'hash', reason: REASON, rejectedAt: new Date() });
  const owner = await harness.dashboard();
  const [row] = (await owner.get(PAGE)).body.rows;
  assert.equal(row.canReturn, false);
  const refused = await owner.post(`${PAGE}/drivers/${row.id}/return`);
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /يسجّل من جديد/);

  const stores = await harness.dashboard(['stores.view']);
  assert.deepEqual((await stores.get(PAGE)).body.roles, ['store']);
  assert.equal((await stores.get(PAGE)).body.total, 0);
  assert.equal((await stores.get(`${PAGE}?role=provider`)).status, 403);
  const viewer = await harness.dashboard(['registrations.view']);
  assert.equal((await viewer.get(PAGE)).body.total, 1);
  assert.equal((await viewer.post(`${PAGE}/drivers/${row.id}/return`)).status, 403);
  assert.equal((await (await harness.dashboard(['orders.view'])).get(PAGE)).status, 403);
});

test('what was deleted at the refusal is still said on the waiting request, also after a second refusal', async () => {
  const owner = await harness.dashboard();
  const pending = await PendingStore.create({
    ownerName: 'صاحب متجر', email: 'lost@example.test', password: 'hash', storeName: 'متجر الورد',
    logoUrl: '/uploads/ads/none.jpg', phone: '0597000002', governorate: GOVERNORATE, area: AREA, location: harness.PLACE,
  });
  for (let i = 0; i < 2; i += 1) {
    await owner.del(`/admin/stores/requests/${pending._id}/reject`).send({ reason: REASON }).expect(200);
    const { _id: id } = await RejectedSignup.findOne().lean();
    await owner.post(`${PAGE}/stores/${id}/return`).expect(200);
    assert.equal((await owner.get('/admin/stores/requests')).body[0].returned.lostFiles, 1);
  }
});

test('deleting an account for good takes a refused application with its phone or email along', async () => {
  const owner = await harness.dashboard();
  const [mine, another] = [await driverSignup(), await driverSignup()];
  await rejectDriver(owner, mine.id);
  await rejectDriver(owner, another.id);
  const customer = await harness.account('customer', { phoneNumbers: [{ number: mine.phone, primary: true }] });
  await purgeDeletedAccount(await archiveAccount(customer.id));
  assert.deepEqual((await RejectedSignup.find().lean()).map((row) => row.phone), [another.phone]);
});
