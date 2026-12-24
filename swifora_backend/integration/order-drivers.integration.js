// «شيل السائق», «عيّن سائق» and «ابعته لكل سائقين المحافظة» from the
// dashboard's order window, and what the apps then have. Real sign-ins and
// routes, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const h = require('./orderWindowHarness');
const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const StoreOrder = require('../src/models/StoreOrder');
const RejectedOrder = require('../src/models/RejectedOrder');
const DeliveryReturn = require('../src/models/DeliveryReturn');
const OrderEvent = require('../src/models/OrderEvent');
const AccountActivity = require('../src/models/AccountActivity');
const StaffActivity = require('../src/models/StaffActivity');
const { buildStatement } = require('../src/services/accountStatement');
const lifecycle = require('../src/services/orderLifecycle');
const { resetOwnerSettingsCacheForTesting, saveOwnerValue } = require('../src/services/ownerSettings');

before(() => h.start('swifora_order_drivers'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const read = (id) => Order.findById(id).lean();
const pendingOf = async (driver) => (await driver.get('/api/provider/pending-orders').expect(200)).body.map((o) => String(o._id));
const assign = (admin, orderId, driver, extra = {}) => admin.post(`/admin/orders/${orderId}/driver/assign`, {
  driverId: String(driver.id), price: 25, estimatedTime: 20, currentDriverId: '', ...extra,
});

test('taking a driver off before pick-up reopens the order, frees him and never sends it back to him', async () => {
  const [customer, driver, other] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, driver);
  const admin = await h.dashboard();
  h.world.emitted.length = 0;

  const noReason = await admin.post(`/admin/orders/${_id}/driver/remove`, { currentDriverId: String(driver.id) });
  assert.equal(noReason.status, 400);
  assert.match(noReason.body.message, /اكتب/);
  const oldScreen = await admin.post(`/admin/orders/${_id}/driver/remove`, { currentDriverId: String(other.id), reason: 'متأخر كثير' });
  assert.equal(oldScreen.status, 409);
  assert.equal((await read(_id)).status, 'accepted');

  const done = await admin.post(`/admin/orders/${_id}/driver/remove`, { currentDriverId: String(driver.id), reason: 'متأخر كثير' });
  assert.equal(done.status, 200, done.text);
  await h.settle();

  const order = await read(_id);
  assert.deepEqual(
    [order.status, order.providerId, order.price, order.platformCommission, order.providerEarning],
    ['pending', null, 0, 0, 0],
  );
  assert.equal((await User.findById(driver.id).lean()).blockedUntil, null);
  // Not his refusal, not a "cannot deliver", and not on his report.
  assert.equal((await RejectedOrder.findOne({ orderId: _id, providerId: driver.id }).lean()).reason, 'released_by_team');
  assert.equal(await DeliveryReturn.countDocuments(), 0);
  assert.deepEqual((await driver.get('/api/provider/rejected-orders').expect(200)).body.filter((o) => String(o._id) === String(_id)), []);

  // The others see it again; he does not, live, by push or in his list.
  assert.deepEqual(await pendingOf(other), [String(_id)]);
  assert.deepEqual(await pendingOf(driver), []);
  const live = h.world.emitted.filter((item) => item.event === 'new_order');
  assert.ok(live.length > 0);
  assert.ok(live.every((item) => item.except.includes(`user:${driver.id}`)));
  assert.equal(await AccountActivity.countDocuments({ orderId: _id, type: 'order_received', providerId: driver.id }), 0);

  // Both are told once; the reason stays with the team unless shown.
  assert.deepEqual(h.eventsTo(driver).filter((e) => e.event === 'acceptance_revoked'), []);
  assert.ok(h.eventsTo(driver).some((e) => e.event === 'order_status_changed'));
  assert.ok(h.eventsTo(customer).some((e) => e.event === 'order_status_changed' && e.data.status === 'pending'));
  const [toDriver, toCustomer] = [await h.notesTo(driver), await h.notesTo(customer)];
  assert.deepEqual([toDriver.length, toCustomer.length], [1, 1]);
  assert.doesNotMatch(toDriver[0].body + toCustomer[0].body, /متأخر/);

  const event = await OrderEvent.findOne({ subject: _id }).lean();
  assert.deepEqual([event.type, event.reason, event.adminName, event.price], ['driver_removed', 'متأخر كثير', 'صاحب المنصة', 20]);
  // Pressed twice: nothing more happens.
  assert.equal((await admin.post(`/admin/orders/${_id}/driver/remove`, { currentDriverId: String(driver.id), reason: 'متأخر كثير' })).status, 409);
  assert.equal(await OrderEvent.countDocuments(), 1);
  const line = await StaffActivity.findOne({ action: 'شيل السائق عن طلب', success: true }).lean();
  assert.ok(line, 'the staff log has it');
  // His statement says the team did it, once.
  const statement = JSON.stringify(await buildStatement(await User.findById(driver.id).lean(), {}));
  assert.match(statement, /أزالتك الإدارة عن الطلب/);
  assert.doesNotMatch(statement, /رفض الطلب|ألغى الزبون قبول/);
});

test('a refusal from his old screen stays the team’s doing, and he is not sent it again', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  await h.account('provider');
  // He waits at the store with one of its orders, so he hears of its others.
  const [held, second] = [await h.readyStoreOrder(customer, shop), await h.readyStoreOrder(customer, shop)];
  await lifecycle.submitOffer({ orderId: held.orderId, providerId: driver.id, price: 20, estimatedTime: 5, multiOrder: true });
  await lifecycle.submitOffer({ orderId: second.orderId, providerId: driver.id, price: 20, estimatedTime: 5, multiOrder: true });
  for (const { orderId } of [held, second]) {
    const offer = await Offer.findOne({ orderId }).lean();
    await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: h.COMMISSION, insuranceFee: 0 });
  }
  const admin = await h.dashboard();
  h.world.emitted.length = 0;
  await admin.post(`/admin/orders/${second.orderId}/driver/remove`, { currentDriverId: String(driver.id), reason: 'متأخر كثير' }).expect(200);
  await h.settle();
  assert.deepEqual(h.eventsTo(driver).filter((e) => e.event === 'new_order'), [], 'not even as one waiting at the store');

  await driver.post(`/api/provider/orders/${second.orderId}/reject`).expect((res) => assert.ok(res.status < 500, res.text));
  const kept = await RejectedOrder.find({ orderId: second.orderId, providerId: driver.id }).lean();
  assert.deepEqual(kept.map((item) => item.reason), ['released_by_team']);
  assert.equal(await AccountActivity.countDocuments({ orderId: second.orderId, type: 'order_rejected_by_driver' }), 0);
});

