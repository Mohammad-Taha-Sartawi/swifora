// «مبيعات المتاجر» and «تقرير المنصة» (GET /admin/api/store-sales and
// /platform-report): any period, the figures the rest of the dashboard and
// the store's own «مبيعاتي» show, and amounts only for who may see them.
// Real routes with the permission gate on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const DeliveryReturn = require('../src/models/DeliveryReturn');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreOrder = require('../src/models/StoreOrder');
const User = require('../src/models/User');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { deleteAccount } = require('../src/services/accountDeletion');
const { commissionMonthReport } = require('../src/services/commissionMonthExport');
const { commissionTotal } = require('../src/services/commissionReport');
const { computeStats } = require('../src/services/dashboardStats');
const { isoDay } = require('../src/services/displayTime');
const { reportRange } = require('../src/services/reportRange');
const { salesFigures } = require('../src/services/storeCart');
const { PICKUP_AUTO_CLOSE_REASON, PICKUP_NO_SHOW_REASON } = require('../src/services/storePickup');

const NABLUS = 'نابلس';
const RAMALLAH = 'رام الله والبيرة';
let mongoServer;
let app;
let adminUser;
let n = 0;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_any_period_reports'));
  await Promise.all([Order, StoreOrder, User, DeliveryReturn].map((model) => model.createIndexes()));
  app = express();
  app.use('/admin/api', (req, _res, next) => { req.adminUser = adminUser; next(); }, requireAdminPermission, require('../src/routes/adminApi'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
  asOwner();
});

const asOwner = () => { adminUser = { id: String(new mongoose.Types.ObjectId()), isOwner: true, permissions: [] }; };
const asStaff = (...permissions) => { adminUser = { id: String(new mongoose.Types.ObjectId()), fullName: 'موظف', isOwner: false, permissions }; };
const get = (url, status = 200) => request(app).get(`/admin/api${url}`).set('Accept', 'application/json').expect(status).then((res) => res.body);
/** Noon in Palestine of a day of 2026. */
const noon = (day) => new Date(`2026-${day}T10:00:00Z`);

function person(role, extra = {}) {
  n += 1;
  return User.create({
    fullName: `${role} ${n}`, email: `${role}${n}@example.test`, password: 'x', role, status: 'active',
    publicId: String(50000 + n), governorate: NABLUS, area: 'حوارة', createdAt: noon('01-02'), ...extra,
  });
}

async function shop(name, extra = {}) {
  const owner = await person('store', extra.owner);
  const store = await Store.create({
    userId: owner._id, name, sectionId: new mongoose.Types.ObjectId(), phone: '0590000000',
    governorate: RAMALLAH, area: 'البيرة', location: { lat: 31.9, lng: 35.2 }, approvedAt: noon('01-03'), ...extra.store,
  });
  return { owner, store };
}

const line = (name, quantity, lineTotal, extra = {}) => ({
  itemId: extra.itemId || new mongoose.Types.ObjectId(), name, unitPrice: 1, quantity, lineTotal, ...extra,
});

function storeOrder({ owner, store }, extra = {}) {
  const when = extra.createdAt || noon('10-10');
  return StoreOrder.create({
    storeId: store._id, storeUserId: owner._id, customerId: extra.customerId || new mongoose.Types.ObjectId(),
    description: 'غرض', phone: '0590000000', location: 'الشارع', status: 'ready', createdAt: when, agreedAt: when, ...extra,
  });
}

function order(customer, day, extra = {}) {
  return Order.create({
    customerId: customer._id, type: 'product', description: 'خبز', phone: '0590000000', location: 'الشارع',
    governorate: NABLUS, area: 'حوارة', status: 'pending', createdAt: noon(day), ...extra,
  });
}

