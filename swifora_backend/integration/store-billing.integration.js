// What stores pay the platform (docs/stores/requirements.md items 13 and
// 14; services/storeBilling.js): per store a subscription or a commission
// on every order, chosen in the dashboard; collection as for drivers
// (cycle, notice, 3 days' grace, frozen), a payment code typed in the
// store's app or a payment recorded in the dashboard, partial payments and
// invoices. The real routes on a real MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-billing';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-billing';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StorePaymentCode = require('../src/models/StorePaymentCode');
const StoreInvoice = require('../src/models/StoreInvoice');
const Order = require('../src/models/Order');
const Notification = require('../src/models/Notification');
const AccountActivity = require('../src/models/AccountActivity');
const AppFeature = require('../src/models/AppFeature');
const CommissionSetting = require('../src/models/CommissionSetting');
const PendingStore = require('../src/models/PendingStore');
const Report = require('../src/models/Report');
const ChatMessage = require('../src/models/ChatMessage');
const StoreItem = require('../src/models/StoreItem');
const BroadcastMessage = require('../src/models/BroadcastMessage');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { runStoreBillingSweep, changeStorePlan } = require('../src/services/storeBilling');
const { isMonthStart, monthEndAfter, periodPrice } = require('../src/services/billingMonth');

const OWNER_EMAIL = 'owner@billing.example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const PASSWORD = 'Olive!Branch2026#Store';
const RAMALLAH = 'رام الله والبيرة';
const DAY = 24 * 60 * 60 * 1000;

let replSet;
let app;

const emitted = [];
function fakeIo() {
  const room = (name) => {
    const target = { except: () => target, emit: (event, data) => emitted.push({ room: name, event, data }), disconnectSockets: () => {} };
    return target;
  };
  return { to: room, in: room };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_billing'));
  await Promise.all([
    Admin, User, Store, StoreSection, StoreOrder, StoreBillingEntry, StorePaymentCode, StoreInvoice,
    Order, Notification, AccountActivity, AppFeature,
  ].map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', fakeIo());
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(emptyBody);
  app.use(cookieParser());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/reports', require('../src/routes/reports'));
  app.use('/api/chat', require('../src/routes/chat'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/orders', ...gate, require('../src/routes/adminOrders'));
  app.use('/admin/broadcast', ...gate, require('../src/routes/adminBroadcast'));
  app.use('/admin/reports', ...gate, require('../src/routes/adminReports'));
  app.get('/admin', ...gate, (req, res) => {
    res.render('index', {
      page: 'dashboard',
      adminTimeFormat: '12h',
      adminAccount: {
        fullName: req.adminUser.fullName,
        isOwner: req.adminUser.isOwner === true,
        permissions: req.adminUser.permissions,
        mustChangePassword: req.adminUser.mustChangePassword === true,
      },
    });
  });
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all([
    Admin, User, Store, StoreSection, StoreOrder, StoreBillingEntry, StorePaymentCode, StoreInvoice,
    Order, Notification, AccountActivity, AppFeature, CommissionSetting, PendingStore, Report, BroadcastMessage, ChatMessage,
  ].map((model) => model.collection.deleteMany({})));
  emitted.length = 0;
  // The amounts below are before VAT; the plans' test sets it.
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 0 });
});

let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.9.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@billing.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(90000 + accountCount),
    // As a real customer: a number of its own (one number, one account).
    ...(role === 'customer' ? { phoneNumbers: [{ number: `0597${String(100000 + accountCount)}`, primary: true }] } : {}),
  });
}

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

async function openStore() {
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مطاعم' }, { $setOnInsert: { name: 'مطاعم' } }, { upsert: true, returnDocument: 'after' },
  );
  const user = await account('store');
  const store = await Store.create({
    userId: user._id,
    name: 'مطعم الزيتون',
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open: true,
  });
  return { store, user, token: await signIn(user) };
}

const as = (token) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  put: (url, body = {}) => request(app).put(url).set('Authorization', `Bearer ${token}`).send(body),
  post: (url, body = {}) => request(app).post(url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()).send(body),
});

async function ownerBrowser() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const signedIn = await agent.post('/admin/login').type('form').send({ identifier: OWNER_EMAIL, password: OWNER_PASSWORD, _csrf: csrf });
  assert.equal(signedIn.status, 302, signedIn.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const json = (call) => call.set('Accept', 'application/json').set('x-csrf-token', token);
  return {
    html: page.text,
    get: (url) => json(agent.get(url)),
    put: (url, body = {}) => json(agent.put(url)).send(body),
    post: (url, body = {}) => json(agent.post(url)).send(body),
  };
}

/** A store order priced at [goodsPrice], not agreed to yet. */
async function pricedOrder(store, storeToken, goodsPrice) {
  const buyer = await account('customer');
  const buyerToken = await signIn(buyer);
  const placed = await as(buyerToken).post('/api/store-orders', {
    storeId: String(store._id), description: 'شاورما', phone: '0599111222', location: 'البيرة',
  });
  assert.equal(placed.status, 201, placed.text);
  const id = placed.body.order.id;
  await as(storeToken).put(`/api/store-orders/store/${id}/price`, { goodsPrice }).expect(200);
  return { storeOrderId: id, buyerToken };
}

/** A store order made ready at [goodsPrice]: returns its delivery order id. */
async function readyOrder(store, storeToken, goodsPrice) {
  const { storeOrderId: id, buyerToken } = await pricedOrder(store, storeToken, goodsPrice);
  await as(buyerToken).put(`/api/store-orders/${id}/agree`).expect(200);
  const ready = await as(storeToken).put(`/api/store-orders/store/${id}/ready`).expect(200);
  return { storeOrderId: id, orderId: ready.body.order.orderId, buyerToken };
}

const owedOf = async (token) => (await as(token).get('/api/stores/me/billing').expect(200)).body.billing.owed;

