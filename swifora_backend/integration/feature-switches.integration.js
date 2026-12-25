// «ميزات التطبيق»: the owner turns one feature off with his words; the server
// refuses it on every path, nothing written goes, an order sent keeps its
// price, and it comes back. The real routes on a real MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const harness = require('./orderWindowHarness');
const Rating = require('../src/models/Rating');
const SupportImage = require('../src/models/SupportImage');
const StoreCategory = require('../src/models/StoreCategory');
const StoreItem = require('../src/models/StoreItem');
const StoreOrder = require('../src/models/StoreOrder');
const User = require('../src/models/User');
const { resetFeaturesForTesting } = require('../src/services/featureSwitches');

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
let owner;

before(async () => {
  await harness.start('swifora_feature_switches');
  const { app } = harness.world;
  app.use('/api/order-chat', require('../src/routes/orderChat'));
  app.use('/api/store-order-chat', require('../src/routes/storeOrderChat'));
  app.use('/api/chat', require('../src/routes/chat'));
  app.use('/api/stores', require('../src/routes/storeCatalog'));
  app.use('/api/app', require('../src/routes/appUpdate'));
});
after(harness.stop);
beforeEach(async () => {
  await harness.reset();
  resetFeaturesForTesting();
  owner = await harness.dashboard();
});

const turn = (feature, paused, text = '', more = {}) => owner.put(`/admin/maintenance/features/${feature}`, { paused, text, ...more });
const off = async (person) => (await person.get('/api/app/features').expect(200)).body;
function refused(res, words) {
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.equal(res.body.code, 'FEATURE_OFF');
  assert.equal(res.body.message, words);
  assert.equal(res.body.error, words);
}

async function runningOrder() {
  const [customer, driver] = [await harness.account('customer'), await harness.account('provider')];
  const order = await harness.order(customer);
  await harness.accept(order._id, customer, driver);
  return { customer, driver, id: String(order._id) };
}

/** A store with one item at 30, on offer at 20. */
async function shopWithDeal() {
  const shop = await harness.store();
  const category = await StoreCategory.create({ storeId: shop.storeId, name: 'أصناف' });
  const item = await StoreItem.create({
    storeId: shop.storeId, categoryId: category._id, name: 'كنافة', price: 30, status: 'available',
    deal: { price: 20, startsAt: new Date(), endsAt: new Date(Date.now() + 86400000) },
  });
  await mongoose.connection.collection('stores').updateOne({ _id: shop.storeId }, { $set: { catalogCount: 1 } });
  return { shop, item: String(item._id) };
}

test('nothing set: every feature is on, for the owner alone to change', async () => {
  const customer = await harness.account('customer');
  assert.deepEqual(await off(customer), { off: {}, changesAt: null });
  const staff = await harness.dashboard(['settings.view', 'settings.maintenance']);
  await staff.put('/admin/maintenance/features/chat', { paused: true }).expect(403);
  await turn('stores', true).expect(404);
  await turn('chat', 'yes').expect(400);
});

test('the chat off: nothing new from either side, the old is read, and it comes back', async () => {
  const { customer, driver, id } = await runningOrder();
  await customer.post(`/api/order-chat/${id}/messages`, { text: 'أنا بالبيت' }).expect(201);
  await turn('chat', true, 'المحادثة واقفة اليوم').expect(200);
  for (const person of [customer, driver]) {
    refused(await person.post(`/api/order-chat/${id}/messages`, { text: 'مرحبا' }), 'المحادثة واقفة اليوم');
    assert.equal((await person.get(`/api/order-chat/${id}`).expect(200)).body.messages.length, 1);
    assert.deepEqual(await off(person), { off: { chat: 'المحادثة واقفة اليوم' }, changesAt: null });
  }
  const shop = await harness.store();
  const { storeOrderId } = await harness.readyStoreOrder(customer, shop);
  refused(await shop.post(`/api/store-order-chat/${storeOrderId}/messages`, { text: 'مرحبا' }), 'المحادثة واقفة اليوم');
  await customer.post('/api/chat/send', { text: 'يا دعم' }).expect(201);
  await turn('chat', false).expect(200);
  await driver.post(`/api/order-chat/${id}/messages`, { text: 'وصلت' }).expect(201);
});

test('pictures off: text goes on in both chats, the picture is refused and not kept', async () => {
  const { customer, id } = await runningOrder();
  await turn('pictures', true, 'بدون صور').expect(200);
  refused(await customer.form(`/api/order-chat/${id}/messages`, { text: 'شوف' }, JPG), 'بدون صور');
  refused(await customer.form('/api/chat/send', { text: 'شوف' }, JPG), 'بدون صور');
  await customer.post(`/api/order-chat/${id}/messages`, { text: 'مكتوب' }).expect(201);
  await customer.post('/api/chat/send', { text: 'مكتوب' }).expect(201);
  assert.equal(await SupportImage.countDocuments({}), 0);
});

