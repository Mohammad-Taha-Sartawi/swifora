// «رجّع الطلب»: a cancellation or a completion the team takes back within a
// day (services/orderUndo.js), with the order's money: what it was before
// the mistake, and counted exactly once when the order ends again. Real
// sign-ins and routes, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const AccountActivity = require('../src/models/AccountActivity');
const Admin = require('../src/models/Admin');
const CommissionExemption = require('../src/models/CommissionExemption');
const DeliveryReturn = require('../src/models/DeliveryReturn');
const InsuranceCase = require('../src/models/InsuranceCase');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const Offer = require('../src/models/Offer');
const Order = require('../src/models/Order');
const OrderEvent = require('../src/models/OrderEvent');
const StaffRequest = require('../src/models/StaffRequest');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreOrder = require('../src/models/StoreOrder');
const User = require('../src/models/User');
const insurance = require('../src/services/insurance');
const lifecycle = require('../src/services/orderLifecycle');
const storeHandover = require('../src/services/storeHandover');
const storeOrders = require('../src/services/storeOrders');
const storePickupFlow = require('../src/services/storePickupFlow');
const { repairStoreOrderMoney } = require('../src/services/storeMoneyRepair');
const { bookAgreedOrder, balanceOf } = require('../src/services/storeBilling');
const { commissionStateFilter, snapshot } = require('../src/services/commissionActions');
const { exemptOrder, undoExemption } = require('../src/services/commissionExemptions');
const { driverDues } = require('../src/services/driverDues');
const { saveOwnerValue } = require('../src/services/ownerSettings');
const { blockDirectOrders, allowDirectOrders } = require('../src/services/storeDirectOrders');
const storeOrderTimes = require('../src/services/storeOrderTimes');
const { splitOfOrder } = require('../src/services/orderSplit');
const { answerReturn } = require('../src/services/deliveryReturns');
const { undoOrder, undoPlan } = require('../src/services/orderUndo');
const { forgetTeamRecordsOf } = require('../src/services/orderTeamPurge');
const { createRequest, decideRequest } = require('../src/services/staffRequests');

before(() => h.start('swifora_order_undo'));
beforeEach(async () => {
  await h.reset();
  insurance.resetInsuranceCacheForTesting();
});
after(async () => { await h.settle(); await h.stop(); });

const MINUTE = 60 * 1000;
const REASON = 'انكبس بالغلط';
const round2 = (value) => Math.round(value * 100) / 100;
const later = (minutes = 1) => new Date(Date.now() + minutes * MINUTE);
const ACTOR = { adminId: null, adminName: 'سامي' };
const orderOf = (id) => Order.findById(id).select('+deliveryCode').lean();
const storeOrderOf = (id) => StoreOrder.findById(id).lean();

/** The plan, then the undo, a minute after the end. */
async function undo(kind, id, now = later()) {
  const plan = await undoPlan({ kind, id, now });
  const message = await undoOrder({ kind, id, key: plan.key, reason: REASON, actor: ACTOR, now });
  return { plan, message };
}
const refusedWith = (code) => (error) => { assert.equal(error.code, code, error.message); assert.match(error.message, /[ء-ي]{3}/); return true; };

/** What a driver, a customer and a store owe and hold, as every page sums it. */
async function figures({ driver, customer, shop }) {
  const orders = driver && await Order.find({ providerId: driver.id, status: { $in: ['accepted', 'fulfilling', 'completed'] } }).lean();
  const dues = driver && await driverDues(await User.findById(driver.id).lean(), orders);
  return {
    ...(driver ? {
      total: dues.total, credit: dues.credit, commission: dues.commission, insuranceOrders: dues.insuranceOrders,
      insuranceDue: (await User.findById(driver.id).lean()).insuranceDue || 0,
    } : {}),
    ...(customer ? {
      balance: await insurance.settledBalance(customer.id),
      waiting: await InsuranceEntry.countDocuments({ accountId: customer.id, kind: 'fee', state: 'pending' }),
      debts: (await InsuranceCase.find({ customerId: customer.id }).lean()).map((row) => [row.status, row.paid]),
    } : {}),
    ...(shop ? { store: round2(await balanceOf(shop.storeId)) } : {}),
  };
}

/** An older order the customer did not take: a debt of 10 to [driver]. */
async function oldDebt(customer, driver) {
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const { _id } = await h.order(customer, { status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'admin', providerId: driver.id });
  const open = await insurance.openCaseFromReturn({
    order: await Order.findById(_id).lean(), deliveryReturn: { reason: 'customer_refused' },
  });
  await insurance.decideCase({ caseId: open._id, decision: 'debt', providerAmount: 10, reason: 'ما استلم' });
}
async function acceptedWithFee(customer, driver, extra = {}) {
  const { _id } = await h.order(customer, extra);
  const { offer } = await lifecycle.submitOffer({ orderId: _id, providerId: driver.id, price: 20, estimatedTime: 15 });
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: h.COMMISSION, insuranceFee: 1 });
  return _id;
}
const start = (orderId, driver) => lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });

