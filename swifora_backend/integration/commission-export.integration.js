// The month's commission report for the accountant
// (GET /admin/api/commission-report/export.csv?month=YYYY-MM): one row per
// driver and per store with activity in the month, the subtotals and the
// total, equal to the on-screen month report where it has them. Real
// routes, the real permission gate and a real MongoDB (in-memory replica
// set). June 2025 in Palestine time: 2025-05-31T21:00Z to 2025-06-30T21:00Z.
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-commission-export';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-commission-export';
delete process.env.REPORT_TIME_ZONE;

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreInvoice = require('../src/models/StoreInvoice');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { onStaffActivity } = require('../src/services/staffActivity');
const { commissionReport } = require('../src/services/commissionReport');
const { commissionMonthReport } = require('../src/services/commissionMonthExport');
const { recordStorePayment } = require('../src/services/storeBilling');

let replSet;
let app;
let adminUser = null;

const at = (iso) => new Date(iso);
// Palestine midnight starting June 2025 (summer time, UTC+3).
const JUNE_START = at('2025-05-31T21:00:00Z');
const JULY_START = at('2025-06-30T21:00:00Z');

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_commission_export'));
  await Promise.all([User, Order, Store, StoreOrder, StoreBillingEntry, StoreInvoice, DriverSubscriptionCharge, StaffActivity]
    .map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  // Stand-in for the admin session: the account the test sets.
  app.use('/admin/api', (req, res, next) => {
    req.adminUser = adminUser;
    next();
  }, requireAdminPermission, require('../src/routes/adminApi'));

  await seed();
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let count = 0;
async function user(role, fields = {}) {
  count += 1;
  return User.create({
    fullName: `${role} ${count}`,
    email: `${role}${count}@export.example.test`,
    password: 'not-used-here',
    role,
    status: 'active',
    publicId: String(70000 + count),
    ...fields,
  });
}

async function order(driver, fields) {
  const customer = await user('customer');
  return Order.create({
    customerId: customer._id,
    providerId: driver._id,
    type: 'product',
    description: 'Bread',
    phone: '0599000000',
    location: 'Al-Bireh',
    status: 'completed',
    price: 50,
    ...fields,
  });
}

async function store(name, billing) {
  const owner = await user('store');
  const created = await Store.create({
    userId: owner._id,
    name,
    sectionId: new mongoose.Types.ObjectId(),
    phone: '0599111111',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    location: { lat: 31.9, lng: 35.2 },
    billing,
  });
  return { store: created, owner };
}

async function storeOrder({ store: target, owner }, fields) {
  const customer = await user('customer');
  return StoreOrder.create({
    storeId: target._id,
    storeUserId: owner._id,
    customerId: customer._id,
    description: 'Shawarma',
    phone: '0599222222',
    location: 'Al-Bireh',
    status: 'ready',
    goodsPrice: 100,
    ...fields,
  });
}

async function commissionLine(target, storeOrderDoc, { amount, vat, at: when, ...rest }) {
  return StoreBillingEntry.create({
    storeId: target._id,
    kind: 'commission',
    amount,
    vat,
    vatPercent: vat > 0 ? 16 : 0,
    at: when,
    storeOrderId: storeOrderDoc._id,
    goodsPrice: storeOrderDoc.goodsPrice,
    rateType: 'percent',
    rateValue: 10,
    ...rest,
  });
}

const ids = {};

async function seed() {
  // D1, per order with 16% VAT, paid up to 15 June.
  const d1 = await user('provider', { fullName: 'سائق أول', commissionPlan: 'per_order', commissionPaidAt: at('2025-06-15T12:00:00Z') });
  ids.d1 = d1;
  // Just after Palestine midnight on 1 June: June, paid.
  await order(d1, { acceptedAt: at('2025-05-31T21:30:00Z'), platformCommission: 5.8, commissionVat: 0.8, commissionVatPercent: 16, commissionPlan: 'per_order' });
  // After the payment: unpaid.
  await order(d1, { status: 'accepted', acceptedAt: at('2025-06-20T10:00:00Z'), platformCommission: 11.6, commissionVat: 1.6, commissionVatPercent: 16, commissionPlan: 'per_order' });
  // Cancelled: never counted.
  await order(d1, { status: 'cancelled', acceptedAt: at('2025-06-10T10:00:00Z'), platformCommission: 5.8, commissionVat: 0.8, commissionPlan: 'per_order' });
  // 23:59 on 31 May in Palestine (May), and midnight 1 July (July).
  await order(d1, { acceptedAt: at('2025-05-31T20:59:00Z'), platformCommission: 5.8, commissionVat: 0.8, commissionPlan: 'per_order' });
  await order(d1, { acceptedAt: JULY_START, platformCommission: 5.8, commissionVat: 0.8, commissionPlan: 'per_order' });

  // D2, subscription: an order (no commission), the June month charged and paid.
  const d2 = await user('provider', { fullName: 'سائق اشتراك', commissionPlan: 'subscription', commissionPaidAt: at('2025-06-10T00:00:00Z') });
  ids.d2 = d2;
  await order(d2, { acceptedAt: at('2025-06-05T09:00:00Z'), platformCommission: 0, commissionPlan: 'subscription' });
  await DriverSubscriptionCharge.create({ driverId: d2._id, amount: 149, periodFrom: at('2025-06-03T09:00:00Z'), periodTo: at('2025-07-03T09:00:00Z'), bookedAt: at('2025-06-03T09:00:00Z') });
  await DriverSubscriptionCharge.create({ driverId: d2._id, amount: 149, periodFrom: at('2025-07-03T09:00:00Z'), periodTo: at('2025-08-02T09:00:00Z'), bookedAt: at('2025-07-03T09:00:00Z') });

  // D3, never paid: a waived order (0) and one due. Its name looks like a formula.
  const d3 = await user('provider', { fullName: '=HYPERLINK("http://x","y")', commissionPlan: 'per_order' });
  ids.d3 = d3;
  await order(d3, { acceptedAt: at('2025-06-12T09:00:00Z'), platformCommission: 0, commissionVat: 0.8, commissionPlan: 'per_order', commissionWaivedAt: at('2025-06-13T09:00:00Z') });
  await order(d3, { acceptedAt: at('2025-06-13T09:00:00Z'), platformCommission: 2.32, commissionVat: 0.32, commissionVatPercent: 16, commissionPlan: 'per_order' });

  // D4: activity in May only: no row.
  const d4 = await user('provider', { fullName: 'سائق مايو' });
  ids.d4 = d4;
  await order(d4, { acceptedAt: at('2025-05-20T09:00:00Z'), platformCommission: 5.8, commissionVat: 0.8, commissionPlan: 'per_order' });

  // S1, per order: two sold orders in June (one paid on an invoice), one
  // cancelled (its line voided), one on 31 May at 23:00 Palestine time.
  const s1 = await store('متجر النور', { plan: 'commission', commissionType: 'percent', commissionValue: 10 });
  ids.s1 = s1;
  const so1 = await storeOrder(s1, { agreedAt: at('2025-06-02T10:00:00Z'), deliveredAt: at('2025-06-02T11:00:00Z'), deliveryClosedAt: at('2025-06-02T11:00:00Z') });
  await commissionLine(s1.store, so1, { amount: 11.6, vat: 1.6, at: so1.agreedAt });
  const so4 = await storeOrder(s1, { agreedAt: at('2025-05-31T20:00:00Z'), deliveredAt: at('2025-05-31T20:30:00Z'), deliveryClosedAt: at('2025-05-31T20:30:00Z') });
  await commissionLine(s1.store, so4, { amount: 11.6, vat: 1.6, at: so4.agreedAt });
  // A full payment on 10 June closes the lines booked so far.
  await recordStorePayment({ storeId: s1.store._id, amount: 23.2, method: 'manual_admin', now: at('2025-06-10T09:00:00Z') });
  const so2 = await storeOrder(s1, { agreedAt: at('2025-06-25T10:00:00Z'), goodsPrice: 50 });
  await commissionLine(s1.store, so2, { amount: 5.8, vat: 0.8, at: so2.agreedAt });
  const so3 = await storeOrder(s1, { status: 'cancelled', agreedAt: at('2025-06-08T10:00:00Z'), cancelledAt: at('2025-06-08T11:00:00Z'), cancelledBy: 'store' });
  await commissionLine(s1.store, so3, { amount: 11.6, vat: 1.6, at: so3.agreedAt, voidedAt: at('2025-06-08T11:00:00Z'), voidReason: 'store_cancelled' });

  // S2, subscription: June's month charged, unpaid; one sold order and one
  // whose delivery the customer cancelled.
  const s2 = await store('متجر الاشتراك', { plan: 'subscription', subscriptionAmount: 200, enabled: true });
  ids.s2 = s2;
  await StoreBillingEntry.create({ storeId: s2.store._id, kind: 'subscription', amount: 200, at: at('2025-06-01T08:00:00Z'), periodFrom: at('2025-06-01T08:00:00Z'), periodTo: at('2025-07-01T08:00:00Z') });
  await storeOrder(s2, { agreedAt: at('2025-06-03T10:00:00Z'), deliveredAt: at('2025-06-03T11:00:00Z'), deliveryClosedAt: at('2025-06-03T11:00:00Z') });
  await storeOrder(s2, { agreedAt: at('2025-06-04T10:00:00Z'), deliveryCancelledAt: at('2025-06-04T11:00:00Z'), deliveryClosedAt: at('2025-06-04T11:00:00Z') });

  // S3: its only June order came back after its commission was paid: the
  // line was credited back. No row.
  const s3 = await store('متجر مرتجع', { plan: 'commission', commissionType: 'percent', commissionValue: 10 });
  ids.s3 = s3;
  const so5 = await storeOrder(s3, { agreedAt: at('2025-06-06T10:00:00Z'), returnedAt: at('2025-06-07T10:00:00Z'), deliveryClosedAt: at('2025-06-07T10:00:00Z') });
  await commissionLine(s3.store, so5, { amount: 11.6, vat: 1.6, at: so5.agreedAt, invoiceId: new mongoose.Types.ObjectId(), creditedAt: at('2025-06-07T10:00:00Z') });
}

const OWNER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'المالك', isOwner: true, permissions: [] };