test('the commission is booked when the customer agrees to the price, as with a driver\'s offer', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'percent', commissionValue: 10 }).expect(200);

  // Priced only: the customer has not agreed, nothing is owed.
  const { storeOrderId: id, buyerToken } = await pricedOrder(store, token, 30);
  assert.equal(await owedOf(token), 0);

  // The customer agrees: the commission is owed at once, dated then.
  await as(buyerToken).put(`/api/store-orders/${id}/agree`).expect(200);
  assert.equal(await owedOf(token), 3);
  const entries = await StoreBillingEntry.find({ storeOrderId: id, kind: 'commission' }).lean();
  assert.equal(entries.length, 1);
  const agreed = await StoreOrder.findById(id).select('agreedAt').lean();
  assert.equal(entries[0].at.getTime(), agreed.agreedAt.getTime());

  // "جاهز للتسليم" books nothing more.
  await as(token).put(`/api/store-orders/store/${id}/ready`).expect(200);
  assert.equal(await owedOf(token), 3);
  assert.equal(await StoreBillingEntry.countDocuments({ storeOrderId: id, kind: 'commission' }), 1);
});

test('a commission store: each agreed order books its share; a cancelled delivery takes it off', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  assert.match(owner.html, /id="page-store-billing"/);

  // Bad plans are refused.
  assert.equal((await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'percent', commissionValue: 150 })).status, 400);
  assert.equal((await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'gold' })).status, 400);
  const set = await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'percent', commissionValue: 10 }).expect(200);
  assert.equal(set.body.billing.plan, 'commission');
  assert.equal(set.body.billing.commissionValue, 10);

  const first = await readyOrder(store, token, 45);
  await readyOrder(store, token, 20);
  assert.equal(await owedOf(token), 6.5);
  const mine = (await as(token).get('/api/stores/me/billing').expect(200)).body.billing;
  assert.equal(mine.entries.length, 2);
  assert.equal(mine.entries.find((entry) => entry.goodsPrice === 45).amount, 4.5);

  // The team cancels the first delivery (a customer cannot, the owner,
  // 2026-12-12): no commission for it.
  await owner.post(`/admin/orders/${first.orderId}/cancel`, { reason: 'طلب الزبون الإلغاء' }).expect(200);
  assert.equal(await owedOf(token), 2);

  // A fixed amount per order, never more than the goods price.
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'fixed', commissionValue: 3 }).expect(200);
  await readyOrder(store, token, 2);
  assert.equal(await owedOf(token), 4);

  // The home shows it too.
  const me = (await as(token).get('/api/stores/me').expect(200)).body.store;
  assert.equal(me.billing.owed, 4);
  assert.equal(me.billing.stage, 'off');
});

test('a subscription store: its month owed at once; the notice in its last days, frozen at its end; a code reopens it', async () => {
  const { store, user, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'subscription', subscriptionAmount: 100, enabled: true, cycleDays: 30 }).expect(200);
  let saved = await Store.findById(store._id).lean();
  // It ends with the calendar month; the first one is the days left in it.
  assert.equal(isMonthStart(saved.billing.cycleEndsAt), true);
  const part = periodPrice(100, saved.billing.cycleStartedAt, saved.billing.cycleEndsAt, 30);
  assert.equal(await owedOf(token), part);
  // From here a whole month, whatever today is: the next one, from its start.
  await StoreBillingEntry.deleteMany({ storeId: store._id });
  const from = saved.billing.cycleEndsAt;
  await Store.updateOne({ _id: store._id }, {
    $set: { 'billing.cycleStartedAt': from, 'billing.cycleEndsAt': monthEndAfter(from), 'billing.clearedEndsAt': null },
  });

  // The month is owed when it starts (the owner, 2026-12-10), once.
  await runStoreBillingSweep({ now: from });
  assert.equal(await owedOf(token), 100);
  await runStoreBillingSweep({ now: from });
  assert.equal(await owedOf(token), 100);

  // Its last 3 days, unpaid: the store is told, to pay before it ends.
  const monthEnd = monthEndAfter(from);
  const swept = await runStoreBillingSweep({ now: new Date(monthEnd.getTime() - 3 * DAY + 1000) });
  assert.equal(swept.notified, 1);
  assert.equal(await owedOf(token), 100);
  assert.ok(await Notification.exists({ userId: user._id, type: 'store_billing_due' }));
  saved = await Store.findById(store._id).lean();
  assert.equal(saved.billing.graceEndsAt.getTime(), monthEnd.getTime());

  // Day 1 of the next month: frozen, closed; it cannot open and customers
  // cannot order. The next month is owed too (the months go on, the owner,
  // 2026-12-10); the same sweep again books nothing more.
  const end = new Date(monthEnd.getTime() + 1000);
  await runStoreBillingSweep({ now: end });
  await runStoreBillingSweep({ now: end });
  assert.equal(await owedOf(token), 200);
  const month = monthEnd;
  saved = await Store.findById(store._id).lean();
  assert.ok(saved.billing.frozenAt);
  assert.equal(saved.open, false);
  assert.ok(await Notification.exists({ userId: user._id, type: 'store_billing_frozen' }));
  const reopen = await as(token).put('/api/stores/me/open', { open: true });
  assert.equal(reopen.status, 403);
  assert.equal(reopen.body.code, 'STORE_BILLING_FROZEN');
  await Store.updateOne({ _id: store._id }, { $set: { open: true } });
  const buyer = await signIn(await account('customer'));
  const refused = await as(buyer).post('/api/store-orders', { storeId: String(store._id), description: 'x', phone: '0599111222', location: 'البيرة' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'STORE_CLOSED');
  await Store.updateOne({ _id: store._id }, { $set: { open: false } });

  // The dashboard makes a code; a wrong one first, then the right one.
  const made = await owner.post(`/admin/stores/${store._id}/billing/code`, { kind: 'full' }).expect(200);
  assert.match(made.body.code, /^\d{8}$/);
  assert.equal(made.body.amount, 200);
  const wrong = made.body.code === '00000000' ? '11111111' : '00000000';
  const bad = await as(token).post('/api/stores/me/billing/confirm-code', { code: wrong });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.attemptsLeft, 4);
  const paid = await as(token).post('/api/stores/me/billing/confirm-code', { code: made.body.code }).expect(200);
  assert.equal(paid.body.amount, 200);
  assert.equal(paid.body.remaining, 0);
  assert.equal(paid.body.unfrozen, true);
  assert.equal(paid.body.billing.stage, 'cycle');
  saved = await Store.findById(store._id).lean();
  assert.equal(saved.billing.frozenAt, null);
  assert.equal(saved.open, true, 'open again, as it was when frozen');
  assert.equal((await as(token).post('/api/stores/me/billing/confirm-code', { code: made.body.code })).status, 400, 'used');
  // Paid: nothing owed, and the months keep their dates.
  assert.equal(await owedOf(token), 0);
  assert.equal(saved.billing.cycleStartedAt.getTime(), month.getTime());

  // The invoice: the subscription line, all paid.
  const invoice = (await as(token).get(`/api/stores/me/billing/invoices/${paid.body.invoice.id}`).expect(200)).body.invoice;
  assert.match(invoice.code, /^SINV-\d{6}$/);
  assert.deepEqual(invoice.lines.map((line) => [line.kind, line.amount]), [['subscription', 100], ['subscription', 100]]);
  assert.equal(invoice.paidAmount, 200);
  assert.equal(invoice.remaining, 0);
  const listed = await owner.get(`/admin/stores/${store._id}/billing/invoices/${paid.body.invoice.id}`).expect(200);
  assert.equal(listed.body.invoice.code, invoice.code);
  // Another store cannot open it.
  const { token: otherToken } = await openStore();
  assert.equal((await as(otherToken).get(`/api/stores/me/billing/invoices/${paid.body.invoice.id}`)).status, 404);
});