test('a completion taken back: the insurance and the old debt as before it, and once when it completes again', async () => {
  const [customer, driver, harmed] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  await oldDebt(customer, harmed);
  const id = await acceptedWithFee(customer, driver, { debtCharge: 3 });
  await start(id, driver);
  await Order.updateOne({ _id: id }, { $set: { deliveryCode: '1111', deliveryCodeRequired: true, completionRequestedAt: new Date() } });
  const who = { driver, customer };
  const before = [await figures(who), await figures({ driver: harmed })];
  await lifecycle.completeWithDeliveryCode({ orderId: id, providerId: driver.id });
  const done = [await figures(who), await figures({ driver: harmed })];
  assert.equal(done[0].insuranceDue - before[0].insuranceDue, 4, 'the fee and the debt part');
  assert.equal(done[1].insuranceDue - before[1].insuranceDue, -4, 'passed on to the one harmed');

  h.world.emitted.length = 0;
  const { plan, message } = await undo('order', id);
  assert.equal(plan.to, 'fulfilling');
  assert.match(plan.notes.join(' '), /نفس السائق/);
  assert.match(message, /رجع بالطريق/);
  const back = await orderOf(id);
  assert.deepEqual([back.status, String(back.providerId), back.completedAt, back.completionRequestedAt, back.insuranceSettledAt], ['fulfilling', String(driver.id), null, null, null]);
  assert.match(back.deliveryCode, /^\d{4}$/);
  assert.deepEqual([await figures(who), await figures({ driver: harmed })], before);
  assert.equal((await lifecycle.autoConfirmDeliveries({ now: later(120) })).length, 0, 'not completed by an old question');

  await assert.rejects(undoOrder({ kind: 'order', id, key: plan.key, reason: REASON, actor: ACTOR, now: later() }), refusedWith('ORDER_NOT_ENDED'));
  await lifecycle.completeWithDeliveryCode({ orderId: id, providerId: driver.id });
  assert.deepEqual([await figures(who), await figures({ driver: harmed })], done, 'counted once');
  // Told once each, and only the last end counts in the statements.
  for (const person of [customer, driver]) assert.equal((await h.notesTo(person)).filter((note) => /^رجع/.test(note.title)).length, 1);
  const ends = await AccountActivity.find({ orderId: id, type: 'delivery_confirmed' }).sort({ at: 1 }).lean();
  assert.deepEqual(ends.map((row) => Boolean(row.undoneAt)), [true, false]);
});

test('a cancellation taken back: the same driver, price and commission, also when he had paid it', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const id = await acceptedWithFee(customer, driver);
  const before = await figures({ driver, customer });
  assert.equal(before.commission, 2);
  await customer.post(`/api/offers/${id}/cancel`).catch(() => {});
  if ((await orderOf(id)).status !== 'cancelled') await lifecycle.cancelOrder({ orderId: id, customerId: customer.id });
  await insurance.reconcilePending(customer.id);
  assert.equal((await figures({ driver, customer })).commission, 0);
  const { plan } = await undo('order', id);
  assert.equal(plan.to, 'accepted');
  const back = await orderOf(id);
  assert.deepEqual([back.status, String(back.providerId), back.price, back.cancelledAt, back.cancelledBy], ['accepted', String(driver.id), 20, null, null]);
  assert.deepEqual(await figures({ driver, customer }), before);
  assert.ok((await User.findById(driver.id).lean()).blockedUntil > new Date(), 'held by it again');

  // Paid, cancelled (given back as a credit), put back: owed again, once.
  await User.updateOne({ _id: driver.id }, { $set: { commissionPaid: true, commissionPaidAt: later() } });
  assert.equal((await figures({ driver })).total, 0);
  await lifecycle.cancelOrder({ orderId: id, customerId: customer.id });
  assert.equal((await figures({ driver })).credit, 2);
  await undo('order', id, later(2));
  const paid = await figures({ driver });
  assert.deepEqual([paid.total, paid.credit], [0, 0]);
  await insurance.reconcilePending(customer.id);
  assert.equal((await figures({ customer })).waiting, 1);
  const driverList = await driver.get('/api/provider/my-orders');
  if (driverList.status === 200) assert.match(JSON.stringify(driverList.body), new RegExp(String(id)));
});

