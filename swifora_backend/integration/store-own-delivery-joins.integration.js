// «بوصّلها أنا» with the dashboard's own tools (2026-12-25): the money, the
// timeline and the invoice of the order's window, «حساب المصاري», the month's
// file and the sales report, an exemption, «رجّع الطلب», the insurance's
// exclusion and the team's «جاهز», all for an order the store delivers
// itself. Real sign-ins and routes, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const Admin = require('../src/models/Admin');
const CommissionSetting = require('../src/models/CommissionSetting');
const CommissionExemption = require('../src/models/CommissionExemption');
const DeletedAccount = require('../src/models/DeletedAccount');
const InsuranceCase = require('../src/models/InsuranceCase');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const Notification = require('../src/models/Notification');
const OrderRing = require('../src/models/OrderRing');
const PushToken = require('../src/models/PushToken');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreInvoice = require('../src/models/StoreInvoice');
const StoreOrder = require('../src/models/StoreOrder');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ALL_PERMISSIONS } = require('../src/services/adminPermissions');
const insurance = require('../src/services/insurance');
const storeBilling = require('../src/services/storeBilling');
const storePickup = require('../src/services/storePickup');
const { runPickupSweep } = require('../src/services/storePickupFlow');
const { readMoneyLedger } = require('../src/services/moneyLedgerReader');
const { commissionMonthReport } = require('../src/services/commissionMonthExport');
const { reportPeriod } = require('../src/services/commissionReport');
const { undoOrder, undoPlan } = require('../src/services/orderUndo');

const REASON = 'انكبس بالغلط من الفريق';
const ACTOR = { adminId: null, adminName: 'سامي' };
const HOUR = 60 * 60 * 1000;
const cents = (value) => Math.round((Number(value) || 0) * 100);

before(async () => {
  await h.start('swifora_own_delivery_joins');
  await Promise.all([StoreBillingEntry, StoreInvoice, InsuranceEntry, InsuranceCase, CommissionExemption].map((Model) => Model.createIndexes()));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  const admin = { 'commission-exemptions': 'adminCommissionExemptions', 'deleted-accounts': 'adminDeletedAccounts', insurance: 'adminInsurance', 'money-account': 'adminMoneyAccount' };
  for (const [base, file] of Object.entries(admin)) h.world.app.use(`/admin/${base}`, ...gate, require(`../src/routes/${file}`));
});
beforeEach(async () => {
  await h.reset();
  storePickup.resetStorePickupCacheForTesting();
  insurance.resetInsuranceCacheForTesting();
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 16, subscriptionAmount: 149 });
  await storePickup.setStoreOwnDelivery({ enabled: true });
  await insurance.setInsuranceSettings({ enabled: true, fee: 1 });
});
after(async () => { await h.settle(); await h.stop(); });

/** A store at 5 ₪ + VAT an order, its new app seen; [billing]: another plan. */
async function shopWithApp(billing = { plan: 'commission', commissionType: 'fixed', commissionValue: 5 }) {
  const shop = await h.store();
  await Store.updateOne({ _id: shop.storeId }, { $set: { billing } });
  await shop.get('/api/store-orders/store?tab=new&pickup=1&ownDelivery=1').expect(200);
  return shop;
}
async function placed(shop, customer, extra = {}) {
  const { _id } = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: '2 شاورما',
    phone: '0590000011', location: 'البيرة', status: 'pending', storeDeliveryOk: true, ...extra,
  });
  return _id;
}
/** 40 ₪ of goods and 10 ₪ for the store's own delivery, agreed. */
async function agreed(shop, customer, extra) {
  const id = await placed(shop, customer, extra);
  const priced = await shop.put(`/api/store-orders/store/${id}/price`, { goodsPrice: 40, ownDelivery: true, storeDeliveryFee: 10 });
  assert.equal(priced.status, 200, priced.text);
  const yes = await customer.put(`/api/store-orders/${id}/agree`, { seenPrice: 40 });
  assert.equal(yes.status, 200, yes.text);
  return id;
}
const step = async (shop, id, name, body = {}) => {
  const res = await shop.put(`/api/store-orders/store/${id}/${name}`, body);
  assert.equal(res.status, 200, res.text);
};
const goOut = (shop, id) => step(shop, id, 'ready', { pickup: true, ownDelivery: true });
const fileOf = async (owner, id) => (await owner.get(`/admin/stores/orders/${id}/file`).expect(200)).body.file;
const linesOf = async (id) => Object.fromEntries((await StoreBillingEntry.find({ storeOrderId: id }).lean()).map((line) => [line.kind, line]));
const balance = async (shop) => cents(await storeBilling.balanceOf(shop.storeId));
async function undo(id, now = new Date(Date.now() + 60 * 1000)) {
  const plan = await undoPlan({ kind: 'storeOrder', id, now });
  await undoOrder({ kind: 'storeOrder', id, key: plan.key, reason: REASON, actor: ACTOR, now });
  return plan;
}

