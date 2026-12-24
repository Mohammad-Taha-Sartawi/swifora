// What the team puts right on an order since 2026-12-24: a code locked after
// wrong tries, an abusive message taken out of its chat, and the mark of an
// order a store asked for itself. Real sign-ins and routes, in-memory
// MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const Notification = require('../src/models/Notification');
const Order = require('../src/models/Order');
const OrderChatImage = require('../src/models/OrderChatImage');
const OrderChatMessage = require('../src/models/OrderChatMessage');
const OrderEvent = require('../src/models/OrderEvent');
const StaffActivity = require('../src/models/StaffActivity');
const StoreOrder = require('../src/models/StoreOrder');
const StoreOrderChatMessage = require('../src/models/StoreOrderChatMessage');
const lifecycle = require('../src/services/orderLifecycle');
const storeReturns = require('../src/services/storeReturns');
const { checkDeliveryCode, issueDeliveryCode } = require('../src/services/deliveryCode');
const { checkPickupCode } = require('../src/services/storeHandover');

before(() => h.start('swifora_order_window_fixes'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const LATER = () => new Date(Date.now() + 10 * 60 * 1000);
const YEAR = () => new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const fileOf = async (admin, id) => (await admin.get(`/admin/orders/${id}/file`).expect(200)).body.file;
const texts = (file) => file.timeline.map((row) => row.text).join('\n');
const codeOf = async (id) => (await Order.findById(id).select('+deliveryCode').lean()).deliveryCode;

/** An order on its way, with its code. */
async function onItsWay(customer, driver, extra = {}) {
  const { _id } = await h.order(customer, {
    status: 'fulfilling', providerId: driver.id, acceptedAt: new Date(), fulfillingAt: new Date(), price: 20, ...extra,
  });
  await issueDeliveryCode(await Order.findById(_id).lean());
  return _id;
}
/** No digits of [code] in anything the team or a notification kept. */
async function nowhere(code, answers) {
  await h.settle();
  const kept = JSON.stringify([
    answers, await OrderEvent.find().lean(), await StaffActivity.find().lean(), await Notification.find().lean(), h.world.emitted,
  ]).replace(/[a-f0-9]{24}|\d{4}-\d\d-\d\dT[\d:.]+Z?|\d{5,}/g, '');
  assert.doesNotMatch(kept, new RegExp(`(^|\\D)${code}(\\D|$)`));
}

test('the delivery code: opened, or a new one to the customer, never shown to the team', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const id = await onItsWay(customer, driver);
  const old = await codeOf(id);
  const wrong = old === '0000' ? '1111' : '0000';
  const admin = await h.dashboard();
  const post = (work, who = admin) => who.post(`/admin/orders/${id}/codes/delivery/${work}`);

  assert.equal((await post('unlock')).body.code, 'CODE_NOT_LOCKED');
  const guess = () => checkDeliveryCode({ orderId: id, providerId: driver.id, code: wrong }).catch((error) => error.code);
  for (let i = 0; i < 5; i += 1) await guess();
  assert.equal(await guess(), 'DELIVERY_CODE_LOCKED');
  const seen = await fileOf(admin, id);
  assert.deepEqual(seen.codes.map((code) => [code.which, code.to, Boolean(code.lockedUntil)]), [['delivery', 'للزبون', true]]);

  const staff = await h.dashboard(['orders.view']);
  assert.equal((await post('unlock', staff)).status, 403);
  const [first, second] = await Promise.all([post('unlock'), post('unlock')]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409], 'pressed twice: once');
  assert.equal(await codeOf(id), old, 'the same code');
  assert.equal(await checkDeliveryCode({ orderId: id, providerId: driver.id, code: old }), 'code');

  h.world.emitted.length = 0;
  const renewed = await Promise.all([post('renew'), post('renew')]);
  assert.equal(renewed.filter((res) => res.status === 200).length, 1);
  const fresh = await codeOf(id);
  assert.notEqual(fresh, old);
  assert.equal(await checkDeliveryCode({ orderId: id, providerId: driver.id, code: old }).catch((error) => error.code), 'DELIVERY_CODE_INVALID');
  assert.equal(await checkDeliveryCode({ orderId: id, providerId: driver.id, code: fresh }), 'code');
  assert.ok(h.eventsTo(customer).some((item) => item.event === 'order_status_changed'), 'his open app reads it again');
  const note = (await h.notesTo(customer)).at(-1);
  assert.match(note.title, /رمز الاستلام جديد/);
  const mine = (await customer.get('/api/orders').expect(200)).body;
  assert.equal((mine.orders || mine).find((row) => row._id === String(id)).deliveryCode, fresh);
  await nowhere(fresh, [renewed.map((res) => res.body), await fileOf(admin, id), (await admin.get(`/admin/orders/${id}`)).body]);
  assert.match(texts(await fileOf(admin, id)), /بعت فريق سويفورا .* رمز الاستلام جديد/);

  await Order.updateOne({ _id: id }, { $set: { status: 'completed' } });
  assert.equal((await post('renew')).body.code, 'CODE_NOT_IN_USE');
  assert.equal((await admin.post(`/admin/orders/${id}/codes/magic/renew`)).status, 404);
});