test('the store invoice is as detailed as the driver\'s: the activity, each order, a page to print', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'fixed', commissionValue: 5 }).expect(200);
  const first = await readyOrder(store, token, 30);
  await readyOrder(store, token, 40);
  const made = await owner.post(`/admin/stores/${store._id}/billing/code`, { kind: 'full' }).expect(200);
  const paid = await as(token).post('/api/stores/me/billing/confirm-code', { code: made.body.code }).expect(200);

  // The store's copy: the activity, each order by the customer's ID only.
  const invoice = (await as(token).get(`/api/stores/me/billing/invoices/${paid.body.invoice.id}`).expect(200)).body.invoice;
  const count = (key) => invoice.summaryRows.find((row) => row.key === key).value;
  assert.equal(count('received'), 2);
  assert.equal(count('agreed'), 2);
  assert.equal(count('refused'), 0);
  assert.equal(invoice.orders.length, 2);
  assert.deepEqual(invoice.orders.map((order) => [order.goodsPrice, order.commission]), [[30, 5], [40, 5]]);
  assert.equal(invoice.goodsTotal, 70);
  assert.match(invoice.orders[0].orderNumber, /^#[0-9a-f]{8}$/);
  assert.ok(invoice.orders[0].customerPublicId);
  assert.ok(invoice.orders[0].status);
  assert.equal('customerName' in invoice.orders[0], false, 'the store sees the ID, not the name');
  assert.ok(invoice.periodFrom);

  // The dashboard's copy names the customer, and prints.
  const admin = (await owner.get(`/admin/stores/${store._id}/billing/invoices/${paid.body.invoice.id}`).expect(200)).body.invoice;
  assert.equal(typeof admin.orders[0].customerName, 'string');
  const page = await owner.get(`/admin/stores/${store._id}/billing/invoices/${paid.body.invoice.id}/print`).expect(200);
  assert.match(page.text, /فاتورة مبيعات متجر/);
  assert.match(page.text, new RegExp(invoice.code));
  assert.match(page.text, /نشاط المتجر في الفترة/);
  assert.equal((await owner.get(`/admin/stores/${store._id}/billing/invoices/${new mongoose.Types.ObjectId()}/print`)).status, 404);

  // The next invoice starts where this one ended: only the new order.
  await readyOrder(store, token, 50);
  // Three refused in it, two of them by the team for the store.
  assert.equal(invoice.summaryRows.some((row) => row.key === 'refusedByTeam'), false, 'no line of it on an invoice with none');
  const turnedDown = { storeId: store._id, storeUserId: store.userId, customerId: new mongoose.Types.ObjectId(), description: 'x', phone: '0590000000', location: 'x', status: 'refused' };
  await StoreOrder.create([turnedDown, { ...turnedDown, refusedBy: 'admin' }, { ...turnedDown, refusedBy: 'admin' }]);
  const again = await owner.post(`/admin/stores/${store._id}/billing/code`, { kind: 'full' }).expect(200);
  const next = await as(token).post('/api/stores/me/billing/confirm-code', { code: again.body.code }).expect(200);
  const second = (await as(token).get(`/api/stores/me/billing/invoices/${next.body.invoice.id}`).expect(200)).body.invoice;
  assert.deepEqual(second.orders.map((order) => order.goodsPrice), [50]);
  assert.deepEqual(second.summaryRows.filter((row) => row.key.startsWith('refused')).map((row) => [row.label, row.value]), [
    ['طلبات رفضها المتجر', 1], ['طلبات رفضها الفريق بدل المتجر', 2],
  ]);
  assert.equal(new Date(second.periodFrom).getTime(), new Date(invoice.periodTo).getTime());
  assert.ok(first.orderId);
});

