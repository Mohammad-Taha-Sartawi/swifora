// The names and phones an account had before, and a driver's new name that
// waits for the team. Real sign-ins and routes, in-memory MongoDB
// (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const AccountChange = require('../src/models/AccountChange');
const DeletedAccount = require('../src/models/DeletedAccount');
const DriverNameRequest = require('../src/models/DriverNameRequest');
const User = require('../src/models/User');
const { deleteAccount } = require('../src/services/accountDeletion');
const { purgeDeletedAccount } = require('../src/services/deletedAccounts');

before(() => h.start('swifora_account_changes'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const nameOf = async (person) => (await User.findById(person.id).lean()).fullName;
const rename = (person, fullName) => person.put('/api/users/profile', { fullName });
const waiting = (person) => DriverNameRequest.findOne({ userId: person.id, status: 'pending' }).lean();
const kept = async (person) => (await AccountChange.find({ userId: person.id }).sort({ at: 1, _id: 1 }).lean())
  .map((change) => [change.field, change.from, change.to, change.by]);

test('a customer renames himself at once, and the old name is kept in his file', async () => {
  const customer = await h.account('customer');
  const res = await rename(customer, 'اسم جديد').expect(200);
  assert.deepEqual(res.body, { message: 'Profile updated' });
  assert.equal(await nameOf(customer), 'اسم جديد');
  const admin = await h.dashboard();
  const { changes } = (await admin.get(`/admin/users/${customer.id}/changes`).expect(200)).body;
  assert.deepEqual([changes.length, changes[0].from, changes[0].to, changes[0].by], [1, customer.name, 'اسم جديد', 'self']);
  await rename(customer, 'اسم جديد').expect(200);
  assert.equal(await AccountChange.countDocuments(), 1, 'the same name is no change');
  assert.equal((await (await h.dashboard(['drivers.view'])).get(`/admin/users/${customer.id}/changes`)).status, 403);
});

test('a driver\'s new name: still a success, the old one stays, and the app is sent the account as it is', async () => {
  const driver = await h.account('provider');
  h.world.emitted.length = 0;
  const res = await rename(driver, 'سائق جديد').expect(200);
  assert.equal(res.body.code, 'NAME_WAITS_APPROVAL');
  assert.match(res.body.message, /بعد ما يوافق/);
  assert.equal(await nameOf(driver), driver.name);
  const sent = h.eventsTo(driver).find((item) => item.event === 'provider_profile_updated');
  assert.equal(sent.data.user.fullName, driver.name);
  assert.equal((await h.notesTo(driver)).length, 1);
  assert.equal(await AccountChange.countDocuments(), 0);

  // The same again changes nothing; a second name takes its place; the present
  // name takes the request back.
  await rename(driver, 'سائق جديد').expect(200);
  assert.equal((await h.notesTo(driver)).length, 1);
  await rename(driver, 'سائق ثاني').expect(200);
  assert.equal((await waiting(driver)).name, 'سائق ثاني');
  assert.equal(await DriverNameRequest.countDocuments({ status: 'pending' }), 1);
  assert.deepEqual((await rename(driver, driver.name).expect(200)).body, { message: 'Profile updated' });
  assert.equal(await waiting(driver), null);

  // His present name, saved long ago with a space too many, is no new name.
  await User.updateOne({ _id: driver.id }, { $set: { fullName: 'سائق  قديم ' } });
  assert.deepEqual((await rename(driver, 'سائق  قديم').expect(200)).body, { message: 'Profile updated' });
  assert.equal(await waiting(driver), null);

  // Two saves at once: one name waits.
  await Promise.all(['أ أ', 'ب ب', 'ج ج'].map((name) => rename(driver, name).expect(200)));
  assert.equal(await DriverNameRequest.countDocuments({ status: 'pending' }), 1);
});

test('the team approves: customers see the new name, the old one is kept, and he is told; once', async () => {
  const driver = await h.account('provider');
  await rename(driver, 'سائق جديد').expect(200);
  const admin = await h.dashboard();
  const { names } = (await admin.get('/admin/drivers/changes').expect(200)).body;
  assert.deepEqual([names.length, names[0].name, names[0].currentName], [1, 'سائق جديد', driver.name]);
  assert.equal((await admin.get('/admin/drivers/waiting')).body.changes, 1);
  const file = (await admin.get(`/admin/drivers/search?id=${driver.publicId}`)).body.driver;
  assert.equal(file.nameRequest.name, 'سائق جديد');

  const url = `/admin/drivers/${driver.id}/name-requests/${names[0].id}/approve`;
  assert.equal((await (await h.dashboard(['drivers.view'])).post(url)).status, 403);
  const other = await h.account('provider');
  assert.equal((await admin.post(`/admin/drivers/${other.id}/name-requests/${names[0].id}/approve`)).status, 409);
  const answers = await Promise.all([admin.post(url), admin.post(url)]);
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409]);
  assert.equal(await nameOf(driver), 'سائق جديد');
  const [change] = await AccountChange.find({ userId: driver.id }).lean();
  assert.deepEqual([change.from, change.to, change.by, change.adminName, change.unseen], [driver.name, 'سائق جديد', 'self', 'صاحب المنصة', false]);
  assert.equal((await h.notesTo(driver)).filter((note) => note.title === 'تغيّر اسمك').length, 1);
});