test('pressed at the same moment, one order has one driver and one driver one order', async () => {
  const customer = await h.account('customer');
  const [one, two, rival] = [await h.account('provider'), await h.account('provider'), await h.account('provider')];
  const admin = await h.dashboard();

  // Two of the team give one order to two drivers.
  const first = await h.order(customer);
  const both = await Promise.all([assign(admin, first._id, one), assign(admin, first._id, two)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409], both.map((res) => res.text).join());
  const winner = String((await read(first._id)).providerId);
  const loser = winner === String(one.id) ? two : one;
  assert.equal((await User.findById(loser.id).lean()).blockedUntil ?? null, null, 'the other one is still free');
  assert.equal(await Offer.countDocuments({ orderId: first._id, status: 'accepted' }), 1);

  // One free driver is given two orders.
  const [second, third] = [await h.order(customer), await h.order(customer)];
  const twice = await Promise.all([assign(admin, second._id, loser), assign(admin, third._id, loser)]);
  assert.deepEqual(twice.map((res) => res.status).sort(), [200, 409], twice.map((res) => res.text).join());
  assert.equal(await Order.countDocuments({ status: 'accepted', providerId: loser.id }), 1);

  // The customer accepts an offer as the team gives the order to another.
  const fourth = await h.order(customer);
  const { offer } = await lifecycle.submitOffer({ orderId: fourth._id, providerId: rival.id, price: 22, estimatedTime: 5 });
  const free = await h.account('provider');
  const [byCustomer, byTeam] = await Promise.all([customer.post(`/api/offers/${offer._id}/accept`), assign(admin, fourth._id, free)]);
  assert.equal([byCustomer, byTeam].filter((res) => res.status === 200).length, 1, byCustomer.text + byTeam.text);
  const order = await read(fourth._id);
  const [has, not] = byTeam.status === 200 ? [free, rival] : [rival, free];
  assert.equal(String(order.providerId), String(has.id));
  assert.equal(order.price, byTeam.status === 200 ? 25 : 22);
  assert.equal((await User.findById(not.id).lean()).blockedUntil ?? null, null);
});