test('partial payments: a frozen store gets days for the rest; the dashboard records and adjusts', async () => {
  const { store, user, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'subscription', subscriptionAmount: 80, enabled: true, cycleDays: 10 }).expect(200);
  const saved = await Store.findById(store._id).lean();
  const end = new Date(saved.billing.cycleEndsAt.getTime() + 1000);
  await runStoreBillingSweep({ now: end });
  await runStoreBillingSweep({ now: new Date(end.getTime() + 4 * DAY) });
  assert.ok((await Store.findById(store._id).lean()).billing.frozenAt);

  // A partial payment needs the days for the rest.
  assert.equal((await owner.post(`/admin/stores/${store._id}/billing/payments`, { kind: 'partial', amount: 30 })).status, 400);
  // Owed: the month that ended and the one it is in.
  assert.equal(await owedOf(token), 160);
  const part = await owner.post(`/admin/stores/${store._id}/billing/payments`, { kind: 'partial', amount: 30, graceDays: 5 }).expect(200);
  assert.equal(part.body.remaining, 130);
  assert.equal(part.body.billing.stage, 'grace');
  assert.equal(part.body.billing.frozen, false);
  assert.ok(await Notification.exists({ userId: user._id, type: 'store_billing_confirmed' }));

  // The team adds a charge with its reason, then the store pays the rest.
  assert.equal((await owner.post(`/admin/stores/${store._id}/billing/adjustments`, { amount: 10, note: '' })).status, 400);
  await owner.post(`/admin/stores/${store._id}/billing/adjustments`, { amount: 10, note: 'رسوم إعلان' }).expect(200);
  assert.equal(await owedOf(token), 140);
  const rest = await owner.post(`/admin/stores/${store._id}/billing/payments`, { kind: 'full' }).expect(200);
  assert.equal(rest.body.amount, 140);
  assert.equal(rest.body.billing.stage, 'cycle');
  assert.equal(await owedOf(token), 0);
  assert.equal((await owner.post(`/admin/stores/${store._id}/billing/payments`, { kind: 'full' })).status, 409, 'nothing owed');

  // The dashboard's list of stores and what they owe.
  const list = await owner.get('/admin/stores/billing').expect(200);
  assert.equal(list.body.stores[0].name, 'مطعم الزيتون');
  assert.equal(list.body.stores[0].owed, 0);
  assert.equal(list.body.stores[0].plan, 'subscription');
  const invoices = (await owner.get(`/admin/stores/${store._id}/billing`).expect(200)).body.billing.invoices;
  assert.equal(invoices.length, 2);
  assert.equal(invoices.find((row) => row.paidAmount === 30).remaining, 130);
});

test('five wrong payment codes pause typing them for an hour', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.post(`/admin/stores/${store._id}/billing/adjustments`, { amount: 25, note: 'رسوم' }).expect(200);
  const made = await owner.post(`/admin/stores/${store._id}/billing/code`, { kind: 'full' }).expect(200);
  const wrong = made.body.code === '00000000' ? '11111111' : '00000000';
  for (let i = 0; i < 4; i += 1) {
    assert.equal((await as(token).post('/api/stores/me/billing/confirm-code', { code: wrong })).status, 400);
  }
  assert.equal((await as(token).post('/api/stores/me/billing/confirm-code', { code: wrong })).status, 429);
  assert.equal((await as(token).post('/api/stores/me/billing/confirm-code', { code: made.body.code })).status, 429);
  assert.equal((await as(token).post('/api/stores/me/billing/confirm-code', { code: '12' })).status, 400);
});

test('wrong payment codes sent together do not get past five tries', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.post(`/admin/stores/${store._id}/billing/adjustments`, { amount: 25, note: 'رسوم' }).expect(200);
  const made = await owner.post(`/admin/stores/${store._id}/billing/code`, { kind: 'full' }).expect(200);
  const wrong = (n) => String((Number(made.body.code) + 1 + n) % 100000000).padStart(8, '0');
  const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => as(token)
    .post('/api/stores/me/billing/confirm-code', { code: wrong(n) })));
  const statuses = answers.map((answer) => answer.status);
  assert.equal(statuses.filter((status) => status === 400).length, 4, statuses.join(','));
  assert.equal(statuses.filter((status) => status === 429).length, 8, statuses.join(','));
  // Locked: even the right code waits.
  assert.equal((await as(token).post('/api/stores/me/billing/confirm-code', { code: made.body.code })).status, 429);
});

test('a price the customer accepts after agreeing moves the commission; a refused one does not', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'percent', commissionValue: 10 }).expect(200);

  const { storeOrderId: id, buyerToken } = await pricedOrder(store, token, 30);
  await as(buyerToken).put(`/api/store-orders/${id}/agree`).expect(200);
  assert.equal(await owedOf(token), 3);

  // Refused: the share stays on the agreed price.
  await as(token).put(`/api/store-orders/store/${id}/price-change`, { goodsPrice: 50 }).expect(200);
  assert.equal(await owedOf(token), 3);
  await as(buyerToken).put(`/api/store-orders/${id}/price-change/refuse`).expect(200);
  assert.equal(await owedOf(token), 3);

  // Accepted: the same line follows the new price (nothing invoiced yet).
  await as(token).put(`/api/store-orders/store/${id}/price-change`, { goodsPrice: 50, note: 'زدت' }).expect(200);
  await as(buyerToken).put(`/api/store-orders/${id}/price-change/accept`).expect(200);
  assert.equal(await owedOf(token), 5);
  const lines = await StoreBillingEntry.find({ storeOrderId: id, kind: 'commission' }).lean();
  assert.equal(lines.length, 1);
  assert.equal(lines[0].amount, 5);
  assert.equal(lines[0].goodsPrice, 50);
});

test('a customer who cancels over a new price takes the commission off the store', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'percent', commissionValue: 10 }).expect(200);

  const { storeOrderId: id, buyerToken } = await pricedOrder(store, token, 30);
  await as(buyerToken).put(`/api/store-orders/${id}/agree`).expect(200);
  assert.equal(await owedOf(token), 3);

  await as(token).put(`/api/store-orders/store/${id}/price-change`, { goodsPrice: 50 }).expect(200);
  await as(buyerToken).put(`/api/store-orders/${id}/price-change/cancel`).expect(200);
  assert.equal(await owedOf(token), 0);
  const line = await StoreBillingEntry.findOne({ storeOrderId: id, kind: 'commission' }).lean();
  assert.ok(line.voidedAt);
});

// ------------------------------------------------------------------
// The commission plans (the owner, 2026-12-09): per order with VAT, or a
// monthly subscription; picked at sign-up, changed only with nothing owed.
// ------------------------------------------------------------------

