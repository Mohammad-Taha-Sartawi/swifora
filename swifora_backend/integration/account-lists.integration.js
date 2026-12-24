// The filters above the drivers, customers and stores lists, and what
// customers said of a driver in his file. Real sign-ins and routes, in-memory
// MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const h = require('./orderWindowHarness');
const PushToken = require('../src/models/PushToken');
const Rating = require('../src/models/Rating');
const Store = require('../src/models/Store');
const User = require('../src/models/User');
const { isoDay } = require('../src/services/displayTime');
const { seedLocationCatalog } = require('../src/services/locationCatalog');
const { fixPlace, loadPlaceChanges } = require('../src/services/placeChanges');

const DAY = 24 * 60 * 60 * 1000;

before(() => h.start('swifora_account_lists'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

/** The ids the list answers for [query]; its count must agree. */
async function listed(admin, kind, query = {}) {
  const { body } = await admin.get(`/admin/${kind}?${new URLSearchParams(query)}`).expect(200);
  assert.equal(body.total, body[kind].length);
  return body[kind].map((row) => row._id || row.id).sort();
}
const ids = (...people) => people.map((person) => String(person.storeId || person.id)).sort();

test('drivers: each filter, and all of them together', async () => {
  const day = (days) => isoDay(new Date(Date.now() + days * DAY));
  const nablus = await h.account('provider', { governorate: 'نابلس', area: 'نابلس', licenseExpiresOn: day(5) });
  const legacy = await h.account('provider', { governorate: '', area: h.AREA, isAvailable: false });
  const frozen = await h.account('provider', { licenseExpiresOn: day(-2), vehicleType: 'motorcycle' });
  const other = await h.account('provider', { area: h.OTHER_AREA, accountVerified: true });
  await User.updateOne({ _id: frozen.id }, { $set: { status: 'blocked' } });
  await PushToken.create({ userId: other.id, token: 'token-other', platform: 'android', role: 'provider', appBuild: 9999 });
  const admin = await h.dashboard();
  const list = (query) => listed(admin, 'drivers', query);

  assert.deepEqual(await list(), ids(nablus, legacy, frozen, other), 'nothing chosen: as today');
  assert.deepEqual(await list({ governorate: h.GOVERNORATE }), ids(legacy, frozen, other), 'with an old account of one place');
  assert.deepEqual(await list({ governorate: h.GOVERNORATE, area: h.OTHER_AREA }), ids(other));
  assert.deepEqual(await list({ account: 'frozen' }), ids(frozen));
  assert.deepEqual(await list({ account: 'active' }), ids(nablus, legacy, other));
  assert.deepEqual(await list({ account: 'waiting' }), []);
  assert.deepEqual(await list({ availability: 'available' }), ids(nablus, other));
  assert.deepEqual(await list({ unreached: 'yes' }), ids(nablus, legacy, frozen), 'no phone, switched off, frozen');
  assert.deepEqual(await list({ licence: 'soon' }), ids(nablus));
  assert.deepEqual(await list({ licence: 'expired' }), ids(frozen));
  assert.deepEqual(await list({ licence: 'unwritten' }), ids(legacy, other));
  assert.deepEqual(await list({ vehicle: 'motorcycle' }), ids(frozen));
  assert.deepEqual(await list({ vehicle: 'unset' }), ids(nablus, legacy, other));
  assert.deepEqual(await list({ verified: 'yes' }), ids(other));
  assert.deepEqual(await list({ verified: 'no' }), ids(nablus, legacy, frozen));
  assert.deepEqual(await list({ q: nablus.publicId }), ids(nablus));
  assert.deepEqual(await list({ q: 'provider', governorate: h.GOVERNORATE, unreached: 'yes', account: 'active' }), ids(legacy));

  const paged = (await admin.get('/admin/drivers?governorate=' + encodeURIComponent(h.GOVERNORATE) + '&pageSize=2&page=2').expect(200)).body;
  assert.deepEqual([paged.total, paged.pages, paged.drivers.length], [3, 2, 1]);
});

test('customers and stores: their own filters', async () => {
  const [customer, old, frozen] = [
    await h.account('customer', { accountVerified: true }), await h.account('customer'), await h.account('customer', { governorate: 'نابلس', area: 'نابلس' }),
  ];
  await User.collection.updateOne({ _id: old.id }, { $set: { createdAt: new Date(Date.now() - 60 * DAY) } });
  await User.updateOne({ _id: frozen.id }, { $set: { status: 'blocked' } });
  const admin = await h.dashboard();
  assert.deepEqual(await listed(admin, 'users'), ids(customer, old, frozen));
  assert.deepEqual(await listed(admin, 'users', { joined: 'month' }), ids(customer, frozen));
  assert.deepEqual(await listed(admin, 'users', { account: 'frozen', governorate: 'نابلس' }), ids(frozen));
  assert.deepEqual(await listed(admin, 'users', { verified: 'yes', joined: 'month' }), ids(customer));
  assert.deepEqual(await listed(admin, 'users', { account: 'frozen', state: 'active' }), []);

  const [open, closed] = [await h.store(), await h.store()];
  await Store.updateOne({ _id: closed.storeId }, { $set: { open: false } });
  await User.updateOne({ _id: closed.id }, { $set: { status: 'blocked' } });
  const { sectionId } = await Store.findById(open.storeId).lean();
  assert.deepEqual(await listed(admin, 'stores'), ids(open, closed));
  assert.deepEqual(await listed(admin, 'stores', { account: 'frozen' }), ids(closed));
  assert.deepEqual(await listed(admin, 'stores', { section: String(sectionId) }), ids(open));
  assert.deepEqual(await listed(admin, 'stores', { open: 'open', account: 'active', governorate: h.GOVERNORATE, area: h.AREA, q: open.storeName }), ids(open));
  assert.deepEqual(await listed(admin, 'stores', { open: 'open', account: 'frozen' }), []);
});

test('the main city of a governorate: under both of its stored names, also after its Arabic name was fixed', async () => {
  const NABLUS = 'نابلس';
  await seedLocationCatalog();
  const people = [];
  for (const role of ['provider', 'customer']) {
    people.push(await h.account(role, { governorate: NABLUS, area: NABLUS }), await h.account(role, { governorate: NABLUS, area: 'Nablus' }));
    await h.account(role, { governorate: NABLUS, area: 'Huwara' });
  }
  const shop = await h.store();
  await Store.updateOne({ _id: shop.storeId }, { $set: { governorate: NABLUS, area: NABLUS } });
  const admin = await h.dashboard();
  const agree = async () => {
    for (const area of [NABLUS, 'Nablus']) {
      assert.deepEqual(await listed(admin, 'drivers', { governorate: NABLUS, area }), ids(people[0], people[1]));
      assert.deepEqual(await listed(admin, 'users', { governorate: NABLUS, area }), ids(people[2], people[3]));
      assert.deepEqual(await listed(admin, 'stores', { governorate: NABLUS, area }), ids(shop));
    }
  };
  await agree();
  await fixPlace({ governorate: NABLUS, key: 'Nablus', seenName: 'نابلس', name: 'مدينة نابلس' });
  try {
    await agree();
  } finally {
    await h.reset();
    await loadPlaceChanges();
  }
});

test('a value the lists do not know is refused, never read as no filter', async () => {
  const admin = await h.dashboard();
  for (const query of [
    'drivers?account=x', 'drivers?governorate=x', 'drivers?area=x', `drivers?governorate=${encodeURIComponent(h.GOVERNORATE)}&area=x`,
    'drivers?licence=soon&licence=expired', 'drivers?vehicle=constructor', 'drivers?unreached=no', 'drivers?availability=x', 'drivers?verified=yes&verified=no',
    'users?joined=year', 'users?account=active&account=frozen', 'stores?section=x', 'stores?account=x',
  ]) {
    const res = await admin.get(`/admin/${query}`);
    assert.equal(res.status, 400, query);
    assert.match(res.body.error || res.body.message, /شيل الفلترة/);
  }
});

test('his ratings: the average, how many of each, the comments by page; names only for whoever sees customers', async () => {
  const [driver, customer] = [await h.account('provider'), await h.account('customer')];
  const given = [5, 5, 4, 1, ...Array(9).fill(5)];
  await Rating.insertMany(given.map((rating, index) => ({
    orderId: new mongoose.Types.ObjectId(), providerId: driver.id, customerId: customer.id, rating,
    comment: index === given.length - 1 ? '<b>ممتاز</b>' : '', createdAt: new Date(Date.now() - (given.length - index) * 60000),
  })));
  const url = `/admin/drivers/${driver.id}/ratings`;
  const admin = await h.dashboard();
  const first = (await admin.get(url).expect(200)).body;
  assert.deepEqual(first.stars, { 1: 1, 2: 0, 3: 0, 4: 1, 5: 11 });
  assert.deepEqual([first.average, first.total, first.pages, first.ratings.length], [4.6, 13, 2, 10]);
  assert.deepEqual([first.ratings[0].comment, first.ratings[0].customer.name], ['<b>ممتاز</b>', customer.name]);
  assert.match(first.ratings[0].orderNumber, /^#[0-9a-f]{8}$/);
  assert.equal((await admin.get(`${url}?page=2`)).body.ratings.length, 3);

  const staff = await h.dashboard(['drivers.view']);
  const seen = (await staff.get(url).expect(200)).body;
  assert.ok(seen.ratings.every((rating) => !('customer' in rating)));
  assert.ok(!JSON.stringify(seen).includes(customer.name));
  assert.equal((await (await h.dashboard(['users.view'])).get(url)).status, 403);
  assert.equal((await admin.get(`/admin/drivers/${customer.id}/ratings`)).status, 404);
  const none = (await admin.get(`/admin/drivers/${(await h.account('provider')).id}/ratings`).expect(200)).body;
  assert.deepEqual([none.average, none.total, none.ratings], [0, 0, []]);
});