test('once the goods are with the driver he is neither taken off nor replaced', async () => {
  const [customer, driver, other] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, driver);
  await Order.updateOne({ _id }, { $set: { status: 'fulfilling', fulfillingAt: new Date() } });
  const admin = await h.dashboard();
  for (const res of [
    await admin.post(`/admin/orders/${_id}/driver/remove`, { currentDriverId: String(driver.id), reason: 'متأخر كثير' }),
    await assign(admin, _id, other, { currentDriverId: String(driver.id), reason: 'متأخر كثير', force: true }),
  ]) {
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'GOODS_WITH_DRIVER');
    assert.match(res.body.message, /الأغراض معه/);
  }
  assert.equal(String((await read(_id)).providerId), String(driver.id));
});

test('giving an order to a driver leaves the same order as an offer the customer accepted', async () => {
  const [customer, byOffer, byTeam, rival] = [
    await h.account('customer'), await h.account('provider'), await h.account('provider'), await h.account('provider'),
  ];
  const [first, second] = [await h.order(customer), await h.order(customer)];
  // One through the app's own routes.
  const offer = await byOffer.post('/api/offers', { orderId: String(first._id), price: 25, estimatedTime: 20 });
  assert.equal(offer.status, 201, offer.text);
  const offerId = (await Offer.findOne({ orderId: first._id }).lean())._id;
  await customer.post(`/api/offers/${offerId}/accept`).expect(200);
  // One by the team, over another driver's open offer.
  await lifecycle.submitOffer({ orderId: second._id, providerId: rival.id, price: 30, estimatedTime: 10 });
  const admin = await h.dashboard();
  h.world.emitted.length = 0;
  const done = await assign(admin, second._id, byTeam);
  assert.equal(done.status, 200, done.text);
  await h.settle();

  const [a, b] = [await read(first._id), await read(second._id)];
  for (const field of ['status', 'price', 'platformCommission', 'providerEarning', 'commissionPlan', 'commissionVat',
    'commissionVatPercent', 'commissionFree', 'insuranceFee', 'estimatedTime', 'pendingPrice', 'offerSuspendedUntil']) {
    assert.deepEqual(b[field], a[field], field);
  }
  assert.equal(String(b.providerId), String(byTeam.id));
  assert.ok((await User.findById(byTeam.id).lean()).blockedUntil > new Date(), 'the order holds him');
  assert.equal((await Offer.findOne({ orderId: second._id, providerId: byTeam.id }).lean()).status, 'accepted');
  const lost = await Offer.findOne({ orderId: second._id, providerId: rival.id }).lean();
  assert.deepEqual([lost.status, lost.rejectionReason], ['rejected', 'another_driver_selected']);

  // His app opens it, and he can start it; the customer sees who comes.
  assert.ok(h.eventsTo(byTeam).some((e) => e.event === 'offer_accepted' && String(e.data.orderId) === String(second._id)));
  assert.ok(h.eventsTo(rival).some((e) => e.event === 'offer_not_selected'));
  const told = (await h.notesTo(customer)).find((note) => String(note.orderId) === String(second._id) && note.type === 'order_pending');
  assert.match(told.body, new RegExp(byTeam.name));
  assert.match(told.body, /25\.00 ₪/);
  assert.equal((await byTeam.put(`/api/orders/${second._id}/fulfilling`)).status, 200);

  const kinds = await AccountActivity.find({ orderId: second._id, providerId: byTeam.id, type: { $in: ['offer_sent', 'offer_accepted'] } }).lean();
  assert.deepEqual(kinds.map((row) => [row.type, row.by]).sort(), [['offer_accepted', 'admin'], ['offer_sent', 'admin']]);
});