test('the store’s two codes: the store is the one who gets the new one', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const { orderId, storeOrderId } = await h.readyStoreOrder(customer, shop);
  await h.accept(orderId, customer, driver);
  const admin = await h.dashboard();
  const old = (await StoreOrder.findById(storeOrderId).lean()).handoverCode;
  await StoreOrder.updateOne({ _id: storeOrderId }, { $set: { handoverLockedUntil: LATER() } });
  assert.deepEqual((await fileOf(admin, orderId)).codes.map((code) => [code.which, code.to]), [['handover', 'للمتجر']]);
  await admin.post(`/admin/orders/${orderId}/codes/handover/unlock`).expect(200);
  await checkPickupCode({ orderId, providerId: driver.id, code: old });
  await admin.post(`/admin/orders/${orderId}/codes/handover/renew`).expect(200);
  const fresh = (await StoreOrder.findById(storeOrderId).lean()).handoverCode;
  assert.notEqual(fresh, old);
  assert.ok(h.eventsTo(shop).some((item) => item.event === 'store_orders_changed'));
  assert.ok((await h.notesTo(shop)).some((note) => /رمز المتجر جديد/.test(note.title)));
  assert.equal((await h.notesTo(customer)).filter((note) => /رمز/.test(note.title)).length, 0, 'not the customer’s');
  await nowhere(fresh, [await fileOf(admin, orderId), (await admin.get(`/admin/stores/orders?id=${storeOrderId}`)).body]);

  // On the way back to the store.
  await Order.updateOne({ _id: orderId }, { $set: { status: 'fulfilling' } });
  await StoreOrder.updateOne({ _id: storeOrderId }, {
    $set: { pickedUpAt: new Date(), returnStartedAt: new Date(), returnCode: '4321', returnCodeLockedUntil: LATER() },
  });
  await admin.post(`/admin/orders/${orderId}/codes/return/unlock`).expect(200);
  await admin.post(`/admin/orders/${orderId}/codes/return/renew`).expect(200);
  const back = await StoreOrder.findById(storeOrderId).lean();
  assert.notEqual(back.returnCode, '4321');
  await assert.rejects(storeReturns.confirmReturnCode({ orderId, providerId: driver.id, code: '4321' }), { code: 'RETURN_CODE_INVALID' });
  await storeReturns.confirmReturnCode({ orderId, providerId: driver.id, code: back.returnCode });
  assert.ok((await StoreOrder.findById(storeOrderId).lean()).returnedAt);
});

