// The staff activity log the owner asked for (2026-12-21): only the staff's
// own actions, none of them lost (repeats counted on their line, lines that
// could not be written kept and written later), the exact second each one
// reached the server, and who it was about in words. A real sign-in
// against the real routes, on a real MongoDB (in-memory).

const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-staff-only';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-staff-only';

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
const ContactRequest = require('../src/models/ContactRequest');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { PERMISSION_LABELS } = require('../src/services/adminPermissions');
const { unseenStaffActivityFilter } = require('../src/services/adminAttention');
const { forgetRecentForTesting, recordStaffActivity, waitingForTesting } = require('../src/services/staffActivity');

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
  await mongoose.connect(mongoServer.getUri('swifora_staff_activity_staff_only'));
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
  forgetRecentForTesting();
  await Promise.all([
    Admin.collection.deleteMany({}),
    User.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
    ContactRequest.collection.deleteMany({}),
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
test('the staff log holds only the staff, and every repeat is counted, to the second', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff } = await createStaff(owner, 'staff@example.test', ['drivers.view']);
  // The owner's own actions are in the database (adding the staff member)...
  const ownerId = String((await Admin.findOne({ email: OWNER_EMAIL }).lean())._id);
  assert.ok(await StaffActivity.countDocuments({ actorId: ownerId }) > 0);

  // The same page three times within minutes: one line, counted three times.
  const sent = Date.now();
  for (let i = 0; i < 3; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await staff.post('/admin/activity/page', { page: 'drivers' }).expect(200);
  }
  const done = Date.now();
  const lines = await logOf(id, (entry) => entry.action === 'فتح صفحة كل السائقين');
  const opened = lines.filter((entry) => entry.action === 'فتح صفحة كل السائقين');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].repeats, 2);
  assert.ok(opened[0].at.getTime() >= sent && opened[0].at.getTime() <= done, 'the moment it was sent');
  assert.ok(opened[0].lastAt.getTime() >= opened[0].at.getTime() && opened[0].lastAt.getTime() <= done);

  // A refused attempt the server sees twice: one line, counted twice.
  await staff.get('/admin/users').expect(403);
  await staff.get('/admin/users').expect(403);
  const refused = (await logOf(id, (entry) => entry.denied === true)).filter((entry) => entry.denied === true);
  assert.equal(refused.length, 1);
  await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.equal((await StaffActivity.findById(refused[0]._id).lean()).repeats, 1);

  // ...but the owner's staff log holds the staff alone.
  const log = await owner.get('/admin/staff/activity?all=1');
  assert.equal(log.status, 200);
  assert.ok(log.body.entries.length > 0);
  assert.ok(log.body.entries.every((entry) => entry.actorIsOwner === false && entry.actorId === id));
  assert.ok(log.body.actors.every((account) => account.isOwner === false));
  const page = log.body.entries.find((entry) => entry.action === 'فتح صفحة كل السائقين');
  assert.equal(page.repeats, 2);
  assert.ok(page.lastAt);
  const subjects = await owner.get('/admin/staff/activity/subjects?all=1');
  assert.equal(subjects.status, 200);
  assert.ok(subjects.body.subjects.length > 0);
  assert.ok(subjects.body.subjects.every((row) => !row.actors.includes('صاحب المنصة')));

  // Turning on alerts on a device happens by itself: not a line.
  assert.equal(await StaffActivity.countDocuments({ action: 'تفعيل التنبيهات على جهاز' }), 0);
});

test('a line that could not be written is kept and written later, with its own time', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id } = await createStaff(owner, 'staff@example.test', ['drivers.view']);
  const base = { actorId: id, actorName: 'موظف المتابعة', actorIsOwner: false, permission: 'drivers.edit', success: true };
  const first = new Date('2026-12-21T20:00:01.000Z');
  const second = new Date('2026-12-21T20:00:09.000Z');

  const create = StaffActivity.create.bind(StaffActivity);
  StaffActivity.create = async () => { throw new Error('write failed'); };
  try {
    await recordStaffActivity({ ...base, at: first, action: 'تعديل بيانات سائق' });
  } finally {
    StaffActivity.create = create;
  }
  assert.equal(waitingForTesting().length, 1, 'kept, not dropped');

  await recordStaffActivity({ ...base, at: second, action: 'تجميد أو تفعيل سائق' });
  for (let attempt = 0; attempt < 50 && waitingForTesting().length; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  const saved = await StaffActivity.find({ actorId: id, action: { $in: ['تعديل بيانات سائق', 'تجميد أو تفعيل سائق'] } }).sort({ at: 1 }).lean();
  assert.deepEqual(saved.map((entry) => [entry.action, entry.at.toISOString()]), [
    ['تعديل بيانات سائق', first.toISOString()],
    ['تجميد أو تفعيل سائق', second.toISOString()],
  ]);
});

test('reading a guest\'s conversation names the guest, not «المستخدم»', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id, staff } = await createStaff(owner, 'staff@example.test', ['chat.view']);
  const guest = await ContactRequest.create({ name: 'سامي الزائر', phone: '0599123456', text: 'مرحبا' });

  const read = await staff.get(`/api/chat/admin/messages/contact:${guest._id}`);
  assert.equal(read.status, 200, read.text);
  const lines = await logOf(id, (entry) => entry.action === 'قراءة محادثة دعم');
  const line = lines.find((entry) => entry.action === 'قراءة محادثة دعم');
  assert.equal(line.target.label, 'زائر: سامي الزائر (0599123456)');

  const log = await owner.get(`/admin/staff/activity?actor=${id}&all=1`);
  const shown = log.body.entries.find((entry) => entry.action === 'قراءة محادثة دعم');
  assert.equal(shown.headline, 'قراءة محادثة دعم: الزائر سامي الزائر (0599123456) (بدون حساب)');
});
