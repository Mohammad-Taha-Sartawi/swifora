// The staff activity log by record (owner request 2026-12-04): what several
// staff accounts did on one driver is found in one place ("حسب الحساب" and
// "سجل الحركات" on the card), each line says exactly what was done, a
// payment keeps its amount, a refused attempt is marked; signing in and
// opening pages stay out of the way unless asked for. Real routes, a real
// MongoDB (in-memory replica set: paying runs in a transaction).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-by-account';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-by-account';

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
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_staff_activity_by_account'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), Order.createIndexes(), StaffActivity.createIndexes()]);

  app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.set('io', { to: () => ({ emit: () => {} }), in: () => ({ disconnectSockets: () => {} }), sockets: { adapter: { rooms: new Map() } } });
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/drivers', ...gate, require('../src/routes/adminDrivers'));
  app.use('/admin/commissions', ...gate, require('../src/routes/adminCommissions'));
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
    Order.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
  ]);
});

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').set('User-Agent', BROWSER).type('form')
    .send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token).set('User-Agent', BROWSER);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return { get: (url) => call('get', url), post: (url, body = {}) => call('post', url, body), put: (url, body = {}) => call('put', url, body) };
}

async function createStaff(owner, fullName, email, permissions) {
  const created = await owner.post('/admin/staff', { fullName, email, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

/** The log is written once the answer is sent: wait for [count] lines. */
async function waitForLog(filter, count) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await StaffActivity.countDocuments(filter) >= count) return;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  assert.fail(`the log did not reach ${count} lines`);
}

test('what several staff did on one driver is found in one place, in exact words', async () => {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  const customer = await User.create({
    fullName: 'سارة محمود', role: 'customer', email: 'sara@example.test', password: 'x', publicId: '52017', status: 'active',
    phoneNumbers: [{ number: '0568220117', primary: true }],
  });
  const driver = await User.create({
    fullName: 'أحمد علي', role: 'provider', email: 'ahmad@example.test', publicId: '62014', status: 'active',
    password: await bcrypt.hash('x', 4), governorate: 'رام الله والبيرة', area: 'Al-Bireh', serviceTypes: ['product'],
    isAvailable: true, phoneNumbers: [{ number: '0599123456', primary: true }],
  });
  for (const commission of [20, 18]) {
    await Order.create({
      customerId: customer._id, providerId: driver._id, type: 'product', description: 'طلب', phone: '0599',
      area: 'Al-Bireh', status: 'completed', price: 100, platformCommission: commission, providerEarning: 100 - commission,
      acceptedAt: new Date(),
    });
  }
  const rana = await createStaff(owner, 'رنا خليل', 'rana@example.test', ['drivers.view', 'drivers.status', 'commissions.view']);
  const sami = await createStaff(owner, 'سامي عودة', 'sami@example.test', ['drivers.view']);
  const d = String(driver._id);

  await rana.post('/admin/activity/page', { page: 'drivers' }).expect(200);
  assert.equal((await rana.put(`/admin/drivers/${d}/status`, { status: 'blocked', reason: 'شكوى من زبون' })).body.success, true);
  forgetRecentForTesting();
  assert.equal((await rana.put(`/admin/drivers/${d}/status`, { status: 'active' })).body.success, true);
  // Recording a payment without a code needs the owner's approval
  // (integration/staff-requests.integration.js): already given here.
  const ranaAccount = await Admin.findOne({ email: 'rana@example.test' }).lean();
  await StaffRequest.create({
    adminId: ranaAccount._id, adminName: 'رنا خليل', kind: 'commissionPay',
    target: { kind: 'driver', id: driver._id, label: 'أحمد علي' }, details: { amount: 38 },
    summary: 'تسجيل دفع 38 شيكل', reason: 'السائق دفع نقداً في المكتب', status: 'approved',
    decidedByName: 'المالك', decidedAt: new Date(), approvedUntil: new Date(Date.now() + 60 * 60 * 1000),
  });
  const paid = await rana.put(`/admin/commissions/pay/${d}`, {});
  assert.equal(paid.body.success, true, paid.text);
  assert.equal(paid.body.amount, 38);
  assert.equal((await sami.put(`/admin/drivers/${d}/status`, { status: 'blocked' })).status, 403);
  await sami.post('/admin/activity/attempt', { kind: 'page', name: 'orders' }).expect(200);
  // "حذف" on the driver's card, which the dashboard refused and reported.
  await sami.post('/admin/activity/attempt', { kind: 'action', name: 'deleteDriver', arg: d }).expect(200);
  await waitForLog({ denied: true }, 3);
  await waitForLog({ 'target.id': d }, 5);

  // "كل الحركات": what was done, in words; no sign-ins or opened pages.
  const lines = (await owner.get('/admin/staff/activity')).body.entries;
  assert.deepEqual(lines.map((entry) => [entry.headline, entry.tone]), [
    ['حاول: حذف السائق أحمد علي (62014)', 'denied'],
    ['حاول: فتح صفحة طلبات التوصيل', 'denied'],
    ['حاول: تجميد حساب السائق أحمد علي (62014)', 'denied'],
    ['تسجيل دفع اللي على السائق أحمد علي (62014)', 'ok'],
    ['تفعيل حساب السائق أحمد علي (62014)', 'ok'],
    ['تجميد حساب السائق أحمد علي (62014)', 'ok'],
    // The owner's own work (adding the two staff accounts) is not in his
    // staff log (the owner, 2026-12-21: staff only).
  ]);
  const byHeadline = new Map(lines.map((entry) => [entry.headline, entry]));
  assert.equal(byHeadline.get('تجميد حساب السائق أحمد علي (62014)').note, 'السبب: شكوى من زبون');
  assert.equal(byHeadline.get('تفعيل حساب السائق أحمد علي (62014)').note, 'كان مجمّداً بسبب: شكوى من زبون');
  assert.equal(byHeadline.get('تسجيل دفع اللي على السائق أحمد علي (62014)').note, 'المبلغ: 38.00 ₪');
  assert.match(byHeadline.get('حاول: تجميد حساب السائق أحمد علي (62014)').note, /^ليس لديه صلاحية: /);

  // Asked for, the sign-ins and opened pages are there too.
  const everything = (await owner.get('/admin/staff/activity?all=1')).body.entries.map((entry) => entry.action);
  assert.ok(everything.includes('تسجيل دخول من جهاز جديد'));
  assert.ok(everything.includes('فتح صفحة كل السائقين'));

  // "حسب الحساب": the driver once, with both staff and the refusal.
  const { subjects, total } = (await owner.get('/admin/staff/activity/subjects')).body;
  // The driver, the orders page and the users list; not the owner's
  // two new staff accounts.
  assert.equal(total, subjects.length);
  assert.equal(subjects.filter((subject) => subject.type === 'staff').length, 0);
  const ahmad = subjects.find((subject) => subject.key === d);
  assert.equal(ahmad.type, 'account');
  assert.equal(ahmad.label, 'السائق أحمد علي (62014)');
  assert.equal(ahmad.count, 5);
  assert.equal(ahmad.denied, 2);
  assert.deepEqual([...ahmad.actors].sort(), ['رنا خليل', 'سامي عودة'].sort());
  assert.deepEqual(ahmad.latest, { headline: 'حاول: حذف السائق أحمد علي (62014)', tone: 'denied', actorName: 'سامي عودة' });
  // What was about no record is grouped by what was done.
  const topic = subjects.find((subject) => subject.key === 'topic:فتح صفحة طلبات التوصيل');
  assert.equal(topic.type, 'topic');
  assert.equal(topic.denied, 1);

  // One record's lines: "عرض الحركات", or "سجل الحركات" on the card.
  const onAhmad = (await owner.get(`/admin/staff/activity?subject=${d}`)).body;
  assert.equal(onAhmad.total, 5);
  assert.ok(onAhmad.entries.every((entry) => entry.subject.key === d));
  const onTopic = (await owner.get(`/admin/staff/activity?subject=${encodeURIComponent('topic:فتح صفحة طلبات التوصيل')}`)).body;
  assert.deepEqual(onTopic.entries.map((entry) => entry.headline), ['حاول: فتح صفحة طلبات التوصيل']);

  // The type filter.
  assert.equal((await owner.get('/admin/staff/activity?type=accounts')).body.total, 5);
  assert.equal((await owner.get('/admin/staff/activity?type=orders')).body.total, 0);
  assert.equal((await owner.get('/admin/staff/activity?type=settings')).body.total, 1);
  assert.equal((await owner.get('/admin/staff/activity/subjects?result=denied')).body.total, 2);

  // The log is the owner's.
  assert.equal((await rana.get('/admin/staff/activity/subjects')).status, 403);
});
