// The team hides one rating of a store, a driver or a customer, and puts it
// back (the owner, 2026-12-24): the average and the count everywhere, the
// lists the apps show, the team's view, and two changes at the same moment.
// The real routes on a real MongoDB (integration/orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const harness = require('./orderWindowHarness');
const CustomerRating = require('../src/models/CustomerRating');
const DeletedAccount = require('../src/models/DeletedAccount');
const Notification = require('../src/models/Notification');
const Offer = require('../src/models/Offer');
const Rating = require('../src/models/Rating');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const StoreRating = require('../src/models/StoreRating');
const User = require('../src/models/User');
const { deleteAccount } = require('../src/services/accountDeletion');
const { customerRatingSummaries } = require('../src/services/customerRatings');
const { purgeDeletedAccount } = require('../src/services/deletedAccounts');
const { presentActivity } = require('../src/services/staffActivity');

before(() => harness.start('swifora_rating_visibility'));
after(harness.stop);
beforeEach(harness.reset);

const STAFF = ['stores.view', 'users.view', 'ratings.hide'];
const change = (staff, kind, account, id, body) => staff.put(`/admin/ratings/${kind}/${account}/${id}`, body);

/** A store with an order each customer may rate. */
async function ratedStore(stars) {
  const shop = await harness.store();
  const orders = [];
  for (const rating of stars) {
    const customer = await harness.account('customer');
    const { storeOrderId } = await harness.readyStoreOrder(customer, shop);
    orders.push({ customer, id: String(storeOrderId) });
    if (rating) await customer.post(`/api/store-orders/${storeOrderId}/rating`, { rating, comment: `تعليق ${rating}` }).expect(201);
  }
  return { shop, orders };
}
const kept = async (shop) => {
  const store = await Store.findById(shop.storeId).lean();
  return [store.ratingSum, store.ratingCount];
};