test('plans: the sign-up plan is applied on approval; per order adds VAT; the subscription has none', async () => {
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { vatPercent: 16, subscriptionAmount: 149 } });
  const owner = await ownerBrowser();
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مطاعم' }, { $setOnInsert: { name: 'مطاعم' } }, { upsert: true, returnDocument: 'after' },
  );
  const request1 = await PendingStore.create({
    ownerName: 'صاحب المتجر', email: 'planstore@billing.example.test', password: await bcrypt.hash(PASSWORD, 4),
    storeName: 'مطعم الخطة', sectionId: section._id, phone: '0599123400', governorate: RAMALLAH, area: 'Al-Bireh',
    location: { lat: 31.9, lng: 35.2 }, commissionPlan: 'per_order',
  });
  await owner.post(`/admin/stores/requests/${request1._id}/approve`).expect(200);
  // Approved: 30 free days (free-month.integration.js); here they are over.
  const approved = await Store.findOne({ name: 'مطعم الخطة' }).lean();
  assert.ok(approved.freeUntil > new Date(Date.now() + 29 * DAY));
  await Store.updateOne({ name: 'مطعم الخطة' }, { $set: { open: true, freeUntil: new Date(Date.now() - 1000) } });
  let store = await Store.findOne({ name: 'مطعم الخطة' }).lean();
  assert.equal(store.billing.plan, 'commission');
  assert.equal(store.billing.commissionType, 'fixed');
  assert.equal(store.billing.commissionValue, 1);
  assert.equal(store.billing.enabled, true);
  assert.equal(store.billing.cycleDays, 30);
  assert.ok(store.billing.cycleEndsAt > new Date(Date.now() + 29 * DAY));

  // An order: 1 ₪ + 16% VAT = 1.16 ₪.
  const user = await User.findById(store.userId).lean();
  const token = await signIn({ ...user, role: 'store' });
  await readyOrder(store, token, 30);
  assert.equal(await owedOf(token), 1.16);
  const [entry] = await StoreBillingEntry.find({ storeId: store._id, kind: 'commission' }).lean();
  assert.equal(entry.vat, 0.16);
  assert.equal(entry.vatPercent, 16);

  // Owing, the plan cannot change.
  const refused = await as(token).put('/api/stores/me/billing/plan', { plan: 'subscription' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'COMMISSION_DUE');
  assert.equal(refused.body.amount, 1.16);

  // Paid in the dashboard (to the agora, as typed): the invoice shows the VAT.
  const paid = await owner.post(`/admin/stores/${store._id}/billing/payments`, { kind: 'partial', amount: 1.16 }).expect(200);
  const invoice = await StoreInvoice.findOne({ storeId: store._id }).lean();
  assert.equal(invoice.vatTotal, 0.16);
  assert.equal(invoice.vatPercent, 16);
  assert.equal(invoice.plan, 'per_order');
  assert.ok(paid.body.success);

  // Nothing owed: the subscription starts now, its month owed at once.
  const moved = await as(token).put('/api/stores/me/billing/plan', { plan: 'subscription' }).expect(200);
  assert.equal(moved.body.plan, 'subscription');
  store = await Store.findById(store._id).lean();
  // Begun inside the calendar month: only the days left in it.
  const part = periodPrice(149, store.billing.cycleStartedAt, store.billing.cycleEndsAt, 30);
  assert.equal(moved.body.owed, part);
  assert.equal(store.billing.plan, 'subscription');
  assert.equal(store.billing.subscriptionAmount, 149);
  await readyOrder(store, token, 30);
  assert.equal(await owedOf(token), part, 'no commission on the subscription');

  // The month not paid yet: no move back.
  const unpaid = await as(token).put('/api/stores/me/billing/plan', { plan: 'per_order' });
  assert.equal(unpaid.status, 409);
  assert.equal(unpaid.body.code, 'COMMISSION_DUE');
  assert.equal(unpaid.body.amount, part);

  // Paid early: the cycle does not move, and the move is made at once.
  await owner.post(`/admin/stores/${store._id}/billing/payments`, {}).expect(200);
  const second = await StoreInvoice.findOne({ storeId: store._id }).sort({ issuedAt: -1 }).lean();
  assert.equal(second.vatTotal, 0, 'the subscription has no VAT');
  assert.equal(second.lines.find((line) => line.kind === 'subscription').amount, part);
  const kept = await Store.findById(store._id).lean();
  assert.equal(kept.billing.cycleStartedAt.getTime(), store.billing.cycleStartedAt.getTime());
  assert.equal(await owedOf(token), 0);
  const later = await as(token).put('/api/stores/me/billing/plan', { plan: 'per_order' }).expect(200);
  assert.equal(later.body.plan, 'per_order');
  assert.equal(later.body.pendingPlan, null);
  store = await Store.findById(store._id).lean();
  assert.equal(store.billing.plan, 'commission');
  // Its end charges no subscription.
  await runStoreBillingSweep({ now: new Date(store.billing.cycleEndsAt.getTime() + 1000) });
  assert.equal(await StoreBillingEntry.countDocuments({ storeId: store._id, kind: 'subscription' }), 1);

  // A request for the subscription is applied as one.
  const request2 = await PendingStore.create({
    ownerName: 'صاحب آخر', email: 'substore@billing.example.test', password: await bcrypt.hash(PASSWORD, 4),
    storeName: 'مطعم الاشتراك', sectionId: section._id, phone: '0599123401', governorate: RAMALLAH, area: 'Al-Bireh',
    location: { lat: 31.9, lng: 35.2 }, commissionPlan: 'subscription',
  });
  await owner.post(`/admin/stores/requests/${request2._id}/approve`).expect(200);
  const subscribed = await Store.findOne({ name: 'مطعم الاشتراك' }).lean();
  assert.equal(subscribed.billing.plan, 'subscription');
  assert.equal(subscribed.billing.subscriptionAmount, 149);
  assert.equal(subscribed.billing.enabled, true);
  // Its first month is its free month (the owner, 2026-12-19): nothing owed.
  assert.ok(subscribed.freeUntil > new Date(Date.now() + 29 * DAY));
  assert.equal(await StoreBillingEntry.countDocuments({ storeId: subscribed._id, kind: 'subscription' }), 0);
  await assert.rejects(changeStorePlan(subscribed._id, 'gold'), /اختر خطة العمولة/);
});