function csvRows(text) {
  assert.equal(text.charCodeAt(0), 0xFEFF);
  assert.ok(text.endsWith('\r\n'));
  // Every cell is quoted; "" inside one is a quote.
  return text.slice(1, -2).split('\r\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)]
    .map((match) => match[1].replace(/""/g, '"')));
}

test('one row per driver and per store with activity in the month, and the totals', async () => {
  adminUser = OWNER;
  const res = await request(app).get('/admin/api/commission-report/export.csv?month=2025-06').expect(200);
  assert.match(res.headers['content-type'], /^text\/csv; charset=utf-8/);
  assert.equal(res.headers['content-disposition'], 'attachment; filename="swifora-commission-2025-06.csv"');
  assert.equal(res.headers['cache-control'], 'no-store');

  const rows = csvRows(res.text);
  assert.deepEqual(rows[0], [
    'النوع', 'الاسم', 'ID', 'الخطة', 'عدد الطلبات', 'العمولة قبل الضريبة (شيكل)',
    'ضريبة القيمة المضافة (شيكل)', 'إجمالي العمولة (شيكل)', 'المدفوع (شيكل)', 'المتبقي (شيكل)',
  ]);
  const body = rows.slice(1);
  assert.deepEqual(body, [
    // Drivers, highest commission first.
    ['سائق', 'سائق اشتراك', ids.d2.publicId, 'اشتراك', '1', '149.00', '0.00', '149.00', '149.00', '0.00'],
    ['سائق', 'سائق أول', ids.d1.publicId, 'لكل طلب', '2', '15.00', '2.40', '17.40', '5.80', '11.60'],
    // The formula-looking name is written as text.
    ['سائق', '\'=HYPERLINK("http://x","y")', ids.d3.publicId, 'لكل طلب', '2', '2.00', '0.32', '2.32', '0.00', '2.32'],
    // Stores: the store's account ID.
    ['متجر', 'متجر الاشتراك', ids.s2.owner.publicId, 'اشتراك', '1', '200.00', '0.00', '200.00', '0.00', '200.00'],
    ['متجر', 'متجر النور', ids.s1.owner.publicId, 'لكل طلب', '2', '15.00', '2.40', '17.40', '11.60', '5.80'],
    ['إجمالي السائقين', '', '', '', '5', '166.00', '2.72', '168.72', '154.80', '13.92'],
    ['إجمالي المتاجر', '', '', '', '3', '215.00', '2.40', '217.40', '11.60', '205.80'],
    ['الإجمالي', '', '', '', '8', '381.00', '5.12', '386.12', '166.40', '219.72'],
  ]);
  assert.ok(res.text.includes('"\'=HYPERLINK(""http://x"",""y"")"'));
  // May's driver, the returned store and July's charge are not there.
  assert.ok(!res.text.includes('سائق مايو'));
  assert.ok(!res.text.includes('متجر مرتجع'));
});