test('a store’s rating: out of its average, count and list, still in its file, and back exactly', async () => {
  const { shop, orders } = await ratedStore([5, 4, 1]);
  const staff = await harness.dashboard(STAFF);
  const viewer = await harness.dashboard(['stores.view']);
  assert.deepEqual(await kept(shop), [10, 3]);
  const bad = await StoreRating.findOne({ rating: 1 }).lean();
  const told = await Notification.countDocuments({});

  await change(viewer, 'store', shop.storeId, bad._id, { hidden: true }).expect(403);
  await change(staff, 'store', shop.storeId, bad._id, { hidden: 'yes' }).expect(400);
  await change(staff, 'store', shop.storeId, bad._id, { hidden: true, reason: 'س'.repeat(201) }).expect(400);
  await change(staff, 'store', orders[0].customer.id, bad._id, { hidden: true }).expect(404);
  await change(staff, 'shop', shop.storeId, bad._id, { hidden: true }).expect(403);
  assert.deepEqual(await kept(shop), [10, 3]);

  await change(staff, 'store', shop.storeId, bad._id, { hidden: true, reason: 'كلام مش لائق' }).expect(200);
  assert.deepEqual(await kept(shop), [9, 2]);
  const own = (await shop.get('/api/stores/me/ratings').expect(200)).body;
  assert.deepEqual([own.average, own.count, own.stars[1], own.ratings.length], [4.5, 2, 0, 2]);
  assert.doesNotMatch(JSON.stringify(own), /تعليق 1|hidden/);
  const seen = (await orders[0].customer.get(`/api/stores/${shop.storeId}`).expect(200)).body.store;
  assert.deepEqual(seen.rating, { average: 4.5, count: 2 });

  const file = (await staff.get(`/admin/stores/${shop.storeId}`).expect(200)).body.store.ratings;
  assert.deepEqual([file.average, file.count, file.ratings.length], [4.5, 2, 3]);
  const row = file.ratings.find((item) => item.rating === 1);
  assert.deepEqual([row.comment, row.hidden.reason], ['تعليق 1', 'كلام مش لائق']);
  assert.match(row.hidden.by, /^موظف/);
  assert.ok(row.hidden.at);
  assert.ok(file.ratings.filter((item) => item !== row).every((item) => item.hidden === null));

  // The one who rated is not told, sees it as before and is not asked again.
  assert.equal(await Notification.countDocuments({}), told);
  await orders[2].customer.post(`/api/store-orders/${orders[2].id}/rating`, { rating: 5 }).expect(409);

  await change(staff, 'store', shop.storeId, bad._id, { hidden: true }).expect(409);
  await change(staff, 'store', shop.storeId, bad._id, { hidden: false }).expect(200);
  await change(staff, 'store', shop.storeId, bad._id, { hidden: false }).expect(409);
  assert.deepEqual(await kept(shop), [10, 3]);
  const back = await StoreRating.findById(bad._id).lean();
  assert.deepEqual([back.hiddenAt, back.hiddenBy, back.hiddenByName, back.hiddenReason, back.comment], [null, null, '', '', 'تعليق 1']);

  // Said in the log, on the store.
  await harness.settle();
  const log = await StaffActivity.find({ permission: 'ratings.hide', success: true }).sort({ at: 1 }).lean();
  assert.ok(log.every((entry) => entry.target.id === String(shop.storeId)));
  const read = log.map((entry) => presentActivity(entry));
  assert.match(read[0].headline, /^إخفاء تقييم 1 من 5 لـمتجر متجر \d+/);
  assert.match(read[0].note, /الطلب #\w+، السبب: كلام مش لائق/);
  assert.match(read[1].headline, /^إرجاع تقييم 1 من 5/);
});

test('a hidden rating older than the last 20 stays in the file, so it can be put back', async () => {
  const [driver, customer] = [await harness.account('provider'), await harness.account('customer')];
  const shop = await harness.store();
  const old = (minutes) => new Date(Date.now() - minutes * 60000);
  const id = () => new mongoose.Types.ObjectId();
  const rows = Array.from({ length: 23 }, (_, i) => ({ rating: 5, comment: `رأي ${i}`, createdAt: old(i), ...(i === 22 ? { hiddenAt: old(1), hiddenByName: 'سامي' } : {}) }));
  await StoreRating.insertMany(rows.map((row) => ({ ...row, storeOrderId: id(), storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id })));
  await CustomerRating.insertMany(rows.map((row) => ({ ...row, orderId: id(), customerId: customer.id, providerId: driver.id })));
  const staff = await harness.dashboard(STAFF);
  const inStore = (await staff.get(`/admin/stores/${shop.storeId}`).expect(200)).body.store.ratings.ratings;
  const inCustomer = (await staff.get(`/admin/users/search?id=${customer.id}`).expect(200)).body.user.ratings;
  for (const list of [inStore, inCustomer]) {
    assert.deepEqual([list.length, list[19].comment, list[20].comment, list[20].hidden.by], [21, 'رأي 19', 'رأي 22', 'سامي']);
  }
  await change(staff, 'store', shop.storeId, inStore[20].id, { hidden: false }).expect(200);
  assert.deepEqual(await kept(shop), [115, 23]);
});

test('a new rating while others are hidden, and a double press: the kept count is right', async () => {
  const { shop, orders } = await ratedStore([1, 2, 3, null, null]);
  const staff = await harness.dashboard(STAFF);
  const other = await harness.dashboard(STAFF);
  const rows = await StoreRating.find({}).sort({ rating: 1 }).lean();
  const answers = await Promise.all([
    change(staff, 'store', shop.storeId, rows[0]._id, { hidden: true }),
    change(other, 'store', shop.storeId, rows[0]._id, { hidden: true }),
    change(staff, 'store', shop.storeId, rows[1]._id, { hidden: true }),
    ...[3, 4].map((i) => orders[i].customer.post(`/api/store-orders/${orders[i].id}/rating`, { rating: 5 })),
  ]);
  assert.deepEqual(answers.map((res) => res.status).slice(0, 2).sort(), [200, 409]);
  assert.deepEqual(answers.slice(2).map((res) => res.status), [200, 201, 201]);
  assert.deepEqual(await kept(shop), [13, 3]);
});

test('a driver’s rating: his own figures and what customers see on his offer', async () => {
  const [driver, customer] = [await harness.account('provider'), await harness.account('customer')];
  for (const rating of [5, 5, 1]) {
    const done = await harness.order(customer, { status: 'completed', providerId: driver.id, price: 20, completedAt: new Date() });
    await customer.post(`/api/orders/${done._id}/rating`, { rating, comment: 'كلام' }).expect(201);
  }
  const open = await harness.order(customer);
  await Offer.create({ orderId: open._id, providerId: driver.id, price: 20, estimatedTime: 15, status: 'pending', expiresAt: new Date(Date.now() + 600000) });
  const figures = async () => {
    const stats = (await driver.get('/api/provider/stats').expect(200)).body;
    const offers = (await customer.get(`/api/offers/order/${open._id}`).expect(200)).body;
    const { average, count } = (offers.offers || offers)[0].providerRating;
    return [stats.averageRating, stats.ratingCount, stats.ratingStars, average, count];
  };
  assert.deepEqual(await figures(), [3.7, 3, 11, 3.7, 3]);
  const staff = await harness.dashboard(STAFF);
  const bad = await Rating.findOne({ rating: 1 }).lean();
  await change(staff, 'driver', driver.id, bad._id, { hidden: true }).expect(200);
  assert.deepEqual(await figures(), [5, 2, 10, 5, 2]);
  // His file: the same average, and the hidden one is still there to put back.
  const viewer = await harness.dashboard(['drivers.view']);
  const file = (await viewer.get(`/admin/drivers/${driver.id}/ratings`).expect(200)).body;
  assert.deepEqual([file.average, file.count, file.total, file.stars[1]], [5, 2, 3, 0]);
  assert.deepEqual(file.ratings.map((row) => [row.rating, Boolean(row.hidden)]), [[1, true], [5, false], [5, false]]);
  await change(staff, 'driver', driver.id, bad._id, { hidden: false }).expect(200);
  assert.deepEqual(await figures(), [3.7, 3, 11, 3.7, 3]);
});

test('a customer’s rating: what drivers see, and the list in his file', async () => {
  const [driver, customer] = [await harness.account('provider'), await harness.account('customer')];
  for (const rating of [4, 2]) {
    const done = await harness.order(customer, { status: 'completed', providerId: driver.id, price: 20, completedAt: new Date() });
    await driver.post(`/api/orders/${done._id}/customer-rating`, { rating, comment: `رأي ${rating}` }).expect(201);
  }
  const staff = await harness.dashboard(STAFF);
  const file = async () => (await staff.get(`/admin/users/search?id=${customer.id}`).expect(200)).body.user;
  const before = await file();
  assert.deepEqual([before.rating.average, before.rating.count], [3, 2]);
  assert.deepEqual(before.ratings.map((row) => [row.rating, row.comment, row.hidden]), [[2, 'رأي 2', null], [4, 'رأي 4', null]]);
  assert.match(before.ratings[0].raterName, /^provider/);
  assert.ok(before.ratings[0].raterPublicId);

  await change(staff, 'customer', customer.id, before.ratings[0].id, { hidden: true, reason: 'غلط' }).expect(200);
  const now = await file();
  assert.deepEqual([now.rating.average, now.rating.count, now.ratings.length, now.ratings[0].hidden.reason], [4, 1, 2, 'غلط']);
  assert.deepEqual([...(await customerRatingSummaries([customer.id])).values()], [{ average: 4, count: 1, positiveCount: 1 }]);

  await change(staff, 'customer', customer.id, before.ratings[1].id, { hidden: true }).expect(200);
  assert.equal((await file()).rating, null, 'none left: as nobody rated him');

  // The driver who wrote them goes for good: the words go, as on any other
  // rating, and so does what the team wrote about them; the hiding stays.
  await deleteAccount(await User.findById(driver.id));
  await purgeDeletedAccount(await DeletedAccount.findOne({ userId: driver.id }).select('+account +store'));
  const left = await CustomerRating.find({}).lean();
  assert.deepEqual(left.map((row) => [row.comment, row.hiddenReason, Boolean(row.hiddenAt)]), [['', '', true], ['', '', true]]);
});