/** «حساب المصاري» says what the store's account says, and nothing is unexplained. */
async function agrees(owner, shop, moment) {
  const { accounts } = await readMoneyLedger();
  // An account with no money in it has no line of its own.
  const account = accounts.find((row) => row.side === 'store' && String(row.id) === String(shop.storeId)) || { movements: [], owed: {}, waiting: 0 };
  const sum = (list) => list.reduce((total, { net, vat }) => total + net + vat, 0);
  const of = (col) => sum(account.movements.filter((move) => move.col === col));
  const owed = sum(Object.values(account.owed));
  const now = await balance(shop);
  assert.equal(owed, Math.max(0, now), `${moment}: owed`);
  assert.equal(of('charged') - of('received') + account.waiting, owed, `${moment}: charged − received = owed`);
  assert.equal(account.waiting, Math.max(0, -now), `${moment}: its credit`);
  assert.ok(!account.movements.some((move) => move.row === 'old'), `${moment}: nothing unexplained`);
  const { report } = (await owner.get('/admin/money-account?range=all').expect(200)).body;
  const row = (key) => report.rows.find((item) => item.key === key) || report.totals.find((item) => item.key === key);
  assert.equal(cents(row('total').owed), owed, `${moment}: the page's owed`);
  return { storeCommission: row('storeCommission')?.charged || 0, vat: row('commissionVat')?.charged || 0, waiting: report.waiting };
}

test('the window of an order the store delivers: the money, the invoice and the timeline in every state', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const waits = await placed(shop, customer);
  await step(shop, waits, 'price', { goodsPrice: 40, ownDelivery: true, storeDeliveryFee: 10 });
  assert.equal((await fileOf(owner, waits)).money, null, 'no price agreed yet');

  const id = await agreed(shop, customer);
  const check = async (over = false) => {
    const file = await fileOf(owner, id);
    const { money } = file;
    assert.deepEqual([money.ownDelivery, money.pickup, money.over, money.waitingDriver], [true, false, over, false]);
    assert.deepEqual(money.customer, { delivery: 10, goods: 40, insurance: 1, oldDebt: 0, total: 51 });
    // 5 on the goods and 1 on the delivery, each with 16%.
    assert.deepEqual(money.commission, { total: 6.96, vat: 0.96, beforeVat: 6, driver: 0, store: 6.96, goods: 5.8, ownDelivery: 1.16 });
    assert.deepEqual([money.store.net, money.store.delivery, money.insurance.total], [43.04, 10, 1]);
    assert.equal(cents(money.customer.total), cents(money.insurance.total) + cents(money.commission.total) + cents(money.store.net));
    return file;
  };
  const words = (file) => file.timeline.map((moment) => moment.text).join('|');
  assert.match(words(await check()), /وبيوصّلها بنفسه بـ10/);
  await goOut(shop, id);
  let file = await check();
  assert.equal(file.money.done, false);
  assert.match(words(file), /جهّز المتجر الطلبية وطلع يوصّلها بنفسه/);
  assert.doesNotMatch(words(file), /للسائقين/);
  await step(shop, id, 'picked-up');
  file = await check();
  assert.equal(file.money.done, true);
  assert.match(words(file), /وصّل المتجر الطلبية للزبون/);

  // «ما استلم» and a cancellation: what would have been counted, and nothing owed.
  for (const end of ['no-show', 'cancel']) {
    const other = await agreed(shop, customer);
    if (end === 'no-show') await goOut(shop, other);
    await step(shop, other, end, { reason: 'خلص الصنف' });
    file = await fileOf(owner, other);
    assert.deepEqual([file.money.over, file.money.commission.total, file.money.storeStillOwes], [true, 6.96, { commission: false, insurance: false }]);
    if (end === 'no-show') assert.match(words(file), /الزبون ما استلم الطلبية/);
  }
  assert.equal(await balance(shop), 796, 'the delivered one only: 5.80 + 1.16 + 1');

  // The goods list and the store's delivery, as the customer pays them.
  await StoreOrder.updateOne({ _id: id }, {
    $set: { kind: 'cart', listTotal: 40, items: [{ itemId: id, name: 'شاورما', unitPrice: 20, quantity: 2, lineTotal: 40 }] },
  });
  const { invoice } = await fileOf(owner, id);
  assert.equal(invoice.paysStore, true);
  assert.deepEqual(invoice.charges, { insurance: 1, oldDebt: 0, delivery: 10, total: 51 });
});