/** Two stores in October 2026, an order just outside it and a «حساب عرض». */
async function octoberSales() {
  const bakery = await shop('مخبز');
  const grocer = await shop('بقالة');
  const demo = await shop('عرض', { owner: { demoKitId: new mongoose.Types.ObjectId() } });
  const bread = new mongoose.Types.ObjectId();
  await storeOrder(bakery, {
    kind: 'cart', goodsPrice: 18, listTotal: 20, discount: 2, deliveredAt: noon('10-10'), deliveryClosedAt: noon('10-10'),
    items: [line('خبز', 4, 12, { itemId: bread }), line('جبنة', 0.5, 8, { sellBy: 'weight' })],
  });
  await storeOrder(bakery, { kind: 'cart', goodsPrice: 9.35, listTotal: 9.35, status: 'preparing', items: [line('خبز بلدي', 3, 9.35, { itemId: bread })] });
  // Written freely: sold, with no items; the driver kept the refused goods.
  await storeOrder(grocer, { goodsPrice: 100, returnRefusedAt: noon('10-11'), deliveryClosedAt: noon('10-11') });
  await storeOrder(grocer, { goodsPrice: 30, fulfillment: 'pickup', handedOverAt: noon('10-12'), deliveredAt: noon('10-12') });
  // The first moment of November in Palestine is not October's.
  await storeOrder(grocer, { goodsPrice: 500, createdAt: new Date('2026-10-31T22:00:00Z') });
  await storeOrder(demo, { goodsPrice: 900 });
  // What did not go through.
  await storeOrder(bakery, { status: 'refused', agreedAt: null });
  await storeOrder(bakery, { status: 'refused', refusedBy: 'admin', agreedAt: null });
  await storeOrder(bakery, { status: 'expired', expiredWaitingFor: 'customer', agreedAt: null });
  await storeOrder(bakery, { status: 'expired', expiredWaitingFor: 'store', agreedAt: null });
  await storeOrder(bakery, { status: 'cancelled', cancelledBy: 'store', goodsPrice: 7 });
  await storeOrder(grocer, { goodsPrice: 40, deliveryCancelledAt: noon('10-10'), deliveryClosedAt: noon('10-10') });
  await storeOrder(grocer, { goodsPrice: 40, returnedAt: noon('10-10') });
  // As services/storePickupFlow.js closes them: cancelled, by the store and by the system.
  const unsold = { goodsPrice: 40, fulfillment: 'pickup', status: 'cancelled', cancelledAt: noon('10-10'), deliveryClosedAt: noon('10-10') };
  await storeOrder(grocer, { ...unsold, cancelledBy: 'store', cancelReason: PICKUP_NO_SHOW_REASON, noShowAt: noon('10-10') });
  await storeOrder(grocer, { ...unsold, cancelledBy: 'admin', cancelReason: PICKUP_AUTO_CLOSE_REASON });
  await storeOrder(grocer, { goodsPrice: 40, deliveryClosedAt: noon('10-10') });
  return { bakery, grocer, demo };
}
const OCTOBER = 'from=2026-10-01&to=2026-10-31';

test('all the stores: sold, not completed and why, the best stores and items', async () => {
  const { bakery, grocer } = await octoberSales();
  const report = await get(`/store-sales?${OCTOBER}`);
  assert.deepEqual(report.range, { key: 'days', fromDay: '2026-10-01', toDay: '2026-10-31', days: 31 });
  assert.equal(report.store, null);
  assert.deepEqual(
    [report.orders, report.done, report.onTheWay, report.pickup, report.sales, report.discounts, report.averageOrder],
    [4, 3, 1, 1, 157.35, 2, 39.34],
  );
  assert.equal(report.notCompleted, 10);
  assert.deepEqual(Object.fromEntries(report.notCompletedWhy.map((row) => [row.key, row.count])), {
    refused: 1, refusedByTeam: 1, storeSilent: 1, customerSilent: 1, store: 1, afterReady: 1, returned: 1, noShow: 1, pickupUnconfirmed: 1, undelivered: 1,
  });
  assert.equal(report.notCompletedWhy.find((row) => row.key === 'refusedByTeam').label, 'رفضها الفريق بدل المتجر');
  assert.deepEqual(report.topStores.map((row) => [row.storeName, row.orders, row.sales, row.discounts]), [['بقالة', 2, 130, 0], ['مخبز', 2, 27.35, 2]]);
  assert.deepEqual(report.topItems.map((row) => [row.name, row.storeName, row.quantity, row.byWeight, row.orders, row.sales]), [
    ['خبز بلدي', 'مخبز', 7, false, 2, 21.35], ['جبنة', 'مخبز', 0.5, true, 1, 8],
  ]);
  assert.equal(String(report.topStores[0].storeId), String(grocer.store._id));
  assert.equal(String(report.topItems[0].storeId), String(bakery.store._id));
});