test('a driver who cannot take it back: the page says so, and it waits for prices anew', async () => {
  const [customer, driver, other] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const { _id: id } = await h.order(customer, { createdAt: later(-300), sentToDriversAt: later(-300) });
  await lifecycle.submitOffer({ orderId: id, providerId: other.id, price: 25, estimatedTime: 10 });
  await h.accept(id, customer, driver);
  await lifecycle.cancelOrder({ orderId: id, customerId: customer.id });
  await User.updateOne({ _id: driver.id }, { $set: { 'commissionBilling.frozenAt': new Date() } });
  const { plan } = await undo('order', id);
  assert.equal(plan.to, 'pending');
  assert.match(plan.notes[0], /ما بينفع يرجعله الطلب/);
  const back = await orderOf(id);
  assert.deepEqual([back.status, back.providerId, back.price, back.platformCommission, back.acceptedAt], ['pending', null, 0, 0, null]);
  await lifecycle.endUnansweredOrders({ now: later(10) });
  assert.equal((await orderOf(id)).offerSuspendedUntil, null, 'not swept by its old time');
  await User.updateOne({ _id: other.id }, { $set: { offerCooldownUntil: null } });
  await lifecycle.submitOffer({ orderId: id, providerId: other.id, price: 22, estimatedTime: 10 });
  assert.equal(await Offer.countDocuments({ orderId: id, status: 'pending' }), 1);
  assert.equal((await h.notesTo(driver)).filter((note) => /^رجع/.test(note.title)).length, 0, 'not his any more');
});

test('from the dashboard: who may, the owner’s approval, two presses at once, and an old screen', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id: id } = await h.order(customer);
  await h.accept(id, customer, driver);
  await lifecycle.cancelOrder({ orderId: id, customerId: customer.id });
  const owner = await h.dashboard();
  const url = `/admin/orders/${id}/undo`;
  assert.equal((await owner.get(url)).body.code, 'UNDO_TOO_SOON');
  await Order.updateOne({ _id: id }, { $set: { cancelledAt: later(-1) } });
  assert.equal((await (await h.dashboard(['orders.view', 'orders.cancel'])).get(url)).status, 403);

  const staff = await h.dashboard(['orders.view', 'orders.undo']);
  const { plan } = (await staff.get(url).expect(200)).body;
  const asked = await staff.post(url, { key: plan.key, reason: REASON });
  assert.deepEqual([asked.status, asked.body.code, asked.body.kind], [403, 'OWNER_APPROVAL_REQUIRED', 'orderUndo']);
  assert.equal((await orderOf(id)).status, 'cancelled');
  const member = await Admin.findOne({ permissions: 'orders.undo' }).lean();
  const { request } = await createRequest({ ...member, id: member._id, isOwner: false }, { kind: 'orderUndo', targetId: String(id), reason: 'الزبون كبس إلغاء بالغلط' });
  assert.match(request.summary, /ترجيع الطلب #/);
  const boss = await Admin.findOne({ isOwner: true }).lean();
  await decideRequest({ ...boss, id: boss._id }, String(request._id), { approve: true });
  assert.equal((await owner.post(url, { key: 'old', reason: REASON })).body.code, 'ORDER_CHANGED');
  assert.equal((await staff.post(url, { key: plan.key, reason: '' })).status, 400);
  await h.settle();
  const answers = await Promise.all([staff.post(url, { key: plan.key, reason: REASON }), owner.post(url, { key: plan.key, reason: REASON })]);
  assert.equal(answers.filter((res) => res.status === 200).length, 1, JSON.stringify(answers.map((res) => res.body)));
  assert.equal(await OrderEvent.countDocuments({ subject: id, type: 'undone' }), 1);
  const { file } = (await owner.get(`/admin/orders/${id}/file`).expect(200)).body;
  assert.match(file.timeline.map((row) => row.text).join('\n'), /تراجع فريق سويفورا .* عن إلغاء الطلب، ورجع مقبول مع السائق .*السبب: انكبس بالغلط/);
  assert.equal(file.undo, null);
  for (const role of [customer, driver]) assert.equal((await h.notesTo(role)).filter((note) => /^رجع/.test(note.title)).length, 1);
});

