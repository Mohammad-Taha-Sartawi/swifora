// The team does a store's step for it (the owner, 2026-12-24): accepts a new
// order, refuses it, or presses «جاهز», with the same result as from the
// store's app; and the order shown like an invoice from the figures it
// holds. The real routes on a real MongoDB (integration/orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./orderWindowHarness');
const Order = require('../src/models/Order');
const OrderEvent = require('../src/models/OrderEvent');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreCategory = require('../src/models/StoreCategory');
const StoreItem = require('../src/models/StoreItem');
const StoreOrder = require('../src/models/StoreOrder');
const User = require('../src/models/User');
const { isoDay } = require('../src/services/displayTime');
const { reportRange } = require('../src/services/reportRange');
const { presentActivity } = require('../src/services/staffActivity');
const { storeSalesReport } = require('../src/services/storeSalesReport');

const DAY_MS = 24 * 60 * 60 * 1000;

before(() => harness.start('swifora_store_order_by_team'));
after(harness.stop);
beforeEach(harness.reset);

const PERMISSIONS = ['stores.view', 'orders.view', 'orders.store_act', 'dashboard.money'];
const TEXT = '2 شاورما وبيبسي';
/** As the order window sends it: accepting also says which order it read. */
const act = (staff, id, step, body) => staff.post(`/admin/stores/orders/${id}/${step}`, step === 'accept' ? { seenText: TEXT, ...body } : body);
const fileOf = async (staff, id) => (await staff.get(`/admin/stores/orders/${id}/file`).expect(200)).body.file;
const sentTo = (body) => ({ phone: '0590000011', location: 'الشارع الرئيسي', ...body });

/** A store that pays 10% on each order, and a customer. */
async function people() {
  const [shop, customer] = [await harness.store(), await harness.account('customer')];
  await Store.updateOne({ _id: shop.storeId }, { $set: { 'billing.plan': 'commission', 'billing.commissionType': 'percent', 'billing.commissionValue': 10 } });
  return { shop, customer };
}
async function textOrder({ shop, customer }) {
  const res = await customer.post('/api/store-orders', sentTo({ storeId: String(shop.storeId), description: TEXT })).expect(201);
  return res.body.order.id;
}
async function item(shop, fields) {
  const category = await StoreCategory.findOneAndUpdate({ storeId: shop.storeId, name: 'الكل' }, {}, { upsert: true, returnDocument: 'after' });
  return StoreItem.create({ storeId: shop.storeId, categoryId: category._id, ...fields });
}

