// Sensitive actions need the owner's approval (owner, 2026-12-12): a staff
// member asks with a reason, the owner approves or rejects, and an approval
// allows that exact action once. Through a real sign-in, against the real
// routes, on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-staff-requests';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-staff-requests';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Order = require('../src/models/Order');
const StaffActivity = require('../src/models/StaffActivity');
const StaffRequest = require('../src/models/StaffRequest');
const CommissionAction = require('../src/models/CommissionAction');
const CommissionPayment = require('../src/models/CommissionPayment');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const REASON = 'السائق دفع نقداً للمكتب أمس والإيصال معي، والنظام ما سجّلها';

let mongoServer;
let app;

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_staff_requests'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes(), StaffRequest.createIndexes()]);

  // The dashboard as src/index.js mounts it.
  app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/drivers', ...gate, require('../src/routes/adminDrivers'));
  app.use('/admin/staff-requests', ...gate, require('../src/routes/adminStaffRequests'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/commissions', ...gate, require('../src/routes/adminCommissions'));
  app.use('/admin/payment-confirmation', ...gate, require('../src/routes/adminPaymentConfirmation'));
  app.use('/admin/insurance', ...gate, require('../src/routes/adminInsurance'));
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
  setEmailDomainLookupForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    Admin.collection.deleteMany({}), User.collection.deleteMany({}), Order.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}), StaffRequest.collection.deleteMany({}),
    CommissionAction.collection.deleteMany({}), CommissionPayment.collection.deleteMany({}),
  ]);
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
}

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    html: page.text,
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
  };
}