test('replacing a driver is one step: the old one is off, the new one has it', async () => {
  const [customer, driver, next] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, driver);
  const admin = await h.dashboard();
  const current = String(driver.id);
  assert.equal((await assign(admin, _id, next, { currentDriverId: current })).body.code, 'REASON_REQUIRED');
  assert.equal((await assign(admin, _id, next, { reason: 'سيارته تعطلت' })).status, 409, 'the screen must know the driver');
  assert.equal((await assign(admin, _id, driver, { currentDriverId: current, reason: 'سيارته تعطلت' })).body.code, 'SAME_DRIVER');
  // A refused replacement leaves the first driver on it.
  await User.updateOne({ _id: next.id }, { $set: { status: 'inactive' } });
  assert.equal((await assign(admin, _id, next, { currentDriverId: current, reason: 'سيارته تعطلت', force: true })).status, 409);
  assert.equal(String((await read(_id)).providerId), current);
  await User.updateOne({ _id: next.id }, { $set: { status: 'active' } });

  // Pressed twice at the same moment: one of them wins, once.
  const both = await Promise.all([1, 2].map(() => assign(admin, _id, next, { currentDriverId: current, reason: 'سيارته تعطلت' })));
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  const order = await read(_id);
  assert.deepEqual([order.status, String(order.providerId), order.price], ['accepted', String(next.id), 25]);
  assert.equal((await User.findById(driver.id).lean()).blockedUntil, null);
  assert.equal(await Offer.countDocuments({ orderId: _id, status: 'accepted' }), 1);
  const event = await OrderEvent.findOne({ subject: _id, type: 'driver_assigned' }).lean();
  assert.deepEqual([String(event.previousProviderId), event.previousPrice, event.price], [current, 20, 25]);
  assert.equal(await OrderEvent.countDocuments({ subject: _id }), 1);
  // The customer accepted the first price, not the one the team typed.
  const { money } = (await admin.get(`/admin/orders/${_id}/file`).expect(200)).body.file;
  assert.deepEqual([money.byTeam, money.driver.price], [true, 25]);
});

test('who cannot take the order is refused; who is only away is a warning to go past', async () => {
  const customer = await h.account('customer');
  const { _id } = await h.order(customer);
  const admin = await h.dashboard();
  const refused = [
    await h.account('provider', { status: 'active', commissionBilling: { frozenAt: new Date() } }),
    await h.account('provider', { blockedUntil: new Date(Date.now() + 60_000) }),
  ];
  const frozen = await h.account('provider');
  await User.updateOne({ _id: frozen.id }, { $set: { status: 'blocked' } });
  for (const driver of [...refused, frozen]) {
    const res = await assign(admin, _id, driver, { force: true });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'DRIVER_CANNOT');
  }
  assert.equal((await assign(admin, _id, customer, { force: true })).status, 404, 'a customer is not a driver');

  const away = await h.account('provider', { isAvailable: false, area: h.OTHER_AREA });
  // Signing in counts as opening the app, so the two days are set after it.
  await User.updateOne({ _id: away.id }, { $set: { lastSeenAt: new Date(Date.now() - 2 * 86_400_000) } });
  const warned = await assign(admin, _id, away);
  assert.equal(warned.status, 409);
  assert.equal(warned.body.code, 'DRIVER_WARNINGS');
  assert.equal(warned.body.warnings.length, 3);
  assert.equal((await read(_id)).status, 'pending');

  // The price follows the drivers' own rule.
  assert.match((await assign(admin, _id, away, { price: 8, force: true })).body.message, /9/);
  assert.equal((await assign(admin, _id, away, { price: 'abc', force: true })).status, 400);
  // ... and moves with the lowest price the owner sets.
  await saveOwnerValue('offerPricing', { minPrice: 14, quickPrices: [14] }, { version: 0 });
  try {
    assert.match((await assign(admin, _id, away, { price: 13, force: true })).body.message, /14 ₪/);
  } finally {
    resetOwnerSettingsCacheForTesting();
    await mongoose.connection.collection('ownersettings').deleteMany({});
  }
  assert.equal((await assign(admin, _id, away, { force: true })).status, 200);
  assert.equal(String((await read(_id)).providerId), String(away.id));

  // A ride never goes to a car the customer did not ask for.
  const ride = await h.order(customer, { type: 'people', vehicleKind: 'public' });
  const bike = await h.account('provider', { vehicleType: 'motorcycle' });
  assert.equal((await assign(admin, ride._id, bike, { force: true })).body.code, 'DRIVER_CANNOT');
});

