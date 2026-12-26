// Review finding 15 (2026-12-04): small dashboard faults, each checked
// through a real sign-in against the real routes on a real MongoDB
// (in-memory):
// - the customer search sent the customer's orders to an account without
//   orders.view;
// - the platform commission card needed settings.view, so an account allowed
//   to change it (commissions.settings) could not see it;
// - the staff log missed the new driver's name, the commission's old value,
//   and which driver an undo was for;
// - saving a frozen ('inactive') driver's profile counted as a status change;
// - support chat times were the server's clock (UTC), not Palestine time.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-small-fixes';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-small-fixes';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const PendingProvider = require('../src/models/PendingProvider');
const ChatMessage = require('../src/models/ChatMessage');
const ContactRequest = require('../src/models/ContactRequest');
const Report = require('../src/models/Report');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const Feedback = require('../src/models/Feedback');
const StaffActivity = require('../src/models/StaffActivity');
const Order = require('../src/models/Order');
const CommissionSetting = require('../src/models/CommissionSetting');
const CommissionAction = require('../src/models/CommissionAction');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';

let mongoServer;
let app;

before(async () => {
  // Test addresses: no DNS lookup (example.test has no mail server).
  setEmailDomainLookupForTests(async () => 'ok');
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_small_fixes'));
  await Promise.all([
    Admin.createIndexes(), User.createIndexes(), PendingProvider.createIndexes(), Report.createIndexes(),
    AccountDeletionRequest.createIndexes(), StaffActivity.createIndexes(),
  ]);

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
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/orders', ...gate, require('../src/routes/adminOrders'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/users', ...gate, require('../src/routes/adminUsers'));
  app.use('/admin/chat', ...gate, require('../src/routes/adminChat'));
  app.use('/admin/commissions', ...gate, require('../src/routes/adminCommissions'));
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
    Admin.collection.deleteMany({}), User.collection.deleteMany({}), PendingProvider.collection.deleteMany({}),
    ChatMessage.collection.deleteMany({}), ContactRequest.collection.deleteMany({}), Report.collection.deleteMany({}),
    AccountDeletionRequest.collection.deleteMany({}), Feedback.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}), Order.collection.deleteMany({}),
    CommissionSetting.collection.deleteMany({}), CommissionAction.collection.deleteMany({}),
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
  // The log line is written when the response finishes.
  for (let i = 0; i < 20; i += 1) {
    const entry = await StaffActivity.findOne({ action }).sort({ at: -1 }).lean();
    if (entry) return entry;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return null;
}

let accounts = 0;
function account(role, fields = {}) {
  accounts += 1;
  return User.create({
    fullName: `${role === 'provider' ? 'سائق' : 'زبون'} ${accounts}`, email: `a${accounts}@example.test`, password: 'x',
    role, status: 'active', publicId: String(66000 + accounts), ...fields,
  });
}

test('the customer search sends the orders only to an account that may see orders', async () => {
  await seedOwner();
  const customer = await account('customer');
  await Order.insertMany([1, 2].map((i) => ({ customerId: customer._id, type: 'product', description: `طلب ${i}`, phone: '0599000011' })));
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  const usersOnly = await staffWith(owner, ['users.view']);
  const hidden = (await usersOnly.get(`/admin/users/search?id=${customer.publicId}`).expect(200)).body.user;
  assert.deepEqual(hidden.orders, []);
  assert.equal(hidden.orderCount, 2, 'the card still counts them');

  const withOrders = await staffWith(owner, ['users.view', 'orders.view']);
  const shown = (await withOrders.get(`/admin/users/search?id=${customer.publicId}`).expect(200)).body.user;
  assert.equal(shown.orders.length, 2);
  assert.equal(shown.orderCount, 2);
});

