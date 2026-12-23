// The account activity log, the account statements (driver and customer)
// and the driver sales invoices issued on commission payments. Real HTTP,
// real routes and lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-reports';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-reports';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-reports';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const RejectedOrder = require('../src/models/RejectedOrder');
const Notification = require('../src/models/Notification');
const PaymentCode = require('../src/models/PaymentCode');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionAction = require('../src/models/CommissionAction');
const AccountActivity = require('../src/models/AccountActivity');
const DriverInvoice = require('../src/models/DriverInvoice');
const Counter = require('../src/models/Counter');
const lifecycle = require('../src/services/orderLifecycle');
const billing = require('../src/services/commissionBilling');
const { buildStatement } = require('../src/services/accountStatement');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };
const adminId = new mongoose.Types.ObjectId().toString();

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_account_reports'));
  await Promise.all([
    User.createIndexes(),
    Order.createIndexes(),
    Offer.createIndexes(),
    RejectedOrder.createIndexes(),
    DriverInvoice.createIndexes(),
  ]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.set('io', {
    to: () => ({ emit: () => {}, except: () => ({ emit: () => {} }) }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  // Stand-in for the admin session (the real app checks it before these).
  const admin = express.Router();
  admin.use((req, res, next) => {
    req.session = { admin: { id: adminId, role: 'admin' } };
    req.adminUser = { timeFormat: '24h' };
    next();
  });
  admin.use('/orders', require('../src/routes/adminOrders'));
  admin.use('/commissions', require('../src/routes/adminCommissions'));
  admin.use('/payment-confirmation', require('../src/routes/adminPaymentConfirmation'));
  admin.use('/account-reports', require('../src/routes/adminAccountReports'));
  app.use('/admin', admin);
});

afterEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Order.deleteMany({}),
    Offer.deleteMany({}),
    RejectedOrder.deleteMany({}),
    Notification.deleteMany({}),
    PaymentCode.deleteMany({}),
    CommissionPayment.deleteMany({}),
    CommissionAction.deleteMany({}),
    AccountActivity.deleteMany({}),
    DriverInvoice.deleteMany({}),
    Counter.deleteMany({}),
  ]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(80000 + n),
    phoneNumbers: [{ number: `05994000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, publicId: user.publicId, as };
}

async function waitFor(check, what) {
  for (let i = 0; i < 50; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`timed out waiting for ${what}`);
}

async function newOrder(customer, description = 'Bread and milk') {
  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product',
    description,
    phone: '0599123456',
    location: 'Main street',
  }).expect(201);
  return created.body._id;
}

async function offer(driver, orderId, price) {
  const sent = await driver.as(request(app).post('/api/offers'))
    .send({ orderId, price, estimatedTime: 15 }).expect(201);
  return sent.body._id;
}

const types = async (filter) => (await AccountActivity.find(filter).sort({ at: 1, _id: 1 }).lean())
  .map((entry) => entry.type);


// The dashboard's "full payment": the amount is what is due now, filled in
// from the driver's window.
async function fullCode(driverId) {
  const opened = await request(app).get(`/admin/payment-confirmation/${driverId}`);
  const due = opened.body.driver ? opened.body.driver.commissionDue : 0;
  return { req: request(app).post(`/admin/payment-confirmation/${driverId}/code`).send({ kind: 'full', amount: due }) };
}

test('an order\'s whole life is logged for the customer and both drivers', async () => {
  const customer = await account('customer');
  const winner = await account('provider');
  const loser = await account('provider');

  const orderId = await newOrder(customer);
  // The order reached both drivers (logged after the push list is built).
  await waitFor(async () => (await AccountActivity.countDocuments({ orderId, type: 'order_received' })) === 2, 'order_received');

  const winningOffer = await offer(winner, orderId, 30);
  await offer(loser, orderId, 25);
  await customer.as(request(app).post(`/api/offers/${winningOffer}/accept`)).expect(200);
  await winner.as(request(app).put(`/api/orders/${orderId}/fulfilling`)).expect(200);
  await winner.as(request(app).put(`/api/orders/${orderId}/complete`)).send({ withoutCode: true }).expect(200);
  await customer.as(request(app).put(`/api/orders/${orderId}/confirm-delivery`)).expect(200);

  assert.deepEqual(await types({ providerId: winner.id }), [
    'order_received', 'offer_sent', 'offer_accepted', 'delivery_started', 'completion_requested', 'delivery_confirmed',
  ]);
  assert.deepEqual(await types({ providerId: loser.id }), ['order_received', 'offer_sent', 'offer_not_selected']);

  const accepted = await AccountActivity.findOne({ type: 'offer_accepted' }).lean();
  assert.equal(accepted.amount, 30);
  // 1 ₪ per order with 16% VAT on top (commission plans).
  assert.equal(accepted.commission, 1.16);
  assert.equal(accepted.by, 'customer');
  assert.equal(String(accepted.customerId), String(customer.id));
  const notSelected = await AccountActivity.findOne({ type: 'offer_not_selected' }).lean();
  assert.equal(notSelected.amount, 25);
  assert.equal(notSelected.meta.chosenPrice, 30);

  // The customer's statement: one line for the order reaching 2 drivers.
  const customerUser = await User.findById(customer.id).lean();
  const statement = await buildStatement(customerUser, {});
  assert.equal(statement.orders.length, 1);
  const labels = statement.orders[0].entries.map((entry) => entry.label);
  assert.deepEqual(labels, [
    'إنشاء طلب',
    'وصل الطلب إلى سائق',
    'وصل عرض سعر من سائق',
    'وصل عرض سعر من سائق',
    'قبول عرض سعر',
    'عرض سائق لم يُختر',
    'بدأ السائق التوصيل',
    'طلب السائق تأكيد الاستلام',
    'تأكيد الاستلام',
  ]);
  assert.match(statement.orders[0].entries[1].details, /عدد السائقين: 2/);
  assert.equal(statement.summary.ordersCreated, 1);
  assert.equal(statement.summary.offersReceived, 2);
  assert.equal(statement.summary.completed, 1);
  assert.equal(statement.money.spent, 30);
  assert.equal(statement.orders[0].entries.some((entry) => entry.rebuilt), false);

  // Both drivers' statements: the order's creation comes from the order
  // itself (the log entry is the customer's) and is exact, not "rebuilt".
  for (const driver of [winner, loser]) {
    const driverStatement = await buildStatement(await User.findById(driver.id).lean(), {});
    const driverEntries = driverStatement.orders[0].entries;
    assert.equal(driverEntries[0].type, 'order_created');
    assert.equal(driverEntries.some((entry) => entry.rebuilt), false);
  }
});

test('rejections, expired and withdrawn offers, revoked acceptance and dashboard cancellation are logged', async () => {
  const customer = await account('customer');
  const driver = await account('provider');

  // The driver turns one order down.
  const rejected = await newOrder(customer, 'Order one');
  await driver.as(request(app).post(`/api/provider/orders/${rejected}/reject`)).expect(200);

  // An offer that is never answered expires.
  const expiring = await newOrder(customer, 'Order two');
  const expiringOffer = await offer(driver, expiring, 12);
  await Offer.updateOne({ _id: expiringOffer }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  await lifecycle.expireStaleOffers();
  await lifecycle.expireStaleOffers(); // a second sweep logs nothing new

  // An offer the driver takes back.
  const withdrawn = await newOrder(customer, 'Order three');
  await offer(driver, withdrawn, 14);
  await driver.as(request(app).post(`/api/provider/orders/${withdrawn}/withdraw-offer`)).expect(200);

  // Accepted, then the customer takes the acceptance back.
  const revoked = await newOrder(customer, 'Order four');
  const revokedOffer = await offer(driver, revoked, 16);
  await customer.as(request(app).post(`/api/offers/${revokedOffer}/accept`)).expect(200);
  await customer.as(request(app).post(`/api/offers/${revoked}/revoke-acceptance`)).expect(200);

  // Accepted again, then cancelled from the dashboard.
  const again = await offer(driver, revoked, 18);
  await customer.as(request(app).post(`/api/offers/${again}/accept`)).expect(200);
  await request(app).post(`/admin/orders/${revoked}/cancel`).send({ reason: 'طلب الزبون بالهاتف' }).expect(200);

  const log = await AccountActivity.find({ providerId: driver.id }).lean();
  const count = (type) => log.filter((entry) => entry.type === type).length;
  assert.equal(count('order_rejected_by_driver'), 1);
  assert.equal(count('offer_expired'), 1);
  assert.equal(log.find((entry) => entry.type === 'offer_expired').amount, 12);
  assert.equal(count('offer_withdrawn'), 1);
  assert.equal(log.find((entry) => entry.type === 'offer_withdrawn').amount, 14);
  assert.equal(count('acceptance_revoked'), 1);
  assert.equal(log.find((entry) => entry.type === 'acceptance_revoked').amount, 16);
  const cancelled = log.find((entry) => entry.type === 'order_cancelled');
  assert.equal(cancelled.by, 'admin');
  assert.equal(String(cancelled.adminId), adminId);
  assert.equal(cancelled.amount, 18);

  const driverUser = await User.findById(driver.id).lean();
  const statement = await buildStatement(driverUser, {});
  assert.equal(statement.summary.rejectedByDriver, 1);
  assert.equal(statement.summary.offersExpired, 1);
  assert.equal(statement.summary.offersWithdrawn, 1);
  assert.equal(statement.summary.revoked, 1);
  assert.equal(statement.summary.cancelledAfterAcceptance, 1);
  // 12 (expired), 14 (withdrawn), 16 (revoked), 18 (cancelled).
  assert.equal(statement.summary.offersSent, 4);
  assert.equal(statement.summary.accepted, 2);

  // The customer's own cancellation says so.
  const own = await newOrder(customer, 'Order five');
  await customer.as(request(app).post(`/api/offers/${own}/cancel`)).expect(200);
  const customerUser = await User.findById(customer.id).lean();
  const customerStatement = await buildStatement(customerUser, {});
  assert.equal(customerStatement.summary.cancelledByCustomer, 1);
  assert.equal(customerStatement.summary.cancelledByAdmin, 1);
});

test('a dashboard payment issues a numbered invoice; undoing the payment voids it', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const other = await account('provider');

  for (const price of [20, 35]) {
    const orderId = await newOrder(customer);
    const offerId = await offer(driver, orderId, price);
    await offer(other, orderId, price + 5);
    await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);
    await driver.as(request(app).put(`/api/orders/${orderId}/fulfilling`)).expect(200);
    await driver.as(request(app).put(`/api/orders/${orderId}/complete`)).send({ withoutCode: true }).expect(200);
    await customer.as(request(app).put(`/api/orders/${orderId}/confirm-delivery`)).expect(200);
  }
  const ignored = await newOrder(customer, 'Not for me');
  await driver.as(request(app).post(`/api/provider/orders/${ignored}/reject`)).expect(200);
  await waitFor(async () => (await AccountActivity.countDocuments({ providerId: driver.id, type: 'order_received' })) === 3, 'received');

  // The exact amount, as typed; without one it is the whole shekels.
  const paid = await request(app).put(`/admin/commissions/pay/${driver.id}`).send({ amount: 2.32 }).expect(200);
  assert.equal(paid.body.success, true);
  assert.equal(paid.body.amount, 2.32);
  assert.equal(paid.body.invoice.code, 'INV-000001');

  const invoice = await DriverInvoice.findById(paid.body.invoice.id).lean();
  assert.equal(invoice.number, 1);
  assert.equal(invoice.method, 'manual_admin');
  assert.equal(invoice.orders.length, 2);
  assert.equal(invoice.gross, 55);
  assert.equal(invoice.commission, 2.32);
  assert.equal(invoice.vat, 0.32);
  assert.equal(invoice.vatPercent, 16);
  assert.equal(invoice.net, 52.68);
  assert.equal(invoice.totalDue, 2.32);
  assert.equal(invoice.paidAmount, 2.32);
  assert.equal(invoice.remaining, 0);
  assert.equal(invoice.summary.received, 3);
  assert.equal(invoice.summary.offersSent, 2);
  assert.equal(invoice.summary.accepted, 2);
  assert.equal(invoice.summary.completed, 2);
  assert.equal(invoice.summary.rejectedByDriver, 1);
  assert.equal(invoice.driver.publicId, driver.publicId);
  assert.equal(invoice.orders[0].customerName.startsWith('customer'), true);
  assert.equal(invoice.orders[0].customerPublicId, customer.publicId);

  // The other driver lost both: their statement shows it.
  const otherUser = await User.findById(other.id).lean();
  const otherStatement = await buildStatement(otherUser, {});
  assert.equal(otherStatement.summary.notSelected, 2);

  // The statement line, the printable invoice, the dashboard list.
  const paidLine = await AccountActivity.findOne({ type: 'commission_paid' }).lean();
  assert.equal(paidLine.amount, 2.32);
  assert.equal(paidLine.meta.invoiceCode, 'INV-000001');
  const page = await request(app).get(`/admin/account-reports/invoices/${invoice._id}`).expect(200);
  assert.match(page.text, /INV-000001/);
  assert.match(page.text, /فاتورة مبيعات سائق/);
  assert.match(page.text, /55\.00/);
  // The dashboard's copy shows the customer's name and ID.
  assert.ok(page.text.includes(invoice.orders[0].customerName));
  assert.ok(page.text.includes(`ID <span dir="ltr">${customer.publicId}</span>`));
  // The driver's account is not verified: no "موثّق" mark.
  assert.doesNotMatch(page.text, /verified-mark/);
  const list = await request(app).get('/admin/account-reports/invoices').query({ driverId: String(driver.id) }).expect(200);
  assert.equal(list.body.invoices.length, 1);
  assert.equal(list.body.invoices[0].ordersCount, 2);

  // Undo: the invoice is voided, the next payment gets the next number.
  await request(app).post(`/admin/commissions/undo/${paid.body.action.id}`).expect(200);
  assert.ok((await DriverInvoice.findById(invoice._id).lean()).voidedAt);
  const voidedPage = await request(app).get(`/admin/account-reports/invoices/${invoice._id}`).expect(200);
  assert.match(voidedPage.text, /فاتورة ملغاة/);
  const again = await request(app).put(`/admin/commissions/pay/${driver.id}`).send({ amount: 2.32 }).expect(200);
  assert.equal(again.body.invoice.code, 'INV-000002');
  const second = await DriverInvoice.findById(again.body.invoice.id).lean();
  assert.equal(second.orders.length, 2);
  assert.equal(second.paidAmount, 2.32);
});

test('a code payment issues the invoice; the driver sees only their own invoices', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const stranger = await account('provider');

  const orderId = await newOrder(customer);
  const offerId = await offer(driver, orderId, 40);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);

  const generated = await (await fullCode(driver.id)).req.expect(200);
  const confirmed = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: generated.body.code }).expect(200);
  // Whole shekels: the agorot stay owed (the owner, 2026-12-23).
  assert.equal(confirmed.body.amount, 1);
  assert.equal(confirmed.body.invoice.code, 'INV-000001');

  const mine = await driver.as(request(app).get('/api/provider/invoices')).expect(200);
  assert.equal(mine.body.invoices.length, 1);
  assert.equal(mine.body.invoices[0].method, 'driver_code');
  const detail = await driver.as(request(app).get(`/api/provider/invoices/${mine.body.invoices[0].id}`)).expect(200);
  assert.equal(detail.body.invoice.code, 'INV-000001');
  assert.equal(detail.body.invoice.orders.length, 1);
  assert.equal(detail.body.invoice.orders[0].price, 40);
  assert.equal(detail.body.invoice.paidAmount, 1);
  assert.equal(detail.body.invoice.totalDue, 1.16);
  assert.equal(detail.body.invoice.remaining, 0.16);
  assert.equal(detail.body.invoice.vat, 0.16);
  assert.equal(detail.body.invoice.commissionBeforeVat, 1);
  assert.ok(detail.body.invoice.summaryRows.some((row) => row.key === 'accepted' && row.value === 1));
  // Privacy: the driver's copy names the customer by ID, never by name.
  assert.equal(detail.body.invoice.orders[0].customerPublicId, customer.publicId);
  assert.equal('customerName' in detail.body.invoice.orders[0], false);
  assert.doesNotMatch(JSON.stringify(detail.body), /customer \d/);
  assert.equal(detail.body.invoice.driverVerified, false);
  // Once the account is verified, the invoice carries the mark.
  await User.updateOne({ _id: driver.id }, { $set: { accountVerified: true } });
  const verified = await driver.as(request(app).get(`/api/provider/invoices/${mine.body.invoices[0].id}`)).expect(200);
  assert.equal(verified.body.invoice.driverVerified, true);
  const verifiedPage = await request(app).get(`/admin/account-reports/invoices/${mine.body.invoices[0].id}`).expect(200);
  assert.match(verifiedPage.text, /<span class="verified-mark">✔ موثّق<\/span>/);

  await stranger.as(request(app).get(`/api/provider/invoices/${mine.body.invoices[0].id}`)).expect(404);
  const theirs = await stranger.as(request(app).get('/api/provider/invoices')).expect(200);
  assert.equal(theirs.body.invoices.length, 0);

  const types = (await AccountActivity.find({ providerId: driver.id }).lean()).map((entry) => entry.type);
  assert.ok(types.includes('payment_code_generated'));
  assert.ok(types.includes('commission_paid'));
});

test('an invoice issued before customer IDs were kept shows the ID found through the order', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await newOrder(customer);
  const offerId = await offer(driver, orderId, 30);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);
  const paid = await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200);
  // As an old invoice: the name only.
  await DriverInvoice.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(paid.body.invoice.id) },
    { $unset: { 'orders.$[].customerPublicId': '' } },
  );
  const stored = await DriverInvoice.collection.findOne({ _id: new mongoose.Types.ObjectId(paid.body.invoice.id) });
  assert.equal('customerPublicId' in stored.orders[0], false);
  assert.ok(stored.orders[0].customerName);

  const detail = await driver.as(request(app).get(`/api/provider/invoices/${paid.body.invoice.id}`)).expect(200);
  assert.equal(detail.body.invoice.orders[0].customerPublicId, customer.publicId);
  assert.equal('customerName' in detail.body.invoice.orders[0], false);

  const page = await request(app).get(`/admin/account-reports/invoices/${paid.body.invoice.id}`).expect(200);
  assert.ok(page.text.includes(stored.orders[0].customerName));
  assert.ok(page.text.includes(`ID <span dir="ltr">${customer.publicId}</span>`));
});

test('the statement page, its period filter and the Excel export', async () => {
  const customer = await account('customer');
  const driver = await account('provider');

  const orderId = await newOrder(customer, 'Shawarma "large" =1+1');
  const offerId = await offer(driver, orderId, 22);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);

  const page = await request(app).get(`/admin/account-reports/driver/${driver.id}`).expect(200);
  assert.match(page.text, /كشف حساب سائق/);
  assert.match(page.text, /إرسال عرض سعر/);
  assert.match(page.text, /قبول الزبون لعرض السعر/);
  assert.match(page.text, /22\.00/);
  assert.match(page.headers['cache-control'], /no-store/);

  const customerPage = await request(app).get(`/admin/account-reports/user/${customer.id}`).expect(200);
  assert.match(customerPage.text, /كشف حساب زبون/);
  assert.match(customerPage.text, /Shawarma &#34;large&#34;/);

  // A period with nothing in it.
  const empty = await request(app).get(`/admin/account-reports/driver/${driver.id}`)
    .query({ from: '2020-01-01', to: '2020-01-31' }).expect(200);
  assert.match(empty.text, /لا توجد طلبات في هذه الفترة/);

  const csv = await request(app).get(`/admin/account-reports/driver/${driver.id}/export.csv`).expect(200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.headers['content-disposition'], /attachment; filename="driver-/);
  assert.equal(csv.text.charCodeAt(0), 0xFEFF);
  const lines = csv.text.trim().split('\r\n');
  assert.match(lines[0], /التاريخ/);
  assert.ok(lines.some((line) => line.includes('"إرسال عرض سعر"') && line.includes('"22.00"')));

  // Wrong kind or account: not found.
  await request(app).get(`/admin/account-reports/user/${driver.id}`).expect(404);
  await request(app).get(`/admin/account-reports/robot/${driver.id}`).expect(404);
  await request(app).get('/admin/account-reports/driver/not-an-id').expect(404);
});

test('orders from before the log are rebuilt from the stored records', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const createdAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const order = await Order.create({
    customerId: customer.id,
    providerId: driver.id,
    type: 'product',
    description: 'Old order',
    phone: '0590000011',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'cancelled',
    price: 15,
    platformCommission: 1,
    providerEarning: 14,
    createdAt,
    acceptedAt: new Date(createdAt.getTime() + 60 * 1000),
  });
  await Offer.create({
    orderId: order._id,
    providerId: driver.id,
    price: 15,
    status: 'accepted',
    createdAt: new Date(createdAt.getTime() + 30 * 1000),
  });

  const driverUser = await User.findById(driver.id).lean();
  const statement = await buildStatement(driverUser, {});
  assert.equal(statement.partial, true);
  const entries = statement.orders[0].entries;
  assert.deepEqual(entries.map((entry) => entry.type), ['order_created', 'offer_sent', 'offer_accepted', 'order_cancelled']);
  // The creation time is on the order itself, so only the rest is rebuilt.
  assert.deepEqual(entries.map((entry) => entry.rebuilt), [false, true, true, true]);
  const cancelled = entries.find((entry) => entry.type === 'order_cancelled');
  assert.equal(cancelled.by, 'غير مسجل');
  assert.match(cancelled.details, /الجهة الملغية غير مسجلة/);
});

// Audit 2026-12-10: a part payment the driver made with an app code is the
// driver's on the statement, like a full one; only a dashboard record is
// the admin's.
test('a part payment with an app code is the driver\'s on the statement', async () => {
  const driver = await account('provider');
  const paidAt = new Date(Date.now() - 60 * 60 * 1000);
  await CommissionPayment.create([
    { driverId: driver.id, amount: 3, method: 'driver_code_partial', paidAt },
    { driverId: driver.id, amount: 4, method: 'driver_code', paidAt: new Date(paidAt.getTime() + 1000) },
    { driverId: driver.id, amount: 5, method: 'manual_admin', paidAt: new Date(paidAt.getTime() + 2000) },
  ]);
  const statement = await buildStatement(await User.findById(driver.id).lean(), {});
  const paid = statement.entries.filter((entry) => entry.type === 'commission_paid');
  assert.deepEqual(paid.map((entry) => entry.by), ['السائق', 'السائق', 'الإدارة']);
});
