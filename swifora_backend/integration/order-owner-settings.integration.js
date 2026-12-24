// What the owner sets about orders since 2026-12-24: how long an order waits
// at each step, when it is late, how many times a driver may say «لا أستطيع
// التوصيل» (and his count started over), and one kind of order stopped.
// Real sign-ins and routes, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const DeliveryReturn = require('../src/models/DeliveryReturn');
const Offer = require('../src/models/Offer');
const Order = require('../src/models/Order');
const StoreOrder = require('../src/models/StoreOrder');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');
const lifecycle = require('../src/services/orderLifecycle');
const { overdueOrdersFilter } = require('../src/services/overdueOrders');

before(() => h.start('swifora_order_owner_settings'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const ago = (ms) => new Date(Date.now() - ms);
const NABLUS = 'نابلس';

async function save(admin, setting, change, status = 200) {
  const url = `/admin/money-settings/${setting}`;
  const { value, version } = (await admin.get(url).expect(200)).body;
  const res = await admin.put(url, { ...value, ...change, version });
  assert.equal(res.status, status, res.text);
  return res.body;
}
const newOrder = (person, fields = {}) => person.post('/api/orders', {
  type: 'product', description: 'خبز', phone: '0590000011', location: 'الشارع الرئيسي', ...fields,
});
const newStoreOrder = (person, shop) => person.post('/api/store-orders', {
  storeId: String(shop.storeId), description: 'خبز وحليب', phone: '0590000011', location: 'الشارع الرئيسي',
});

test('the four settings are the owner’s, within their ranges, and told in the staff log', async () => {
  const owner = await h.dashboard();
  const staff = await h.dashboard(['settings.view', 'settings.maintenance', 'orders.view', 'dashboard.money']);
  for (const setting of ['order-times', 'late-orders', 'cannot-deliver-limit']) {
    assert.equal((await staff.get(`/admin/money-settings/${setting}`)).status, 403);
    assert.equal((await staff.put(`/admin/money-settings/${setting}`, { version: 0 })).status, 403);
  }
  assert.equal((await staff.put('/admin/maintenance/types/people', { paused: true })).status, 403);
  for (const offerMinutes of [0, 61, 1.5, '', 'خمسة', null]) await save(owner, 'order-times', { offerMinutes }, 400);
  const saved = await save(owner, 'order-times', { offerMinutes: 5 });
  assert.match(saved.message, /من «3 دقائق» إلى «5 دقائق»/);
  assert.equal(saved.defaultValue.offerMinutes, 3);
  // Two screens open: the second is told.
  const stale = await owner.put('/admin/money-settings/order-times', { ...saved.value, offerMinutes: 6, version: 0 });
  assert.equal(stale.body.code, 'SETTING_CHANGED');
  await h.settle();
  assert.equal(await StaffActivity.countDocuments({ success: true, action: 'تغيير مهل الطلب' }), 1);
});

test('an offer keeps the minutes it was sent with; the next one gets the new ones', async () => {
  const owner = await h.dashboard();
  const [customer, first, second] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const { _id } = await h.order(customer);
  const offerOf = async (driver) => {
    const { offer } = await lifecycle.submitOffer({ orderId: _id, providerId: driver.id, price: 20, estimatedTime: 15 });
    return Offer.findById(offer._id).lean();
  };
  const lasts = (offer) => Math.round((offer.expiresAt - offer.updatedAt) / MINUTE);
  const before = await offerOf(first);
  assert.equal(lasts(before), 3);
  await save(owner, 'order-times', { offerMinutes: 10 });
  assert.equal(lasts(await offerOf(second)), 10);
  assert.deepEqual((await Offer.findById(before._id).lean()).expiresAt, before.expiresAt);
});

test('a wait already running keeps its minutes, a new one goes by the new', async () => {
  const owner = await h.dashboard();
  const customer = await h.account('customer');
  const running = await h.order(customer, { sentToDriversAt: ago(20 * MINUTE) });
  await save(owner, 'order-times', { unansweredMinutes: 10 });
  await lifecycle.endUnansweredOrders(new Date());
  assert.equal((await Order.findById(running._id).lean()).status, 'pending', '20 of its 30 minutes');
  await lifecycle.endUnansweredOrders(new Date(Date.now() + 11 * MINUTE));
  assert.notEqual((await Order.findById(running._id).lean()).status, 'pending');
  const next = await h.order(customer);
  await lifecycle.endUnansweredOrders(new Date(Date.now() + 9 * MINUTE));
  assert.equal((await Order.findById(next._id).lean()).status, 'pending');
  await lifecycle.endUnansweredOrders(new Date(Date.now() + 11 * MINUTE));
  assert.notEqual((await Order.findById(next._id).lean()).status, 'pending');
});

test('«طوّل»: the hours the owner set, in the list', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await h.order(customer, { status: 'accepted', providerId: driver.id, acceptedAt: ago(4 * HOUR) });
  const late = async () => Order.countDocuments(await overdueOrdersFilter());
  assert.equal(await late(), 0, '6 hours by default');
  await save(owner, 'late-orders', { acceptedHours: 2 });
  assert.equal(await late(), 1);
  assert.equal((await owner.get('/admin/orders?overdue=1').expect(200)).body.orders.length, 1);
});

test('«لا أستطيع التوصيل»: the owner’s count and days, and a driver’s count started over', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const used = () => driver.get('/api/provider/cannot-deliver-status').expect(200).then((res) => res.body);
  const failed = (days) => DeliveryReturn.create({
    orderId: customer.id, providerId: driver.id, customerId: customer.id, reason: 'other', stage: 'before_start', createdAt: ago(days * 24 * HOUR),
  });
  await failed(1);
  await failed(5);
  assert.deepEqual(await used(), { allowed: true, used: 2, limit: 3, days: 7 });
  await save(owner, 'cannot-deliver-limit', { times: 2 });
  assert.equal((await used()).allowed, false);
  await save(owner, 'cannot-deliver-limit', { days: 3 });
  assert.deepEqual(await used(), { allowed: true, used: 1, limit: 2, days: 3 });

  const url = `/admin/drivers/${driver.id}/cannot-deliver`;
  const seen = (await owner.get(url).expect(200)).body;
  assert.deepEqual([seen.used, seen.limit, seen.at.length], [1, 2, 1]);
  const viewer = await h.dashboard(['drivers.view']);
  await viewer.get(url).expect(200);
  assert.equal((await viewer.post(`${url}/restart`, { reason: 'معه حق' })).status, 403);
  assert.equal((await owner.post(`${url}/restart`, { reason: '' })).status, 400);
  await owner.post(`${url}/restart`, { reason: 'كان معه حق' }).expect(200);
  assert.equal((await owner.post(`${url}/restart`, { reason: 'كان معه حق' })).status, 409, 'nothing left to start over');
  assert.equal((await used()).used, 0);
  assert.equal(await DeliveryReturn.countDocuments(), 2, 'nothing is deleted');
  assert.ok((await User.findById(driver.id).lean()).cannotDeliverCountFrom);
});