test('an order written freely: the team types the price, the customer agrees, «جاهز» sends it to the drivers', async () => {
  const all = await people();
  const { shop, customer } = all;
  const staff = await harness.dashboard(PERMISSIONS);
  const id = await textOrder(all);
  assert.deepEqual((await fileOf(staff, id)).storeSteps, { accept: 'price', text: TEXT, refuse: true, prepMinutes: [10, 15, 20, 30, 45, 60] });

  for (const goodsPrice of [undefined, '', '0', 'عشرين', 10001]) {
    assert.equal((await act(staff, id, 'accept', { goodsPrice }).expect(400)).body.code, 'INVALID_GOODS_PRICE');
  }
  await act(staff, id, 'accept', { goodsPrice: '40', prepMinutes: 7 }).expect(400);
  await act(staff, id, 'ready').expect(409);
  await act(staff, id, 'accept', { goodsPrice: '40.5', prepMinutes: '20' }).expect(200);
  const priced = await StoreOrder.findById(id).lean();
  assert.deepEqual([priced.status, priced.goodsPrice, priced.prepMinutes], ['priced', 40.5, 20]);
  assert.equal((await harness.notesTo(customer)).at(-1).type, 'store_order_priced', 'the same message as from the store');
  const told = (await harness.notesTo(shop)).at(-1);
  assert.match(told.title, /فريق سويفورا قبل طلبية بدالك/);
  assert.match(told.body, /40\.50 ₪.*الزبون يوافق/);
  // Its steps are over for now: nothing to press, by anybody.
  assert.equal((await fileOf(staff, id)).storeSteps, null);
  await act(staff, id, 'accept', { goodsPrice: 41 }).expect(409);
  await act(staff, id, 'refuse', { reason: 'ما في بضاعة' }).expect(409);

  await customer.put(`/api/store-orders/${id}/agree`, {}).expect(200);
  assert.equal(await StoreBillingEntry.countDocuments({ storeOrderId: id }), 1, 'the commission as always');
  const ready = await act(staff, id, 'ready').expect(200);
  const stored = await StoreOrder.findById(id).lean();
  assert.equal(stored.status, 'ready');
  const delivery = await Order.findById(stored.orderId).lean();
  assert.deepEqual([delivery.status, delivery.goodsPrice], ['pending', 40.5]);
  await harness.settle();
  assert.ok(harness.world.emitted.some((sent) => sent.event === 'new_order'), 'the drivers are looked for');

  // The code that hands the goods over is the store's: never in an answer,
  // the order's file or the staff log.
  const code = stored.handoverCode;
  assert.match(code, /^\d{4}$/);
  const log = await StaffActivity.find({ permission: 'orders.store_act', success: true }).sort({ at: 1 }).lean();
  const file = await fileOf(staff, id);
  for (const shown of [ready.body, log.map((entry) => [entry.changes, entry.details, entry.message]), { ...file, id: '', number: '', orderId: '' }]) {
    assert.doesNotMatch(JSON.stringify(shown), new RegExp(`"${code}"|handover`, 'i'));
  }

  // Who did it: on the order, and in the log.
  const events = await OrderEvent.find({ subject: id }).sort({ at: 1 }).lean();
  assert.deepEqual(events.map((event) => [event.type, event.price]), [['store_accepted', 40.5], ['store_ready', null]]);
  const lines = file.timeline.map((line) => line.text);
  assert.equal(lines.filter((text) => /قبل فريق سويفورا \(موظف \d+\) الطلبية بدل المتجر بثمن بضاعة 40\.5 ₪/.test(text)).length, 1);
  assert.equal(lines.filter((text) => /كبس فريق سويفورا .* «جاهز» بدل المتجر/.test(text)).length, 1);
  assert.equal(lines.filter((text) => /سعّر المتجر|جهّز المتجر/.test(text)).length, 0, 'not told a second time as the store’s doing');
  const read = log.map((entry) => presentActivity(entry));
  assert.match(read[0].headline, /^قبول طلب #\w+ بدل متجر متجر \d+$/);
  assert.equal(read[0].note, 'ثمن البضاعة: 40.50 ₪');
  assert.match(read[1].headline, /^كبس «جاهز» على طلب/);
});

test('the customer changed the order while the store was asked for its price: nothing is priced', async () => {
  const all = await people();
  const staff = await harness.dashboard(PERMISSIONS);
  const id = await textOrder(all);
  await all.customer.put(`/api/store-orders/${id}/content`, { description: '20 شاورما' }).expect(200);
  assert.equal((await act(staff, id, 'accept', { goodsPrice: 40 }).expect(409)).body.code, 'ORDER_MOVED_ON');
  assert.equal((await act(staff, id, 'accept', { goodsPrice: 40, seenText: undefined }).expect(400)).body.code, 'ORDER_TEXT_REQUIRED');
  assert.deepEqual([(await StoreOrder.findById(id).lean()).status, await OrderEvent.countDocuments({ subject: id })], ['pending', 0]);
  const { storeSteps } = await fileOf(staff, id);
  assert.equal(storeSteps.text, '20 شاورما');
  await act(staff, id, 'accept', { goodsPrice: 400, seenText: storeSteps.text }).expect(200);
  // The store's own app does not say what it read: as always.
  const again = await textOrder({ ...all, customer: await harness.account('customer') });
  await all.shop.put(`/api/store-orders/store/${again}/price`, { goodsPrice: 12 }).expect(200);
});

test('refusing: a reason the customer reads, and the store is told', async () => {
  const all = await people();
  const staff = await harness.dashboard(PERMISSIONS);
  const id = await textOrder(all);
  await act(staff, id, 'refuse', { reason: ' ' }).expect(400);
  await act(staff, id, 'refuse', { reason: 'س'.repeat(201) }).expect(400);
  await act(staff, id, 'refuse', { reason: 'المتجر مسكّر اليوم' }).expect(200);
  const note = (await harness.notesTo(all.customer)).at(-1);
  assert.deepEqual([note.type, note.body], ['store_order_refused', 'المتجر مسكّر اليوم']);
  assert.match((await harness.notesTo(all.shop)).at(-1).body, /المتجر مسكّر اليوم/);
  const lines = (await fileOf(staff, id)).timeline.map((line) => line.text).filter((text) => text.includes('رفض'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /رفض فريق سويفورا .* بدل المتجر \(السبب: المتجر مسكّر اليوم\)/);
});

test('refused by the team or by the store: each is told as what it was, and the apps as always', async () => {
  const all = await people();
  const staff = await harness.dashboard(PERMISSIONS);
  const byTeam = await textOrder(all);
  await act(staff, byTeam, 'refuse', { reason: 'المتجر مسكّر اليوم' }).expect(200);
  const byStore = await textOrder(all);
  const answer = await all.shop.put(`/api/store-orders/store/${byStore}/refuse`, { reason: 'خلصت البضاعة' }).expect(200);
  assert.equal('refusedBy' in answer.body.order, false);

  const { orders, counts } = (await staff.get('/admin/stores/orders?status=refused').expect(200)).body;
  assert.equal(counts.refused, 2);
  assert.deepEqual(Object.fromEntries(orders.map((order) => [order.id, order.refusedBy])), { [byTeam]: 'admin', [byStore]: null });
  const day = isoDay(new Date());
  const { range } = reportRange({ from: day, to: day });
  const { notCompletedWhy } = await storeSalesReport({ range, storeUserId: all.shop.id, withMoney: false });
  assert.deepEqual(notCompletedWhy, [
    { key: 'refused', label: 'رفضها المتجر', count: 1 }, { key: 'refusedByTeam', label: 'رفضها الفريق بدل المتجر', count: 1 },
  ]);
});

test('only one wins: a double press, a colleague, or the store itself', async () => {
  const all = await people();
  const staff = await harness.dashboard(PERMISSIONS);
  const other = await harness.dashboard(PERMISSIONS);
  const id = await textOrder(all);
  const answers = await Promise.all([
    act(staff, id, 'accept', { goodsPrice: 30 }),
    act(staff, id, 'accept', { goodsPrice: 30 }),
    act(other, id, 'refuse', { reason: 'ما في بضاعة' }),
    all.shop.put(`/api/store-orders/store/${id}/price`, { goodsPrice: 35 }),
  ]);
  assert.equal(answers.filter((res) => res.status === 200).length, 1, answers.map((res) => res.status).join());
  assert.ok(answers.filter((res) => res.status !== 200).every((res) => [404, 409].includes(res.status)));
  const winner = answers.findIndex((res) => res.status === 200);
  assert.equal(await OrderEvent.countDocuments({ subject: id }), winner === 3 ? 0 : 1);

  // «جاهز» twice at once: one delivery order.
  await StoreOrder.updateOne({ _id: id }, { $set: { status: 'preparing', goodsPrice: 30, agreedAt: new Date() } });
  const presses = await Promise.all([act(staff, id, 'ready'), act(other, id, 'ready'), all.shop.put(`/api/store-orders/store/${id}/ready`, {})]);
  assert.equal(presses.filter((res) => res.status === 200).length, 1);
  assert.equal(await Order.countDocuments({ storeOrderId: id }), 1);
});

test('a price the customer has not answered yet, and a pickup on an old store app, stop «جاهز»', async () => {
  const all = await people();
  const staff = await harness.dashboard(PERMISSIONS);
  const id = await textOrder(all);
  await StoreOrder.updateOne({ _id: id }, { $set: { status: 'preparing', goodsPrice: 30, agreedAt: new Date(), pendingGoodsPrice: 50, pendingPriceAt: new Date() } });
  assert.deepEqual((await fileOf(staff, id)).storeSteps, { ready: true, pickup: false, ownDelivery: false, waitingPrice: true });
  assert.equal((await act(staff, id, 'ready').expect(409)).body.code, 'PRICE_CHANGE_PENDING');

  await StoreOrder.updateOne({ _id: id }, { $set: { pendingGoodsPrice: null, pendingPriceAt: null, fulfillment: 'pickup' } });
  assert.equal((await act(staff, id, 'ready').expect(409)).body.code, 'PICKUP_APP_UPDATE_REQUIRED');
  await Store.updateOne({ _id: all.shop.storeId }, { $set: { 'pickupApp.capableAt': new Date() } });
  assert.match((await act(staff, id, 'ready').expect(200)).body.message, /يستلمه من المحل/);
  assert.equal(await Order.countDocuments({ storeOrderId: id }), 0, 'no driver for a pickup');
  assert.equal((await harness.notesTo(all.customer)).at(-1).type, 'store_pickup_ready');
  // «تم التسليم» stays the store's: the team is offered nothing more.
  assert.equal((await fileOf(staff, id)).storeSteps, null);
});

test('its own permission; the store sees an unknown order nowhere', async () => {
  const all = await people();
  const id = await textOrder(all);
  const viewer = await harness.dashboard(['stores.view', 'orders.view', 'orders.edit', 'stores.cancelOrder']);
  for (const step of ['accept', 'refuse', 'ready']) await act(viewer, id, step, { goodsPrice: 5, reason: 'ما في بضاعة' }).expect(403);
  assert.equal((await StoreOrder.findById(id).lean()).status, 'pending');
  const owner = await harness.dashboard();
  await act(owner, '64b000000000000000000001', 'accept', { goodsPrice: 5 }).expect(404);
  await act(owner, 'x', 'ready').expect(404);
});

test('an order from the list: accepted at its total, and shown like an invoice from its own figures', async () => {
  const all = await people();
  const { shop, customer } = all;
  const staff = await harness.dashboard(PERMISSIONS);
  const shawarma = await item(shop, {
    name: 'شاورما', price: 20,
    deal: { price: 15, startsAt: new Date(), endsAt: new Date(Date.now() + DAY_MS) },
    optionGroups: [{ name: 'إضافات', max: 1, options: [{ name: 'جبنة', price: 3 }] }],
  });
  const olives = await item(shop, { name: 'زيتون', price: 10, sellBy: 'weight' });
  await Store.updateOne({ _id: shop.storeId }, { $set: { catalogCount: 2 } });
  const res = await customer.post('/api/store-orders', sentTo({
    storeId: String(shop.storeId),
    note: 'بدون بصل',
    items: [
      { itemId: String(shawarma._id), quantity: 2, optionIds: [String(shawarma.optionGroups[0].options[0]._id)], note: 'حدّة' },
      { itemId: String(olives._id), quantity: 0.5 },
    ],
  })).expect(201);
  const { id } = res.body.order;
  assert.equal('priceBeforeDeal' in res.body.order.items[0], false, 'the app is sent what it always was');

  // The list changes afterwards: the order does not.
  await StoreItem.updateMany({}, { $set: { price: 99, deal: null, name: 'اسم جديد' } });
  const { invoice, storeSteps } = await fileOf(staff, id);
  assert.deepEqual([storeSteps.accept, storeSteps.total], ['cart', 41]);
  assert.deepEqual(invoice.lines.map((line) => [line.name, line.quantity, line.unitPrice, line.priceBeforeDeal, line.total]), [
    ['شاورما', '2', 18, 23, 36], ['زيتون', 'نص كيلو', 10, null, 5],
  ]);
  assert.deepEqual(invoice.lines[0].options, [{ group: 'إضافات', name: 'جبنة', price: 3 }]);
  assert.equal(invoice.lines[0].note, 'حدّة');
  assert.deepEqual([invoice.beforeDeals, invoice.dealDiscount, invoice.itemsTotal, invoice.goods, invoice.charges], [51, 10, 41, null, null]);
  assert.equal(invoice.note, 'بدون بصل');

  // Another total on the screen than the order's now: nothing is accepted.
  assert.equal((await act(staff, id, 'accept', { seenTotal: 40 }).expect(409)).body.code, 'CART_CHANGED');
  await act(staff, id, 'accept', { seenTotal: 41, goodsPrice: 5 }).expect(200);
  const stored = await StoreOrder.findById(id).lean();
  assert.deepEqual([stored.status, stored.goodsPrice, stored.discount], ['preparing', 41, 0], 'never a discount from the team');
  assert.equal(await StoreBillingEntry.countDocuments({ storeOrderId: id }), 1);

  // The delivery once a driver has it: the figures of the money part.
  await act(staff, id, 'ready').expect(200);
  const driver = await harness.account('provider');
  const { orderId } = await StoreOrder.findById(id).lean();
  await harness.accept(orderId, customer, driver, 25);
  const paid = await fileOf(staff, id);
  assert.deepEqual([paid.invoice.goods, paid.invoice.charges.delivery, paid.invoice.charges.total], [41, 25, paid.money.customer.total]);
  assert.equal(paid.invoice.charges.total, 66 + paid.invoice.charges.insurance);
  const delivery = (await staff.get(`/admin/orders/${orderId}/file`).expect(200)).body.file;
  assert.deepEqual(delivery.invoice, paid.invoice);
  // Where it goes: the same from the store's order and from the delivery,
  // with the commission the store's account holds for it.
  const line = await StoreBillingEntry.findOne({ storeOrderId: id, kind: 'commission' }).lean();
  assert.ok(line.amount >= 4.1);
  const { money } = paid;
  assert.deepEqual(delivery.money, money);
  assert.deepEqual([money.commission.store, money.store.net, money.store.reason], [line.amount, Math.round((41 - line.amount) * 100) / 100, '']);
  assert.equal(money.driver.net, (await Order.findById(orderId).lean()).providerEarning);
  const parts = [money.insurance.total, money.commission.total, money.customer.oldDebt, money.driver.net, money.store.net];
  assert.equal(Math.round(parts.reduce((sum, value) => sum + value, 0) * 100), Math.round(money.customer.total * 100));
  assert.equal(delivery.storeSteps, null);

  // Who may not see money: the items and the goods, as the window shows today.
  const plain = await harness.dashboard(['stores.view']);
  const hidden = await fileOf(plain, id);
  assert.deepEqual([hidden.money, hidden.invoice.goods, hidden.invoice.charges], [null, 41, null]);
});

test('an order without stored lines keeps its text', async () => {
  const all = await people();
  const staff = await harness.dashboard(PERMISSIONS);
  const id = await textOrder(all);
  assert.equal((await fileOf(staff, id)).invoice, null);
  const delivery = await harness.order(all.customer);
  assert.equal((await staff.get(`/admin/orders/${delivery._id}/file`).expect(200)).body.file.invoice, null);
});

test('a store the team froze cannot give the hand-over code: its order is only refused', async () => {
  const all = await people();
  const staff = await harness.dashboard(PERMISSIONS);
  const owner = await harness.dashboard();
  const [first, second] = [await textOrder(all), await textOrder({ ...all, customer: await harness.account('customer') })];
  // Frozen for its dues alone it still opens its app.
  await Store.updateOne({ _id: all.shop.storeId }, { $set: { 'billing.frozenAt': new Date() } });
  await act(staff, first, 'accept', { goodsPrice: 30 }).expect(200);
  await StoreOrder.updateOne({ _id: first }, { $set: { status: 'preparing', agreedAt: new Date() } });

  await owner.put(`/admin/stores/${all.shop.storeId}/status`, { status: 'blocked', days: 3 }).expect(200);
  assert.deepEqual((await fileOf(staff, first)).storeSteps, { frozen: true });
  assert.deepEqual((await fileOf(staff, second)).storeSteps, { frozen: true, refuse: true });
  for (const [id, step, body] of [[first, 'ready', {}], [second, 'accept', { goodsPrice: 30 }]]) {
    const refused = await act(staff, id, step, body).expect(409);
    assert.equal(refused.body.code, 'STORE_FROZEN');
    assert.match(refused.body.message, /المتجر مجمّد/);
  }
  assert.deepEqual([(await StoreOrder.findById(first).lean()).status, (await StoreOrder.findById(second).lean()).status], ['preparing', 'pending']);
  await act(staff, second, 'refuse', { reason: 'المتجر مسكّر' }).expect(200);

  // Its days are over, though no round has passed yet.
  await User.updateOne({ _id: all.shop.id }, { $set: { frozenUntil: new Date(Date.now() - 1000) } });
  assert.equal((await fileOf(staff, first)).storeSteps.ready, true);
  await act(staff, first, 'ready').expect(200);
});