test('an account that may change the commission sees its card; the log keeps the old value', async () => {
  await seedOwner();
  await CommissionSetting.create({ key: 'platform', type: 'percent', value: 10 });
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  const changer = await staffWith(owner, ['commissions.settings']);
  assert.match(changer.html, /<div id="page-commission-amount" class="page-section">\s*<div class="settings-card" data-perm-any="settings.view commissions.settings">/);
  const read = await changer.get('/admin/api/commission-settings').expect(200);
  assert.equal(read.body.type, 'percent');
  const saved = await changer.put('/admin/api/commission-settings', { type: 'fixed', value: 12 }).expect(200);
  assert.equal(saved.body.success, true);
  const logged = await lastLog('تغيير عمولة المنصة');
  assert.equal(logged.message, 'عمولة سويفورا: من 10% لـ 12.00 ₪');

  // A fixed amount only, with the VAT under it (the owner, 2026-12-18).
  const percent = await changer.put('/admin/api/commission-settings', { type: 'percent', value: 10 });
  assert.equal(percent.status, 400);
  assert.equal((await changer.put('/admin/api/commission-settings', { value: 2, vatPercent: 120 })).status, 400);
  const withVat = await changer.put('/admin/api/commission-settings', { value: 2, vatPercent: 17 }).expect(200);
  assert.deepEqual(withVat.body.config, { type: 'fixed', value: 2, vatPercent: 17 });
  assert.equal((await lastLog('تغيير عمولة المنصة')).message, 'عمولة سويفورا: من 12.00 ₪ لـ 2.00 ₪، الضريبة من 16% إلى 17%');
  // The subscription card no longer sends the VAT: it stays.
  await changer.put('/admin/api/commission-plan-settings', { subscriptionAmount: 99 }).expect(200);
  const plans = await changer.get('/admin/api/commission-plan-settings').expect(200);
  assert.equal(plans.body.subscriptionAmount, 99);
  assert.equal(plans.body.vatPercent, 17);

  const viewer = await staffWith(owner, ['settings.view']);
  const seen = (await viewer.get('/admin/api/commission-settings').expect(200)).body;
  assert.equal(seen.type, 'fixed');
  assert.equal(seen.vatPercent, 17);
  const other = await staffWith(owner, ['drivers.view']);
  await other.get('/admin/api/commission-settings').expect(403);
});

test('the staff log names a new driver and the driver of an undone payment', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const adder = await staffWith(owner, ['drivers.add']);
  const added = await adder.post('/admin/drivers', {
    driverName: 'سائق جديد', driverEmail: 'new.driver@example.test', driverPhone: '0599123456',
    driverPassword: 'Cedar!River2026#New', driverPasswordConfirm: 'Cedar!River2026#New', driverArea: 'Al-Bireh', driverGovernorate: 'رام الله والبيرة',
    driverServiceType: 'توصيل منتجات',
  });
  assert.equal(added.body.success, true, added.text);
  const addLog = await lastLog('إضافة سائق');
  assert.match(addLog.target.label, /سائق جديد/);

  const driver = await account('provider', { fullName: 'سائق المستحقات', publicId: '66900' });
  const customer = await account('customer');
  await Order.create({
    customerId: customer._id, providerId: driver._id, type: 'product', description: 'طلب', phone: '0599000011',
    status: 'completed', price: 50, platformCommission: 5, acceptedAt: new Date(Date.now() - 3600000), completedAt: new Date(),
  });
  const paid = await owner.put(`/admin/commissions/pay/${driver._id}`).expect(200);
  assert.equal(paid.body.success, true, paid.text);
  const undone = await owner.post(`/admin/commissions/undo/${paid.body.action.id}`).expect(200);
  assert.equal(undone.body.message, 'تم التراجع عن دفع 5.00 ₪ للسائق سائق المستحقات (66900)');

  const all = await owner.put('/admin/commissions/reset-all').expect(200);
  assert.match(all.body.message, /^انمسح اللي على 1 سائق \(5\.00 ₪\)/);
  const batch = await owner.post(`/admin/commissions/undo-batch/${all.body.batchId}`).expect(200);
  assert.match(batch.body.message, /^تم التراجع عن تصفير الكل لـ 1 سائق \(5\.00 ₪\)/);
});

test('saving a frozen driver\'s profile is not a status change', async () => {
  await seedOwner();
  const driver = await account('provider', {
    status: 'inactive', area: 'Al-Bireh', governorate: 'رام الله والبيرة', serviceTypes: ['product'],
    phoneNumbers: [{ number: '0599111222', primary: true }],
  });
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const editor = await staffWith(owner, ['drivers.edit']);
  // The form shows "مجمّد" as 'blocked'.
  const saved = await editor.put(`/admin/drivers/${driver._id}/profile`, {
    fullName: 'سائق معدّل', email: driver.email, phone: '0599111222', area: 'Al-Bireh',
    governorate: 'رام الله والبيرة', status: 'blocked', serviceTypes: ['product'],
  });
  assert.equal(saved.status, 200, saved.text);
  const now = await User.findById(driver._id).lean();
  assert.equal(now.fullName, 'سائق معدّل');
  assert.equal(now.status, 'inactive', 'left as it was');
});

test('support chat messages carry their time for the page to show in Palestine time', async () => {
  await seedOwner();
  const customer = await account('customer');
  const at = new Date('2026-12-04T10:05:00Z'); // 12:05 in Palestine (UTC+2)
  await ChatMessage.create({ userId: customer._id, sender: 'user', text: 'مرحبا', createdAt: at });
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const res = await owner.get(`/admin/chat/messages/user/${customer._id}`).expect(200);
  const [message] = res.body.messages;
  assert.equal(new Date(message.at).getTime(), at.getTime());
  // Western digits (owner, 2026-12-12).
  assert.match(message.time, /^12:05 /);
});