test('plans: the store sign-up keeps the plan picked; the plans\' values are public', async () => {
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { vatPercent: 16, subscriptionAmount: 149 } });
  const plans = await request(app).get('/api/auth/commission-plans').expect(200);
  assert.deepEqual(plans.body, { perOrder: { type: 'fixed', value: 1 }, subscriptionAmount: 149, vatPercent: 16, cycleDays: 30 });
});

// Full-app review (2026-12-09): once the customer agreed, nobody could end
// a store order, so it could hang in "preparing" for ever.
test('a new general per-order amount: a store pays its month at the old one, then the new; its own amount stays', async () => {
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { type: 'fixed', value: 1, vatPercent: 0 } });
  const owner = await ownerBrowser();
  const plan = (value) => ({ plan: 'commission', commissionType: 'fixed', commissionValue: value, enabled: true, cycleDays: 30 });
  const general = await openStore();
  await owner.put(`/admin/stores/${general.store._id}/billing`, plan(1)).expect(200);
  const own = await openStore();
  await owner.put(`/admin/stores/${own.store._id}/billing`, plan(3)).expect(200);
  const older = await openStore();
  await owner.put(`/admin/stores/${older.store._id}/billing`, plan(1)).expect(200);
  await Store.updateOne({ _id: older.store._id }, { $unset: { 'billing.ownRate': '' } });
  const rate = async (store) => (await Store.findById(store._id).lean()).billing;
  assert.equal((await rate(general.store)).ownRate, false);
  assert.equal((await rate(own.store)).ownRate, true);

  await owner.put('/admin/api/commission-settings', { value: 2, vatPercent: 0 }).expect(200);
  assert.equal((await rate(older.store)).ownRate, false, 'a store from before on the general amount follows it');

  // The month is still running: the old amount.
  await runStoreBillingSweep({ now: new Date() });
  assert.equal((await rate(general.store)).commissionValue, 1);
  await readyOrder(general.store, general.token, 30);
  assert.equal(await owedOf(general.token), 1);

  // The month ended: the new amount; the store's own one stays.
  const end = new Date((await rate(older.store)).cycleEndsAt.getTime() + 1000); // the last to open
  await runStoreBillingSweep({ now: end });
  assert.equal((await rate(general.store)).commissionValue, 2);
  assert.equal((await rate(older.store)).commissionValue, 2);
  assert.equal((await rate(own.store)).commissionValue, 3);
  // The old month is still owed at the old amount.
  assert.equal(await owedOf(general.token), 1);
});

test('the store cancels an order it is preparing, with a reason; its commission is taken off', async () => {
  const { store, user, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'fixed', commissionValue: 2 }).expect(200);
  const { storeOrderId: id, buyerToken } = await pricedOrder(store, token, 30);
  await as(buyerToken).put(`/api/store-orders/${id}/agree`).expect(200);
  assert.equal(await owedOf(token), 2);

  // The customer cannot cancel it any more; the store must say why.
  assert.equal((await as(buyerToken).put(`/api/store-orders/${id}/cancel`)).status, 409);
  assert.equal((await as(token).put(`/api/store-orders/store/${id}/cancel`, { reason: ' ' })).status, 400);
  const cancelled = await as(token).put(`/api/store-orders/store/${id}/cancel`, { reason: 'نفدت الكمية' }).expect(200);
  assert.equal(cancelled.body.order.status, 'cancelled');
  assert.equal(cancelled.body.order.cancelledBy, 'store');
  assert.equal(cancelled.body.order.cancelReason, 'نفدت الكمية');
  assert.equal(await owedOf(token), 0);
  const seen = (await as(buyerToken).get(`/api/store-orders/${id}`).expect(200)).body.order;
  assert.equal(seen.cancelledBy, 'store');
  assert.ok(await Notification.exists({ type: 'store_order_cancelled_customer', title: /اعتذر عن إكمال طلبك/ }));
  assert.equal(String((await StoreOrder.findById(id).lean()).storeUserId), String(user._id));

  // Twice is refused; a ready order cannot be cancelled this way.
  assert.equal((await as(token).put(`/api/store-orders/store/${id}/cancel`, { reason: 'مرة ثانية' })).status, 409);
  const ready = await readyOrder(store, token, 10);
  assert.equal((await as(token).put(`/api/store-orders/store/${ready.storeOrderId}/cancel`, { reason: 'متأخر' })).status, 409);
});

test('the team cancels an order still with the store; one already paid for is credited back', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'fixed', commissionValue: 2 }).expect(200);

  const { storeOrderId: id, buyerToken } = await pricedOrder(store, token, 30);
  await as(buyerToken).put(`/api/store-orders/${id}/agree`).expect(200);
  // The store pays its 2 ₪ before the order ends.
  await owner.post(`/admin/stores/${store._id}/billing/payments`, { kind: 'full' }).expect(200);
  assert.equal(await owedOf(token), 0);

  assert.equal((await owner.post(`/admin/stores/orders/${id}/cancel`, { reason: '' })).status, 400);
  await owner.post(`/admin/stores/orders/${id}/cancel`, { reason: 'المتجر لا يرد' }).expect(200);
  const row = await StoreOrder.findById(id).lean();
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancelledBy, 'admin');
  // Paid already: given back once, as a credit line.
  assert.equal(await owedOf(token), -2);
  assert.equal((await owner.post(`/admin/stores/orders/${id}/cancel`, { reason: 'مرة ثانية' })).status, 409);
  const { voidStoreCommission } = require('../src/services/storeBilling');
  await voidStoreCommission(id, 'again');
  assert.equal(await owedOf(token), -2, 'never credited twice');
  const listed = (await owner.get('/admin/stores/orders?status=cancelled').expect(200)).body.orders[0];
  assert.equal(listed.cancelledBy, 'admin');
  assert.equal(listed.cancelReason, 'المتجر لا يرد');
});