test('«حساب المصاري»: charged, paid, cancelled after it was paid, put back, and the payment undone', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const id = await agreed(shop, customer);
  assert.deepEqual(await agrees(owner, shop, 'agreed'), { storeCommission: 6, vat: 0.96, waiting: 0 });
  await goOut(shop, id);
  await step(shop, id, 'no-show');
  assert.equal((await agrees(owner, shop, 'not received')).storeCommission, 0);
  const { to, notes } = await undo(id);
  assert.equal(to, 'ready');
  assert.match(notes.join(' '), /مع المتجر ليوصّله للزبون بنفسه[\s\S]*عمولته[\s\S]*بلاغ التأمين/);
  assert.equal((await agrees(owner, shop, 'put back')).storeCommission, 6);

  // Paid, then not received: it is the store's credit, and charged again when put back.
  const base = `/admin/stores/${shop.storeId}/billing`;
  await owner.post(`${base}/payments`, { payVia: 'cash' }).expect(200);
  const paid = await balance(shop);
  await agrees(owner, shop, 'paid');
  await step(shop, id, 'no-show');
  const back = await agrees(owner, shop, 'not received after it was paid');
  assert.equal(back.storeCommission, 0);
  assert.equal(await balance(shop), paid - 796);
  await undo(id);
  assert.equal((await agrees(owner, shop, 'put back after it was paid')).storeCommission, 6);
  assert.equal(await balance(shop), paid);

  // The payment is undone: the lines are owed again, each once.
  const next = await agreed(shop, customer);
  await owner.post(`${base}/payments`, { payVia: 'cash' }).expect(200);
  const { undoable } = (await owner.get(base).expect(200)).body.billing;
  await owner.post(`${base}/payments/${undoable.id}/undo`).expect(200);
  assert.equal((await linesOf(next)).own_delivery.invoiceId, null);
  assert.equal((await agrees(owner, shop, 'payment undone')).storeCommission, 12);

  // The month's file has them too.
  const month = await commissionMonthReport(reportPeriod({ period: 'monthly' }));
  assert.deepEqual(month.stores.map((row) => [row.total, row.vat, row.plan]), [[13.92, 1.92, 'لكل طلب']]);
});

test('a store in its free month and one on a subscription: the ledger and the file agree', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp({ plan: 'subscription', subscriptionAmount: 90 }), await h.account('customer')];
  const id = await agreed(shop, customer);
  const { money } = await fileOf(owner, id);
  assert.deepEqual([money.commission.store, money.store.reason, money.store.ownReason], [1.16, 'none', '']);
  assert.equal((await agrees(owner, shop, 'subscription')).storeCommission, 1);
  await Store.updateOne({ _id: shop.storeId }, { $set: { freeUntil: new Date(Date.now() + 9 * 24 * HOUR) } });
  const free = await fileOf(owner, await agreed(shop, customer));
  assert.deepEqual([free.money.commission.store, free.money.store.ownReason, free.money.store.net], [0, 'free', 50]);
  assert.equal((await agrees(owner, shop, 'free month')).storeCommission, 1);
});

test('«اعفِ الطلب من العمولة»: both commissions together, and back together', async () => {
  const owner = await h.dashboard();
  const customer = await h.account('customer');
  for (const [billing, amount] of [[undefined, 6.96], [{ plan: 'subscription', subscriptionAmount: 90 }, 1.16]]) {
    const shop = await shopWithApp(billing);
    const id = await agreed(shop, customer);
    const url = `/admin/commission-exemptions/storeOrder/${id}`;
    assert.equal((await owner.post(url, { reason: REASON })).status, 409, 'not with the customer yet');
    await goOut(shop, id);
    await step(shop, id, 'picked-up');
    const before = await balance(shop);
    const done = await owner.post(url, { reason: REASON });
    assert.equal(done.status, 200, done.text);
    assert.equal(done.body.exemption.amount, amount);
    assert.equal(await balance(shop), before - cents(amount), 'the insurance is not commission');
    const { money } = await fileOf(owner, id);
    assert.deepEqual([money.commission.total, money.store.net, money.store.reason, money.store.ownReason], [0, 50, 'waived', 'waived']);
    await owner.post(`${url}/undo`, { exemptionId: done.body.exemption.id }).expect(200);
    assert.equal(await balance(shop), before);
    assert.equal((await fileOf(owner, id)).money.commission.total, amount);
  }
});

test('«رجّع الطلب»: a delivery confirmed by mistake, a second «ما استلم», and a debt that was decided', async () => {
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const id = await agreed(shop, customer);
  await goOut(shop, id);
  await step(shop, id, 'picked-up');
  assert.match((await undo(id)).notes.join(' '), /مع المتجر ليوصّله/);
  assert.equal((await InsuranceEntry.findOne({ storeOrderId: id, kind: 'fee' }).lean()).state, 'pending');

  await step(shop, id, 'no-show');
  assert.equal((await InsuranceCase.findOne({ orderId: id }).lean()).status, 'open');
  await undo(id);
  const closed = await InsuranceCase.findOne({ orderId: id }).lean();
  assert.equal(closed.status, 'waived', 'nothing is asked of a customer whose order goes on');
  // The store goes again and he does not take it: the team decides on this one.
  await step(shop, id, 'no-show');
  const again = await InsuranceCase.find({ orderId: id }).lean();
  assert.deepEqual(again.map((row) => [row.status, row.decidedAt]), [['open', null]]);
  await insurance.decideCase({ caseId: again[0]._id, decision: 'debt', storeAmount: 5, reason: 'ما استلم الطلب', admin: { name: 'فريق' } });
  await assert.rejects(undoPlan({ kind: 'storeOrder', id, now: new Date(Date.now() + 60 * 1000) }), (error) => error.code === 'DEBT_DECIDED');
});