test('one store: its own «مبيعاتي»; a deleted store keeps its figures without its name', async () => {
  const { bakery, grocer } = await octoberSales();
  const { range } = reportRange({ from: '2026-10-01', to: '2026-10-31' });
  for (const { owner, store } of [bakery, grocer]) {
    const report = await get(`/store-sales?${OCTOBER}&store=${store._id}`);
    const own = await salesFigures(owner._id, range);
    assert.deepEqual([report.orders, report.sales, report.notCompleted], [own.orders, own.sales, own.notCompleted]);
    assert.deepEqual(report.topItems.map((row) => row.quantity), own.topItems.map((row) => row.quantity));
    assert.deepEqual(report.topStores, []);
    assert.equal(report.store.name, store.name);
  }
  await get(`/store-sales?${OCTOBER}&store=${new mongoose.Types.ObjectId()}`, 404);
  await get(`/store-sales?${OCTOBER}&store=x`, 404);
  await Store.deleteOne({ _id: grocer.store._id });
  const [first] = (await get(`/store-sales?${OCTOBER}`)).topStores;
  assert.deepEqual([first.storeName, first.storeDeleted, first.sales], ['متجر محذوف', true, 130]);
});

test('an empty period is zeros, and a wrong one says what is wrong', async () => {
  const empty = await get('/store-sales?range=today');
  assert.deepEqual([empty.orders, empty.sales, empty.averageOrder, empty.topItems, empty.notCompletedWhy], [0, 0, 0, [], []]);
  assert.match((await get('/store-sales?from=2026-10-31&to=2026-10-01', 400)).message, /قبل تاريخ النهاية/);
  assert.match((await get('/store-sales?from=2020-01-01&to=2026-10-01', 400)).message, /سنة وحدة/);
  assert.match((await get('/platform-report?range=forever', 400)).message, /فترة صحيحة/);
});

test('who sees what: counts with stores.view or dashboard.view, amounts only with dashboard.money', async () => {
  const { bakery } = await octoberSales();
  asStaff('orders.view');
  await get(`/store-sales?${OCTOBER}`, 403);
  await get(`/platform-report?${OCTOBER}`, 403);
  asStaff('stores.view', 'dashboard.view');
  const sales = await get(`/store-sales?${OCTOBER}`);
  assert.equal(sales.moneyHidden, true);
  assert.equal(sales.orders, 4);
  assert.doesNotMatch(JSON.stringify(sales), /"(?:sales|discounts|averageOrder)"/);
  assert.doesNotMatch(JSON.stringify(await get(`/store-sales?${OCTOBER}&store=${bakery.store._id}`)), /"(?:sales|discounts|averageOrder)"/);
  const platform = await get(`/platform-report?${OCTOBER}`);
  assert.equal(platform.moneyHidden, true);
  assert.doesNotMatch(JSON.stringify(platform), /commission/i);
  asStaff('stores.view', 'dashboard.view', 'dashboard.money');
  assert.equal((await get(`/store-sales?${OCTOBER}`)).sales, 157.35);
  assert.equal((await get(`/platform-report?${OCTOBER}`)).now.commission.total, 0);
});