test('an abusive message and its picture: gone for both sides, kept for the team', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const id = await onItsWay(customer, driver);
  const sides = { orderId: id, customerId: customer.id, providerId: driver.id, expiresAt: YEAR() };
  const picture = await OrderChatImage.create({ ...sides, contentType: 'image/jpeg', data: JPG, size: JPG.length });
  const bad = await OrderChatMessage.create({ ...sides, sender: 'provider', text: 'كلام مسيء', imageId: picture._id });
  const fine = await OrderChatMessage.create({ ...sides, sender: 'customer', text: 'وينك؟' });
  const admin = await h.dashboard();
  const url = `/admin/orders/${id}/chat/${bad._id}/remove`;
  const staff = await h.dashboard(['orders.view', 'stores.view']);
  assert.equal((await staff.post(url, { reason: 'شتيمة' })).status, 403);
  assert.equal((await admin.post(url, { reason: '' })).status, 400);
  assert.equal((await admin.post(`/admin/orders/${id}/chat/${customer.id}/remove`, { reason: 'شتيمة' })).status, 404);
  const other = await onItsWay(await h.account('customer'), await h.account('provider'));
  assert.equal((await admin.post(`/admin/orders/${other}/chat/${bad._id}/remove`, { reason: 'شتيمة' })).status, 404, 'of its own order only');

  const answers = await Promise.all([admin.post(url, { reason: 'شتيمة للزبون' }), admin.post(url, { reason: 'شتيمة للزبون' })]);
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409]);
  for (const person of [customer, driver]) {
    const live = h.eventsTo(person).filter((item) => item.event === 'order_chat_message');
    assert.equal(live.length, 1);
    assert.deepEqual([live[0].data.message._id.toString(), live[0].data.message.removed, live[0].data.message.imageId], [String(bad._id), true, null]);
  }
  const { listMessages, imageFor } = require('../src/services/orderChat');
  for (const [person, role] of [[customer, 'customer'], [driver, 'provider']]) {
    const { messages } = await listMessages({ orderId: id, userId: person.id, role });
    assert.deepEqual(messages.map((message) => message.text), ['حذف فريق سويفورا هذه الرسالة.', 'وينك؟']);
    await assert.rejects(imageFor({ orderId: id, imageId: String(picture._id), userId: person.id, role }), { status: 404 });
  }
  const window = (await admin.get(`/admin/orders/${id}`).expect(200)).body.chat;
  assert.deepEqual([window[0].text, window[0].removedReason, window[0].removedByName], ['كلام مسيء', 'شتيمة للزبون', 'صاحب المنصة']);
  await admin.get(`/admin/orders/${id}/chat-images/${picture._id}`).expect(200);
  assert.match(texts(await fileOf(admin, id)), /حذف فريق سويفورا .* رسالة من محادثة الطلب \(السبب: شتيمة للزبون\)/);
  assert.equal((await OrderChatMessage.findById(fine._id).lean()).removedAt, null);
  await h.settle();
  assert.ok(await StaffActivity.findOne({ action: 'حذف رسالة من محادثة طلب', success: true }).lean());
  assert.equal(JSON.stringify(await StaffActivity.find().lean()).includes('كلام مسيء'), false, 'the text stays in the chat alone');
});

test('the same in a store order’s chat', async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  const { storeOrderId } = await h.readyStoreOrder(customer, shop);
  const bad = await StoreOrderChatMessage.create({
    storeOrderId, customerId: customer.id, storeUserId: shop.id, sender: 'customer', text: 'كلام مسيء', expiresAt: YEAR(),
  });
  const admin = await h.dashboard();
  await admin.post(`/admin/stores/orders/${storeOrderId}/chat/${bad._id}/remove`, { reason: 'شتيمة' }).expect(200);
  for (const person of [customer, shop]) assert.ok(h.eventsTo(person).some((item) => item.event === 'store_order_chat_message' && item.data.message.removed));
  const { listMessages } = require('../src/services/storeOrderChat');
  assert.doesNotMatch((await listMessages({ storeOrderId, userId: shop.id, role: 'store' })).messages[0].text, /مسيء/);
  const { messages } = (await admin.get(`/admin/stores/orders/${storeOrderId}/chat`).expect(200)).body;
  assert.deepEqual([messages[0].text, messages[0].removedReason], ['كلام مسيء', 'شتيمة']);
});

test('an order the store asked for itself is marked with its name, and its story says the store', async () => {
  const [shop, driver] = [await h.store(), await h.account('provider')];
  const made = await shop.post('/api/orders', { type: 'product', description: 'علبة', phone: '0590000011', location: 'الشارع الرئيسي' });
  assert.equal(made.status, 201, made.text);
  const id = made.body._id;
  const admin = await h.dashboard();
  const row = (await admin.get('/admin/orders').expect(200)).body.orders[0];
  assert.deepEqual([row.byStore.name, String(row.byStore.storeId)], [shop.storeName, String(shop.storeId)]);
  await h.accept(id, shop, driver);
  await lifecycle.revokeAcceptance?.({ orderId: id, customerId: shop.id }).catch(() => {});
  const file = await fileOf(admin, id);
  assert.deepEqual([file.byStore.name, file.people.customer.name, file.people.store], [shop.storeName, shop.storeName, null]);
  assert.doesNotMatch(texts(file), /الزبون/);
  assert.match(texts(file), new RegExp(`أرسل المتجر «${shop.storeName}» الطلب`));
  // Searching inside «طوّلت» stays inside it.
  assert.equal((await admin.get(`/admin/orders?status=overdue&q=${encodeURIComponent('علبة')}`).expect(200)).body.orders.length, 0);
});