test('the debt of «ما استلم» comes back to the store with his next order, and the accounts agree', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const id = await agreed(shop, customer);
  await goOut(shop, id);
  await step(shop, id, 'no-show');
  const open = await InsuranceCase.findOne({ orderId: id }).lean();
  await insurance.decideCase({ caseId: open._id, decision: 'debt', storeAmount: 3, reason: 'ما استلم الطلب', admin: { name: 'فريق' } });
  await agrees(owner, shop, 'debt decided');
  // What he agreed to pay of it with this order (insurance.debtForNewOrder).
  const next = await agreed(shop, customer, { debtCharge: 2 });
  await goOut(shop, next);
  const { money } = await fileOf(owner, next);
  assert.deepEqual([money.customer.oldDebt, money.customer.total], [2, 53]);
  await step(shop, next, 'picked-up');
  await agrees(owner, shop, 'debt collected at the door');
  const note = await StoreBillingEntry.findOne({ kind: 'insurance_debt' }).lean();
  assert.match(note.note, /وصّله بنفسه/);
});

test('a new order the team put back rings the store again, until the team answers for it', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  await PushToken.create({ userId: shop.id, token: 'shop-phone', platform: 'android', ringRepeat: true });
  const id = await placed(shop, customer);
  await owner.post(`/admin/stores/orders/${id}/cancel`, { reason: REASON }).expect(200);
  assert.equal((await undo(id)).to, 'pending');
  await h.settle();
  const [ring] = await OrderRing.find({ userId: shop.id }).lean();
  assert.deepEqual([ring.kind, String(ring.refId), ring.title, Boolean(ring.nextAt)], ['store_order', String(id), 'رجع طلب عندك', true]);
  // The team takes the order for the store: nothing is left to answer.
  const { runRingRound } = require('../src/services/orderRings');
  assert.equal(await runRingRound(new Date(ring.nextAt.getTime() + 1000)), 1);
  const { storeSteps } = await fileOf(owner, id);
  await owner.post(`/admin/stores/orders/${id}/accept`, { goodsPrice: '40', seenText: storeSteps.text }).expect(200);
  assert.equal(await runRingRound(new Date(ring.nextAt.getTime() + 60 * 1000)), 0);
  assert.equal((await OrderRing.findOne({ userId: shop.id }).lean()).endReason, 'gone');
  assert.equal((await StoreOrder.findById(id).lean()).fulfillment || 'delivery', 'delivery', 'the team never takes the delivery on for the store');
});

test('its insurance case is the store’s by the store’s name, for one saved without it too', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const id = await agreed(shop, customer);
  await goOut(shop, id);
  await step(shop, id, 'no-show');
  const read = async (who = owner) => (await who.get('/admin/insurance/cases?status=all').expect(200)).body.cases
    .map((c) => [c.order.storeName, c.store.name, c.store.file && String(c.store.file)]);
  const whole = [[shop.storeName, shop.storeName, String(shop.storeId)]];
  assert.equal((await InsuranceCase.findOne({}).lean()).order.storeName, shop.storeName, 'kept with the case');
  assert.deepEqual(await read(), whole);

  await InsuranceCase.updateOne({}, { $set: { 'order.storeName': '' } });
  assert.deepEqual(await read(), whole, 'a case from before');
  const account = (await owner.get(`/admin/insurance/accounts/${customer.id}`).expect(200)).body;
  assert.deepEqual(account.cases.map((c) => c.store.name), [shop.storeName], 'in the customer’s file too');

  // The store is of a governorate that is not his: named, not opened.
  const his = await h.dashboard([...ALL_PERMISSIONS]);
  await Admin.updateOne({ isOwner: false }, { $set: { governorates: [h.GOVERNORATE] } });
  assert.deepEqual(await read(his), whole);
  const delivery = await h.order(customer);
  await InsuranceCase.updateOne({}, { $set: { orderId: delivery._id, storeOrderId: null } });
  await Store.updateOne({ _id: shop.storeId }, { $set: { governorate: 'الخليل', area: 'Hebron' } });
  assert.deepEqual(await read(his), [[shop.storeName, shop.storeName, null]]);

  // A store that is gone: what the case kept.
  await InsuranceCase.updateOne({}, { $set: { 'order.storeName': 'متجر قديم' } });
  await Store.deleteOne({ _id: shop.storeId });
  assert.deepEqual(await read(), [['متجر قديم', 'متجر قديم', null]]);
});

