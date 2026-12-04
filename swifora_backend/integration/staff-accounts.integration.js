// Staff accounts: the owner creates dashboard accounts with chosen
// permissions, freezes or deletes them, and alone reads the activity log.
// A real sign-in (session cookie, CSRF token, the permission check) against
// the real routes, on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-staff';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-staff';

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

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const FROZEN_MESSAGE = 'تم تجميد حسابك من قبل المسؤول.';

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_staff_accounts'));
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
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/api/chat', require('../src/routes/chat'));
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
  // The only account of an install from before staff accounts is the owner.
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
}

let driverCount = 0;
async function seedDriver() {
  driverCount += 1;
  return User.create({
    fullName: `سائق ${driverCount}`,
    email: `driver${driverCount}@example.test`,
    password: await bcrypt.hash('x', 4),
    role: 'provider',
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(81000 + driverCount),
    phoneNumbers: [{ number: `05994100${String(driverCount).padStart(2, '0')}`, primary: true }],
    serviceTypes: ['product'],
    isAvailable: true,
  });
}

/** Signs in through the login form; returns the browser and the answer. */
async function signIn(email, password) {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login').expect(200);
  const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  return { agent, res };
}

/** Opens the dashboard page: its HTML and the CSRF token it carries. */
async function openDashboard(agent) {
  const page = await agent.get('/admin').expect(200);
  return { html: page.text, token: page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1] };
}

/** A signed-in browser that calls the dashboard API like main.js does. */
async function browser(email, password) {
  const { agent, res } = await signIn(email, password);
  assert.equal(res.status, 302, res.text);
  const { html, token } = await openDashboard(agent);
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    agent,
    html,
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
    del: (url) => call('delete', url),
  };
}

/** Owner creates a staff account; the staff member replaces the password. */
async function createStaff(owner, permissions) {
  const created = await owner.post('/admin/staff', { fullName: 'موظف المتابعة', email: STAFF_EMAIL.toUpperCase(), permissions });
  assert.equal(created.status, 200, created.text);
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const staff = await browser(STAFF_EMAIL, temporary);
  const changed = await staff.post('/admin/reset-password', {
    currentPassword: temporary,
    newPassword: STAFF_PASSWORD,
    confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return { id: created.body.account.id, staff, temporary };
}

/** The session is gone: an API answer of 401, or a redirect to the login. */
function assertSignedOut(res) {
  const signedOut = res.status === 401 || (res.status === 302 && res.headers.location === '/admin/login');
  assert.ok(signedOut, `${res.status} ${res.headers.location || ''}`);
}

async function activityOf(actorId, predicate = () => true) {
  // The log is written when the answer has been sent.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const entries = await StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
    if (entries.some(predicate)) return entries;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('the owner creates an account with chosen permissions; its temporary password is replaced first', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.match(owner.html, /data-admin-owner="1"/);
  assert.match(owner.html, /id="page-staff" class="page-section"/);
  assert.match(owner.html, /src="\/js\/staff\.js\?v=test"/);

  const created = await owner.post('/admin/staff', {
    fullName: 'موظف المتابعة',
    email: 'Staff@Example.test',
    permissions: ['drivers.view', 'drivers.status', 'made.up', 'drivers.view'],
  });
  assert.equal(created.body.success, true, created.text);
  assert.equal(created.body.temporaryPassword.length, 18);
  const stored = await Admin.findById(created.body.account.id).lean();
  assert.equal(stored.email, STAFF_EMAIL);
  assert.deepEqual(stored.permissions, ['drivers.view', 'drivers.status']);
  assert.equal(stored.mustChangePassword, true);
  assert.equal(stored.isOwner, false);
  assert.notEqual(stored.password, created.body.temporaryPassword);

  // The same email twice is refused.
  const again = await owner.post('/admin/staff', { fullName: 'نسخة', email: STAFF_EMAIL, permissions: [] });
  assert.equal(again.body.success, false);

  // Signed in with the temporary password: nothing but the password change.
  const temporary = created.body.temporaryPassword;
  const staff = await browser(STAFF_EMAIL, temporary);
  assert.match(staff.html, /data-admin-owner="0"/);
  assert.match(staff.html, /data-must-change-password="1"/);
  assert.doesNotMatch(staff.html, /id="page-staff"/);
  assert.doesNotMatch(staff.html, /staff\.js/);
  const blocked = await staff.get('/admin/drivers');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'ADMIN_PASSWORD_CHANGE_REQUIRED');

  const same = await staff.post('/admin/reset-password', { currentPassword: temporary, newPassword: temporary, confirmPassword: temporary });
  assert.equal(same.body.success, false);
  const changed = await staff.post('/admin/reset-password', { currentPassword: temporary, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD });
  assert.equal(changed.body.success, true, changed.text);
  assert.equal((await Admin.findById(stored._id).lean()).mustChangePassword, false);

  // The same browser carries on, with what it may see only.
  const page = await openDashboard(staff.agent);
  assert.match(page.html, /data-must-change-password="0"/);
  assert.match(page.html, /data-admin-permissions="drivers\.view drivers\.status"/);
  assert.equal((await staff.get('/admin/drivers')).status, 200);
});

test('every request is checked against the permissions, and a change applies at once', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff } = await createStaff(owner, ['drivers.view', 'drivers.status']);
  const driver = await seedDriver();

  assert.equal((await staff.get('/admin/drivers')).status, 200);
  const users = await staff.get('/admin/users');
  assert.equal(users.status, 403);
  assert.equal(users.body.code, 'ADMIN_PERMISSION_DENIED');
  // The support inbox lives under /api/chat/admin: checked the same way.
  assert.equal((await staff.get('/api/chat/admin/conversations')).status, 403);
  assert.equal((await owner.get('/api/chat/admin/conversations')).status, 200);
  // Staff pages are the owner's.
  assert.equal((await staff.get('/admin/staff')).status, 403);
  assert.equal((await staff.get('/admin/staff/activity')).status, 403);
  assert.equal((await staff.post('/admin/staff', { fullName: 'آخر', email: 'other@example.test', permissions: [] })).status, 403);

  // Allowed: freeze a driver. Not allowed: delete one.
  const frozen = await staff.put(`/admin/drivers/${driver._id}/status`, { status: 'blocked' });
  assert.equal(frozen.status, 200, frozen.text);
  assert.equal((await User.findById(driver._id).lean()).status, 'blocked');
  const deleted = await staff.del(`/admin/drivers/${driver._id}`);
  assert.equal(deleted.status, 403);
  assert.notEqual((await User.findById(driver._id).lean()).deleted, true);

  // The home page counters it may not see are left out.
  const stats = await staff.get('/admin/api/stats');
  assert.equal(stats.status, 200);
  assert.equal('totalDrivers' in stats.body, false);
  assert.equal('totalCommission' in stats.body, false);

  // New permissions: on the very next request, without signing in again.
  const saved = await owner.put(`/admin/staff/${id}`, { permissions: ['users.view', 'dashboard.view'] });
  assert.equal(saved.body.success, true, saved.text);
  assert.equal((await staff.get('/admin/drivers')).status, 403);
  assert.equal((await staff.get('/admin/users')).status, 200);
  assert.equal(typeof (await staff.get('/admin/api/stats')).body.totalDrivers, 'number');
});

