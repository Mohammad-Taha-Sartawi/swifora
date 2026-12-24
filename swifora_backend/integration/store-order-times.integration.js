// The owner's times of store orders (2026-12-24): how long the store and the
// customer have to answer, and the preparation times. The real app and
// dashboard routes on a real MongoDB (integration/orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./orderWindowHarness');
const Notification = require('../src/models/Notification');
const StoreOrder = require('../src/models/StoreOrder');
const { priceChangesOf } = require('../src/services/orderPriceHistory');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const { expireStoreOrders } = require('../src/services/storeOrders');
const { storeTimeOver, customerTimeOver } = require('../src/services/storeOrderTimes');

before(() => harness.start('swifora_store_order_times'));
after(harness.stop);
beforeEach(async () => { await harness.reset(); resetOwnerSettingsCacheForTesting(); });

const URL = '/admin/money-settings/store-times';
const MINUTE = 60 * 1000;
const ago = (minutes) => new Date(Date.now() - minutes * MINUTE);
const read = (id) => StoreOrder.findById(id).lean();
const save = (owner, value, version = 0) => owner.put(URL, {
  storeMinutes: 10, customerMinutes: 30, prepChoices: [10, 15, 20, 30, 45, 60], version, ...value,
});
async function ask(shop) {
  const customer = await harness.account('customer');
  const res = await customer.post('/api/store-orders', {
    storeId: String(shop.storeId), description: 'شاورما', phone: '0590000044', location: 'الشارع الرئيسي',
  });
  assert.equal(res.status, 201, res.text);
  return { customer, id: res.body.order.id, order: res.body.order };
}
const minutesLeft = (order, from) => (new Date(order.answerBy) - new Date(from)) / MINUTE;
const price = (shop, id, body) => shop.put(`/api/store-orders/store/${id}/price`, { goodsPrice: 30, ...body });

test('nothing set: 10 and 30 minutes and the six times, also for an order from before', async () => {
  const shop = await harness.store();
  const { id, order } = await ask(shop);
  assert.equal(minutesLeft(order, order.createdAt), 10);
  const list = (await shop.get('/api/store-orders/store?tab=new').expect(200)).body;
  assert.deepEqual(list.times, { storeMinutes: 10, customerMinutes: 30, prepChoices: [10, 15, 20, 30, 45, 60] });
  await StoreOrder.collection.updateMany({}, { $unset: { storeAnswerMinutes: 1, customerAnswerMinutes: 1 } });
  await StoreOrder.updateOne({ _id: id }, { $set: { createdAt: ago(9.5) } });
  assert.equal(await expireStoreOrders(), 0);
  await StoreOrder.updateOne({ _id: id }, { $set: { createdAt: ago(10.1) } });
  assert.equal(await expireStoreOrders(), 1);
  const told = await Notification.findOne({ userId: shop.id, type: 'store_order_expired_store' }).lean()
    || (await harness.settle(), await Notification.findOne({ userId: shop.id, type: 'store_order_expired_store' }).lean());
  assert.equal(told.body, 'لم ترد خلال 10 دقائق على: شاورما');
});

test('a new time is for new orders and new prices; one waiting keeps its own, and each is told its minutes', async () => {
  const shop = await harness.store();
  const owner = await harness.dashboard();
  const [old, oldPriced] = [await ask(shop), await ask(shop)];
  await price(shop, oldPriced.id).expect(200);
  const answer = await save(owner, { storeMinutes: 20, customerMinutes: 45 }).expect(200);
  assert.match(answer.body.message, /مهلة رد المتجر من «10 دقائق» إلى «20 دقيقة»، مهلة موافقة الزبون من «30 دقيقة» إلى «45 دقيقة»/);
  const fresh = await ask(shop);
  assert.equal(minutesLeft(fresh.order, fresh.order.createdAt), 20);
  await StoreOrder.updateMany({ _id: { $in: [old.id, fresh.id] } }, { $set: { createdAt: ago(12) } });
  await StoreOrder.updateOne({ _id: oldPriced.id }, { $set: { pricedAt: ago(31) } });
  assert.equal(await expireStoreOrders({ io: null }), 2);
  assert.deepEqual([(await read(old.id)).status, (await read(oldPriced.id)).status, (await read(fresh.id)).status], ['expired', 'expired', 'pending']);

  const priced = (await price(shop, fresh.id).expect(200)).body.order;
  assert.equal(minutesLeft(priced, (await read(fresh.id)).pricedAt), 45);
  await StoreOrder.updateOne({ _id: fresh.id }, { $set: { pricedAt: ago(40) } });
  assert.equal(await expireStoreOrders(), 0);
  await StoreOrder.updateOne({ _id: fresh.id }, { $set: { pricedAt: ago(46) } });
  assert.equal(await expireStoreOrders(), 1);
  await harness.settle();
  const note = await Notification.findOne({ userId: fresh.customer.id, type: 'store_order_expired' }).lean();
  assert.match(note.body, /خلال 45 دقيقة فأُلغي/);
  const seen = (await fresh.customer.get(`/api/store-orders/${fresh.id}`).expect(200)).body.order;
  assert.deepEqual([seen.storeAnswerMinutes, seen.customerAnswerMinutes, seen.expiredWaitingFor], [20, 45, 'customer']);
  const listed = (await owner.get('/admin/stores/orders?status=expired').expect(200)).body.orders;
  assert.deepEqual(Object.fromEntries(listed.map((row) => [row.id, row.answerMinutes])), { [old.id]: 10, [oldPriced.id]: 30, [fresh.id]: 45 });
});