test('a shop the customer only wrote is not a store of the case', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer, { storeName: 'محل بالسوق' });
  await insurance.openCaseFromReturn({
    order: { _id, customerId: customer.id, providerId: driver.id, type: 'product', storeName: 'محل بالسوق', insuranceFee: 1 },
    deliveryReturn: { reason: 'customer_refused' },
  });
  const [row] = (await owner.get('/admin/insurance/cases').expect(200)).body.cases;
  assert.equal(row.order.storeName, 'محل بالسوق', 'said with the order');
  assert.equal(row.store, null, 'no «المتجر» line: nobody to compensate or open');
});

test('the search by number says where a driver’s delivery of a store order stands', async () => {
  const owner = await h.dashboard();
  const [shop, customer, driver] = [await h.store(), await h.account('customer'), await h.account('provider')];
  const { storeOrderId, orderId } = await h.readyStoreOrder(customer, shop);
  const stage = async () => (await owner.get(`/admin/api/order-lookup?q=${String(storeOrderId).slice(-8)}`).expect(200)).body.storeOrders[0].deliveryStage;
  assert.equal(await stage(), 'waiting_driver');
  await h.accept(orderId, customer, driver);
  assert.equal(await stage(), 'driver_on_way');
  await StoreOrder.updateOne({ _id: storeOrderId }, { $set: { pickedUpAt: new Date(), deliveredAt: new Date() } });
  assert.equal(await stage(), 'delivered');

  // The same among the orders of a store that was deleted.
  const archive = await DeletedAccount.create({
    userId: shop.id, role: 'store', account: { _id: shop.id }, storeId: shop.storeId, deletedAt: new Date(), purgeAt: new Date(Date.now() + 24 * HOUR),
  });
  const { orders } = (await owner.get(`/admin/deleted-accounts/${archive._id}/orders`).expect(200)).body;
  assert.deepEqual(orders.map((row) => [row.id, row.deliveryStage]), [[String(storeOrderId), 'delivered']]);
});

test('left out of the insurance: no fee, and «ما استلم» opens no case', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  await owner.put(`/admin/insurance/accounts/${customer.id}/exemption`, { exempt: true }).expect(200);
  const id = await agreed(shop, customer);
  await goOut(shop, id);
  assert.equal((await fileOf(owner, id)).money.customer.total, 50);
  await step(shop, id, 'no-show');
  assert.equal(await InsuranceCase.countDocuments({}), 0);
});

test('the team presses «جاهز» for the store: only when its app can close it, and nothing goes to the drivers', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const id = await agreed(shop, customer);
  await Store.updateOne({ _id: shop.storeId }, { $set: { 'ownDeliveryApp.capableAt': null } });
  const refused = await owner.post(`/admin/stores/orders/${id}/ready`);
  assert.deepEqual([refused.status, refused.body.code], [409, 'OWN_DELIVERY_APP_UPDATE_REQUIRED']);
  await Store.updateOne({ _id: shop.storeId }, { $set: { 'ownDeliveryApp.capableAt': new Date() } });
  assert.deepEqual((await fileOf(owner, id)).storeSteps, { ready: true, pickup: false, ownDelivery: true, waitingPrice: false });
  const done = await owner.post(`/admin/stores/orders/${id}/ready`);
  assert.equal(done.status, 200, done.text);
  assert.match(done.body.message, /المتجر بالطريق/);
  assert.equal((await StoreOrder.findById(id).lean()).orderId, null, 'no delivery order');
  await h.settle();
  assert.ok(await Notification.exists({ userId: shop.id, body: /إنت بتوصّلها للزبون/ }));
  assert.ok(await Notification.exists({ userId: customer.id, title: 'طلبك طلع للتوصيل' }));
  await step(shop, id, 'picked-up');
});

test('the store numbers: the sales report, the counts and why they did not go through', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const [done, gone, late, way] = [await agreed(shop, customer), await agreed(shop, customer), await agreed(shop, customer), await agreed(shop, customer)];
  for (const id of [done, gone, late, way]) await goOut(shop, id);
  await step(shop, done, 'picked-up');
  await step(shop, gone, 'no-show');
  await StoreOrder.updateOne({ _id: late }, { $set: { readyAt: new Date(Date.now() - 25 * HOUR) } });
  assert.equal((await runPickupSweep({ now: new Date() })).closed, 1);

  const report = await require('../src/services/storeSalesReport').storeSalesReport({
    range: { from: new Date(Date.now() - 48 * HOUR), to: new Date(Date.now() + HOUR), days: 2 }, withMoney: true,
  });
  assert.deepEqual([report.orders, report.done, report.ownDelivery, report.pickup, report.sales], [2, 1, 2, 0, 80]);
  assert.deepEqual(report.notCompletedWhy.map((row) => row.label).sort(), ['بيوصّلها المتجر بنفسه، وما أكّد التسليم', 'وصّلها المتجر بنفسه والزبون ما استلمها']);

  const list = (await owner.get('/admin/stores/orders').expect(200)).body;
  assert.deepEqual([list.pickupCounts, list.ownDeliveryCounts], [{ waiting: 0, handedOver: 0 }, { waiting: 1, handedOver: 1 }]);
  const stores = (await owner.get('/admin/stores').expect(200)).body.stores;
  assert.deepEqual(stores.find((row) => row.id === String(shop.storeId)).orders, { total: 4, active: 0, ready: 2, pickupWaiting: 1, ownDelivery: 2, ownWaiting: 1 });
});