test('the platform: orders by type, result and governorate, why they ended, and the people', async () => {
  const buyer = await person('customer', { createdAt: noon('10-05') });
  const other = await person('customer', { governorate: RAMALLAH, area: 'البيرة' });
  const driver = await person('provider', { createdAt: noon('10-06') });
  await person('customer', { createdAt: noon('10-07'), deleted: true });
  const demoKitId = new mongoose.Types.ObjectId();
  const demoDriver = await person('provider', { createdAt: noon('10-07'), demoKitId });
  const { owner, store } = await shop('مخبز', { store: { approvedAt: noon('10-08') } });
  const booked = { providerId: driver._id, status: 'completed', acceptedAt: noon('10-10'), price: 20, platformCommission: 2 };
  await order(buyer, '10-10', booked);
  await order(buyer, '10-11', { ...booked, type: 'people', status: 'fulfilling', acceptedAt: noon('10-11'), platformCommission: 1.5 });
  await order(buyer, '10-12', { status: 'cancelled', cancelledBy: 'customer', cancelReason: 'غيّر الزبون رأيه' });
  await order(other, '10-12', { status: 'cancelled', cancelledBy: 'admin', governorate: 'Ramallah', area: '' });
  await order(other, '10-13', { status: 'cancelled', cancelledBy: 'store', governorate: RAMALLAH, area: 'البيرة' });
  await order(buyer, '10-13', { status: 'expired', type: 'goods' });
  await order(buyer, '10-31');
  // A driver a store ordered for itself: an order, not an active customer.
  await order(owner, '10-14', { byStore: { storeId: store._id, name: 'مخبز' } });
  await order(buyer, '10-15', { ...booked, demoKitId, providerId: demoDriver._id });
  // September: the days before, and the same days last month.
  await order(other, '09-10', { ...booked, acceptedAt: noon('09-10') });
  await storeOrder({ owner, store }, { goodsPrice: 10 });
  await storeOrder({ owner, store }, { status: 'refused', agreedAt: null });
  const returned = { orderId: new mongoose.Types.ObjectId(), customerId: buyer._id, stage: 'before_start', createdAt: noon('10-10') };
  await DeliveryReturn.create([
    { ...returned, providerId: driver._id, reason: 'customer_unreachable' },
    { ...returned, providerId: demoDriver._id, reason: 'other' },
  ]);

  const { now, previous, sameLastMonth, unfinished } = await get(`/platform-report?${OCTOBER}`);
  assert.equal(unfinished, false);
  assert.equal(now.orders.total, 8);
  assert.deepEqual([now.orders.completed, now.orders.completedPercent], [1, 13]);
  assert.deepEqual(now.orders.results, {
    completed: 1, underway: 1, waiting: 2, cancelledByCustomer: 1, cancelledByStoreItself: 0, cancelledByAdmin: 1,
    cancelledByStore: 1, customerDeleted: 0, cancelledUnknown: 0, expired: 1,
  });
  assert.deepEqual(now.orders.types, {
    product: { total: 6, completed: 1 }, people: { total: 1, completed: 0 }, goods: { total: 1, completed: 0 },
  });
  assert.deepEqual(now.orders.cancelReasons, [{ label: 'بدون سبب مكتوب', count: 2 }, { label: 'غيّر الزبون رأيه', count: 1 }]);
  assert.deepEqual(now.returns, { total: 1, reasons: [{ label: 'الزبون لا يرد', count: 1 }] });
  assert.deepEqual(now.newAccounts, { customers: 1, drivers: 1, stores: 1 });
  // The buyer, the other customer, and the two who sent to the store.
  assert.deepEqual(now.active, { customers: 4, drivers: 1 });
  assert.deepEqual(now.storeOrders, { total: 2, notCompleted: 1 });
  assert.deepEqual(now.governorates, [
    { name: NABLUS, orders: 6, completed: 1, customers: 1, drivers: 1, stores: 0 },
    { name: RAMALLAH, orders: 2, completed: 0, customers: 0, drivers: 0, stores: 1 },
  ], '«Ramallah» of an old order is the same governorate');
  assert.deepEqual([previous.range.fromDay, previous.range.toDay], ['2026-08-31', '2026-09-30']);
  assert.deepEqual([previous.orders.total, previous.active.drivers], [1, 1]);
  assert.deepEqual([sameLastMonth.range.fromDay, sameLastMonth.range.toDay], ['2026-09-01', '2026-09-30']);
  assert.equal((await get('/platform-report?from=2026-10-20&to=2026-11-10')).sameLastMonth, null);
});

test('who ended an order: the customer, the store that ordered it, or the deletion of an account', async () => {
  const buyer = await person('customer');
  const leaver = await person('customer');
  const { owner, store } = await shop('مخبز');
  const direct = { byStore: { storeId: store._id, name: 'مخبز' } };
  await order(buyer, '10-10', { status: 'cancelled', cancelledBy: 'customer', cancelReason: 'غيّر الزبون رأيه' });
  await order(owner, '10-10', { ...direct, status: 'cancelled', cancelledBy: 'customer' });
  await order(owner, '10-10', { ...direct, status: 'cancelled', cancelledBy: 'admin' });
  // Goods not taken: back at the store, or kept by the driver. One line, true for both.
  await order(buyer, '10-11', { status: 'cancelled', cancelledBy: 'store', cancelReason: 'أعاد السائق البضاعة للمتجر بعد تعذّر التوصيل.' });
  await order(buyer, '10-11', { status: 'cancelled', cancelledBy: 'store', cancelReason: 'رفض المتجر استرجاع البضاعة، فبقيت مع السائق.' });
  // Stored with nobody on it: from before 2026-12-03, or a deletion before 2026-12-24.
  await order(buyer, '10-12', { status: 'cancelled' });
  const waiting = await order(leaver, '10-13');
  await deleteAccount(leaver);

  const ended = await Order.findById(waiting._id).select('+cancelReason').lean();
  assert.deepEqual([ended.status, ended.cancelledBy, ended.cancelReason], ['cancelled', 'customer', 'حُذف حساب الزبون']);
  assert.ok(Date.now() - ended.cancelledAt < 60000);

  const { now, resultLabels } = await get(`/platform-report?${OCTOBER}`);
  assert.deepEqual(now.orders.results, {
    completed: 0, underway: 0, waiting: 0, cancelledByCustomer: 1, cancelledByStoreItself: 1, cancelledByAdmin: 1,
    cancelledByStore: 2, customerDeleted: 1, cancelledUnknown: 1, expired: 0,
  });
  assert.match(resultLabels.cancelledByStore, /رجعت للمتجر أو ضلت مع السائق/);
  assert.match(resultLabels.cancelledUnknown, /مش مسجّل/);
  assert.ok(now.orders.cancelReasons.some((row) => row.label === 'حُذف حساب الزبون' && row.count === 1));
  // The line for the old ones shows only in a period that has any.
  assert.equal('cancelledUnknown' in (await get('/platform-report?from=2026-03-01&to=2026-03-05')).resultLabels, false);
});