test('one kind of order stopped: that kind only, where it is stopped, from the store too', async () => {
  const owner = await h.dashboard();
  const [here, there, shop] = [
    await h.account('customer'), await h.account('customer', { governorate: NABLUS, area: 'Asira ash-Shamaliya' }), await h.store(),
  ];
  const running = (await newOrder(here)).body;
  const put = (type, body) => owner.put(`/admin/maintenance/types/${type}`, { text: '', startsAt: '', endsAt: '', ...body });

  assert.equal((await put('cakes', { paused: true })).status, 404);
  assert.equal((await put('people', { paused: true, governorates: ['مكان'] })).status, 400);
  assert.equal((await put('people', { paused: true, governorates: 'نابلس' })).status, 400);
  assert.equal((await put('people', {})).status, 400);

  const done = (await put('product', { paused: true, text: 'السائقين مشغولين', governorates: [h.GOVERNORATE] }).expect(200)).body;
  assert.match(done.message, /طلبات «منتج» \(رام الله والبيرة\)/);
  assert.equal(done.parts['types/product'].active, true);
  const refused = await newOrder(here);
  assert.deepEqual([refused.status, refused.body.code], [409, 'ORDER_TYPE_STOPPED']);
  assert.equal(refused.body.error, `في محافظة ${h.GOVERNORATE}: السائقين مشغولين`);
  assert.equal(refused.body.message, refused.body.error);
  assert.equal((await newOrder(shop)).body.code, 'ORDER_TYPE_STOPPED', 'the store’s own order of that kind');
  assert.equal((await newOrder(there)).status, 201, 'another governorate');
  assert.equal((await newStoreOrder(here, shop)).status, 201, 'orders from stores are another kind');
  assert.equal((await Order.findById(running._id).lean()).status, 'pending', 'the running order goes on');

  await put('stores', { paused: true }).expect(200);
  const fromStore = await newStoreOrder(there, shop);
  assert.match(fromStore.body.error, /الطلبات من المتاجر متوقفة مؤقتاً/);
  assert.equal(await StoreOrder.countDocuments(), 1);

  await put('product', { paused: false, text: '' }).expect(200);
  assert.equal((await owner.get('/admin/maintenance').expect(200)).body.parts['types/stores'].enabled, true);
  await Order.updateOne({ _id: running._id }, { $set: { status: 'cancelled' } });
  assert.equal((await newOrder(await h.account('customer'))).status, 201);
});