test('the drivers\' totals are the on-screen month report\'s', async () => {
  const onScreen = await commissionReport('month', at('2025-06-15T12:00:00Z'));
  assert.equal(onScreen.from.getTime(), JUNE_START.getTime());
  assert.equal(onScreen.to.getTime(), JULY_START.getTime());
  const report = await commissionMonthReport({ year: 2025, month: 6 });
  assert.equal(report.from.getTime(), JUNE_START.getTime());
  assert.equal(report.to.getTime(), JULY_START.getTime());

  // The same orders and the same commission on orders...
  assert.equal(report.totals.drivers.orders, onScreen.orders);
  assert.equal(report.totals.drivers.orderCommission, onScreen.total);
  assert.equal(onScreen.orders, 5);
  assert.equal(onScreen.total, 19.72);
  // ...driver by driver...
  for (const line of onScreen.drivers) {
    const row = report.drivers.find((driver) => driver.id === line.driverId);
    assert.ok(row, line.name);
    assert.equal(row.orders, line.orders);
    assert.equal(row.orderCommission, line.commission);
  }
  // ...and the file adds the drivers' subscriptions charged in the month.
  assert.equal(report.totals.drivers.subscription, 149);
  assert.equal(report.totals.drivers.total, Math.round((onScreen.total + 149) * 100) / 100);
  // The total is the drivers' and the stores' together.
  for (const key of ['orders', 'commissionBeforeVat', 'vat', 'total', 'paid', 'remaining']) {
    const sum = Math.round((report.totals.drivers[key] + report.totals.stores[key]) * 100) / 100;
    assert.equal(report.totals.all[key], sum, key);
  }
});