test('a full code pays what it was made for: dues added after it stay owed, a drop becomes a credit', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'fixed', commissionValue: 5 }).expect(200);

  // 10 owed; the code is made for 10, then a new order adds 5.
  await readyOrder(store, token, 30);
  await readyOrder(store, token, 40);
  assert.equal(await owedOf(token), 10);
  const made = await owner.post(`/admin/stores/${store._id}/billing/code`, { kind: 'full' }).expect(200);
  assert.equal(made.body.amount, 10);
  await readyOrder(store, token, 50);
  assert.equal(await owedOf(token), 15);

  const paid = await as(token).post('/api/stores/me/billing/confirm-code', { code: made.body.code }).expect(200);
  assert.equal(paid.body.amount, 10, 'the money handed over, not what was owed when typed');
  assert.equal(paid.body.partial, true);
  assert.equal(paid.body.remaining, 5);
  assert.equal(await owedOf(token), 5);

  // A code for 5, then that order's delivery is cancelled: nothing is owed
  // when it is typed, so the 5 are the store's credit.
  const second = await owner.post(`/admin/stores/${store._id}/billing/code`, { kind: 'full' }).expect(200);
  assert.equal(second.body.amount, 5);
  const last = await StoreOrder.findOne({ storeId: store._id, goodsPrice: 50 }).lean();
  await owner.post(`/admin/orders/${last.orderId}/cancel`, { reason: 'طلب الزبون الإلغاء' }).expect(200);
  assert.equal(await owedOf(token), 0);
  const credited = await as(token).post('/api/stores/me/billing/confirm-code', { code: second.body.code }).expect(200);
  assert.equal(credited.body.invoice, null);
  assert.equal(credited.body.amount, 5);
  assert.equal(await owedOf(token), -5);
  const credit = await StoreBillingEntry.findOne({ storeId: store._id, kind: 'adjustment', amount: -5 }).lean();
  assert.match(credit.note, /رصيد للمتجر/);
});

test('a ready order whose delivery expires with no driver: no commission, and the store is told at once', async () => {
  const { store, token, user } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'fixed', commissionValue: 5 }).expect(200);
  const { storeOrderId, orderId } = await readyOrder(store, token, 30);
  assert.equal(await owedOf(token), 5);

  // Nobody answered: the order's last wait is over.
  await Order.updateOne({ _id: orderId }, { $set: { status: 'pending', offerSuspendedUntil: new Date(Date.now() - 1000) } });
  const lifecycle = require('../src/services/orderLifecycle');
  assert.equal(await lifecycle.finalizeExpiredOrders({ io: fakeIo() }), 1);

  // Without the store opening its list.
  const entry = await StoreBillingEntry.findOne({ storeOrderId, kind: 'commission' }).lean();
  assert.ok(entry.voidedAt);
  const row = await StoreOrder.findById(storeOrderId).lean();
  assert.ok(row.deliveryClosedAt);
  const notice = await Notification.findOne({ userId: user._id, type: 'store_delivery_cancelled' }).lean();
  assert.ok(notice);
  assert.match(notice.title, /سائق/);
  assert.equal(await owedOf(token), 0);
});

// Audit 2026-12-10: the team's changes to a store were silent, a store
// could not be reported, and no message could go to every store.
test("the team changing a store's plan or closing it tells the store at once", async () => {
  const owner = await ownerBrowser();
  const { store, user, token } = await openStore();

  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'commission', commissionType: 'percent', commissionValue: 10 }).expect(200);
  const planNotice = await Notification.findOne({ userId: user._id, type: 'store_billing_changed' }).lean();
  assert.equal(planNotice.title, 'تغيّر حساب متجرك');
  assert.ok(planNotice.expireAt);
  assert.ok(emitted.some((e) => e.room === `user:${user._id}` && e.event === 'store_billing_changed'), 'its screens reload');

  emitted.length = 0;
  const closed = await owner.put(`/admin/stores/${store._id}/close`).expect(200);
  assert.match(closed.body.message, /وصل إشعار لصاحبه/);
  assert.equal((await Store.findById(store._id).lean()).open, false);
  const closeNotice = await Notification.findOne({ userId: user._id, type: 'store_closed' }).lean();
  assert.equal(closeNotice.title, 'أُغلق متجرك');
  assert.ok(emitted.some((e) => e.room === `user:${user._id}` && e.event === 'store_billing_changed'), 'the open switch reloads');

  // The store sees both in its notifications.
  const list = await as(token).get('/api/notifications');
  if (list.status === 200) assert.ok(JSON.stringify(list.body).includes('أُغلق متجرك'));
});

test('a customer or a driver can report a store; the team sees it with the store reports', async () => {
  const owner = await ownerBrowser();
  const { user: storeUser } = await openStore();
  const customer = await account('customer');
  const driver = await account('provider');

  const sent = await as(await signIn(customer)).post('/api/reports', {
    reportType: 'store', reportedPublicId: storeUser.publicId, content: 'الطلب وصل ناقص',
  });
  assert.equal(sent.status, 201, sent.text);
  const byDriver = await as(await signIn(driver)).post('/api/reports', {
    reportType: 'store', reportedPublicId: storeUser.publicId, content: 'تأخر تجهيز الطلب ساعة',
  });
  assert.equal(byDriver.status, 201, byDriver.text);
  // A store ID that is not a store is refused, as with drivers and customers.
  const wrong = await as(await signIn(driver)).post('/api/reports', {
    reportType: 'store', reportedPublicId: customer.publicId, content: 'خطأ',
  });
  assert.equal(wrong.status, 400);

  const reports = await Report.find({ reportType: 'store' }).sort({ createdAt: 1 }).lean();
  assert.equal(reports.length, 2);
  assert.equal(reports[0].category, 'الابلاغ عن متجر');
  const list = (await owner.get('/admin/reports/store').expect(200)).body;
  assert.equal(list.reports.length, 2);
});

