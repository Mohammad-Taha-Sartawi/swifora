// The owner's decisions of 2026-12-23 on accounts, orders and the insurance:
// staff change an account's email only with his approval; a changed password
// stops the notifications of the other phones; an account keeps a number; a
// driver's «رفض» hides a widened order from him alone; a customer with an
// insurance debt is not deleted. Real routes on a real MongoDB (in-memory
// replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-audit-accounts';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-audit-accounts';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-audit-accounts';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const RejectedOrder = require('../src/models/RejectedOrder');
const PushToken = require('../src/models/PushToken');
const Notification = require('../src/models/Notification');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StaffRequest = require('../src/models/StaffRequest');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const InsuranceCase = require('../src/models/InsuranceCase');
const AppFeature = require('../src/models/AppFeature');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const AccountActivity = require('../src/models/AccountActivity');
const DeletedAccount = require('../src/models/DeletedAccount');
const Report = require('../src/models/Report');
const DeliveryReturn = require('../src/models/DeliveryReturn');
const insurance = require('../src/services/insurance');
const { deleteAccount, AccountDeletionBlockedError } = require('../src/services/accountDeletion');
const { answerReturn } = require('../src/services/deliveryReturns');
const { alertStoreOrdersWithoutDriver } = require('../src/services/storeHandover');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');

const MODELS = [
  Admin, User, Order, Offer, RejectedOrder, PushToken, Notification, Store, StoreSection, StoreOrder, StoreBillingEntry,
  StaffRequest, InsuranceEntry, InsuranceCase, AppFeature, AccountDeletionRequest, AccountActivity, DeletedAccount,
  Report, DeliveryReturn,
];
const PASSWORD = 'Cedar!River2026#Strong';
const NEW_PASSWORD = 'Willow!Stone2026#Strong';
const GOVERNORATE = 'رام الله والبيرة';
const HOUR = 60 * 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms);
const phoneId = (digit) => `p:android,i:${String(digit).repeat(8)}-0000-4000-8000-000000000000`;

let replSet;
let app;
let staff;
let ip = 0;
const from = () => { ip += 1; return `198.51.99.${ip % 250}`; };

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_audit_accounts'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {}, fetchSockets: async () => [] }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/orders', require('../src/routes/orders'));
  // Stand-in for the dashboard's session: the owner, or a staff member with
  // x-staff; then the real permission check.
  app.use('/admin', (req, res, next) => {
    const asStaff = req.get('x-staff') === '1';
    req.adminUser = asStaff
      ? { id: String(staff._id), isOwner: false, fullName: staff.fullName, email: staff.email, permissions: staff.permissions }
      : { id: String(new mongoose.Types.ObjectId()), isOwner: true, permissions: [] };
    req.session = { admin: { id: req.adminUser.id, role: 'admin' } };
    next();
  }, require('../src/middleware/requireAdminPermission'));
  app.use('/admin/users', require('../src/routes/adminUsers'));
  app.use('/admin/drivers', require('../src/routes/adminDrivers'));
  app.use('/admin/stores', require('../src/routes/adminStores'));
  app.use('/admin/orders', require('../src/routes/adminOrders'));
  app.use('/admin/staff-requests', require('../src/routes/adminStaffRequests'));
  app.use('/admin/deletion-requests', require('../src/routes/adminDeletionRequests'));
});

after(async () => {
  setEmailDomainLookupForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
  insurance.resetInsuranceCacheForTesting();
  staff = await Admin.create({ fullName: 'موظفة', email: 'staff@audit.example.test', password: 'x', permissions: ['users.edit', 'drivers.edit', 'stores.edit'] });
});