test('a new platform amount in the middle of the month: the store finishes it on the old one, on its delivery too', async () => {
  const owner = await h.dashboard();
  const customer = await h.account('customer');
  const month = { enabled: true, cycleDays: 30, cycleStartedAt: new Date(Date.now() - HOUR), cycleEndsAt: new Date(Date.now() + 9 * 24 * HOUR) };
  const perOrder = await shopWithApp({ plan: 'commission', commissionType: 'fixed', commissionValue: 1, ownRate: false, ...month });
  const subscription = await shopWithApp({ plan: 'subscription', subscriptionAmount: 90, ...month });
  const notCollected = await shopWithApp({ plan: 'none' });
  const save = (value) => owner.put('/admin/api/commission-settings', { type: 'fixed', value }).expect(200);
  const own = async (shop) => {
    const { own_delivery: line, commission } = await linesOf(await agreed(shop, customer));
    return [line.amount, line.rateValue, commission?.amount];
  };
  await save(3);
  assert.deepEqual(await own(perOrder), [1.16, 1, 1.16]);
  assert.deepEqual(await own(subscription), [1.16, 1, undefined]);
  assert.deepEqual(await own(notCollected), [3.48, 3, undefined], 'no month of collection: at once');
  // Changed again in the same month: still what it began with.
  await save(5);
  assert.deepEqual(await own(perOrder), [1.16, 1, 1.16]);
  // The app says the amount this store will pay, before it picks.
  await placed(perOrder, customer);
  const shown = async (shop) => (await shop.get('/api/store-orders/store?tab=new&pickup=1&ownDelivery=1').expect(200)).body.orders.find((order) => order.status === 'pending');
  assert.deepEqual((await shown(perOrder)).ownDeliveryCommission, { type: 'fixed', value: 1, vatPercent: 16 });
  await placed(notCollected, customer);
  assert.deepEqual((await shown(notCollected)).ownDeliveryCommission, { type: 'fixed', value: 5, vatPercent: 16 });

  // The month is over: the new amount.
  const past = new Date(Date.now() - 1000);
  await Store.updateMany({ _id: { $in: [perOrder.storeId, subscription.storeId] } }, { $set: { 'billing.cycleEndsAt': past, 'billing.lockedRateUntil': past } });
  assert.deepEqual((await own(perOrder)).slice(0, 2), [5.8, 5]);
  assert.deepEqual((await own(subscription)).slice(0, 2), [5.8, 5]);
});

test('the amount kept follows the month: its end moved, collection off, and a new month', async () => {
  const end = new Date(Date.now() + 9 * 24 * HOUR);
  const shop = await shopWithApp({
    plan: 'commission', commissionType: 'fixed', commissionValue: 1, ownRate: false, enabled: true, cycleDays: 10,
    cycleStartedAt: new Date(Date.now() - 24 * HOUR), cycleEndsAt: end, lockedRateType: 'fixed', lockedRateValue: 1, lockedRateUntil: end,
  });
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { value: 3 } });
  const rate = async () => (await storeBilling.ownDeliveryRate(await Store.findById(shop.storeId).lean())).value;
  const configure = (extra) => storeBilling.configureStoreBilling(shop.storeId, { plan: 'commission', commissionType: 'fixed', commissionValue: 1, enabled: true, ...extra });
  assert.equal(await rate(), 1);
  const { billing } = await configure({ cycleDays: 20 });
  assert.equal(billing.lockedRateUntil.getTime(), billing.cycleEndsAt.getTime());
  await configure({ enabled: false });
  assert.equal(await rate(), 3, 'not collected any more: at once');
});

const DAY = 24 * HOUR;
const billingOf = async (shop) => (await Store.findById(shop.storeId).lean()).billing;
const rateOn = async (shop, at = new Date()) => (await storeBilling.ownDeliveryRate(await Store.findById(shop.storeId).lean(), at)).value;
const generalAmount = (owner, value) => owner.put('/admin/api/commission-settings', { type: 'fixed', value }).expect(200);
/** The amount kept lasts exactly the month that runs: 1 to its end, 3 after it. */
async function keptWithItsMonth(shop, words) {
  const { cycleEndsAt, lockedRateUntil } = await billingOf(shop);
  assert.equal(lockedRateUntil?.getTime(), cycleEndsAt.getTime(), words);
  assert.equal(await rateOn(shop, new Date(cycleEndsAt.getTime() - 1000)), 1, `${words}: to its last second`);
  assert.equal(await rateOn(shop, new Date(cycleEndsAt.getTime() + 1000)), 3, `${words}: not after it`);
}

