// «امنعه من طلب سائق مباشرة» (the owner, 2026-12-24): one store may not order
// a driver for itself until the team allows it; its customers' orders, their
// delivery, and what it asked for before go on. The real app and dashboard
// routes on a real MongoDB (integration/orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./orderWindowHarness');
const DeletedAccount = require('../src/models/DeletedAccount');
const Notification = require('../src/models/Notification');
const Offer = require('../src/models/Offer');
const Order = require('../src/models/Order');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const { archiveAccount, purgeDeletedAccount } = require('../src/services/deletedAccounts');
const { presentActivity } = require('../src/services/staffActivity');

before(() => harness.start('swifora_direct_orders_block'));
after(harness.stop);
beforeEach(harness.reset);

const REASON = 'طلبات وهمية كثيرة';
const askDriver = (person, requestId) => person.post('/api/orders', {
  type: 'product', description: 'أغراض للمتجر', phone: '0590000033', location: 'باب المتجر', ...(requestId ? { requestId } : {}),
});
const block = (person, shop, reason = REASON) => person.put(`/admin/stores/${shop.storeId}/direct-orders-block`, { reason });
const allow = (person, shop) => person.del(`/admin/stores/${shop.storeId}/direct-orders-block`);
const notices = async (shop) => (await harness.notesTo(shop)).map((note) => note.title);

test('nobody blocked: a store orders as always, also one from before this', async () => {
  const shop = await harness.store();
  await Store.collection.updateMany({}, { $unset: { directOrdersBlock: 1 } });
  await askDriver(shop).expect(201);
  assert.equal((await shop.get('/api/stores/me').expect(200)).body.store.directOrdersBlocked, null);
  const owner = await harness.dashboard();
  assert.equal((await owner.get(`/admin/stores/${shop.storeId}`).expect(200)).body.store.directOrdersBlock, null);
  await block(owner, shop).expect(200);
  await askDriver(shop).expect(409);
});

test('blocked: new orders and sending again are refused with the reason; the rest goes on', async () => {
  const shop = await harness.store();
  const other = await harness.store();
  const customer = await harness.account('customer');
  const [driver, second] = [await harness.account('provider'), await harness.account('provider')];
  const waiting = (await askDriver(shop, 'req-running-order-1').expect(201)).body;
  const taken = (await askDriver(shop).expect(201)).body;
  await harness.accept(taken._id, shop, driver);
  const owner = await harness.dashboard();
  const answer = await block(owner, shop, `  ${REASON}.  `).expect(200);
  assert.equal(answer.body.directOrdersBlock.by, 'صاحب المنصة');

  const refused = await askDriver(shop).expect(409);
  assert.equal(refused.body.code, 'STORE_DIRECT_ORDERS_BLOCKED');
  assert.equal(refused.body.error, refused.body.message, 'old apps show `error`');
  assert.match(refused.body.error, /موقوف لمتجرك\. السبب: طلبات وهمية كثيرة\. طلبات زبائنك وتوصيلها شغّالة عادي/);
  assert.equal((await shop.get('/api/stores/me').expect(200)).body.store.directOrdersBlocked.reason, REASON);

  // The order it had sent, asked for again by a phone that lost the answer.
  assert.equal((await askDriver(shop, 'req-running-order-1').expect(200)).body._id, waiting._id);
  // What runs goes on: a new offer, accepted by the store; the taken one.
  const offered = await second.post('/api/offers', { orderId: waiting._id, price: 20, estimatedTime: 15 });
  assert.equal(offered.status, 201, JSON.stringify(offered.body));
  assert.match((await shop.post(`/api/offers/${waiting._id}/resend`).expect(409)).body.error, /موقوف لمتجرك/);
  const offer = await Offer.findOne({ orderId: waiting._id, status: 'pending' }).lean();
  assert.ok(offer, 'the refused resend left the offers alone');
  await shop.post(`/api/offers/${offer._id}/accept`).expect(200);
  assert.equal((await Order.findById(taken._id).lean()).status, 'accepted');
  // Nor does the dashboard ask for a driver anew: the store is allowed first.
  const unanswered = (await Order.findOneAndUpdate({ _id: waiting._id }, { $set: { status: 'expired', providerId: null } }).lean())._id;
  const byTeam = await owner.post(`/admin/orders/${unanswered}/resend`).expect(409);
  assert.match(byTeam.body.message, /ممنوع يطلب سائق مباشرة.*اسمحله/);
  assert.equal((await Order.findById(unanswered).lean()).status, 'expired');

  // Its customers and other stores are not touched.
  const fromCustomer = await customer.post('/api/store-orders', {
    storeId: String(shop.storeId), description: 'شاورما', phone: '0590000044', location: 'الشارع الرئيسي',
  });
  assert.equal(fromCustomer.status, 201, JSON.stringify(fromCustomer.body));
  const { storeOrderId } = await harness.readyStoreOrder(customer, shop);
  assert.equal((await StoreOrder.findById(storeOrderId).lean()).status, 'ready');
  await askDriver(other).expect(201);
  await askDriver(customer).expect(201);

  // The team sends a customer's order from that store again, as always.
  const { orderId } = await harness.readyStoreOrder(customer, shop);
  await owner.post(`/admin/orders/${orderId}/resend`).expect(200);

  await allow(owner, shop).expect(200);
  await askDriver(shop).expect(201);
  await Order.updateOne({ _id: unanswered }, { $set: { status: 'pending' } });
  await owner.post(`/admin/orders/${unanswered}/resend`).expect(200);
});

