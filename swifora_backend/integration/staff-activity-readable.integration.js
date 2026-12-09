// The staff activity log as the owner reads it: what a staff account
// opened, what it tried without permission (told "أنت غير مخوّل"), as plain
// sentences; and the money an account without "رؤية أرباح المنصة" never
// receives. A real sign-in against the real routes, on a real MongoDB
// (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-activity';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-activity';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { PERMISSION_LABELS } = require('../src/services/adminPermissions');
const { unseenStaffActivityFilter } = require('../src/services/adminAttention');
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const DENIED = 'أنت غير مخوّل للقيام بهذا الإجراء.';
const PHONE_BROWSER = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36';

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_staff_activity_readable'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes()]);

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
  app.use('/admin/users', ...gate, require('../src/routes/adminUsers'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/activity', ...gate, require('../src/routes/adminActivity'));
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
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  forgetRecentForTesting();
  await Promise.all([
    Admin.collection.deleteMany({}),
    User.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
  ]);
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
}

async function seedDriver() {
  return User.create({
    fullName: 'سائق التجربة',
    email: 'driver1@example.test',
    password: await bcrypt.hash('x', 4),
    role: 'provider',
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: '81001',
    phoneNumbers: [{ number: '0599410001', primary: true }],
    serviceTypes: ['product'],
    isAvailable: true,
  });
}

/** A signed-in browser that calls the dashboard API like main.js does. */
async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').set('User-Agent', PHONE_BROWSER).type('form')
    .send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token)
      .set('User-Agent', PHONE_BROWSER);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
  };
}

