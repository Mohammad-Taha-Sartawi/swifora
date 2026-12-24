// «ثبّت المتجر أول القائمة» (the owner, 2026-12-24): a store the team pins
// stands first in every list the customer's app gets, open stores still
// before closed ones, until the end of the chosen Palestine day. The real
// app and dashboard routes on a real MongoDB (integration/orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./orderWindowHarness');
const Store = require('../src/models/Store');
const StoreCategory = require('../src/models/StoreCategory');
const StoreItem = require('../src/models/StoreItem');
const StoreSection = require('../src/models/StoreSection');
const StaffActivity = require('../src/models/StaffActivity');
const { presentActivity } = require('../src/services/staffActivity');
const { isoDay, dayEnd, formatDate } = require('../src/services/displayTime');

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAhead = (days) => isoDay(new Date(Date.now() + days * DAY_MS));

let section;
before(() => harness.start('swifora_store_pin'));
after(harness.stop);
beforeEach(async () => {
  await harness.reset();
  section = await StoreSection.create({ name: 'مطاعم' });
});

let made = 0;
/** A store of an active owner, without signing it in. */
async function shop(name, { open = true, governorate = harness.GOVERNORATE, inSection = section, ...extra } = {}) {
  made += 1;
  const owner = await require('../src/models/User').create({
    fullName: `صاحب ${name}`, email: `pin${made}@example.test`, password: 'x', role: 'store', status: 'active',
    area: harness.AREA, governorate, publicId: String(70000 + made),
  });
  return Store.create({
    userId: owner._id, name, sectionId: inSection._id, phone: '0590000022', governorate,
    area: harness.AREA, location: harness.PLACE, open, ...extra,
  });
}

const names = (res) => res.body.stores.map((store) => store.name);
const list = async (customer, query = '') => names(await customer.get(`/api/stores/list?sectionId=${section._id}${query}`).expect(200));
const pin = (owner, store, day) => owner.put(`/admin/stores/${store._id}/pin`, { day });

test('nothing pinned: the list is as it always was', async () => {
  await shop('ب'); await shop('أ'); await shop('ج', { open: false }); await shop('ت', { open: false });
  // A store from before pins: no such field in the database.
  await Store.collection.updateMany({}, { $unset: { pin: 1 } });
  const customer = await harness.account('customer');
  assert.deepEqual(await list(customer), ['أ', 'ب', 'ت', 'ج']);
});

test('pinned first among the open, first among the closed, and an open one is never under a closed one', async () => {
  await shop('أ');
  await shop('ب');
  const third = await shop('ج');
  const fourth = await shop('د');
  await shop('هـ', { open: false });
  const closed = await shop('و', { open: false });
  const customer = await harness.account('customer');
  const owner = await harness.dashboard();
  const pinned = await pin(owner, fourth, daysAhead(3)).expect(200);
  assert.equal(pinned.body.pin.by, 'صاحب المنصة');
  assert.equal(formatDate(pinned.body.pin.until), formatDate(new Date(Date.now() + 3 * DAY_MS)));
  assert.match(pinned.body.message, /تثبّت متجر «د» أول القائمة لحد آخر يوم/);
  await pin(owner, closed, daysAhead(0)).expect(200);
  assert.deepEqual(await list(customer), ['د', 'أ', 'ب', 'ج', 'و', 'هـ']);

  // Of several pinned, the one pinned first; a later last day keeps its place.
  await pin(owner, third, daysAhead(1)).expect(200);
  assert.deepEqual(await list(customer), ['د', 'ج', 'أ', 'ب', 'و', 'هـ']);
  await pin(owner, fourth, daysAhead(9)).expect(200);
  assert.deepEqual(await list(customer), ['د', 'ج', 'أ', 'ب', 'و', 'هـ']);

  // The same in the search by name; the app is told nothing about the pin.
  await Store.updateMany({}, { $set: { description: 'وصف' } });
  await Store.updateOne({ _id: fourth._id }, { $set: { name: 'مطعم ي' } });
  await Store.updateOne({ _id: third._id }, { $set: { name: 'مطعم س' } });
  await shop('مطعم أ');
  const found = await customer.get(`/api/stores/search?q=${encodeURIComponent('مطعم')}`).expect(200);
  assert.deepEqual(names(found), ['مطعم ي', 'مطعم س', 'مطعم أ']);
  assert.equal('pin' in found.body.stores[0], false);
  assert.doesNotMatch(JSON.stringify(found.body), /pin/i);

  // It closed: first of the closed only.
  await Store.updateOne({ _id: fourth._id }, { $set: { open: false } });
  assert.deepEqual(await list(customer), ['مطعم س', 'أ', 'ب', 'مطعم أ', 'مطعم ي', 'و', 'هـ']);
});

test('the pages follow it, and each section has its own', async () => {
  for (let n = 0; n < 21; n += 1) await shop(`فرع ${String(n).padStart(2, '0')}`);
  const last = await Store.findOne({ name: 'فرع 20' });
  const other = await StoreSection.create({ name: 'حلويات' });
  const sweets = await shop('أول', { inSection: other });
  const owner = await harness.dashboard();
  await pin(owner, last, daysAhead(0)).expect(200);
  await pin(owner, sweets, daysAhead(0)).expect(200);
  const customer = await harness.account('customer');
  const first = await list(customer);
  assert.deepEqual([first.length, first[0], first[1]], [20, 'فرع 20', 'فرع 00']);
  assert.deepEqual(await list(customer, '&page=2'), ['فرع 19'], 'each store once');
});