test('the drivers to choose from: found by name, number or ID, with what stands in the way', async () => {
  const [customer, first, second] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, first, 31);
  const admin = await h.dashboard();
  const all = (await admin.get(`/admin/orders/${_id}/drivers`).expect(200)).body;
  assert.deepEqual(all.drivers.map((driver) => driver.id), [String(second.id)], 'not the one who has it');
  assert.deepEqual([all.currentDriverId, all.price.suggested, all.price.min], [String(first.id), 31, 9]);
  const phone = (await User.findById(second.id).lean()).phoneNumbers[0].number;
  for (const q of [second.publicId, second.name, phone]) {
    const found = (await admin.get(`/admin/orders/${_id}/drivers`).query({ q }).expect(200)).body.drivers;
    assert.deepEqual(found.map((driver) => driver.id), [String(second.id)], q);
    assert.deepEqual([found[0].blockers, found[0].warnings], [[], []]);
  }
  // Taken off, the last accepted price is still the one offered.
  await admin.post(`/admin/orders/${_id}/driver/remove`, { currentDriverId: String(first.id), reason: 'متأخر كثير' }).expect(200);
  const again = (await admin.get(`/admin/orders/${_id}/drivers`).query({ q: first.publicId }).expect(200)).body;
  assert.equal(again.price.suggested, 31);
  assert.match(again.drivers[0].warnings.join(), /شلتوه/);
  // The lowest price went up since: never a price the server would refuse.
  await saveOwnerValue('offerPricing', { minPrice: 40, quickPrices: [40] }, { version: 0 });
  try {
    const raised = (await admin.get(`/admin/orders/${_id}/drivers`).expect(200)).body.price;
    assert.deepEqual([raised.suggested, raised.min], [40, 40]);
    const fresh = await h.order(customer);
    assert.equal((await admin.get(`/admin/orders/${fresh._id}/drivers`).expect(200)).body.price.suggested, null, 'no price before, none suggested');
  } finally {
    resetOwnerSettingsCacheForTesting();
    await mongoose.connection.collection('ownersettings').deleteMany({});
  }
});

test('a store order: the store follows its driver through both', async () => {
  const [customer, driver, next, shop] = [
    await h.account('customer'), await h.account('provider'), await h.account('provider'), await h.store(),
  ];
  const { storeOrderId, orderId } = await h.readyStoreOrder(customer, shop);
  const admin = await h.dashboard();
  assert.equal((await assign(admin, orderId, driver)).status, 200);
  const before = await StoreOrder.findById(storeOrderId).lean();
  await admin.post(`/admin/orders/${orderId}/driver/remove`, { currentDriverId: String(driver.id), reason: 'متأخر كثير' }).expect(200);
  assert.equal((await assign(admin, orderId, next)).status, 200);
  await h.settle();
  const after = await StoreOrder.findById(storeOrderId).lean();
  assert.deepEqual([after.status, after.handoverCode, after.goodsPrice], ['ready', before.handoverCode, 40]);
  assert.equal(after.deliveryClosedAt, null);
  const notes = await h.notesTo(shop);
  assert.deepEqual(notes.map((note) => note.type), ['store_driver_accepted', 'store_driver_released', 'store_driver_accepted']);
  assert.ok(notes.every((note) => /فريق سويفورا/.test(note.body)));
  assert.ok(h.eventsTo(shop).some((e) => e.event === 'store_orders_changed'));
  // The hand-over goes on as always, with the store's code.
  assert.equal((await next.put(`/api/orders/${orderId}/fulfilling`, { handoverCode: '0000', code: after.handoverCode })).status < 500, true);
});

test('the whole governorate gets a waiting order once, and only those who did not have it are told', async () => {
  const [customer, near, far] = [await h.account('customer'), await h.account('provider'), await h.account('provider', { area: h.OTHER_AREA })];
  const elsewhere = await h.account('provider', { area: 'Nablus', governorate: 'نابلس' });
  const { _id } = await h.order(customer);
  await AccountActivity.create({ type: 'order_received', orderId: _id, customerId: customer.id, providerId: near.id });
  assert.deepEqual(await pendingOf(far), [], 'today: his own village only');
  const admin = await h.dashboard();
  h.world.emitted.length = 0;

  const done = await admin.post(`/admin/orders/${_id}/widen`);
  assert.equal(done.status, 200, done.text);
  assert.equal(done.body.reached, 1);
  await h.settle();
  assert.deepEqual(await pendingOf(far), [String(_id)]);
  assert.deepEqual(await pendingOf(elsewhere), []);
  const told = h.world.emitted.filter((item) => item.event === 'new_order').map((item) => item.room);
  assert.deepEqual(told, [`user:${far.id}`]);
  assert.equal(await AccountActivity.countDocuments({ orderId: _id, type: 'order_received' }), 2);
  assert.equal((await lifecycle.submitOffer({ orderId: _id, providerId: far.id, price: 20, estimatedTime: 5 })).offer.price, 20);

  const file = (await admin.get(`/admin/orders/${_id}/file`).expect(200)).body.file;
  assert.deepEqual([file.widen.can, file.widen.wide, file.widen.byName, file.widen.automatic], [false, true, 'صاحب المنصة', false]);
  assert.equal((await admin.post(`/admin/orders/${_id}/widen`)).body.code, 'ALREADY_WIDE');
  await h.accept((await h.order(customer))._id, customer, near);
  const taken = await Order.findOne({ status: 'accepted' }).lean();
  assert.equal((await admin.post(`/admin/orders/${taken._id}/widen`)).body.code, 'ORDER_NOT_WAITING');
});