/** Owner creates a staff account; the staff member replaces the password. */
async function createStaff(owner, email, permissions) {
  const created = await owner.post('/admin/staff', { fullName: 'موظف المتابعة', email, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary,
    newPassword: STAFF_PASSWORD,
    confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return { id: created.body.account.id, staff: await browser(email, STAFF_PASSWORD) };
}

/** The log is written when the answer has been sent: wait for [count] lines. */
async function logOf(actorId, predicate, count = 1) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const entries = await StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
    if (entries.filter(predicate).length >= count) return entries;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('what a staff account opened and tried is logged as sentences the owner reads', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff } = await createStaff(owner, 'staff@example.test', ['drivers.view']);

  // Opening a page it may open: one line, however often within a minute.
  assert.equal((await staff.post('/admin/activity/page', { page: 'drivers' })).status, 200);
  assert.equal((await staff.post('/admin/activity/page', { page: 'drivers' })).status, 200);
  // A page it may not open is not "opened".
  await staff.post('/admin/activity/page', { page: 'orders' }).expect(200);

  // Clicking what it lacks: the dashboard reports it, the server checks it.
  await staff.post('/admin/activity/attempt', { kind: 'action', name: 'deleteDriver', arg: 'x' }).expect(200);
  await staff.post('/admin/activity/attempt', { kind: 'page', name: 'orders' }).expect(200);
  // What it holds is no attempt, whatever the dashboard says.
  await staff.post('/admin/activity/attempt', { kind: 'action', name: 'selectDriverFromList' }).expect(200);
  // Made-up names are refused and not logged.
  assert.equal((await staff.post('/admin/activity/attempt', { kind: 'action', name: 'هاك' })).status, 400);
  assert.equal((await staff.post('/admin/activity/page', { page: 'secret' })).status, 400);

  // Asking the server directly for what it lacks: refused with the same
  // words, and logged.
  const users = await staff.get('/admin/users');
  assert.equal(users.status, 403);
  assert.equal(users.body.message, DENIED);

  const entries = await logOf(id, (entry) => entry.denied === true, 3);
  const lines = entries.filter((entry) => !/تسجيل دخول|كلمة المرور/.test(entry.action));
  assert.deepEqual(lines.map((entry) => [entry.action, entry.denied, entry.view, entry.permission]), [
    ['فتح صفحة كل السائقين', false, true, ''],
    ['حذف سائق', true, false, 'drivers.delete'],
    ['فتح صفحة طلبات التوصيل', true, false, 'orders.view'],
    ['عرض المستخدمين', true, false, 'users.view'],
  ]);

  // The owner reads them as sentences, with the device in words.
  const log = await owner.get(`/admin/staff/activity?actor=${id}&all=1`);
  assert.equal(log.status, 200);
  const byAction = new Map(log.body.entries.map((entry) => [entry.action, entry]));
  assert.equal(byAction.get('فتح صفحة كل السائقين').sentence, 'فتح صفحة كل السائقين');
  assert.equal(byAction.get('فتح صفحة كل السائقين').view, true);
  const refused = byAction.get('حذف سائق');
  assert.equal(refused.sentence, 'حاول: حذف سائق — غير مخوّل');
  assert.equal(refused.needs, PERMISSION_LABELS.get('drivers.delete'));
  assert.equal(refused.device, 'متصفح سامسونج على هاتف أندرويد');
  assert.equal(byAction.get('فتح صفحة طلبات التوصيل').sentence, 'حاول: فتح صفحة طلبات التوصيل — غير مخوّل');
  assert.equal(byAction.get('عرض المستخدمين').sentence, 'حاول: عرض المستخدمين — غير مخوّل');
  assert.ok(log.body.entries.every((entry) => !('statusCode' in entry)), 'no HTTP codes');

  // "بدون فتح الصفحات" leaves out what was only looked at.
  const actions = await owner.get(`/admin/staff/activity?actor=${id}&result=actions`);
  assert.ok(actions.body.entries.length > 0);
  assert.ok(actions.body.entries.every((entry) => entry.view === false));

  // Looking is in the log but is not news for the owner's alert.
  const viewed = await StaffActivity.countDocuments({ actorId: id, view: true });
  assert.equal(viewed, 1);
  const unseen = await StaffActivity.countDocuments({ ...unseenStaffActivityFilter(null), actorId: id });
  assert.equal(unseen, await StaffActivity.countDocuments({ actorId: id, view: { $ne: true } }));

  // The owner's own visits are not logged.
  const ownerId = String((await Admin.findOne({ email: OWNER_EMAIL }).lean())._id);
  await owner.post('/admin/activity/page', { page: 'orders' }).expect(200);
  await owner.post('/admin/activity/attempt', { kind: 'action', name: 'deleteDriver' }).expect(200);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  const ownerLines = await StaffActivity.find({ actorId: ownerId, action: { $in: ['فتح صفحة طلبات التوصيل', 'حذف سائق'] } }).lean();
  assert.deepEqual(ownerLines, []);
});

test('without "رؤية أرباح المنصة" the driver card comes without any amount', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedDriver();
  const { id, staff } = await createStaff(owner, 'staff@example.test', ['drivers.view']);

  const hidden = await staff.get(`/admin/drivers/search?id=${driver.publicId}`);
  assert.equal(hidden.status, 200, hidden.text);
  assert.equal(hidden.body.moneyHidden, true);
  for (const field of ['commission', 'paidCommission', 'netProfit', 'last30Profit', 'totalCommission']) {
    assert.equal(field in hidden.body, false, field);
  }
  for (const field of ['commissionDue', 'commissionAdjustment', 'lastCommissionAction', 'commissionBilling']) {
    assert.equal(field in hidden.body.driver, false, field);
  }
  assert.deepEqual(hidden.body.driver.financial, { paymentStatus: '', payments: [], transactions: [] });
  assert.equal(hidden.body.driver.name, 'سائق التجربة');

  // Given the permission, the next request has the amounts.
  const saved = await owner.put(`/admin/staff/${id}`, { permissions: ['drivers.view', 'dashboard.money'] });
  assert.equal(saved.body.success, true, saved.text);
  const shown = await staff.get(`/admin/drivers/search?id=${driver.publicId}`);
  assert.equal(shown.body.moneyHidden, undefined);
  assert.equal(shown.body.commission, 0);
  assert.equal(shown.body.driver.commissionDue, 0);

  const ownView = await owner.get(`/admin/drivers/search?id=${driver.publicId}`);
  assert.equal(ownView.body.commission, 0);
});
