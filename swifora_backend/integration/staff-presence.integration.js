// The owner's view of the staff: a count of staff activity not seen yet
// (the badge on "سجل الحركات"), and who is in the dashboard right now
// (active, open without use, minimized, or out). Real routes on a real
// MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-presence';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-presence';
process.env.ADMIN_REQUIRE_2FA = 'off';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { onStaffActivity } = require('../src/services/staffActivity');
const presence = require('../src/services/adminPresence');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_staff_presence'));
  await Promise.all([Admin.createIndexes(), StaffActivity.createIndexes()]);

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
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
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
  onStaffActivity(null);
  presence.resetForTesting();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  onStaffActivity(null);
  presence.resetForTesting();
  await Promise.all([Admin.collection.deleteMany({}), StaffActivity.collection.deleteMany({})]);
});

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
  return { html: page.text, get: (url) => call('get', url), post: (url, body = {}) => call('post', url, body) };
}

async function seed() {
  const owner = await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  await ensureAdminOwner({ env: {} });
  const staff = await Admin.create({
    fullName: 'موظف المتابعة', email: STAFF_EMAIL, password: await bcrypt.hash(STAFF_PASSWORD, 4), permissions: ['drivers.view'],
  });
  return { owner, staff };
}

async function unseen(owner, expected) {
  // The log is written when the answer has been sent.
  let count = -1;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    count = (await owner.get('/admin/staff/activity/unseen')).body.count;
    if (count === expected) return count;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return count;
}

test('staff activity the owner has not seen is counted; opening the log clears it', async () => {
  await seed();
  const heard = [];
  onStaffActivity((entry) => heard.push(entry.action));

  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.match(owner.html, /id="staffActivityBadge"/);
  // Its count sits on the log's tab (and in بانتظارك).
  assert.match(owner.html, /class="subject-tab" data-page="staff-activity"[^\n]*id="staffActivityBadge"/);
  // The owner's own sign-in is not "staff activity".
  assert.equal(await unseen(owner, 0), 0);

  const staff = await browser(STAFF_EMAIL, STAFF_PASSWORD);
  assert.doesNotMatch(staff.html, /id="staffActivityBadge"/);
  // A staff sign-in, then a refused action: both are new to the owner.
  assert.equal((await staff.post('/admin/drivers/507f1f77bcf86cd799439011/status', { status: 'inactive' })).status, 403);
  assert.equal(await unseen(owner, 2), 2);
  assert.equal(heard.length, 2);
  assert.ok(heard.includes('تسجيل دخول من جهاز جديد'));

  // Opening the log: seen, not logged as an action of its own.
  const seen = await owner.post('/admin/staff/activity/seen');
  assert.equal(seen.status, 200, seen.text);
  assert.equal(await unseen(owner, 0), 0);
  assert.equal(await StaffActivity.countDocuments({ action: 'قراءة الحركات الجديدة' }), 0);

  // Staff cannot read or clear the owner's count.
  assert.equal((await staff.get('/admin/staff/activity/unseen')).status, 403);
  assert.equal((await staff.post('/admin/staff/activity/seen')).status, 403);
});

test('presence: active, open without use, minimized, out; the owner is told of each change', async () => {
  const { staff } = await seed();
  const id = String(staff._id);
  const told = [];
  presence.setNotifier((view) => told.push(view.state));

  presence.connect(id, 'tab-1');
  presence.report(id, 'tab-1', { visible: true, active: false });
  presence.report(id, 'tab-1', { visible: false, active: true });
  // A second tab in use wins over the minimized one.
  presence.connect(id, 'tab-2');
  presence.disconnect(id, 'tab-2');
  presence.disconnect(id, 'tab-1');
  assert.deepEqual(told, ['active', 'idle', 'hidden', 'active', 'hidden', 'offline']);

  // Same state again: nobody is told.
  presence.report(id, 'tab-unknown', { visible: true, active: true });
  assert.equal(told.length, 6);

  // Out of the dashboard: the time is kept.
  let lastSeenAt = null;
  for (let attempt = 0; attempt < 50 && !lastSeenAt; attempt += 1) {
    lastSeenAt = (await Admin.findById(id).lean()).lastSeenAt;
    if (!lastSeenAt) await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  assert.ok(lastSeenAt instanceof Date);

  // The owner's staff page lists each account's state.
  presence.connect(id, 'tab-3');
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const list = await owner.get('/admin/staff');
  assert.equal(list.status, 200, list.text);
  const member = list.body.accounts.find((account) => account.id === id);
  assert.equal(member.presence.state, 'active');
  assert.ok(member.presence.since);
  assert.ok(member.lastSeenAt);
});