for (const [mode, days] of [['end', 0], ['shorten', 7], ['shorten', 30]]) {
  test(`the free month changed by the owner (${mode} ${days}): the amount kept ends with the month, whatever the plan`, async () => {
    const owner = await h.dashboard();
    const now = Date.now();
    const shops = {};
    for (const plan of ['subscription', 'per_order']) {
      shops[plan] = await shopWithApp(await storeBilling.approvedStoreBilling(plan, new Date(now - 5 * DAY)));
      await Store.updateOne({ _id: shops[plan].storeId }, { $set: { freeUntil: new Date(now + 25 * DAY) } });
    }
    await generalAmount(owner, 3);
    for (const [plan, shop] of Object.entries(shops)) {
      await keptWithItsMonth(shop, `${plan} before`);
      await owner.put(`/admin/stores/${shop.storeId}/free-month`, { mode, days }).expect(200);
      await keptWithItsMonth(shop, plan);
    }
    // The next month, however many were missed: on the amount of now.
    const { cycleEndsAt } = await billingOf(shops.subscription);
    const later = new Date(cycleEndsAt.getTime() + 40 * DAY);
    await storeBilling.runStoreBillingSweep({ now: later });
    assert.ok((await billingOf(shops.subscription)).cycleEndsAt > later);
    assert.equal((await billingOf(shops.subscription)).lockedRateUntil, null, 'nothing is left of it');
    for (const shop of Object.values(shops)) assert.equal(await rateOn(shop, later), 3);
  });
}

test('a payment undone: the amount kept goes back with the month', async () => {
  const owner = await h.dashboard();
  const now = Date.now();
  const perOrder = { plan: 'commission', commissionType: 'fixed', commissionValue: 1, ownRate: false, enabled: true };
  const owes = (shop) => StoreBillingEntry.create({ storeId: shop.storeId, kind: 'adjustment', amount: 20, at: new Date(now - DAY), note: 'قديم' });
  const pay = (shop) => owner.post(`/admin/stores/${shop.storeId}/billing/payments`, { payVia: 'cash' }).expect(200);
  const undo = async (shop) => {
    const base = `/admin/stores/${shop.storeId}/billing`;
    const { undoable } = (await owner.get(base).expect(200)).body.billing;
    await owner.post(`${base}/payments/${undoable.id}/undo`).expect(200);
  };

  // A month that was over: nothing is kept once it is back, on the goods or the delivery.
  const over = await shopWithApp({ ...perOrder, cycleDays: 30, cycleStartedAt: new Date(now - 40 * DAY), cycleEndsAt: new Date(now - 10 * DAY) });
  // One in days, still running: the payment starts another, on the amount of then.
  const running = await shopWithApp({ ...perOrder, cycleDays: 10, cycleStartedAt: new Date(now - 4 * DAY), cycleEndsAt: new Date(now + 6 * DAY) });
  // The same, with the amount changed before the payment too.
  const earlier = await shopWithApp({ ...perOrder, cycleDays: 10, cycleStartedAt: new Date(now - 4 * DAY), cycleEndsAt: new Date(now + 6 * DAY) });
  await owes(earlier);
  await generalAmount(owner, 2);
  await pay(earlier);
  assert.equal(await rateOn(earlier), 2, 'a new month: the amount of now');
  await generalAmount(owner, 1);
  await Store.updateMany({ _id: { $in: [over.storeId, running.storeId] } }, { $set: { 'billing.lockedRateUntil': null, 'billing.commissionValue': 1 } });

  for (const shop of [over, running]) { await owes(shop); await pay(shop); }
  await generalAmount(owner, 3);
  for (const shop of [over, running]) await keptWithItsMonth(shop, 'paid');
  for (const shop of [over, running, earlier]) await undo(shop);

  await storeBilling.runStoreBillingSweep({ now: new Date() });
  assert.deepEqual([(await billingOf(over)).commissionValue, await rateOn(over)], [3, 3], 'the goods and the delivery the same');
  await keptWithItsMonth(running, 'undone');
  await keptWithItsMonth(earlier, 'what it had before the payment');
});

test('an amount left from another month is not this month’s, and the next change keeps the right one', async () => {
  const owner = await h.dashboard();
  const [end, stale] = [9, 25].map((days) => new Date(Date.now() + days * DAY));
  const shop = await shopWithApp({
    plan: 'subscription', subscriptionAmount: 90, enabled: true, cycleDays: 30, cycleStartedAt: new Date(Date.now() - DAY), cycleEndsAt: end,
    lockedRateType: 'fixed', lockedRateValue: 7, lockedRateUntil: stale,
  });
  assert.equal(await rateOn(shop), 1);
  await generalAmount(owner, 3);
  await keptWithItsMonth(shop, 'changed again');
});