let n = 0;
async function account(role, extra = {}, { device = phoneId(1) } = {}) {
  n += 1;
  const user = await User.create({
    fullName: `حساب ${n}`, email: `${role}${n}@audit.example.test`, password: await bcrypt.hash(PASSWORD, 4), role,
    status: 'active', area: 'Al-Bireh', governorate: GOVERNORATE, publicId: String(50000 + n), idNumber: String(800000000 + n), verified: true,
    phoneNumbers: [{ number: `05992${String(10000 + n)}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}), ...extra,
  });
  const signIn = async (deviceHeader, password = PASSWORD, email = user.email) => {
    const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from()).set('X-Device-Id', deviceHeader)
      .send({ email, password, role });
    assert.equal(login.status, 200, login.text);
    return (method, url, body) => {
      const req = request(app)[method](url).set('Authorization', `Bearer ${login.body.token}`)
        .set('X-Forwarded-For', from()).set('X-Device-Id', deviceHeader);
      return body === undefined ? req : req.send(body);
    };
  };
  return { id: user._id, user, signIn, call: await signIn(device) };
}

async function storeAccount() {
  const owner = await account('store');
  const section = await StoreSection.create({ name: `قسم ${n}` });
  const store = await Store.create({
    userId: owner.id, name: `متجر ${n}`, sectionId: section._id, phone: '0599123456', governorate: GOVERNORATE,
    area: 'Al-Bireh', location: { lat: 31.9038, lng: 35.2034 }, open: true,
    billing: { enabled: true, plan: 'commission', commissionType: 'fixed', commissionValue: 1 },
  });
  return { ...owner, store };
}

const dashboard = (method, url, body = {}, asStaff = false) => {
  const req = request(app)[method](url).set('Accept', 'application/json');
  return (asStaff ? req.set('x-staff', '1') : req).send(body);
};
const profileOf = (user, extra = {}) => ({
  fullName: user.fullName, email: user.email, phone: user.phoneNumbers[0].number, idNumber: user.idNumber,
  publicId: user.publicId, governorate: user.governorate, area: user.area, status: 'active', ...extra,
});

for (const [role, base, kind] of [['customer', '/admin/users', 'customerEmail'], ['provider', '/admin/drivers', 'driverEmail'], ['store', '/admin/stores', 'storeEmail']]) {
  test(`staff change a ${role}'s email only with the owner's approval of that email, once`, async () => {
    const who = role === 'store' ? await storeAccount() : await account(role);
    const targetId = String(role === 'store' ? who.store._id : who.id);
    await PushToken.create({ userId: who.id, token: `t-${n}` });
    const url = `${base}/${targetId}/profile`;
    const body = (extra) => (role === 'store'
      ? { name: who.store.name, description: '', ownerName: who.user.fullName, phone: '0599123456', email: who.user.email, sectionId: String(who.store.sectionId), publicId: who.user.publicId, ...extra }
      : profileOf(who.user, extra));

    // Anything else is saved as before.
    const other = await dashboard('put', url, body(role === 'store' ? { ownerName: 'اسم جديد' } : { fullName: 'اسم جديد' }), true);
    assert.equal(other.body.success, true, other.text);

    const to = `new${n}@audit.example.test`;
    const refused = await dashboard('put', url, body({ email: to }), true);
    assert.equal(refused.status, 403, refused.text);
    assert.equal(refused.body.code, 'OWNER_APPROVAL_REQUIRED');
    assert.equal(refused.body.kind, kind);
    assert.equal((await User.findById(who.id).lean()).email, who.user.email);

    const asked = await dashboard('post', '/admin/staff-requests', { kind, targetId, to, reason: 'الزبون غيّر إيميله واتصل من رقمه المسجّل وطلب نعدّله' }, true);
    assert.equal(asked.body.success, true, asked.text);
    assert.match(asked.body.request.summary, new RegExp(to));
    const approved = await dashboard('post', `/admin/staff-requests/${asked.body.request.id}/approve`);
    assert.equal(approved.status, 200, approved.text);
    // The approval is for this email only.
    assert.equal((await dashboard('put', url, body({ email: `other${n}@audit.example.test` }), true)).status, 403);

    const saved = await dashboard('put', url, body({ email: to }), true);
    assert.equal(saved.body.success, true, saved.text);
    const user = await User.findById(who.id).lean();
    assert.equal(user.email, to);
    assert.equal(user.verified, false, 'as when the account changes it itself');
    assert.equal(user.sessionVersion, 1);
    assert.equal(await PushToken.countDocuments({ userId: who.id }), 0);
    const notice = await Notification.findOne({ userId: who.id, title: 'تغيّر إيميل حسابك' }).lean();
    assert.match(notice.body, new RegExp(to));

    // The owner needs nobody.
    const byOwner = await dashboard('put', url, body({ email: `owner${n}@audit.example.test` }));
    assert.equal(byOwner.body.success, true, byOwner.text);
    assert.equal((await User.findById(who.id).lean()).email, `owner${n}@audit.example.test`);
  });
}

test('a changed password stops the notifications of the other phones only', async () => {
  const customer = await account('customer');
  const otherPhone = await customer.signIn(phoneId(2));
  await customer.call('post', '/api/users/push-token', { token: 'mine', platform: 'android' }).expect(200);
  await otherPhone('post', '/api/users/push-token', { token: 'lost', platform: 'android' }).expect(200);
  await customer.call('put', '/api/users/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }).expect(200);
  assert.deepEqual((await PushToken.find({ userId: customer.id }).lean()).map((row) => row.token), ['mine']);

  // Set by the team: no phone is known, every one signs in again.
  const res = await dashboard('put', `/admin/users/${customer.id}/password`, { password: PASSWORD, confirmPassword: PASSWORD });
  assert.equal(res.body.success, true, res.text);
  assert.equal(await PushToken.countDocuments({ userId: customer.id }), 0);
});

test("a phone's notification sounds are the ones its app says it has", async () => {
  const customer = await account('customer');
  const register = (body) => customer.call('post', '/api/users/push-token', { token: 'phone', ...body }).expect(200);
  const soundSet = async () => (await PushToken.findOne({ token: 'phone' }).lean()).soundSet;
  await register({ platform: 'ios', appBuild: 15 });
  assert.equal(await soundSet(), 1);
  await register({ platform: 'ios', appBuild: 16, soundSet: 2 });
  assert.equal(await soundSet(), 2);
  await register({ platform: 'ios', appBuild: 15 });
  assert.equal(await soundSet(), 1);
});

test('an account never loses its last or its primary number, and adding numbers is limited', async () => {
  const customer = await account('customer');
  const [{ number }] = customer.user.phoneNumbers;
  const unknown = await customer.call('put', '/api/users/phones/primary', { number: '0599000099' });
  assert.equal(unknown.status, 404);
  assert.equal((await User.findById(customer.id).lean()).phoneNumbers[0].primary, true);
  // Even with none marked primary, the last one stays.
  await User.updateOne({ _id: customer.id }, { $set: { 'phoneNumbers.0.primary': false } });
  const last = await customer.call('delete', '/api/users/phones', { number });
  assert.equal(last.status, 400);
  assert.equal(last.body.code, 'LAST_PHONE');
  assert.equal((await User.findById(customer.id).lean()).phoneNumbers.length, 1);

  let limited = 0;
  for (let i = 0; i < 12; i += 1) {
    const res = await customer.call('post', '/api/users/phones', { number: '123' });
    if (res.status === 429) limited += 1;
  }
  assert.equal(limited, 2);
});

const VILLAGE = 'Al-Bireh';
const openOrder = (customer, extra = {}) => Order.create({
  customerId: customer.id, type: 'product', description: 'خبز', phone: '0590000011', location: 'الشارع',
  area: VILLAGE, governorate: GOVERNORATE, status: 'pending', sentToDriversAt: new Date(), ...extra,
});

test('«رفض» on an order sent wider: hidden from him only, open for the rest of the governorate', async () => {
  const customer = await account('customer');
  const near = await account('provider');
  const far = await account('provider', { area: 'Beitunia' });
  const farther = await account('provider', { area: 'Birzeit' });
  const order = await openOrder(customer, { sentWider: true });
  const sees = async (driver) => (await driver.call('get', '/api/provider/pending-orders').expect(200)).body
    .some((row) => row._id === String(order._id));
  assert.equal(await sees(far), true);

  const byFar = await far.call('post', `/api/provider/orders/${order._id}/reject`);
  assert.equal(byFar.status, 200, byFar.text);
  assert.equal(await sees(far), false);
  await near.call('post', `/api/provider/orders/${order._id}/reject`).expect(200);
  assert.equal((await Order.findById(order._id).lean()).offerSuspendedUntil, null, 'a third driver can still take it');
  assert.equal(await sees(farther), true);
  // Nobody is left: now it stops, and the customer is told.
  await farther.call('post', `/api/provider/orders/${order._id}/reject`).expect(200);
  assert.ok((await Order.findById(order._id).lean()).offerSuspendedUntil);

  // One village's order stays out of the others' reach.
  const narrow = await openOrder(customer);
  await far.call('post', `/api/provider/orders/${narrow._id}/reject`).expect(403);
});

test('a people order turned down goes on for the cars it is for, and only for them', async () => {
  const customer = await account('customer');
  const first = await account('provider', { vehicleType: 'public_car' });
  await account('provider', { vehicleType: 'ebike' });
  const order = await openOrder(customer, { type: 'people', vehicleKind: 'public' });
  await first.call('post', `/api/provider/orders/${order._id}/reject`).expect(200);
  assert.ok((await Order.findById(order._id).lean()).offerSuspendedUntil, 'the bike could not take it');
});

test('a store order its own village turned down opens again when it is sent wider', async () => {
  const customer = await account('customer');
  const near = await account('provider');
  const far = await account('provider', { area: 'Beitunia' });
  const owner = await storeAccount();
  const order = await openOrder(customer);
  const row = await StoreOrder.create({
    storeId: owner.store._id, storeUserId: owner.id, customerId: customer.id, description: 'كنافة', location: 'الشارع', phone: '0590000011',
    goodsPrice: 20, status: 'ready', agreedAt: ago(HOUR), readyAt: ago(20 * 60000), orderId: order._id,
  });
  await Order.updateOne({ _id: order._id }, { $set: { storeOrderId: row._id } });
  await near.call('post', `/api/provider/orders/${order._id}/reject`).expect(200);
  assert.ok((await Order.findById(order._id).lean()).offerSuspendedUntil);
  await alertStoreOrdersWithoutDriver({});
  const wider = await Order.findById(order._id).lean();
  assert.equal(wider.sentWider, true);
  assert.equal(wider.offerSuspendedUntil, null);
  assert.equal((await far.call('get', '/api/provider/pending-orders')).body.length, 1);

  // "End suspension" by the team: the store is told and owes nothing for it.
  await StoreBillingEntry.create({ storeId: owner.store._id, kind: 'commission', amount: 1, storeOrderId: row._id });
  await Order.updateOne({ _id: order._id }, { $set: { offerSuspendedUntil: new Date(Date.now() + HOUR) } });
  const ended = await dashboard('post', `/admin/orders/${order._id}/end-suspension`);
  assert.equal(ended.body.success, true, ended.text);
  assert.ok((await StoreOrder.findById(row._id).lean()).deliveryClosedAt);
  assert.ok((await StoreBillingEntry.findOne({ storeOrderId: row._id }).lean()).voidedAt);
  assert.ok(await Notification.exists({ userId: owner.id, orderId: order._id }));
});

test('the drivers\' open orders do not say who else has them, nor the customer\'s debt', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await openOrder(customer, { crossGovernorate: true, targetProviderIds: [driver.id], crossGovernorateDispatchedAt: new Date(), debtCharge: 3 });
  const [row] = (await driver.call('get', '/api/provider/pending-orders').expect(200)).body;
  assert.equal(row.description, 'خبز');
  assert.equal('targetProviderIds' in row, false);
  assert.equal('debtCharge' in row, false);
  const one = (await driver.call('get', `/api/orders/${row._id}`).expect(200)).body;
  assert.equal('targetProviderIds' in one || 'debtCharge' in one, false);
});

const debtOf = (customer, amount) => InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'debt', amount: -amount, state: 'settled' });

test('a customer with an insurance debt is not deleted before it is paid or forgiven', async () => {
  const customer = await account('customer');
  await debtOf(customer, 7.5);
  const asked = await customer.call('post', '/api/users/deletion-request', { reason: 'other', reasonText: 'ما بدي' });
  assert.equal(asked.status, 409, asked.text);
  assert.equal(asked.body.code, 'INSURANCE_DEBT');
  assert.equal(asked.body.amount, 7.5);
  assert.equal(await AccountDeletionRequest.countDocuments(), 0);

  // Asked before the debt: the team cannot approve it either.
  const waiting = await AccountDeletionRequest.create({ userId: customer.id, role: 'customer', fullName: 'x' });
  const approved = await dashboard('post', `/admin/deletion-requests/${waiting._id}/approve`);
  assert.notEqual(approved.body.success, true, approved.text);
  assert.match(approved.text, /دين تأمين/);
  await assert.rejects(deleteAccount(await User.findById(customer.id)), AccountDeletionBlockedError);

  // Forgiven: it goes through.
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'debt_waived', amount: 7.5, state: 'settled' });
  await deleteAccount(await User.findById(customer.id));
  assert.equal(await User.exists({ _id: customer.id }), null);
});

test('a completed order closes its open insurance case, and no debt is put on it', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer, { status: 'completed', providerId: driver.id, price: 20, completedAt: new Date() });
  const open = await InsuranceCase.create({ orderId: order._id, customerId: customer.id, providerId: driver.id, reason: 'customer_refused', status: 'open' });
  await assert.rejects(
    insurance.decideCase({ caseId: open._id, decision: 'debt', providerAmount: 10, reason: 'رفض' }),
    (error) => error.code === 'ORDER_COMPLETED',
  );
  await insurance.settleCompletedOrder(order.toObject());
  assert.equal((await InsuranceCase.findById(open._id).lean()).status, 'waived');
  assert.equal(await InsuranceEntry.countDocuments({ kind: 'debt' }), 0);
});

test('a returned order closed on the customer\'s word leaves no shekel waiting', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer);
  const question = await DeliveryReturn.create({
    orderId: order._id, customerId: customer.id, providerId: driver.id, reason: 'customer_unreachable', stage: 'before_start', price: 20,
    providerEarning: 19, platformCommission: 1, estimatedTime: 10, acceptedAt: ago(HOUR),
  });
  const open = await InsuranceCase.create({ orderId: order._id, customerId: customer.id, providerId: driver.id, reason: 'customer_unreachable', status: 'open' });
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'fee', amount: 1, state: 'pending', source: 'delivery', orderId: order._id });
  const answered = await answerReturn({ orderId: String(order._id), customerId: String(customer.id), received: true });
  assert.equal(answered.completed, true, String(question._id));
  assert.equal((await Order.findById(order._id).lean()).status, 'completed');
  assert.equal((await InsuranceEntry.findOne({ orderId: order._id }).lean()).state, 'voided');
  assert.equal((await InsuranceCase.findById(open._id).lean()).status, 'waived');
});

test('a store that orders a driver sees its own insurance credit', async () => {
  const owner = await storeAccount();
  await InsuranceEntry.create({ accountId: owner.id, role: 'customer', kind: 'fee', amount: 2, state: 'settled', source: 'delivery', orderId: new mongoose.Types.ObjectId() });
  const view = await insurance.accountInsurance(owner.id, 'store');
  assert.equal(view.summary.credit, 2, JSON.stringify(view));
});

test('the owner approves a late store\'s payment with its days and its note, and only that', async () => {
  const owner = await storeAccount();
  staff.permissions = ['storeBilling.view', 'storeBilling.pay'];
  await staff.save();
  const targetId = String(owner.store._id);
  await StoreBillingEntry.create({ storeId: owner.store._id, kind: 'adjustment', amount: 50, note: 'مستحقات', at: ago(48 * HOUR) });
  await Store.updateOne({ _id: owner.store._id }, { $set: { 'billing.graceEndsAt': new Date(Date.now() + HOUR), 'billing.cycleEndsAt': ago(HOUR) } });
  const ask = (extra) => dashboard('post', '/admin/staff-requests', {
    kind: 'storePay', targetId, payKind: 'partial', amount: 20, reason: 'دفع نقداً بالمكتب والإيصال معي هلأ', ...extra,
  }, true);
  const noDays = await ask({});
  assert.equal(noDays.status, 400, noDays.text);
  const asked = await ask({ graceDays: 3, note: 'دفع بالمكتب' });
  assert.equal(asked.body.success, true, asked.text);
  assert.match(asked.body.request.summary, /3 يوم/);
  assert.match(asked.body.request.summary, /دفع بالمكتب/);
  await dashboard('post', `/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);

  const pay = (extra) => dashboard('post', `/admin/stores/${targetId}/billing/payments`, { kind: 'partial', amount: 20, note: 'دفع بالمكتب', ...extra }, true);
  const more = await pay({ graceDays: 7 });
  assert.equal(more.status, 403, more.text);
  assert.equal(more.body.code, 'OWNER_APPROVAL_REQUIRED');
  const done = await pay({ graceDays: 3 });
  assert.equal(done.body.success, true, done.text);
});
