// Account deletion requests: the app sends or withdraws one, the dashboard
// lists it with what to check first (a driver's unpaid commission, unfinished
// orders) and approves it, which deletes the account. A withdrawn request
// stays listed as cancelled and can no longer be approved.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-11-delete';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-11-delete';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-11-delete';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const Notification = require('../src/models/Notification');

const PASSWORD = 'Cedar!River2026#Strong';
let mongoServer;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_deletion_requests'));
  await Promise.all([User.init(), Order.init(), AccountDeletionRequest.init()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
  // Stand-in for the signed-in owner (the real app checks the session first).
  app.use('/admin/deletion-requests', (req, res, next) => {
    req.adminUser = { id: new mongoose.Types.ObjectId().toString(), isOwner: true, permissions: [] };
    next();
  }, require('../src/routes/adminDeletionRequests'));
  // A staff account without "رؤية أرباح المنصة".
  app.use('/staff/deletion-requests', (req, res, next) => {
    req.adminUser = { id: new mongoose.Types.ObjectId().toString(), isOwner: false, permissions: ['deletionRequests.view'] };
    next();
  }, require('../src/routes/adminDeletionRequests'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Order.deleteMany({}), AccountDeletionRequest.deleteMany({}), Notification.deleteMany({})]);
});

async function account(role, email, extra = {}) {
  const user = await User.create({
    fullName: role === 'provider' ? 'Driver One' : 'Customer One',
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(80000 + Math.floor(Math.random() * 9999)),
    phoneNumbers: [{ number: '0599123456', primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], commissionPaidAt: null } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { user, as };
}

const list = async () => (await request(app).get('/admin/deletion-requests').expect(200)).body.requests;

test('a customer sends a request once, and can withdraw it', async () => {
  const { user, as } = await account('customer', 'c1@example.test');

  assert.equal((await as(request(app).get('/api/users/deletion-request')).expect(200)).body.request, null);

  const sent = await as(request(app).post('/api/users/deletion-request')).expect(201);
  assert.equal(sent.body.request.status, 'pending');
  // Sending again changes nothing.
  const again = await as(request(app).post('/api/users/deletion-request')).expect(200);
  assert.equal(again.body.request.id, sent.body.request.id);
  assert.equal(await AccountDeletionRequest.countDocuments(), 1);

  const status = await as(request(app).get('/api/users/deletion-request')).expect(200);
  assert.equal(status.body.request.status, 'pending');

  const [listed] = await list();
  assert.equal(listed.status, 'pending');
  assert.equal(listed.role, 'customer');
  assert.equal(listed.fullName, 'Customer One');
  assert.equal(listed.openOrders, 0);

  await as(request(app).delete('/api/users/deletion-request')).expect(200);
  assert.equal((await as(request(app).get('/api/users/deletion-request')).expect(200)).body.request, null);
  // Nothing left to withdraw.
  const none = await as(request(app).delete('/api/users/deletion-request')).expect(404);
  assert.equal(none.body.code, 'NO_DELETION_REQUEST');

  // The dashboard keeps it, as cancelled, and it cannot be approved.
  const [cancelled] = await list();
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.unpaidCommission, undefined);
  const approve = await request(app).post(`/admin/deletion-requests/${cancelled.id}/approve`).expect(200);
  assert.equal(approve.body.success, false);
  assert.equal(approve.body.code, 'REQUEST_CANCELLED');
  assert.ok(await User.exists({ _id: user._id }));

  // A new request after withdrawing is allowed.
  await as(request(app).post('/api/users/deletion-request')).expect(201);
  assert.equal(await AccountDeletionRequest.countDocuments({ status: 'pending' }), 1);
});

test("a driver's request shows the unpaid commission, which blocks the deletion until paid", async () => {
  const { user, as } = await account('provider', 'd1@example.test');
  const customer = new mongoose.Types.ObjectId();
  await Order.create([
    { customerId: customer, providerId: user._id, type: 'product', description: 'a', phone: '0599000000',
      status: 'completed', platformCommission: 4.5, acceptedAt: new Date() },
    { customerId: customer, providerId: user._id, type: 'product', description: 'b', phone: '0599000000',
      status: 'completed', platformCommission: 3, acceptedAt: new Date() },
  ]);
  await as(request(app).post('/api/users/deletion-request')).expect(201);

  const [listed] = await list();
  assert.equal(listed.role, 'provider');
  // The phone under the email, ready for SMS or WhatsApp (2026-12-21).
  assert.equal(listed.phone, '0599123456');
  assert.equal(listed.phoneInternational, '+970599123456');
  assert.equal(listed.liveAccount, true);
  assert.equal(listed.deletedAccountId, null);
  assert.equal(listed.unpaidCommission, 7.5);
  assert.equal(listed.hasUnpaidCommission, true);
  assert.equal(listed.inProgressOrders, 0);
  // Without "رؤية أرباح المنصة": that he owes, not how much.
  const [staffView] = (await request(app).get('/staff/deletion-requests').expect(200)).body.requests;
  assert.equal(staffView.hasUnpaidCommission, true);
  assert.equal('unpaidCommission' in staffView, false);

  // While he owes it is not deleted (the owner, 2026-12-21).
  const owes = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(owes.body.success, false);
  assert.equal(owes.body.code, 'DRIVER_OWES_COMMISSION');
  assert.match(owes.body.message, /7\.5 ₪/);
  assert.ok(await User.exists({ _id: user._id }));
  assert.equal((await list())[0].status, 'pending');

  // Paid: now it can be approved.
  await User.updateOne({ _id: user._id }, { $set: { commissionPaidAt: new Date(Date.now() + 60000) } });
  assert.equal((await list())[0].hasUnpaidCommission, false);
  const approve = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(approve.body.success, true, approve.body.message);
  assert.equal(await User.exists({ _id: user._id }), null);
  const [approved] = await list();
  assert.equal(approved.status, 'approved');
  assert.equal(approved.fullName, 'Driver One');
  // The deleted file opens from the list, with the phone kept there.
  assert.equal(approved.liveAccount, false);
  assert.match(String(approved.deletedAccountId), /^[a-f0-9]{24}$/);
  assert.equal(approved.phone, listed.phone);
  // Approving twice does nothing more.
  const twice = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(twice.body.code, 'REQUEST_CLOSED');
});

test('an order being delivered blocks the approval until it is finished', async () => {
  const { user, as } = await account('customer', 'c2@example.test');
  const order = await Order.create({
    customerId: user._id, providerId: new mongoose.Types.ObjectId(), type: 'goods', description: 'x',
    phone: '0599000000', status: 'fulfilling',
  });
  await Order.create({ customerId: user._id, type: 'goods', description: 'y', phone: '0599000000', status: 'pending' });
  await as(request(app).post('/api/users/deletion-request')).expect(201);

  const [listed] = await list();
  assert.equal(listed.inProgressOrders, 1);
  assert.equal(listed.openOrders, 1);
  const blocked = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(blocked.body.success, false);
  assert.equal(blocked.body.code, 'ACCOUNT_HAS_ACTIVE_ORDERS');
  assert.ok(await User.exists({ _id: user._id }));
  assert.equal((await list())[0].status, 'pending');

  await Order.updateOne({ _id: order._id }, { $set: { status: 'completed' } });
  const ok = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(ok.body.success, true, ok.body.message);
  assert.equal(await User.exists({ _id: user._id }), null);
});

test('only the signed-in account is affected, and a wrong id is a 404', async () => {
  const first = await account('customer', 'c3@example.test');
  const second = await account('customer', 'c4@example.test');
  await first.as(request(app).post('/api/users/deletion-request')).expect(201);
  assert.equal((await second.as(request(app).get('/api/users/deletion-request')).expect(200)).body.request, null);
  await second.as(request(app).delete('/api/users/deletion-request')).expect(404);
  assert.equal((await list())[0].status, 'pending');

  await request(app).post('/admin/deletion-requests/not-an-id/approve').expect(404);
  await request(app).get('/api/users/deletion-request').expect(401);
});

test('the reason picked in the app reaches the dashboard, and stays on the deleted account', async () => {
  const DeletedAccount = require('../src/models/DeletedAccount');
  const driver = await account('provider', 'reason-d@example.test');
  const post = (who, body) => who.as(request(app).post('/api/users/deletion-request')).send(body);

  // A reason that is not on the driver's list, "سبب آخر" without words, or
  // too many words: refused, and nothing is sent to the dashboard.
  await post(driver, { reason: 'service' }).expect(400);
  await post(driver, { reason: 'made_up' }).expect(400);
  await post(driver, { reason: 'other', reasonText: '   ' }).expect(400);
  await post(driver, { reason: 'other', reasonText: 'x'.repeat(301) }).expect(400);
  assert.equal(await AccountDeletionRequest.countDocuments(), 0);

  await post(driver, { reason: 'few_orders', reasonText: '  طلبين   بالأسبوع في منطقتي ' }).expect(201);
  const [listed] = await list();
  assert.deepEqual(
    [listed.reason, listed.reasonLabel, listed.reasonText],
    ['few_orders', 'الطلبات قليلة', 'طلبين بالأسبوع في منطقتي'],
  );

  await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  const archive = await DeletedAccount.findOne({ userId: driver.user._id }).lean();
  assert.deepEqual(archive.deletionReason, { label: 'الطلبات قليلة', text: 'طلبين بالأسبوع في منطقتي' });
  await DeletedAccount.deleteMany({});
});

test('a customer has their own reasons, and an app that sends none is still heard', async () => {
  const customer = await account('customer', 'reason-c@example.test');
  const older = await account('customer', 'reason-old@example.test');

  await customer.as(request(app).post('/api/users/deletion-request')).send({ reason: 'few_orders' }).expect(400);
  await customer.as(request(app).post('/api/users/deletion-request'))
    .send({ reason: 'other', reasonText: 'مسافر' }).expect(201);
  // An app from before the reasons: no body at all.
  await older.as(request(app).post('/api/users/deletion-request')).expect(201);

  const byEmail = Object.fromEntries((await list()).map((row) => [row.email, row]));
  assert.deepEqual(
    [byEmail['reason-c@example.test'].reasonLabel, byEmail['reason-c@example.test'].reasonText],
    ['سبب آخر', 'مسافر'],
  );
  assert.deepEqual(
    [byEmail['reason-old@example.test'].reason, byEmail['reason-old@example.test'].reasonLabel],
    ['', ''],
  );
});

// Audit 2026-12-10: the team could only approve. Declining keeps the account
// and tells its owner why; a new request can be sent.
test('the team declines a request with a reason: the account stays and its owner is told why', async () => {
  const { user, as } = await account('provider', 'decline@example.test');
  await as(request(app).post('/api/users/deletion-request')).expect(201);
  const [open] = await list();

  // A reason is required, and staff need the approve permission.
  const noReason = await request(app).post(`/admin/deletion-requests/${open.id}/decline`).send({ reason: ' ' }).expect(400);
  assert.equal(noReason.body.code, 'DECLINE_REASON_REQUIRED');
  assert.equal((await AccountDeletionRequest.findById(open.id).lean()).status, 'pending');

  const declined = await request(app).post(`/admin/deletion-requests/${open.id}/decline`)
    .send({ reason: 'سدّد العمولة المستحقة أولاً' }).expect(200);
  assert.equal(declined.body.success, true, declined.text);

  // The account is untouched.
  const still = await User.findById(user._id).lean();
  assert.notEqual(still.deleted, true);
  assert.equal(still.status, 'active');

  // The dashboard lists it as declined, with the reason; it cannot be approved now.
  const [row] = await list();
  assert.equal(row.status, 'declined');
  assert.equal(row.declineReason, 'سدّد العمولة المستحقة أولاً');
  const approve = await request(app).post(`/admin/deletion-requests/${open.id}/approve`).expect(200);
  assert.equal(approve.body.success, false);
  assert.ok(await User.exists({ _id: user._id, deleted: { $ne: true } }));
  const again = await request(app).post(`/admin/deletion-requests/${open.id}/decline`).send({ reason: 'مرة ثانية' }).expect(200);
  assert.equal(again.body.code, 'REQUEST_CLOSED');

  // The owner gets a notification, and the app's page says why.
  const note = await Notification.findOne({ userId: user._id, type: 'account_deletion_declined' }).lean();
  assert.ok(note, 'a notification was sent');
  assert.match(note.body, /السبب: سدّد العمولة المستحقة أولاً/);
  const status = (await as(request(app).get('/api/users/deletion-request')).expect(200)).body;
  assert.equal(status.request, null);
  assert.equal(status.declined.reason, 'سدّد العمولة المستحقة أولاً');

  // A new request can be sent; while it waits, the old refusal is not shown.
  await as(request(app).post('/api/users/deletion-request')).expect(201);
  const waiting = (await as(request(app).get('/api/users/deletion-request')).expect(200)).body;
  assert.equal(waiting.request.status, 'pending');
  assert.equal(waiting.declined, null);
});

test('a withdrawn request cannot be declined', async () => {
  const { as } = await account('customer', 'withdrawn@example.test');
  await as(request(app).post('/api/users/deletion-request')).expect(201);
  await as(request(app).delete('/api/users/deletion-request')).expect(200);
  const [row] = await list();
  const res = await request(app).post(`/admin/deletion-requests/${row.id}/decline`).send({ reason: 'سبب ما' }).expect(200);
  assert.equal(res.body.code, 'REQUEST_CLOSED');
  assert.match(res.body.message, /ألغى صاحب الحساب/);
  assert.equal(await Notification.countDocuments(), 0);
});