test('refused when it cannot be done honestly', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id: id } = await h.order(customer);
  await assert.rejects(undoPlan({ kind: 'order', id }), refusedWith('ORDER_NOT_ENDED'));
  await h.accept(id, customer, driver);
  await start(id, driver);
  await lifecycle.adminCompleteOrder({ orderId: id, reason: 'وصل' });
  await assert.rejects(undoPlan({ kind: 'order', id, now: later(24 * 60 + 1) }), refusedWith('UNDO_TOO_LATE'));
  await User.updateOne({ _id: driver.id }, { $set: { deleted: true } });
  await assert.rejects(undoPlan({ kind: 'order', id, now: later() }), refusedWith('DRIVER_GONE'));
  await User.updateOne({ _id: driver.id }, { $set: { deleted: false } });
  await User.updateOne({ _id: customer.id }, { $set: { status: 'blocked' } });
  await assert.rejects(undoPlan({ kind: 'order', id, now: later() }), refusedWith('CUSTOMER_FROZEN'));
  await User.updateOne({ _id: customer.id }, { $set: { deleted: true } });
  await assert.rejects(undoPlan({ kind: 'order', id, now: later() }), refusedWith('CUSTOMER_GONE'));
  await User.updateOne({ _id: customer.id }, { $set: { deleted: false, status: 'active' } });
  // Money decided on what the completion left.
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'refund', amount: -1, at: later(0.5), settledAt: later(0.5) });
  await assert.rejects(undo('order', id), refusedWith('UNDO_MONEY_MOVED'));
  assert.equal((await orderOf(id)).status, 'completed', 'nothing half done');
  // A debt decided on a cancelled one.
  const { _id: owed } = await h.order(customer, { status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'admin', providerId: driver.id });
  await InsuranceCase.create({ customerId: customer.id, orderId: owed, status: 'debt', total: 5 });
  await assert.rejects(undoPlan({ kind: 'order', id: owed, now: later() }), refusedWith('DEBT_DECIDED'));
});

const rated = (shop) => Store.updateOne({ _id: shop.storeId }, { $set: { billing: { plan: 'commission', commissionType: 'percent', commissionValue: 5 } } });
/** Agreed long enough ago for the money sweep to look at it. */
async function agreedStoreOrder(customer, shop, extra = {}) {
  await rated(shop);
  const ids = await h.readyStoreOrder(customer, shop, { insuranceFee: 1, agreedAt: later(-60), ...extra });
  await bookAgreedOrder(await storeOrderOf(ids.storeOrderId));
  return ids;
}

test('a store’s order: its commission and insurance come back, also after an invoice took them', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
  const { orderId, storeOrderId } = await agreedStoreOrder(customer, shop);
  await h.accept(orderId, customer, driver);
  const owner = await h.dashboard();
  const owed = await figures({ shop, customer, driver });
  assert.ok(owed.store > 1, String(owed.store));
  const cancel = () => owner.post(`/admin/orders/${orderId}/cancel`, { reason: REASON });
  assert.equal((await cancel()).status, 200);
  await insurance.reconcilePending(customer.id);
  assert.equal((await figures({ shop })).store, 0);
  assert.ok((await storeOrderOf(storeOrderId)).deliveryClosedAt);

  await undo('order', orderId);
  assert.deepEqual(await figures({ shop, customer, driver }), owed);
  const back = await storeOrderOf(storeOrderId);
  assert.deepEqual([back.deliveryClosedAt, back.deliveryCancelledAt], [null, null]);
  await repairStoreOrderMoney({ now: later(5) });
  assert.equal((await figures({ shop })).store, owed.store, 'the sweep leaves it');
  assert.equal((await h.notesTo(shop)).filter((note) => /^رجع/.test(note.title)).length, 1);

  // Invoiced and paid, then cancelled: a credit; put back: charged again.
  const invoiceId = customer.id;
  await StoreBillingEntry.updateMany({ storeOrderId }, { $set: { invoiceId } });
  await StoreBillingEntry.create({ storeId: shop.storeId, kind: 'payment', amount: -owed.store, invoiceId });
  assert.equal((await figures({ shop })).store, 0);
  assert.equal((await cancel()).status, 200);
  assert.equal((await figures({ shop })).store, -owed.store);
  await undo('order', orderId);
  assert.equal((await figures({ shop })).store, 0);
  await repairStoreOrderMoney({ now: later(5) });
  assert.equal((await figures({ shop })).store, 0);
});