let staffCount = 0;
async function staffWith(owner, permissions) {
  staffCount += 1;
  const email = `staff${staffCount}@example.test`;
  const created = await owner.post('/admin/staff', { fullName: `موظف ${staffCount}`, email, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

async function lastLog(action) {
  for (let i = 0; i < 20; i += 1) {
    const entry = await StaffActivity.findOne({ action }).sort({ at: -1 }).lean();
    if (entry) return entry;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return null;
}

async function settled(id, status) {
  for (let i = 0; i < 20; i += 1) {
    const found = await StaffRequest.findById(id).lean();
    if (found.status === status) return found;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return StaffRequest.findById(id).lean();
}

let drivers = 0;
async function driverOwing(...commissions) {
  drivers += 1;
  const driver = await User.create({
    fullName: `سائق ${drivers}`, email: `d${drivers}@example.test`, password: 'x',
    role: 'provider', status: 'active', publicId: String(77000 + drivers),
    area: 'Al-Bireh', governorate: 'رام الله والبيرة', serviceTypes: ['product'],
    phoneNumbers: [{ number: `05990000${10 + drivers}`, primary: true }],
  });
  await addOrders(driver, commissions);
  return driver;
}

async function addOrders(driver, commissions) {
  const customer = await User.create({
    fullName: 'زبون', email: `c${Date.now()}${Math.random()}@example.test`, password: 'x', role: 'customer', status: 'active',
  });
  for (const commission of commissions) {
    await Order.create({
      customerId: customer._id, providerId: driver._id, type: 'product', description: 'طلب', phone: '0599000011',
      status: 'completed', price: 50, platformCommission: commission,
      acceptedAt: new Date(Date.now() - 3600000), completedAt: new Date(),
    });
  }
}

async function due(owner, driver) {
  const list = await owner.get('/admin/commissions').expect(200);
  return Number(list.body.driverRows.find((row) => String(row._id) === String(driver._id)).commission);
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('a staff member resets a commission only after the owner approved that exact reset, once', async () => {
  await seedOwner();
  const driver = await driverOwing(5, 3);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['commissions.view']);

  // Without an approval: refused, nothing changed.
  const refused = await staff.put(`/admin/commissions/reset/${driver._id}`).expect(403);
  assert.equal(refused.body.code, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(await due(owner, driver), 8);

  // A reason is required.
  const short = await staff.post('/admin/staff-requests', { kind: 'commissionReset', targetId: String(driver._id), reason: 'لازم' }).expect(400);
  assert.equal(short.body.code, 'REASON_REQUIRED');

  const asked = await staff.post('/admin/staff-requests', { kind: 'commissionReset', targetId: String(driver._id), reason: REASON }).expect(200);
  assert.equal(asked.body.success, true, asked.text);
  assert.equal(asked.body.existing, false);
  assert.match(asked.body.request.summary, /سائق \d+ \(ID 77\d+\).*8\.00 ₪/);
  // The same request again is the same request.
  const again = await staff.post('/admin/staff-requests', { kind: 'commissionReset', targetId: String(driver._id), reason: REASON }).expect(200);
  assert.equal(again.body.existing, true);
  assert.equal(await StaffRequest.countDocuments(), 1);

  // Only the owner sees and decides the requests.
  await staff.get('/admin/staff-requests').expect(403);
  await staff.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(403);
  const mine = await staff.get('/admin/staff-requests/mine').expect(200);
  assert.equal(mine.body.requests[0].status, 'pending');

  const list = await owner.get('/admin/staff-requests?status=pending').expect(200);
  assert.equal(list.body.requests.length, 1);
  const [shown] = list.body.requests;
  assert.equal(shown.admin.name, 'موظف 1');
  assert.equal(shown.reason, REASON);
  assert.equal(shown.kindLabel, 'تصفير عداد عمولة سائق');
  assert.equal((await owner.get('/admin/staff-requests/count').expect(200)).body.count, 1);

  const approved = await owner.post(`/admin/staff-requests/${shown.id}/approve`).expect(200);
  assert.equal(approved.body.request.status, 'approved');
  await owner.post(`/admin/staff-requests/${shown.id}/reject`).expect(409);

  // Approved: the reset goes through, once.
  const reset = await staff.put(`/admin/commissions/reset/${driver._id}`).expect(200);
  assert.equal(reset.body.success, true, reset.text);
  assert.equal(await due(owner, driver), 0);
  const used = await settled(shown.id, 'used');
  assert.equal(used.status, 'used');
  assert.ok(used.usedAt);

  await addOrders(driver, [2]);
  const second = await staff.put(`/admin/commissions/reset/${driver._id}`).expect(403);
  assert.equal(second.body.code, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(await due(owner, driver), 2);

  // All of it is in the staff log, in words.
  await lastLog('طلب موافقة المدير');
  // The one without a reason was refused (logged as refused), then the request and its repeat.
  const requests = await StaffActivity.find({ action: 'طلب موافقة المدير', success: true }).sort({ at: 1 }).lean();
  assert.equal(requests.length, 2);
  assert.match(requests[1].message, /^طلب مكرر \(ما زال بانتظار المدير\)/);
  const [requested] = requests;
  assert.match(requested.message, /طلب من المدير الموافقة على: تصفير عداد السائق .* السبب: السائق دفع نقداً/);
  assert.equal(requested.actorName, 'موظف 1');
  const decided = await lastLog('قبول طلب موظف');
  assert.equal(decided.actorIsOwner, true);
  assert.match(decided.message, /^المدير قبل طلب موظف 1: تصفير عداد السائق/);
  const done = await lastLog('تصفير عمولة سائق');
  assert.equal(done.actorName, 'موظف 1');
  const approval = done.details.find((detail) => detail.key === 'approval');
  assert.match(approval.value, /وافق صاحب المنصة على طلب الموظف: تصفير عداد السائق .* السبب: السائق دفع نقداً/);
});

test('a rejected request, an approval for another amount, and the owner who needs none', async () => {
  await seedOwner();
  const driver = await driverOwing(4);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['commissions.view']);

  const asked = await staff.post('/admin/staff-requests', { kind: 'commissionPay', targetId: String(driver._id), reason: REASON }).expect(200);
  const rejected = await owner.post(`/admin/staff-requests/${asked.body.request.id}/reject`, { note: 'لازم يدفع بالرمز من التطبيق' }).expect(200);
  assert.equal(rejected.body.request.status, 'rejected');
  assert.match((await lastLog('رفض طلب موظف')).message, /ملاحظة المدير: لازم يدفع بالرمز من التطبيق/);
  const mine = (await staff.get('/admin/staff-requests/mine').expect(200)).body.requests[0];
  assert.equal(mine.status, 'rejected');
  assert.equal(mine.decisionNote, 'لازم يدفع بالرمز من التطبيق');
  await staff.put(`/admin/commissions/pay/${driver._id}`).expect(403);
  assert.equal(await CommissionPayment.countDocuments(), 0);

  // Approved for 4 shekels; the driver now owes 6: a new request is needed.
  const second = await staff.post('/admin/staff-requests', { kind: 'commissionPay', targetId: String(driver._id), reason: REASON }).expect(200);
  await owner.post(`/admin/staff-requests/${second.body.request.id}/approve`).expect(200);
  await addOrders(driver, [2]);
  const changed = await staff.put(`/admin/commissions/pay/${driver._id}`).expect(403);
  assert.match(changed.body.message, /مختلف .* اطلب موافقة جديدة/);
  assert.equal((await StaffRequest.findById(second.body.request.id).lean()).status, 'approved');

  // The owner pays directly, no request.
  const paid = await owner.put(`/admin/commissions/pay/${driver._id}`).expect(200);
  assert.equal(paid.body.success, true, paid.text);
  assert.equal(await due(owner, driver), 0);
});

test('undoing a payment, and changing what a driver owes, wait for the owner too', async () => {
  await seedOwner();
  const driver = await driverOwing(5);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const paid = await owner.put(`/admin/commissions/pay/${driver._id}`).expect(200);
  const staff = await staffWith(owner, ['commissions.view', 'drivers.view', 'drivers.edit']);

  // Undo.
  await staff.post(`/admin/commissions/undo/${paid.body.action.id}`).expect(403);
  const undoAsked = await staff.post('/admin/staff-requests', { kind: 'commissionUndo', actionId: paid.body.action.id, targetId: String(driver._id), reason: REASON }).expect(200);
  assert.match(undoAsked.body.request.summary, /التراجع عن دفع 5\.00 ₪ للسائق/);
  await owner.post(`/admin/staff-requests/${undoAsked.body.request.id}/approve`).expect(200);
  const undone = await staff.post(`/admin/commissions/undo/${paid.body.action.id}`).expect(200);
  assert.equal(undone.body.success, true, undone.text);
  assert.equal(await due(owner, driver), 5);

  // The amount due, from the driver's form: the rest saves, the amount waits.
  const profile = {
    fullName: driver.fullName, email: driver.email, phone: driver.phoneNumbers[0].number, area: 'Al-Bireh',
    governorate: 'رام الله والبيرة', status: 'active', serviceTypes: ['product'], commissionDue: 2,
  };
  const refused = await staff.put(`/admin/drivers/${driver._id}/profile`, profile).expect(403);
  assert.equal(refused.body.code, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(await due(owner, driver), 5);
  const dueAsked = await staff.post('/admin/staff-requests', { kind: 'driverDueAdjust', targetId: String(driver._id), to: 2, reason: REASON }).expect(200);
  assert.match(dueAsked.body.request.summary, /من 5\.00 ₪ إلى 2\.00 ₪ \(خصم 3\.00 ₪\)/);
  await owner.post(`/admin/staff-requests/${dueAsked.body.request.id}/approve`).expect(200);
  // Another amount than the approved one: refused.
  await staff.put(`/admin/drivers/${driver._id}/profile`, { ...profile, commissionDue: 1 }).expect(403);
  const saved = await staff.put(`/admin/drivers/${driver._id}/profile`, profile).expect(200);
  assert.equal(saved.body.success, true, saved.text);
  assert.equal(await due(owner, driver), 2);
  assert.equal((await settled(dueAsked.body.request.id, 'used')).status, 'used');
});

test('only an account that sees the page may ask; the reset of everyone is the owner\'s', async () => {
  await seedOwner();
  const driver = await driverOwing(3);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const other = await staffWith(owner, ['drivers.view']);
  await other.post('/admin/staff-requests', { kind: 'commissionReset', targetId: String(driver._id), reason: REASON }).expect(403);
  // The owner does not ask.
  await owner.post('/admin/staff-requests', { kind: 'commissionReset', targetId: String(driver._id), reason: REASON }).expect(400);

  const viewer = await staffWith(owner, ['commissions.view']);
  await viewer.put('/admin/commissions/reset-all').expect(403);
  // Withdrawing a request before the decision.
  const asked = await viewer.post('/admin/staff-requests', { kind: 'commissionReset', targetId: String(driver._id), reason: REASON }).expect(200);
  const cancelled = await viewer.post(`/admin/staff-requests/${asked.body.request.id}/cancel`).expect(200);
  assert.equal(cancelled.body.request.status, 'cancelled');
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(409);
});

// 2026-12-18 audit (the owner's choice «ب»): every money action of a staff
// member waits for the owner, for that exact amount, once.
test('a payment code, an insurance compensation and a refund wait for the owner', async () => {
  await seedOwner();
  const driver = await driverOwing(5, 3);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['paymentCodes.generate', 'insurance.view', 'insurance.credit']);

  const refused = await staff.post(`/admin/payment-confirmation/${driver._id}/code`, { kind: 'full', amount: 8 }).expect(403);
  assert.equal(refused.body.code, 'OWNER_APPROVAL_REQUIRED');
  const comp = await staff.post(`/admin/insurance/accounts/${driver._id}/compensate`, { amount: 8, reason: 'تعويض عن طلب' }).expect(403);
  assert.equal(comp.body.code, 'OWNER_APPROVAL_REQUIRED');
  assert.equal((await User.findById(driver._id).lean()).insuranceDue || 0, 0, 'nothing changed');

  const asked = await staff.post('/admin/staff-requests', { kind: 'driverCode', targetId: String(driver._id), payKind: 'full', amount: 8, reason: REASON }).expect(200);
  assert.match(asked.body.request.summary, /توليد رمز تأكيد دفع للسائق .*بـ8\.00 ₪ \(سداد كامل\)/);
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  // Another amount than the approved one: refused.
  assert.equal((await staff.post(`/admin/payment-confirmation/${driver._id}/code`, { kind: 'partial', amount: 3, graceDays: 3 }).expect(403)).body.code, 'OWNER_APPROVAL_REQUIRED');
  const made = await staff.post(`/admin/payment-confirmation/${driver._id}/code`, { kind: 'full', amount: 8 }).expect(200);
  assert.match(made.body.code, /^\d+$/);
  await staff.post(`/admin/payment-confirmation/${driver._id}/code`, { kind: 'full', amount: 8 }).expect(403);

  // The owner needs none.
  await owner.post(`/admin/insurance/accounts/${driver._id}/compensate`, { amount: 2, reason: 'تعويض من المنصة' }).expect(200);
});

test('a free month change waits for the owner every time, as asked: one driver, and all at once', async () => {
  await seedOwner();
  const driver = await driverOwing();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);
  const DAY = 24 * 60 * 60 * 1000;
  const freeUntil = async () => (await User.findById(driver._id).lean()).freeUntil;

  const refused = await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'extend', days: 30 }).expect(403);
  assert.equal(refused.body.code, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(await freeUntil() ?? null, null);
  await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'extend', days: 0 }).expect(400);

  const asked = await staff.post('/admin/staff-requests', {
    kind: 'driverFreeMonth', targetId: String(driver._id), mode: 'extend', days: 30, reason: REASON,
  }).expect(200);
  assert.match(asked.body.request.summary, /^تمديد الشهر المجاني 30 يوم للسائق سائق \d+/);
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);

  // Another number than the one approved: refused, and told why.
  const other = await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'extend', days: 60 }).expect(403);
  assert.match(other.body.message, /موافقة المدير كانت على/);
  await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'extend', days: 30 }).expect(200);
  assert.ok(Math.abs(new Date(await freeUntil()).getTime() - (Date.now() + 30 * DAY)) < 60000);
  assert.equal((await settled(asked.body.request.id, 'used')).status, 'used');
  // Once.
  await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'extend', days: 30 }).expect(403);

  // Ending it is asked for too.
  await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'end' }).expect(403);
  const end = await staff.post('/admin/staff-requests', {
    kind: 'driverFreeMonth', targetId: String(driver._id), mode: 'end', reason: REASON,
  }).expect(200);
  assert.match(end.body.request.summary, /^إنهاء الشهر المجاني اليوم/);
  await owner.post(`/admin/staff-requests/${end.body.request.id}/approve`).expect(200);
  await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'end' }).expect(200);
  assert.ok(new Date(await freeUntil()).getTime() <= Date.now());

  // All drivers at once: asked, approved, done once.
  await staff.put('/admin/drivers/free-month', { mode: 'extend', days: 10 }).expect(403);
  const all = await staff.post('/admin/staff-requests', {
    kind: 'driversFreeMonthAll', targetId: '', mode: 'extend', days: 10, reason: REASON,
  }).expect(200);
  assert.match(all.body.request.summary, /لـكل السائقين/);
  await staff.post('/admin/staff-requests', { kind: 'driversFreeMonthAll', mode: 'shorten', days: 0, reason: REASON }).expect(400);
  await staff.put('/admin/drivers/free-month', { mode: 'shorten', days: 3 }).expect(403);
  await owner.post(`/admin/staff-requests/${all.body.request.id}/approve`).expect(200);
  const done = await staff.put('/admin/drivers/free-month', { mode: 'extend', days: 10 }).expect(200);
  assert.equal(done.body.count, 1);
  await staff.put('/admin/drivers/free-month', { mode: 'extend', days: 10 }).expect(403);

  // Ended for all of them: another yes, once.
  await staff.put('/admin/drivers/free-month', { mode: 'end' }).expect(403);
  const over = await staff.post('/admin/staff-requests', { kind: 'driversFreeMonthAll', targetId: '', mode: 'end', reason: REASON }).expect(200);
  assert.match(over.body.request.summary, /^إنهاء الشهر المجاني اليوم لـكل السائقين.*كل اللي بالشهر المجاني هلأ/);
  await owner.post(`/admin/staff-requests/${over.body.request.id}/approve`).expect(200);
  assert.equal((await staff.put('/admin/drivers/free-month', { mode: 'end' }).expect(200)).body.count, 1);
  assert.ok(new Date(await freeUntil()).getTime() <= Date.now());
  await staff.put('/admin/drivers/free-month', { mode: 'end' }).expect(403);
  await owner.put('/admin/drivers/free-month', { mode: 'extend', days: 10 }).expect(200);

  // Approved without a notice: only without one.
  const quiet = await staff.post('/admin/staff-requests', {
    kind: 'driverFreeMonth', targetId: String(driver._id), mode: 'extend', days: 4, tell: false, reason: REASON,
  }).expect(200);
  assert.match(quiet.body.request.summary, /، بدون إشعار\.$/);
  assert.equal(quiet.body.request.details.tell, false);
  await owner.post(`/admin/staff-requests/${quiet.body.request.id}/approve`).expect(200);
  const loud = await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'extend', days: 4 }).expect(403);
  assert.match(loud.body.message, /موافقة المدير كانت على.*بدون إشعار/);
  await staff.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'extend', days: 4, tell: false }).expect(200);

  // The owner needs none.
  await owner.put(`/admin/drivers/${driver._id}/free-month`, { mode: 'shorten', days: 3 }).expect(200);
});