test('its numbers are the ones the dashboard shows elsewhere', async () => {
  const buyer = await person('customer', { createdAt: new Date() });
  const driver = await person('provider', { createdAt: new Date() });
  const now = new Date();
  const booked = { providerId: driver._id, status: 'completed', createdAt: now, acceptedAt: now, price: 20, platformCommission: 2.35 };
  await order(buyer, '10-10', booked);
  await order(buyer, '10-10', { ...booked, status: 'accepted' });
  await order(buyer, '10-10', { createdAt: now, type: 'people' });
  // Made long ago, booked now, and booked again now.
  await order(buyer, '01-10', { ...booked, createdAt: noon('01-10') });
  await order(buyer, '01-10', { ...booked, createdAt: noon('01-10'), acceptedAt: noon('01-10'), commissionBookedAt: now });
  // An old order with no acceptance date counts by its own day.
  await order(buyer, '10-10', { ...booked, acceptedAt: null });
  await DriverSubscriptionCharge.create({ driverId: driver._id, amount: 30, periodFrom: noon('01-01'), periodTo: now, bookedAt: now });
  await StoreBillingEntry.create({ storeId: new mongoose.Types.ObjectId(), kind: 'subscription', amount: 40, at: now });

  const [report, stats] = await Promise.all([get('/platform-report?range=month'), computeStats(now)]);
  const home = stats.accounts.orderTypeCounts;
  for (const type of ['product', 'people', 'goods']) assert.equal(report.now.orders.types[type].total, home[type].month, type);
  assert.equal(report.now.commission.driverOrders, stats.money.monthCommission);
  assert.equal(report.now.commission.driverOrders, 11.75);
  assert.equal(report.unfinished, true);
  const today = (await get('/platform-report?range=today')).now;
  assert.equal(today.commission.driverOrders, (await commissionTotal(reportRange({ range: 'today' }).range)).total);
  const [year, month] = isoDay(now).split('-').map(Number);
  const sheet = await commissionMonthReport({ year, month });
  assert.equal(report.now.commission.total, sheet.totals.all.total);
  assert.deepEqual(report.now.commission, {
    driverOrders: 11.75, driverSubscriptions: 30, stores: 40, total: 81.75, refunds: 0, net: 81.75, exempted: 0,
  });
  assert.equal(report.now.active.drivers, 1);
});

test('the reports read the orders of a period through an index', async () => {
  const winning = async (query) => JSON.stringify((await query.explain('queryPlanner')).queryPlanner.winningPlan);
  const { range } = reportRange({ from: '2026-10-01', to: '2026-10-31' });
  const within = { $gte: range.from, $lt: range.to };
  assert.match(await winning(Order.find({ createdAt: within, demoKitId: null })), /IXSCAN/);
  assert.match(await winning(StoreOrder.find({ agreedAt: within })), /IXSCAN/);
  assert.match(await winning(StoreOrder.find({ createdAt: within })), /IXSCAN/);
  assert.match(await winning(DeliveryReturn.find({ createdAt: within })), /IXSCAN/);
  assert.match(await winning(User.find({ role: { $in: ['customer', 'provider'] }, createdAt: within })), /IXSCAN/);
});