test('goods the store said it got back by mistake: on their way again, and the customer’s refusal and freeze undone', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const { orderId, storeOrderId } = await agreedStoreOrder(customer, shop);
  await h.accept(orderId, customer, driver);
  await start(orderId, driver);
  await StoreOrder.updateOne({ _id: storeOrderId }, { $set: { pickedUpAt: new Date(), returnStartedAt: later(-60), returnCode: '4321', returnAlertAt: new Date() } });
  await DeliveryReturn.create({ orderId, providerId: driver.id, customerId: customer.id, reason: 'customer_refused', stage: 'after_start' });
  await User.updateOne({ _id: customer.id }, { $push: { storeRefusals: { at: later(-5000), orderId: customer.id, reason: 'customer_refused' } } });
  const owed = await figures({ shop, driver });
  await storeHandover.confirmGoodsReturned({ storeUserId: shop.id, storeOrderId, byCode: true });
  assert.equal((await User.findById(customer.id).lean()).status, 'blocked');

  const { plan } = await undo('order', orderId);
  assert.match(plan.notes.join(' '), /رمز استرجاع جديد.*بتنشال عن الزبون مخالفة.*بيتفعّل حسابه/);
  const [person, back] = [await User.findById(customer.id).lean(), await storeOrderOf(storeOrderId)];
  assert.deepEqual([person.status, person.freezeReason, person.storeRefusals.length], ['active', '', 1]);
  assert.deepEqual([(await orderOf(orderId)).status, back.returnedAt, back.deliveryClosedAt], ['fulfilling', null, null]);
  assert.notEqual(back.returnCode, '4321');
  assert.deepEqual(await figures({ shop, driver }), owed);
  // Closed again, it counts again: once.
  await storeHandover.confirmGoodsReturned({ storeUserId: shop.id, storeOrderId, byCode: true });
  assert.equal((await User.findById(customer.id).lean()).storeRefusals.length, 2);
});

test('goods with a driver who cannot go on: refused, never sold twice', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const { orderId, storeOrderId } = await agreedStoreOrder(customer, shop);
  await h.accept(orderId, customer, driver);
  await start(orderId, driver);
  await StoreOrder.updateOne({ _id: storeOrderId }, { $set: { pickedUpAt: new Date() } });
  await (await h.dashboard()).post(`/admin/orders/${orderId}/cancel`, { reason: REASON }).expect(200);
  await User.updateOne({ _id: driver.id }, { $set: { status: 'blocked' } });
  await assert.rejects(undoPlan({ kind: 'order', id: orderId, now: later() }), refusedWith('GOODS_WITH_DRIVER'));
});

test('a store’s order still with the store: waits anew, is prepared again, or is refused beside a new one', async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  await rated(shop);
  const made = (extra) => StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'شاورما', phone: '0590000011', location: 'الشارع', ...extra,
  });
  const waiting = await made({ createdAt: later(-9) });
  await storeOrders.cancelStoreOrder({ customerId: customer.id, storeOrderId: waiting._id });
  const { plan } = await undo('storeOrder', waiting._id, later(5));
  assert.equal(plan.to, 'pending');
  await storeOrders.expireStoreOrders({ now: later(10) });
  assert.equal((await storeOrderOf(waiting._id)).status, 'pending', 'its ten minutes start over');
  await storeOrders.expireStoreOrders({ now: later(16) });
  assert.equal((await storeOrderOf(waiting._id)).status, 'expired');

  const preparing = await made({ status: 'preparing', goodsPrice: 40, pricedAt: later(-60), agreedAt: later(-60) });
  await bookAgreedOrder(preparing.toObject());
  const owed = (await figures({ shop })).store;
  assert.ok(owed > 0);
  await storeOrders.storeCancelStoreOrder({ storeUserId: shop.id, storeOrderId: preparing._id, reason: 'خلص الخبز' });
  assert.equal((await figures({ shop })).store, 0);
  const next = await made({});
  await assert.rejects(undoPlan({ kind: 'storeOrder', id: preparing._id, now: later() }), refusedWith('ANOTHER_OPEN_ORDER'));
  await StoreOrder.deleteOne({ _id: next._id });
  await undo('storeOrder', preparing._id);
  assert.equal((await storeOrderOf(preparing._id)).status, 'preparing');
  assert.equal((await figures({ shop })).store, owed);
  assert.equal((await h.notesTo(shop)).filter((note) => /^رجع/.test(note.title)).length, 2);
});