test('pressed twice: once done, one notice each way', async () => {
  const shop = await harness.store();
  const owner = await harness.dashboard();
  assert.deepEqual((await Promise.all([block(owner, shop), block(owner, shop)])).map((res) => res.status).sort(), [200, 409]);
  assert.deepEqual(await notices(shop), ['طلب السائق مباشرة موقوف']);
  assert.match((await Notification.findOne({ userId: shop.id }).lean()).body, /السبب: طلبات وهمية كثيرة/);
  assert.deepEqual((await Promise.all([allow(owner, shop), allow(owner, shop)])).map((res) => res.status).sort(), [200, 409]);
  assert.deepEqual(await notices(shop), ['طلب السائق مباشرة موقوف', 'رجع طلب السائق مباشرة']);
  assert.equal(harness.eventsTo(shop).filter((item) => item.event === 'account_changed').length, 2, 'its open app reads it again, each way');
});

test('a reason is a must, only who may, the rest may ask the owner, and the log says it', async () => {
  const shop = await harness.store();
  const owner = await harness.dashboard();
  for (const reason of [null, '', '  لا ', 5, 'س'.repeat(301)]) assert.match((await block(owner, shop, reason).expect(400)).body.message, /السبب/);
  assert.match((await owner.put('/admin/stores/64b000000000000000000001/direct-orders-block', { reason: REASON }).expect(404)).body.message, /غير موجود/);
  await owner.del('/admin/stores/64b000000000000000000001/direct-orders-block').expect(404);
  const editor = await harness.dashboard(['stores.view', 'stores.edit', 'stores.status']);
  const refused = await block(editor, shop).expect(403);
  assert.deepEqual([refused.body.requestable, refused.body.change, refused.body.permissionLabel], [true, true, 'منع متجر من طلب سائق مباشرة أو السماح له']);
  await allow(editor, shop).expect(403);
  assert.equal((await Store.findById(shop.storeId).lean()).directOrdersBlock.at, null);
  const staff = await harness.dashboard(['stores.view', 'stores.directOrders']);
  await block(staff, shop).expect(200);
  const file = (await editor.get(`/admin/stores/${shop.storeId}`).expect(200)).body.store.directOrdersBlock;
  assert.equal(file.reason, REASON);
  assert.match(file.by, /^موظف/);
  assert.ok(file.at);
  await allow(staff, shop).expect(200);
  await harness.settle();
  const lines = (await StaffActivity.find({ permission: 'stores.directOrders', success: true }).sort({ at: 1 }).lean()).map((entry) => presentActivity(entry));
  assert.deepEqual(lines.map((line) => [line.headline, line.note]), [
    [`منع متجر ${shop.storeName} من طلب سائق مباشرة`, `السبب: ${REASON}`],
    [`السماح لمتجر ${shop.storeName} بطلب سائق مباشرة`, ''],
  ]);
});

test('the reason goes with the account deleted for good', async () => {
  const shop = await harness.store();
  const owner = await harness.dashboard();
  await block(owner, shop).expect(200);
  await harness.settle();
  assert.equal(await StaffActivity.countDocuments({ 'details.value': REASON }), 1);
  await archiveAccount(shop.id);
  await Store.deleteOne({ _id: shop.storeId });
  const archive = await DeletedAccount.findOne({ userId: shop.id }).select('userId role publicId documents').lean();
  await purgeDeletedAccount(archive);
  assert.equal(await StaffActivity.countDocuments({ 'details.value': REASON }), 0);
  const line = await StaffActivity.findOne({ permission: 'stores.directOrders' }).lean();
  assert.deepEqual([line.message, line.changes, line.details], ['', [], []]);
});