test('it ends by itself with the last Palestine day, and unpinning is immediate', async () => {
  await shop('أ');
  const store = await shop('ب');
  const owner = await harness.dashboard();
  const customer = await harness.account('customer');
  await pin(owner, store, daysAhead(0)).expect(200);
  const stored = (await Store.findById(store._id).lean()).pin.until;
  assert.equal(stored.getTime(), dayEnd(isoDay(new Date())).getTime(), 'midnight in Palestine');
  assert.deepEqual(await list(customer), ['ب', 'أ']);
  await Store.updateOne({ _id: store._id }, { $set: { 'pin.until': new Date(Date.now() - 1) } });
  assert.deepEqual(await list(customer), ['أ', 'ب'], 'nothing had to run');
  assert.equal((await owner.get(`/admin/stores/${store._id}`).expect(200)).body.store.pin, null);

  await pin(owner, store, daysAhead(2)).expect(200);
  const shown = (await owner.get('/admin/stores').expect(200)).body.stores.find((row) => row.name === 'ب');
  assert.equal(formatDate(shown.pin.until), formatDate(new Date(Date.now() + 2 * DAY_MS)));
  const pinnedNow = async () => (await owner.get('/admin/stores?open=pinned').expect(200)).body.stores.map((row) => row.name);
  assert.deepEqual(await pinnedNow(), ['ب'], 'the pinned ones alone');
  await owner.del(`/admin/stores/${store._id}/pin`).expect(200);
  assert.deepEqual(await pinnedNow(), []);
  assert.deepEqual(await list(customer), ['أ', 'ب']);
  await owner.del(`/admin/stores/${store._id}/pin`).expect(409);
});

test('offers and items found by name: the pinned store first, never a closed one over an open one', async () => {
  const cheap = await shop('رخيص', { catalogCount: 1 });
  const dear = await shop('غالي', { catalogCount: 1 });
  const shut = await shop('مسكّر', { catalogCount: 1, open: false });
  const far = await shop('بعيد', { catalogCount: 1, governorate: 'نابلس' });
  const item = async (store, price, deal) => {
    const category = await StoreCategory.create({ storeId: store._id, name: 'الكل' });
    return StoreItem.create({
      storeId: store._id, categoryId: category._id, name: 'كعكة', price, deal: { price: deal, startsAt: new Date(), endsAt: new Date(Date.now() + DAY_MS) },
    });
  };
  await item(cheap, 100, 10); await item(dear, 100, 80); await item(shut, 100, 95); await item(far, 100, 5);
  const customer = await harness.account('customer');
  const deals = async () => (await customer.get(`/api/stores/deals?governorate=${encodeURIComponent(harness.GOVERNORATE)}`).expect(200)).body.deals.map((row) => row.store.name);
  const found = async () => (await customer.get(`/api/stores/search?q=${encodeURIComponent('كعكة')}&governorate=${encodeURIComponent(harness.GOVERNORATE)}`).expect(200)).body.items.map((row) => row.store.name);
  assert.deepEqual(await deals(), ['رخيص', 'غالي', 'مسكّر']);
  assert.deepEqual(await found(), ['رخيص', 'غالي', 'بعيد', 'مسكّر']);
  const owner = await harness.dashboard();
  for (const store of [dear, shut, far]) await pin(owner, store, daysAhead(0)).expect(200);
  assert.deepEqual(await deals(), ['غالي', 'رخيص', 'مسكّر']);
  assert.deepEqual(await found(), ['غالي', 'رخيص', 'بعيد', 'مسكّر'], 'a store near the customer stays before one in another governorate');
});

test('only a real day, only who may, and the log says who pinned what until when', async () => {
  const store = await shop('الزيتون');
  const owner = await harness.dashboard();
  for (const day of [undefined, '', 'غداً', '2026-02-30', daysAhead(-1), daysAhead(400), 5]) {
    assert.match((await pin(owner, store, day).expect(400)).body.message, /يوم|بعيد/);
  }
  assert.equal((await Store.findById(store._id).lean()).pin.until, null);
  await owner.put('/admin/stores/64b000000000000000000001/pin', { day: daysAhead(1) }).expect(404);
  const viewer = await harness.dashboard(['stores.view', 'stores.edit']);
  await pin(viewer, store, daysAhead(1)).expect(403);
  const staff = await harness.dashboard(['stores.view', 'stores.pin']);
  await pin(staff, store, daysAhead(1)).expect(200);
  await staff.del(`/admin/stores/${store._id}/pin`).expect(200);
  await harness.settle();
  const lines = (await StaffActivity.find({ permission: 'stores.pin', success: true }).sort({ at: 1 }).lean()).map((entry) => presentActivity(entry));
  assert.deepEqual(lines.map((line) => line.headline), ['تثبيت متجر الزيتون أول القائمة', 'إلغاء تثبيت متجر الزيتون أول القائمة']);
  assert.match(lines[0].note, new RegExp(`^لحد ${formatDate(new Date(Date.now() + DAY_MS))}$`));
  assert.equal((await harness.notesTo({ id: store.userId })).length, 0, 'the store is not told');
});