test('«استلام من المحل»: handed over or closed by mistake, and once when it is handed over again', async () => {
  const [customer, shop, harmed] = [await h.account('customer'), await h.store(), await h.account('provider')];
  await oldDebt(customer, harmed);
  await rated(shop);
  const { _id: id } = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'شاورما', phone: '0590000011', location: 'المحل',
    fulfillment: 'pickup', status: 'ready', goodsPrice: 40, insuranceFee: 1, debtCharge: 3, pricedAt: later(-1500), agreedAt: later(-1500), readyAt: later(-1445),
  });
  await bookAgreedOrder(await storeOrderOf(id));
  const who = { shop, customer };
  const ready = [await figures(who), await figures({ driver: harmed })];
  const handOver = (now) => storePickupFlow.handOverPickup({ storeUserId: shop.id, storeOrderId: id, now });
  await handOver(new Date());
  const sold = [await figures(who), await figures({ driver: harmed })];
  assert.equal(round2(sold[0].store - ready[0].store), 3);
  const { plan } = await undo('storeOrder', id);
  assert.equal(plan.to, 'ready');
  assert.deepEqual([await figures(who), await figures({ driver: harmed })], ready);
  // It was ready more than a day ago: the sweep counts from the undo.
  const swept = () => storePickupFlow.runPickupSweep({ now: later(60) });
  await swept();
  assert.equal((await storeOrderOf(id)).deliveryClosedAt, null);
  await handOver(later(2));
  assert.deepEqual([await figures(who), await figures({ driver: harmed })], sold, 'counted once');

  await undo('storeOrder', id, later(4));
  await storePickupFlow.cancelReadyPickupByAdmin({ storeOrderId: id, reason: REASON, now: later(5) });
  assert.equal((await figures({ shop })).store, 0);
  await undo('storeOrder', id, later(7));
  assert.deepEqual([await figures(who), await figures({ driver: harmed })], ready);
  assert.equal((await storeOrderOf(id)).status, 'ready');
});

test('«وصلني» on an order its driver had given back: it waits for a driver, and he owes nothing', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id: id } = await h.order(customer);
  await h.accept(id, customer, driver);
  const taken = await orderOf(id);
  const record = await DeliveryReturn.create({
    orderId: id, providerId: driver.id, customerId: customer.id, reason: 'other', stage: 'before_start',
    price: taken.price, providerEarning: taken.providerEarning, platformCommission: taken.platformCommission, acceptedAt: taken.acceptedAt,
  });
  await lifecycle.revokeAcceptance({ orderId: id, customerId: customer.id });
  const before = await figures({ driver });
  const said = await answerReturn({ orderId: id, customerId: customer.id, received: true });
  assert.equal(said.completed, true);
  assert.equal((await figures({ driver })).commission, 2);
  // «الفلوس» counts what he really owes: no insurance, no old debt.
  await Order.updateOne({ _id: id }, { $set: { insuranceFee: 1, debtCharge: 5 } });
  const split = await splitOfOrder({ order: await orderOf(id), storeOrder: null });
  assert.deepEqual([split.answered, split.insurance.total, split.customer.oldDebt, split.driver.share], [true, 0, 0, 2]);
  await Order.updateOne({ _id: id }, { $set: { insuranceFee: taken.insuranceFee, debtCharge: taken.debtCharge } });
  const { plan } = await undo('order', id);
  assert.equal(plan.to, 'pending');
  assert.equal((await orderOf(id)).providerId, null);
  assert.deepEqual(await figures({ driver }), before);
  assert.equal((await DeliveryReturn.findById(record._id).lean()).customerAnswer, null);
});

test('a completion taken back after he paid its commission: he does not owe it twice', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id: id } = await h.order(customer);
  await h.accept(id, customer, driver);
  await start(id, driver);
  await lifecycle.adminCompleteOrder({ orderId: id, reason: 'وصل' });
  await User.updateOne({ _id: driver.id }, { $set: { commissionPaid: true, commissionPaidAt: new Date() } });
  const paid = await figures({ driver });
  assert.equal(paid.total, 0);
  await undo('order', id);
  assert.deepEqual(await figures({ driver }), paid);
  assert.equal((await orderOf(id)).commissionBookedAt ?? null, null);
  await lifecycle.adminCompleteOrder({ orderId: id, reason: 'وصل' });
  assert.deepEqual(await figures({ driver }), paid);
  // No receiving code on this order: nobody is told about a new one.
  const told = (await h.notesTo(driver)).find((note) => /^رجع/.test(note.title));
  assert.doesNotMatch(told.body, /رمز/);
});