test('the driver form checks status, availability and the amount due separately', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { staff } = await createStaff(owner, ['drivers.view', 'drivers.edit']);
  const driver = await seedDriver();
  const form = {
    fullName: 'سائق معدّل',
    email: driver.email,
    phone: driver.phoneNumbers[0].number,
    governorate: GOVERNORATE,
    area: AREA,
    publicId: driver.publicId,
    status: 'active',
  };

  const renamed = await staff.put(`/admin/drivers/${driver._id}/profile`, form);
  assert.equal(renamed.body.success, true, renamed.text);
  assert.equal((await User.findById(driver._id).lean()).fullName, 'سائق معدّل');

  const statusChange = await staff.put(`/admin/drivers/${driver._id}/profile`, { ...form, status: 'blocked' });
  assert.equal(statusChange.status, 403);
  assert.equal(statusChange.body.code, 'ADMIN_PERMISSION_DENIED');
  const dueChange = await staff.put(`/admin/drivers/${driver._id}/profile`, { ...form, commissionDue: 50 });
  assert.equal(dueChange.status, 403);
  const stored = await User.findById(driver._id).lean();
  assert.equal(stored.status, 'active');
  assert.equal(Number(stored.commissionAdjustment) || 0, 0);
});

test('a frozen account is signed out at once and told so at sign-in; unfreezing lets it back in', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff } = await createStaff(owner, ['drivers.view']);

  const frozen = await owner.post(`/admin/staff/${id}/freeze`);
  assert.equal(frozen.body.success, true, frozen.text);
  assertSignedOut(await staff.get('/admin/drivers'));

  const refused = await signIn(STAFF_EMAIL, STAFF_PASSWORD);
  assert.equal(refused.res.status, 403);
  assert.ok(refused.res.text.includes(FROZEN_MESSAGE));
  // A wrong password does not reveal that the account exists or is frozen.
  const wrong = await signIn(STAFF_EMAIL, 'Wrong!Password2026#');
  assert.equal(wrong.res.status, 401);
  assert.equal(wrong.res.text.includes(FROZEN_MESSAGE), false);

  // The owner cannot freeze or delete the owner account.
  const ownerId = String((await Admin.findOne({ email: OWNER_EMAIL }).lean())._id);
  assert.equal((await owner.post(`/admin/staff/${ownerId}/freeze`)).status, 404);
  assert.equal((await owner.del(`/admin/staff/${ownerId}`)).status, 404);

  const unfrozen = await owner.post(`/admin/staff/${id}/unfreeze`);
  assert.equal(unfrozen.body.success, true);
  assert.equal((await signIn(STAFF_EMAIL, STAFF_PASSWORD)).res.status, 302);
});