test('ratings off: none of a driver, a customer or a store; the old one stays', async () => {
  const [customer, driver] = [await harness.account('customer'), await harness.account('provider')];
  const done = () => harness.order(customer, { status: 'completed', providerId: driver.id, price: 20, completedAt: new Date() });
  const [first, second] = [await done(), await done()];
  await customer.post(`/api/orders/${first._id}/rating`, { rating: 5 }).expect(201);
  const shop = await harness.store();
  const { storeOrderId } = await harness.readyStoreOrder(customer, shop);
  await turn('ratings', true, 'بدون تقييم').expect(200);
  refused(await customer.post(`/api/orders/${second._id}/rating`, { rating: 5 }), 'بدون تقييم');
  refused(await driver.post(`/api/orders/${second._id}/customer-rating`, { rating: 5 }), 'بدون تقييم');
  refused(await customer.post(`/api/store-orders/${storeOrderId}/rating`, { rating: 5 }), 'بدون تقييم');
  assert.equal(await Rating.countDocuments({}), 1);
});

test('favourites off: no new ♡, the home row goes, and the list is back as it was', async () => {
  const [customer, shop, other] = [await harness.account('customer'), await harness.store(), await harness.store()];
  await customer.put(`/api/stores/${shop.storeId}/favorite`).expect(200);
  await turn('favorites', true, 'لاحقاً').expect(200);
  refused(await customer.put(`/api/stores/${other.storeId}/favorite`), 'لاحقاً');
  assert.deepEqual((await customer.get('/api/stores/favorites').expect(200)).body, { stores: [] });
  assert.equal((await User.findById(customer.id).lean()).favoriteStores.length, 1);
  await turn('favorites', false).expect(200);
  assert.equal((await customer.get('/api/stores/favorites').expect(200)).body.stores.length, 1);
});

test('deals off: the own price everywhere, a cart not sent is told, a sent order keeps its price', async () => {
  const [customer, late] = [await harness.account('customer'), await harness.account('customer')];
  const { shop, item } = await shopWithDeal();
  const cart = (quantity, seenTotal) => ({
    storeId: String(shop.storeId), items: [{ itemId: item, quantity, optionIds: [] }], seenTotal, phone: '0590000011', location: 'البيت',
  });
  const sent = (await customer.post('/api/store-orders', cart(1, 20)).expect(201)).body.order;
  await turn('deals', true, 'بدون عروض').expect(200);

  const page = (await customer.get(`/api/stores/${shop.storeId}/catalog`).expect(200)).body.categories[0].items[0];
  assert.deepEqual([page.price, page.deal], [30, null]);
  const found = (await customer.get(`/api/stores/search?q=${encodeURIComponent('كنافة')}`).expect(200)).body.items[0].item;
  assert.deepEqual([found.price, found.deal], [30, null]);
  assert.deepEqual((await customer.get('/api/stores/deals').expect(200)).body.deals, []);
  refused(await shop.put(`/api/stores/me/catalog/items/${item}/deal`, { price: 10, days: 3 }), 'بدون عروض');

  const changed = await late.post('/api/store-orders', cart(1, 20)).expect(409);
  assert.equal(changed.body.code, 'PRICES_CHANGED');
  assert.equal(changed.body.total, 30);
  await late.post('/api/store-orders', cart(1, 30)).expect(201);

  // Sent before: edited or confirmed after, its line keeps 20.
  await customer.put(`/api/store-orders/${sent.id}/content`, { keep: [{ index: 0, quantity: 2 }] }).expect(200);
  await shop.put(`/api/store-orders/store/${sent.id}/confirm`, { goodsPrice: 40 }).expect(200);
  const kept = await StoreOrder.findById(sent.id).lean();
  assert.deepEqual([kept.items[0].unitPrice, kept.goodsPrice], [20, 40]);

  await turn('deals', false).expect(200);
  assert.equal((await customer.get(`/api/stores/${shop.storeId}/catalog`).expect(200)).body.categories[0].items[0].price, 20);
});

test('editing an order off, for some hours: it ends by itself, and the app knows when', async () => {
  const customer = await harness.account('customer');
  const order = await harness.order(customer);
  const wall = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Hebron', dateStyle: 'short', timeStyle: 'short' })
    .format(new Date(ms)).replace(' ', 'T');
  await turn('orderEdit', true, 'بدون تعديل', { endsAt: wall(Date.now() + 2 * 3600000) }).expect(200);
  refused(await customer.put(`/api/orders/${order._id}/content`, { description: 'حليب' }), 'بدون تعديل');
  const seen = await off(customer);
  assert.equal(seen.off.orderEdit, 'بدون تعديل');
  assert.ok(new Date(seen.changesAt) > new Date());
  await mongoose.connection.collection('appfeatures').updateOne({ key: 'offOrderEdit' }, { $set: { endsAt: new Date(Date.now() - 1000) } });
  resetFeaturesForTesting();
  assert.deepEqual(await off(customer), { off: {}, changesAt: null });
  await customer.put(`/api/orders/${order._id}/content`, { description: 'حليب' }).expect(200);
});