test('the team refuses, with a reason he reads', async () => {
  const driver = await h.account('provider');
  await rename(driver, 'كلام غلط').expect(200);
  const admin = await h.dashboard();
  const url = `/admin/drivers/${driver.id}/name-requests/${(await waiting(driver))._id}/reject`;
  for (const reason of [undefined, '', 'لا', 'ا'.repeat(201), { a: 1 }]) assert.equal((await admin.post(url, { reason })).status, 400);
  await admin.post(url, { reason: 'اكتب اسمك الحقيقي' }).expect(200);
  assert.equal((await admin.post(url, { reason: 'اكتب اسمك الحقيقي' })).status, 409);
  assert.equal(await nameOf(driver), driver.name);
  assert.ok((await h.notesTo(driver)).some((note) => /اكتب اسمك الحقيقي/.test(note.body)));
  assert.equal(await AccountChange.countDocuments(), 0);
});

test('a name the team writes itself needs no approval and answers the one waiting', async () => {
  const driver = await h.account('provider');
  await rename(driver, 'سائق جديد').expect(200);
  const admin = await h.dashboard();
  const user = await User.findById(driver.id).lean();
  const form = { fullName: 'اسم من الفريق', email: user.email, phone: '0599000001', area: h.AREA, governorate: h.GOVERNORATE, publicId: user.publicId, status: 'active' };
  await admin.put(`/admin/drivers/${driver.id}/profile`, form).expect(200);
  assert.equal(await nameOf(driver), 'اسم من الفريق');
  assert.equal(await waiting(driver), null);
  assert.deepEqual((await kept(driver)).map(([field, , to, by]) => [field, to, by]).sort(), [
    ['name', 'اسم من الفريق', 'team'], ['phone', '0599000001', 'team'],
  ]);
  assert.equal(await AccountChange.countDocuments({ unseen: true }), 0, 'the team knows what it did');
});

test('phones: changed by himself as today, kept, and a driver\'s ring the bell until looked at', async () => {
  const [driver, customer] = [await h.account('provider'), await h.account('customer')];
  const old = (await User.findById(driver.id).lean()).phoneNumbers[0].number;
  for (const person of [driver, customer]) {
    await person.post('/api/users/phones', { number: `059900010${person === driver ? 1 : 2}` }).expect((res) => assert.ok(res.status < 300, res.text));
  }
  await driver.put('/api/users/phones', { number: '0599000101', newNumber: '0599000103' }).expect((res) => assert.ok(res.status < 300, res.text));
  await driver.put('/api/users/phones/primary', { number: '0599000103' }).expect((res) => assert.ok(res.status < 300, res.text));
  assert.deepEqual(await kept(driver), [
    ['phoneAdded', '', '0599000101', 'self'],
    ['phone', '0599000101', '0599000103', 'self'],
    ['mainPhone', old, '0599000103', 'self'],
  ]);
  const admin = await h.dashboard();
  const { phones, readAt } = (await admin.get('/admin/drivers/changes').expect(200)).body;
  assert.deepEqual([phones.length, phones.every((change) => change.unseen && change.driverId === String(driver.id))], [3, true]);
  assert.equal((await admin.get('/admin/drivers/waiting')).body.changes, 3);
  for (const seen of [undefined, 'غلط', { $gt: 1 }]) assert.equal((await admin.post('/admin/drivers/changes/seen', { seen })).status, 400);
  await driver.post('/api/users/phones', { number: '0599000109' }).expect((res) => assert.ok(res.status < 300, res.text));
  await admin.post('/admin/drivers/changes/seen', { seen: readAt }).expect(200);
  assert.equal((await admin.get('/admin/drivers/waiting')).body.changes, 1, 'the one that came after the list was read');
  assert.equal(await AccountChange.countDocuments({ userId: customer.id, unseen: true }), 0);
});

test('a store owner\'s name and phone changed by the team are kept too', async () => {
  const shop = await h.store();
  const admin = await h.dashboard();
  const store = (await admin.get(`/admin/stores/${shop.storeId}`).expect(200)).body.store;
  await admin.put(`/admin/stores/${shop.storeId}/profile`, {
    name: store.name, ownerName: 'صاحب جديد', email: store.email, phone: '0599000201', sectionId: store.sectionId,
    governorate: store.governorate, area: store.area, location: '31.9038, 35.2034', description: '',
  }).expect((res) => assert.equal(res.status, 200, res.text));
  const { changes } = (await admin.get(`/admin/stores/${shop.storeId}/changes`).expect(200)).body;
  assert.deepEqual(changes.map((change) => change.field).sort(), ['name', 'phone']);
  assert.equal((await admin.get('/admin/stores/60a000000000000000000000/changes')).status, 404);
});

test('a deleted account takes its old names and phones with it', async () => {
  const driver = await h.account('provider');
  await driver.post('/api/users/phones', { number: '0599000301' });
  await rename(driver, 'سائق جديد').expect(200);
  await deleteAccount(await User.findById(driver.id));
  assert.equal(await waiting(driver), null, 'nobody answers a name of a deleted account');
  assert.equal(await AccountChange.countDocuments({ userId: driver.id }), 1, 'kept with the archive, for a restore');
  await purgeDeletedAccount(await DeletedAccount.findOne({ userId: driver.id }).lean());
  assert.equal(await AccountChange.countDocuments({ userId: driver.id }), 0);
  assert.equal(await DriverNameRequest.countDocuments({ userId: driver.id }), 0);
});