test('a new temporary password signs the account out and has to be replaced again', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff } = await createStaff(owner, ['drivers.view']);

  const reset = await owner.post(`/admin/staff/${id}/reset-password`);
  assert.equal(reset.body.success, true);
  assertSignedOut(await staff.get('/admin/drivers'));
  assert.equal((await signIn(STAFF_EMAIL, STAFF_PASSWORD)).res.status, 401);
  const again = await browser(STAFF_EMAIL, reset.body.temporaryPassword);
  assert.equal((await again.get('/admin/drivers')).body.code, 'ADMIN_PASSWORD_CHANGE_REQUIRED');
});

test('a deleted account cannot sign in, keeps its history, and frees its email', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff } = await createStaff(owner, ['drivers.view']);

  const removed = await owner.del(`/admin/staff/${id}`);
  assert.equal(removed.body.success, true, removed.text);
  assertSignedOut(await staff.get('/admin/drivers'));
  assert.equal((await signIn(STAFF_EMAIL, STAFF_PASSWORD)).res.status, 401);

  const stored = await Admin.findById(id).lean();
  assert.equal(stored.deleted, true);
  assert.equal(stored.originalEmail, STAFF_EMAIL);
  assert.deepEqual(stored.permissions, []);

  const list = await owner.get('/admin/staff');
  assert.equal(list.body.accounts.some((account) => account.id === id), false);
  assert.equal(list.body.groups.length > 0, true);
  // Still named in the activity log's account filter.
  const log = await owner.get('/admin/staff/activity');
  assert.ok(log.body.actors.some((actor) => actor.id === id && actor.deleted && actor.email === STAFF_EMAIL));

  const reused = await owner.post('/admin/staff', { fullName: 'موظف جديد', email: STAFF_EMAIL, permissions: [] });
  assert.equal(reused.body.success, true, reused.text);
});

test('the activity log records who changed what, before and after, and only the owner reads it', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff, temporary } = await createStaff(owner, ['drivers.view', 'drivers.status']);
  const driver = await seedDriver();

  await staff.put(`/admin/drivers/${driver._id}/status`, { status: 'blocked' }).expect(200);
  await staff.del(`/admin/drivers/${driver._id}`).expect(403);

  const entries = await activityOf(id, (entry) => entry.denied === true);
  const actions = entries.map((entry) => entry.action);
  assert.ok(actions.includes('تسجيل دخول من جهاز جديد'), actions.join(' | '));
  assert.ok(actions.includes('تغيير كلمة المرور الخاصة'), actions.join(' | '));

  const statusEntry = entries.find((entry) => entry.action === 'تجميد أو تفعيل سائق');
  assert.ok(statusEntry, actions.join(' | '));
  assert.equal(statusEntry.success, true);
  assert.equal(statusEntry.actorEmail, STAFF_EMAIL);
  assert.equal(String(statusEntry.target.id), String(driver._id));
  assert.match(statusEntry.target.label, /سائق/);
  const statusChange = statusEntry.changes.find((change) => change.field === 'status');
  assert.ok(statusChange, JSON.stringify(statusEntry.changes));
  assert.notEqual(statusChange.from, statusChange.to);

  const deniedEntry = entries.find((entry) => entry.denied === true);
  assert.equal(deniedEntry.action, 'حذف سائق');
  assert.equal(deniedEntry.success, false);

  // The owner's own changes are in the log too.
  const ownerId = String((await Admin.findOne({ email: OWNER_EMAIL }).lean())._id);
  const ownerEntries = await activityOf(ownerId, (entry) => entry.action === 'إنشاء حساب موظف');
  const createdEntry = ownerEntries.find((entry) => entry.action === 'إنشاء حساب موظف');
  assert.ok(createdEntry);
  assert.equal(createdEntry.actorIsOwner, true);

  // No password, temporary or new, is ever written to the log.
  const everything = JSON.stringify(await StaffActivity.find({}).lean());
  assert.equal(everything.includes(temporary), false);
  assert.equal(everything.includes(STAFF_PASSWORD), false);
  assert.equal(everything.includes(OWNER_PASSWORD), false);

  // The owner reads it, filtered by account and result.
  // Signing in and its own password are shown only when asked for
  // ("إظهار الدخول وفتح الصفحات").
  const byStaff = await owner.get(`/admin/staff/activity?actor=${id}&all=1`);
  assert.equal(byStaff.status, 200);
  assert.ok(byStaff.body.entries.length >= 4);
  assert.ok(byStaff.body.entries.every((entry) => entry.actorId === id));
  const done = await owner.get(`/admin/staff/activity?actor=${id}`);
  assert.deepEqual(done.body.entries.map((entry) => entry.action).sort(), ['تجميد أو تفعيل سائق', 'حذف سائق'].sort());
  const denied = await owner.get(`/admin/staff/activity?actor=${id}&result=denied`);
  assert.deepEqual(denied.body.entries.map((entry) => entry.action), ['حذف سائق']);
  const searched = await owner.get(`/admin/staff/activity?q=${encodeURIComponent('تجميد أو تفعيل')}`);
  assert.ok(searched.body.entries.length >= 1);

  // Nobody else does.
  assert.equal((await staff.get('/admin/staff/activity')).status, 403);
});