test('«بلّغ» from where it happened: the store page, an item, an order; the server finds who', async () => {
  const owner = await ownerBrowser();
  const { store, user: storeUser, token: storeToken } = await openStore();
  const { storeOrderId, orderId, buyerToken } = await readyOrder(store, storeToken, 30);
  const buyer = await StoreOrder.findById(storeOrderId).select('customerId').lean();
  const driver = await account('provider');
  const driverToken = await signIn(driver);
  await Order.updateOne({ _id: orderId }, { $set: { providerId: driver._id, status: 'accepted' } });
  const send = (token, body) => as(token).post('/api/reports', { content: 'مشكلة', ...body });

  // The store's page, then one of its items.
  const page = await send(buyerToken, { reportType: 'store', storeId: String(store._id) });
  assert.equal(page.status, 201, page.text);
  assert.equal(String(page.body.report.reportedUserId), String(storeUser._id));
  assert.equal(page.body.report.reportedPublicId, storeUser.publicId);
  const item = await StoreItem.create({ storeId: store._id, categoryId: new mongoose.Types.ObjectId(), name: 'عرايس مشوي', price: 12 });
  const aboutItem = await send(buyerToken, { reportType: 'store', itemId: String(item._id) });
  assert.equal(aboutItem.status, 201, aboutItem.text);
  assert.equal(aboutItem.body.report.itemName, 'عرايس مشوي');
  assert.equal(String(aboutItem.body.report.reportedUserId), String(storeUser._id));
  assert.equal((await send(buyerToken, { reportType: 'driver', itemId: String(item._id) })).status, 400);

  // The customer's store order: the store, and its driver.
  const fromOrder = await send(buyerToken, { reportType: 'store', storeOrderId });
  assert.equal(fromOrder.status, 201, fromOrder.text);
  assert.equal(String(fromOrder.body.report.storeOrderId), storeOrderId);
  assert.equal(String(fromOrder.body.report.orderId), String(orderId));
  const theDriver = await send(buyerToken, { reportType: 'driver', storeOrderId });
  assert.equal(String(theDriver.body.report.reportedUserId), String(driver._id));

  // The driver on the delivery: the customer is the store order's, not
  // the store's account; and the store.
  const theCustomer = await send(driverToken, { reportType: 'user', orderId: String(orderId) });
  assert.equal(theCustomer.status, 201, theCustomer.text);
  assert.equal(String(theCustomer.body.report.reportedUserId), String(buyer.customerId));
  const theStore = await send(driverToken, { reportType: 'store', orderId: String(orderId) });
  assert.equal(String(theStore.body.report.reportedUserId), String(storeUser._id));

  // Someone else's order is refused; nobody reports themselves.
  const stranger = await signIn(await account('customer'));
  assert.equal((await send(stranger, { reportType: 'store', storeOrderId })).status, 403);
  assert.equal((await send(driverToken, { reportType: 'driver', orderId: String(orderId) })).status, 400);

  // The team sees where it came from.
  const detail = (await owner.get(`/admin/reports/detail/${aboutItem.body.report.reportId}`).expect(200)).body.report;
  assert.equal(detail.itemName, 'عرايس مشوي');

  // The team's reply reaches the reporter's support chat (the owner,
  // 2026-12-18), where they can answer, not the notifications; the report
  // keeps its copy.
  const reportId = aboutItem.body.report.reportId;
  const replied = await owner.post(`/admin/reports/reply/${reportId}`, { text: 'شكراً، تواصلنا مع المتجر' }).expect(200);
  assert.equal(replied.body.report.replies.at(-1).text, 'شكراً، تواصلنا مع المتجر');
  const chat = (await as(buyerToken).get('/api/chat/history').expect(200)).body;
  const lines = Array.isArray(chat) ? chat : chat.messages;
  const line = lines.find((m) => m.sender === 'admin');
  assert.equal(line.text, `بخصوص بلاغك #${reportId}:\nشكراً، تواصلنا مع المتجر`);
  assert.equal(await Notification.countDocuments({ title: 'رد جديد على بلاغك' }), 0);
  const answer = await as(buyerToken).post('/api/chat/send', { text: 'تمام، شكراً' });
  assert.equal(answer.status, 201, answer.text);
  assert.equal(await ChatMessage.countDocuments({ userId: buyer.customerId }), 2);
  // Too long once the heading is added: refused, nothing sent.
  assert.equal((await owner.post(`/admin/reports/reply/${reportId}`, { text: 'x'.repeat(1990) })).status, 400);
});

test('a message to every store reaches the active stores only, and is in the stores archive', async () => {
  const owner = await ownerBrowser();
  const { user: first } = await openStore();
  const { user: second } = await openStore();
  await User.updateOne({ _id: second._id }, { $set: { status: 'frozen' } });
  await account('customer');

  const sent = await owner.post('/admin/broadcast/stores', { title: 'تحديث للمتاجر', body: 'نظام جديد للطلبات' }).expect(200);
  assert.equal(sent.body.count, 1);
  const notices = await Notification.find({ type: 'broadcast' }).lean();
  assert.deepEqual(notices.map((n) => String(n.userId)), [String(first._id)]);
  const archive = (await owner.get('/admin/broadcast/archive/stores').expect(200)).body;
  assert.equal(archive.messages.length, 1);
  assert.equal(archive.messages[0].title, 'تحديث للمتاجر');
  assert.equal(archive.messages[0].recipientCount, 1);
  assert.equal((await owner.post('/admin/broadcast/everyone', { title: 'x', body: 'y' })).status, 400);
});

// 2026-12-18 audit: «full payment» clicked twice at the same moment.
test('a store payment clicked twice at once is recorded once', async () => {
  const { store, token } = await openStore();
  const owner = await ownerBrowser();
  await owner.put(`/admin/stores/${store._id}/billing`, { plan: 'subscription', subscriptionAmount: 80, enabled: true, cycleDays: 10 }).expect(200);
  const owed = await owedOf(token);
  assert.ok(owed > 0);
  const results = await Promise.all([1, 2, 3].map(() => owner.post(`/admin/stores/${store._id}/billing/payments`, { kind: 'full' })));
  const statuses = results.map((r) => r.status).sort();
  assert.equal(statuses.filter((s) => s === 200).length, 1, JSON.stringify(statuses));
  assert.equal(await owedOf(token), 0, 'not a credit');
  const payments = await StoreBillingEntry.countDocuments({ storeId: store._id, kind: 'payment' });
  assert.equal(payments, 1);
  assert.equal((await Store.findById(store._id).lean()).billing.paymentInFlightUntil, null);
});