test('a commission of 0 is not called the free month', async () => {
  const owner = await h.dashboard();
  const customer = await h.account('customer');
  await owner.put('/admin/api/commission-settings', { type: 'fixed', value: 0 }).expect(200);
  const shop = await shopWithApp();
  const { money } = await fileOf(owner, await agreed(shop, customer));
  assert.deepEqual([money.commission.goods, money.commission.ownDelivery, money.store.ownReason], [5.8, 0, 'none']);
  const line = async () => (await shop.get('/api/stores/me/billing').expect(200)).body.billing.entries.find((entry) => entry.kind === 'own_delivery');
  assert.equal((await line()).free, false);
  await owner.put('/admin/api/commission-settings', { type: 'fixed', value: 1 }).expect(200);
  // A percent (an old setting) of a delivery the store gives for nothing is 0 too.
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { type: 'percent', value: 10 } });
  const giver = await shopWithApp();
  const id = await placed(giver, customer);
  await giver.put(`/api/store-orders/store/${id}/price`, { goodsPrice: 40, ownDelivery: true, storeDeliveryFee: 0 }).expect(200);
  await customer.put(`/api/store-orders/${id}/agree`, { seenPrice: 40 }).expect(200);
  assert.equal((await fileOf(owner, id)).money.store.ownReason, 'none');
  const other = await shopWithApp();
  await Store.updateOne({ _id: other.storeId }, { $set: { freeUntil: new Date(Date.now() + 9 * 24 * HOUR) } });
  assert.equal((await fileOf(owner, await agreed(other, customer))).money.store.ownReason, 'free');
  assert.equal((await other.get('/api/stores/me/billing').expect(200)).body.billing.entries.find((entry) => entry.kind === 'own_delivery').free, true);
});

test('the switch says the commission as it is set', async () => {
  const owner = await h.dashboard();
  await owner.put('/admin/api/commission-settings', { type: 'fixed', value: 2, vatPercent: 16 }).expect(200);
  const commission = { type: 'fixed', value: 2, vatPercent: 16 };
  assert.deepEqual((await owner.get('/admin/stores/own-delivery').expect(200)).body.commission, commission);
  assert.deepEqual((await owner.put('/admin/stores/own-delivery', { enabled: false }).expect(200)).body.commission, commission);
});

test('«رجّع الطلب» with an insurance debt: what the customer’s money still covers stays paid, both ways round', async () => {
  const owner = await h.dashboard();
  const [shop, customer] = [await shopWithApp(), await h.account('customer')];
  const missed = await agreed(shop, customer);
  await goOut(shop, missed);
  await step(shop, missed, 'no-show');
  const open = await InsuranceCase.findOne({ orderId: missed }).lean();
  await insurance.decideCase({ caseId: open._id, decision: 'debt', storeAmount: 4.5, reason: 'ما استلم الطلب', admin: { name: 'فريق' } });
  const state = async () => {
    const { status, total, paid } = await InsuranceCase.findById(open._id).lean();
    const wallet = await insurance.walletOf(customer.id);
    const got = (await InsuranceEntry.find({ role: 'store', kind: 'compensation' }).lean()).reduce((sum, entry) => sum + cents(entry.amount), 0);
    assert.equal(got, cents(paid), 'the store got what the case says');
    assert.equal(cents(wallet.debt), cents(total) - cents(paid), 'he owes what the case has left');
    return [status, paid, wallet.credit, wallet.debt];
  };
  const deliver = async (extra) => {
    const id = await agreed(shop, customer, extra);
    await goOut(shop, id);
    await step(shop, id, 'picked-up');
    return id;
  };
  // Two orders on their way; the second carries the whole debt, so 1 ₪ is left over.
  const first = await deliver();
  assert.deepEqual(await state(), ['debt', 1, 0, 3.5]);
  const second = await deliver({ debtCharge: 4.5 });
  assert.deepEqual(await state(), ['paid', 4.5, 2, 0]);
  const owed = await balance(shop);

  await undo(first);
  assert.deepEqual(await state(), ['paid', 4.5, 1, 0], 'his credit still covers it');
  assert.equal(await balance(shop), owed, 'the store is not charged it back');
  // The one that paid the rest is taken back too: now it is owed.
  await undo(second);
  assert.deepEqual(await state(), ['debt', 0, 0, 4.5]);
  assert.equal(await balance(shop), owed + 450 - 450, 'the debt it took in cash goes with the order');
  // Both arrive after all.
  await step(shop, first, 'picked-up');
  await step(shop, second, 'picked-up');
  assert.deepEqual(await state(), ['paid', 4.5, 2, 0]);
  await agrees(owner, shop, 'delivered again');
});