test('what was taken back is still told: who ended it, when and why', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const owner = await h.dashboard();
  const { _id: id } = await h.order(customer);
  await h.accept(id, customer, driver);
  await owner.post(`/admin/orders/${id}/cancel`, { reason: 'طلب مكرر' }).expect(200);
  await undo('order', id);
  await start(id, driver);
  await lifecycle.adminCompleteOrder({ orderId: id, reason: 'وصل' });
  await undo('order', id, later(2));
  const story = async (url) => (await owner.get(url).expect(200)).body.file.timeline.map((row) => row.text);
  const lines = await story(`/admin/orders/${id}/file`);
  assert.equal(lines.filter((line) => /^انلغى الطلب من فريق سويفورا \(السبب: .*طلب مكرر/.test(line)).length, 1, lines.join('\n'));
  assert.equal(lines.filter((line) => line === 'اكتمل الطلب').length, 1);

  const { _id: waiting } = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'شاورما', phone: '0590000011', location: 'الشارع',
  });
  await storeOrders.cancelStoreOrder({ customerId: customer.id, storeOrderId: waiting });
  await undo('storeOrder', waiting);
  const ofStore = await story(`/admin/stores/orders/${waiting}/file`);
  assert.equal(ofStore.filter((line) => /^انلغت الطلبية من الزبون/.test(line)).length, 1, ofStore.join('\n'));
  // The words go with the account's archive.
  await forgetTeamRecordsOf(customer.id);
  assert.equal(await OrderEvent.countDocuments({ $or: [{ reason: { $ne: '' } }, { 'ended.reason': { $nin: ['', null] } }] }), 0);
});

test('a delivery that comes back beside a newer order: the page says so before', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const { orderId } = await agreedStoreOrder(customer, shop);
  await h.accept(orderId, customer, driver);
  await start(orderId, driver);
  await lifecycle.adminCompleteOrder({ orderId, reason: 'وصل' });
  assert.doesNotMatch((await undoPlan({ kind: 'order', id: orderId, now: later() })).notes.join(' '), /انتبه/);
  await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'فلافل', phone: '0590000011', location: 'الشارع',
  });
  await h.order(customer, { status: 'accepted', providerId: driver.id, acceptedAt: new Date() });
  const notes = (await undoPlan({ kind: 'order', id: orderId, now: later() })).notes.join(' ');
  assert.match(notes, /السائق معه هلأ طلب ثاني/);
  assert.match(notes, /طلب جديد مفتوح عند نفس المتجر/);
});

test('«وصلني» after the order had expired: the store owes its commission again', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const { orderId, storeOrderId } = await agreedStoreOrder(customer, shop);
  const owed = (await figures({ shop })).store;
  await DeliveryReturn.create({
    orderId, providerId: driver.id, customerId: customer.id, reason: 'other', stage: 'before_start', price: 20, providerEarning: 18, platformCommission: 2, acceptedAt: later(-30),
  });
  await Order.updateOne({ _id: orderId }, { $set: { status: 'expired' } });
  await storeHandover.storeDeliveryEvent(null, orderId, 'expired');
  await h.settle();
  assert.equal((await figures({ shop })).store, 0);
  assert.equal((await answerReturn({ orderId, customerId: customer.id, received: true })).completed, true);
  const split = await splitOfOrder({ order: await orderOf(orderId), storeOrder: await storeOrderOf(storeOrderId) });
  assert.deepEqual([split.store.share, split.store.reason], [0, 'waived'], '«الفلوس» says what the store owes now');
  await undo('order', orderId);
  assert.equal((await figures({ shop })).store, owed);
  const again = await splitOfOrder({ order: await orderOf(orderId), storeOrder: await storeOrderOf(storeOrderId) });
  assert.equal(again.store.share, owed);
  assert.equal((await storeOrderOf(storeOrderId)).deliveryClosedAt, null);
  await repairStoreOrderMoney({ now: later(5) });
  assert.equal((await figures({ shop })).store, owed);
});

test('an order let off its commission: that is taken back first, for the driver’s side and the store’s', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const { orderId, storeOrderId } = await agreedStoreOrder(customer, shop);
  await h.accept(orderId, customer, driver);
  await start(orderId, driver);
  await lifecycle.adminCompleteOrder({ orderId, reason: 'وصل' });
  await h.settle();
  const owed = await figures({ driver, shop });
  for (const [kind, id] of [['order', orderId], ['storeOrder', storeOrderId]]) {
    const { exemption } = await exemptOrder({ kind, id, reason: REASON });
    await assert.rejects(undoPlan({ kind: 'order', id: orderId, now: later() }), refusedWith('ORDER_EXEMPT'));
    await undoExemption({ subject: id, id: exemption.id });
    assert.deepEqual(await figures({ driver, shop }), owed);
  }
  await undo('order', orderId);
  assert.deepEqual(await figures({ driver, shop }), owed);

  // Pressed together: one of them, never an order on its way that was let off.
  for (const [kind, id] of [['order', orderId], ['storeOrder', storeOrderId]]) {
    await lifecycle.adminCompleteOrder({ orderId, reason: 'وصل' });
    await h.settle();
    const { key } = await undoPlan({ kind: 'order', id: orderId, now: later() });
    const results = await Promise.allSettled([
      exemptOrder({ kind, id, reason: REASON }),
      undoOrder({ kind: 'order', id: orderId, key, reason: REASON, actor: ACTOR, now: later() }),
    ]);
    assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1, results.map((row) => row.reason?.message).join(' / '));
    const left = await CommissionExemption.findOne({ active: true }).lean();
    assert.equal((await orderOf(orderId)).status, left ? 'completed' : 'fulfilling');
    if (left) {
      await undoExemption({ subject: id, id: left._id });
      await undo('order', orderId);
    }
    assert.deepEqual(await figures({ driver, shop }), owed);
  }
});