test('the store\'s paid is what a full payment closed on its invoice', async () => {
  const lines = await StoreBillingEntry.find({ storeId: ids.s1.store._id, kind: 'commission', voidedAt: null })
    .sort({ at: 1 }).lean();
  assert.deepEqual(lines.map((line) => Boolean(line.invoiceId)), [true, true, false]);
  const invoice = await StoreInvoice.findOne({ storeId: ids.s1.store._id }).lean();
  assert.equal(invoice.paidAmount, 23.2);
});

test('an adjacent month has its own rows', async () => {
  adminUser = OWNER;
  const may = csvRows((await request(app).get('/admin/api/commission-report/export.csv?month=2025-05').expect(200)).text);
  // 23:59 on 31 May (Palestine) is May's; the store's line of 31 May was
  // closed by the payment of 10 June.
  assert.deepEqual(may.slice(1, -3).map((row) => [row[1], row[4], row[7], row[8], row[9]]), [
    ['سائق أول', '1', '5.80', '5.80', '0.00'],
    ['سائق مايو', '1', '5.80', '0.00', '5.80'],
    ['متجر النور', '1', '11.60', '11.60', '0.00'],
  ]);
  const july = csvRows((await request(app).get('/admin/api/commission-report/export.csv?month=2025-07').expect(200)).text);
  assert.deepEqual(july.slice(1, -3).map((row) => [row[1], row[3], row[4], row[7], row[8], row[9]]), [
    ['سائق اشتراك', 'اشتراك', '0', '149.00', '0.00', '149.00'],
    ['سائق أول', 'لكل طلب', '1', '5.80', '0.00', '5.80'],
  ]);
});

test('a month with no activity: the header and zero totals', async () => {
  adminUser = OWNER;
  const rows = csvRows((await request(app).get('/admin/api/commission-report/export.csv?month=2024-02').expect(200)).text);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[3], ['الإجمالي', '', '', '', '0', '0.00', '0.00', '0.00', '0.00', '0.00']);
});

test('a month that is not one, or is still to come, is refused', async () => {
  adminUser = OWNER;
  for (const month of ['', '2025-13', '2025-6', 'june', '2999-01', '2020-01']) {
    const res = await request(app).get(`/admin/api/commission-report/export.csv?month=${encodeURIComponent(month)}`).expect(400);
    assert.equal(res.body.success, false);
  }
  await request(app).get('/admin/api/commission-report/export.csv').expect(400);
  await request(app).get('/admin/api/commission-report/export.csv?month=2025-06&month=2025-05').expect(400);
});

test('staff: only with «رؤية أرباح المنصة», and the download is in the activity log', async () => {
  // Each staff line, once it is saved (the owner's own lines alert nobody).
  const saved = [];
  onStaffActivity((entry) => saved.push(entry));
  adminUser = {
    id: new mongoose.Types.ObjectId().toString(),
    fullName: 'موظف',
    isOwner: false,
    permissions: ['dashboard.view', 'statements.export', 'commissions.view'],
  };
  const refused = await request(app).get('/admin/api/commission-report/export.csv?month=2025-06').expect(403);
  assert.equal(refused.body.code, 'ADMIN_PERMISSION_DENIED');
  assert.ok(!refused.text.includes('سائق أول'));

  const staffId = new mongoose.Types.ObjectId().toString();
  adminUser = { id: staffId, fullName: 'محاسب', isOwner: false, permissions: ['dashboard.money'] };
  const res = await request(app).get('/admin/api/commission-report/export.csv?month=2025-06').expect(200);
  assert.ok(res.text.includes('سائق أول'));
  // Written once the answer is sent: the refused attempt and this one.
  for (let i = 0; i < 100 && saved.length < 2; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  onStaffActivity(null);
  assert.equal(saved.length, 2);
  assert.equal(await StaffActivity.countDocuments({ denied: true }), 1);
  const logged = await StaffActivity.findOne({ actorId: staffId }).lean();
  assert.ok(logged, 'the download was logged');
  assert.equal(logged.action, 'تنزيل تقرير العمولة الشهري Excel');
  assert.equal(logged.permission, 'dashboard.money');
  assert.equal(logged.path, '/admin/api/commission-report/export.csv');
  assert.equal(logged.success, true);
});