test('a new price after the agreement waits the owner\'s minutes: ready, the answer, and the history follow it', async () => {
  const shop = await harness.store();
  const owner = await harness.dashboard();
  const { customer, id } = await ask(shop);
  await price(shop, id).expect(200);
  await customer.put(`/api/store-orders/${id}/agree`, { goodsPrice: 30 }).expect(200);
  await save(owner, { customerMinutes: 60 }).expect(200);
  const changed = (await shop.put(`/api/store-orders/store/${id}/price-change`, { goodsPrice: 35 }).expect(200)).body.order;
  assert.equal(new Date(changed.priceChange.expiresAt) - new Date(changed.priceChange.requestedAt), 60 * MINUTE);
  // Back to a shorter time: this question keeps its hour.
  await save(owner, { customerMinutes: 5 }, 1).expect(200);
  const move = async (minutes) => {
    const at = ago(minutes);
    await StoreOrder.updateOne({ _id: id }, { $set: { pendingPriceAt: at } });
    await require('../src/models/OrderPriceChange').updateMany({ subject: id }, { $set: { askedAt: at } });
  };
  await move(50);
  assert.match((await shop.put(`/api/store-orders/store/${id}/ready`, { pickup: true }).expect(409)).body.error, /60 دقيقة على الأكثر/);
  assert.equal((await priceChangesOf('storeOrder', await read(id))).at(-1).answer, 'waiting');
  await move(61);
  const last = (await priceChangesOf('storeOrder', await read(id))).at(-1);
  assert.deepEqual([last.answer, last.answerText], ['expired', 'ما جاوب الزبون خلال 60 دقيقة، وضل السعر القديم']);
  await shop.put(`/api/store-orders/store/${id}/ready`, { pickup: true }).expect(200);
  assert.equal((await read(id)).goodsPrice, 30, 'the agreed price stayed');
});

test('the preparation times: the owner\'s, the usual ones of old apps, and the ones offered before', async () => {
  const shop = await harness.store();
  const owner = await harness.dashboard();
  await save(owner, { prepChoices: ['12', '25'] }).expect(200);
  assert.deepEqual((await shop.get('/api/store-orders/store?tab=new').expect(200)).body.times.prepChoices, [12, 25]);
  await save(owner, { prepChoices: [90] }, 1).expect(200);
  for (const prepMinutes of [90, 20, 25]) {
    const { id } = await ask(shop);
    assert.equal((await price(shop, id, { prepMinutes }).expect(200)).body.order.prepMinutes, prepMinutes);
  }
  const { id } = await ask(shop);
  const refused = await price(shop, id, { prepMinutes: 7 }).expect(400);
  assert.deepEqual([refused.body.code, refused.body.error], ['INVALID_PREP_MINUTES', 'اختار وقت التحضير: 90 دقيقة.']);
  // The team, for the store: the choices of now.
  const file = (await owner.get(`/admin/stores/orders/${id}/file`).expect(200)).body.file;
  assert.deepEqual(file.storeSteps.prepMinutes, [90]);
  await owner.post(`/admin/stores/orders/${id}/accept`, { goodsPrice: 30, seenText: 'شاورما', prepMinutes: 90 }).expect(200);
  assert.deepEqual([(await read(id)).prepMinutes, (await read(id)).customerAnswerMinutes], [90, 30]);
});

test('the owner only, checked, and saved once from two screens', async () => {
  const owner = await harness.dashboard();
  const staff = await harness.dashboard(['orders.view', 'stores.view', 'stores.edit']);
  await staff.get(URL).expect(403);
  await save(staff, { storeMinutes: 20 }).expect(403);
  for (const wrong of [{ storeMinutes: 2 }, { customerMinutes: 241 }, { prepChoices: [] }, { prepChoices: [30, 20] }]) await save(owner, wrong).expect(400);
  const both = await Promise.all([save(owner, { storeMinutes: 20 }), save(owner, { storeMinutes: 25 })]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  const now = (await owner.get(URL).expect(200)).body;
  assert.deepEqual([now.version, now.defaultValue.storeMinutes], [1, 10]);
  await save(owner, {}, 1).expect(200);
  assert.equal((await owner.get(URL).expect(200)).body.value.storeMinutes, 10);
});

test('the sweep reads its two indexes', async () => {
  await StoreOrder.init();
  const plan = async (filter) => JSON.stringify((await StoreOrder.find(filter).explain('queryPlanner')).queryPlanner.winningPlan);
  assert.match(await plan({ status: 'pending', ...storeTimeOver(new Date()) }), /"status":1,"createdAt":1/);
  assert.match(await plan({ status: 'priced', ...customerTimeOver('pricedAt', new Date()) }), /"status":1,"pricedAt":1/);
});
