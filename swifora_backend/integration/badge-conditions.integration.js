// The blue badge's conditions in a driver's and a store's file.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const harness = require('./orderWindowHarness');
const ChatMessage = require('../src/models/ChatMessage');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const StoreItem = require('../src/models/StoreItem');
const User = require('../src/models/User');

before(() => harness.start('badge_conditions'));
beforeEach(harness.reset);
after(harness.stop);

const badgeOf = async (admin, path) => {
  const res = await admin.get(`${path}/parts`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.badge;
};
const okOf = (badge) => Object.fromEntries(badge.conditions.map((condition) => [condition.key, condition.ok]));

test('a driver: what is known is worked out, the rest is ticked by hand with a name', async () => {
  const owner = await harness.dashboard();
  const driver = await harness.account('provider');
  const file = `/admin/drivers/${driver.id}`;
  assert.deepEqual(okOf(await badgeOf(owner, file)), { email: false, licence: false, vehicle: false, page: false, rated: false, said: false });

  await User.updateOne({ _id: driver.id }, {
    $set: {
      verified: true, vehicleType: 'motorcycle',
      providerDocuments: [{ kind: 'driver_license', storageKey: 'a'.repeat(32), contentType: 'image/jpeg', size: 10, sha256: 'a'.repeat(64) }],
    },
  });
  await ChatMessage.create({ userId: driver.id, sender: 'user', text: 'تم' });
  const now = await badgeOf(owner, file);
  assert.deepEqual(okOf(now), { email: true, licence: true, vehicle: true, page: false, rated: false, said: false });
  assert.ok(now.conditions.find((condition) => condition.key === 'said').saidAt, 'found, but not ticked by itself');
  assert.doesNotMatch(JSON.stringify(now), /storageKey|aaaa/);

  // Ticked by two staff at once: one name stays.
  const [first, second] = [await harness.dashboard(['drivers.view', 'drivers.verify']), await harness.dashboard(['drivers.view', 'drivers.verify'])];
  const both = await Promise.all([first, second].map((admin) => admin.put(`${file}/badge-conditions/page`, { done: true })));
  assert.deepEqual(both.map((res) => res.status), [200, 200]);
  const { by } = (await badgeOf(owner, file)).conditions.find((condition) => condition.key === 'page');
  await second.put(`${file}/badge-conditions/page`, { done: true });
  assert.equal((await badgeOf(owner, file)).conditions.find((condition) => condition.key === 'page').by, by);
  await harness.settle();
  const lines = await StaffActivity.find({ action: 'تعليم شرط من شروط الشارة الزرقاء' }).lean();
  assert.equal(lines.filter((line) => line.changes?.length).length, 1, 'the log has the one change');

  await owner.put(`${file}/badge-conditions/page`, { done: false }).expect(200);
  assert.equal(okOf(await badgeOf(owner, file)).page, false);
});

test('what is worked out cannot be ticked; wrong input and missing permission are refused', async () => {
  const owner = await harness.dashboard();
  const driver = await harness.account('provider');
  const file = `/admin/drivers/${driver.id}/badge-conditions`;
  for (const [key, body] of [['email', { done: true }], ['constructor', { done: true }], ['page', { done: 'yes' }], ['page', {}]]) {
    assert.equal((await owner.put(`${file}/${key}`, body)).status, 400, key);
  }
  assert.equal((await owner.put(`/admin/drivers/${new mongoose.Types.ObjectId()}/badge-conditions/page`, { done: true })).status, 404);
  const customer = await harness.account('customer');
  assert.equal((await owner.get(`/admin/drivers/${customer.id}/parts`)).status, 404);
  const viewer = await harness.dashboard(['drivers.view']);
  assert.equal((await viewer.put(`${file}/page`, { done: true })).status, 403);
  assert.equal((await User.findById(driver.id).lean()).badgeTicks?.page, undefined);
});

test('a store: approved pictures, hours and five visible items with approved pictures', async () => {
  const owner = await harness.dashboard();
  const shop = await harness.store();
  const file = `/admin/stores/${shop.storeId}`;
  assert.deepEqual(okOf(await badgeOf(owner, file)), { email: false, pictures: false, location: true, hours: false, items: false });

  const item = (n, extra) => ({ storeId: shop.storeId, categoryId: new mongoose.Types.ObjectId(), name: `صنف ${n}`, price: 5, ...extra });
  const approved = { image: { url: '/uploads/a.jpg' } };
  await StoreItem.create([
    item(1, approved), item(2, approved), item(3, { ...approved, status: 'sold_out' }), item(4, { moreImages: [{ url: '/uploads/b.jpg' }] }),
    item(5, { image: { pendingUrl: '/uploads/c.jpg' } }), item(6, { ...approved, status: 'hidden' }), item(7, { ...approved, adminHidden: true }),
  ]);
  await Store.updateOne({ _id: shop.storeId }, {
    $set: { 'logo.url': '/uploads/l.jpg', 'cover.pendingUrl': '/uploads/k.jpg', hours: [[{ from: '09:00', to: '17:00' }], [], [], [], [], [], []] },
  });
  await User.updateOne({ _id: shop.id }, { $set: { verified: true } });
  const almost = await badgeOf(owner, file);
  assert.deepEqual(okOf(almost), { email: true, pictures: false, location: true, hours: true, items: false });
  assert.equal(almost.conditions.find((condition) => condition.key === 'items').note, 'عنده 4');
  assert.equal(almost.conditions.find((condition) => condition.key === 'pictures').note, 'ناقص: الغلاف');
  await StoreItem.updateOne({ name: 'صنف 5' }, { $set: { 'image.url': '/uploads/c.jpg' } });
  await Store.updateOne({ _id: shop.storeId }, { $set: { 'cover.url': '/uploads/k.jpg' } });
  assert.deepEqual((await badgeOf(owner, file)).missing, []);
});

test('the badge itself is still given and kept with something missing', async () => {
  const owner = await harness.dashboard();
  const driver = await harness.account('provider');
  const given = await owner.put(`/admin/drivers/${driver.id}/account-verified`, { verified: true });
  assert.equal(given.body.accountVerified, true);
  const badge = await badgeOf(owner, `/admin/drivers/${driver.id}`);
  assert.equal(badge.given, true);
  assert.equal(badge.missing.length, 6);
});