test('an order from another governorate reaches the drivers of its pick-up governorate', async () => {
  const customer = await h.account('customer', { area: 'Nablus', governorate: 'نابلس' });
  const local = await h.account('provider', { area: h.OTHER_AREA });
  const { _id } = await h.order(customer, {
    crossGovernorate: true, customerGovernorate: 'نابلس', crossGovernorateDispatchedAt: new Date(),
  });
  assert.deepEqual(await pendingOf(local), []);
  const admin = await h.dashboard();
  // With nobody to send it to it is not marked as sent: it can be pressed later.
  await User.updateOne({ _id: local.id }, { $set: { isAvailable: false } });
  const nobody = await admin.post(`/admin/orders/${_id}/widen`);
  assert.deepEqual([nobody.status, nobody.body.code], [409, 'NO_NEW_DRIVERS']);
  assert.notEqual((await read(_id)).sentWider, true);
  await User.updateOne({ _id: local.id }, { $set: { isAvailable: true } });
  assert.equal((await admin.post(`/admin/orders/${_id}/widen`)).body.reached, 1);
  assert.deepEqual(await pendingOf(local), [String(_id)]);
});

test('each action needs its own permission', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer);
  const viewer = await h.dashboard(['orders.view']);
  for (const res of [
    await viewer.get(`/admin/orders/${_id}/drivers`),
    await assign(viewer, _id, driver),
    await viewer.post(`/admin/orders/${_id}/driver/remove`, { reason: 'سبب ما' }),
    await viewer.post(`/admin/orders/${_id}/widen`),
    await viewer.put(`/admin/orders/${_id}/details`, { phone: '0590000033' }),
  ]) assert.equal(res.status, 403);
  // The dashboard offers to send that exact removal to the owner by these.
  const { body } = await viewer.post(`/admin/orders/${_id}/driver/remove`, { reason: 'سبب ما' });
  assert.deepEqual([body.code, body.requestable, body.change], ['ADMIN_PERMISSION_DENIED', true, true]);
  assert.equal((await viewer.get(`/admin/orders/${_id}/file`)).status, 200);
  const staff = await h.dashboard(['orders.view', 'orders.driver']);
  assert.equal((await assign(staff, _id, driver)).status, 200);
});

test('that a driver did not pay is read only by who may see money', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await User.updateOne({ _id: driver.id }, { $set: { 'commissionBilling.frozenAt': new Date() } });
  const { _id } = await h.order(customer);
  const rights = ['drivers.view', 'orders.view', 'orders.driver'];
  const [staff, money] = [await h.dashboard(rights), await h.dashboard([...rights, 'dashboard.money'])];
  const texts = async (who) => [
    (await who.get('/admin/drivers').expect(200)).body.drivers[0].stopped,
    (await who.get(`/admin/drivers/search?id=${driver.publicId}`).expect(200)).body.driver.stopped,
    (await who.get(`/admin/orders/${_id}/drivers?q=${driver.publicId}`).expect(200)).body.drivers[0].blockers,
    [(await assign(who, _id, driver).expect(409)).body.message],
  ].map((list) => list.join(' '));
  for (const text of await texts(staff)) {
    assert.match(text, /خدمته موقوفة: اسأل المدير/);
    assert.doesNotMatch(text, /دفع|مستحق/);
  }
  for (const text of await texts(money)) assert.match(text, /ما دفع المستحق عليه/);
});