test('a payment decided on the dues before the undo is not written', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id: id } = await h.order(customer);
  await h.accept(id, customer, driver);
  await lifecycle.cancelOrder({ orderId: id, customerId: customer.id });
  const read = await User.findById(driver.id).lean();
  const held = () => User.countDocuments({ _id: driver.id, ...commissionStateFilter(snapshot(read)) });
  assert.equal(await held(), 1);
  await undo('order', id);
  assert.equal(await held(), 0);
});

test('a store stopped from ordering drivers: its own order is not sent out again by an undo', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const byStore = { storeId: shop.storeId, name: shop.storeName };
  const { _id: waiting } = await h.order(shop, { byStore });
  const { _id: taken } = await h.order(shop, { byStore });
  await h.accept(taken, shop, driver);
  for (const id of [waiting, taken]) await lifecycle.cancelOrder({ orderId: id, customerId: shop.id });
  await blockDirectOrders(shop.storeId, { reason: REASON, actor: ACTOR });
  await assert.rejects(undoPlan({ kind: 'order', id: waiting, now: later() }), refusedWith('STORE_DIRECT_ORDERS_BLOCKED'));
  // With its driver again, nobody is asked anew; a customer's order is not touched.
  assert.equal((await undo('order', taken)).plan.to, 'accepted');
  const { _id: other } = await h.order(customer);
  await lifecycle.cancelOrder({ orderId: other, customerId: customer.id });
  assert.equal((await undo('order', other)).plan.to, 'pending');
  await allowDirectOrders(shop.storeId);
  assert.equal((await undo('order', waiting)).plan.to, 'pending');
});

test('put back with the owner’s own minutes: the whole of them from then', async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  await saveOwnerValue(storeOrderTimes.KEY, { ...storeOrderTimes.DEFAULT, storeMinutes: 25, customerMinutes: 45 }, { version: 0, adminId: null });
  const { storeMinutes, customerMinutes } = await storeOrderTimes.storeOrderTimes();
  assert.deepEqual([storeMinutes, customerMinutes], [25, 45]);
  for (const [extra, minutes] of [
    [{ createdAt: later(-20) }, 25],
    [{ status: 'priced', goodsPrice: 40, createdAt: later(-90), pricedAt: later(-40) }, 45],
  ]) {
    const { _id: id } = await StoreOrder.create({
      storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'شاورما', phone: '0590000011', location: 'الشارع',
      storeAnswerMinutes: storeMinutes, customerAnswerMinutes: customerMinutes, ...extra,
    });
    await storeOrders.adminCancelStoreOrder({ storeOrderId: id, reason: REASON });
    const back = later(5);
    await undo('storeOrder', id, back);
    const doc = await storeOrderOf(id);
    const until = new Date(back.getTime() + minutes * MINUTE);
    assert.equal(storeOrders.answerDeadline(doc).getTime(), until.getTime());
    await storeOrders.expireStoreOrders({ now: new Date(until.getTime() - MINUTE) });
    assert.equal((await storeOrderOf(id)).status, doc.status);
    await storeOrders.expireStoreOrders({ now: until });
    assert.equal((await storeOrderOf(id)).status, 'expired');
  }
});

test('what staff asked the owner about an undo is forgotten with the account', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id: id } = await h.order(customer);
  await h.accept(id, customer, driver);
  await lifecycle.cancelOrder({ orderId: id, customerId: customer.id });
  await Order.updateOne({ _id: id }, { $set: { cancelledAt: later(-1) } });
  const email = 'asks@example.test';
  const staff = await Admin.create({ fullName: 'سامي', email, password: 'x', permissions: ['orders.view', 'orders.undo'], isOwner: false });
  await createRequest({ ...staff.toObject(), id: staff._id }, { kind: 'orderUndo', targetId: String(id), reason: 'الزبون كبس إلغاء بالغلط' });
  const asked = await StaffRequest.findOne({ kind: 'orderUndo' }).lean();
  assert.match(asked.summary, new RegExp(driver.name));
  await forgetTeamRecordsOf(driver.id);
  const left = await StaffRequest.findById(asked._id).lean();
  assert.deepEqual([left.summary, left.reason, left.target.label], ['', '', '']);
});
