// Maintenance mode (وضع الصيانة): the owner switches it on in the dashboard
// with a message; every app request (customer, driver, store) is then
// answered 503 MAINTENANCE with that message, except the health check, the
// app update check, the legal texts and the dashboard. Off again, the app
// works as before. The switch needs settings.maintenance and is logged.
// Real routers and permission check, in-memory MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-maintenance';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-maintenance';

const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const AppFeature = require('../src/models/AppFeature');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const {
  DEFAULT_MESSAGE,
  maintenanceGate,
  maintenanceStatus,
  resetMaintenanceCacheForTesting,
} = require('../src/services/maintenance');
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const OWNER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'صاحب المنصة', email: 'owner@example.test', isOwner: true, permissions: [] };
const VIEWER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'موظف الإعدادات', email: 'viewer@example.test', isOwner: false, permissions: ['settings.view'] };
const SWITCHER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'موظف الصيانة', email: 'switcher@example.test', isOwner: false, permissions: ['settings.maintenance'] };

let mongo;
let app;
let adminUser = OWNER;

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongo.getUri('swifora_maintenance_mode'));
  await Promise.all([User.createIndexes(), AppFeature.createIndexes()]);

  // The order of src/index.js: health, the app's check, the gate, the routes.
  app = express();
  app.set('io', { in: () => ({ disconnectSockets: () => {} }), to: () => ({ emit: () => {} }) });
  app.use(express.json());
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.get('/api/maintenance', maintenanceStatus);
  app.use('/api', maintenanceGate);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/app', require('../src/routes/appUpdate'));
  app.use('/api/legal', require('../src/routes/legal'));
  // Stands for the dashboard's support inbox (routes/chat.js /admin/...).
  app.get('/api/chat/admin/conversations', (req, res) => res.json({ inbox: true }));
  // The admin session is tested elsewhere: here a signed-in account is assumed.
  app.use('/admin/maintenance', (req, _res, next) => {
    req.adminUser = adminUser;
    next();
  }, requireAdminPermission, require('../src/routes/adminMaintenance'));
});

beforeEach(async () => {
  adminUser = OWNER;
  resetMaintenanceCacheForTesting();
  forgetRecentForTesting();
  await Promise.all([User.deleteMany({}), AppFeature.deleteMany({}), StaffActivity.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

let n = 0;
async function signedIn(role) {
  n += 1;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email: `maintenance${n}@example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(71000 + n),
    phoneNumbers: [{ number: `05997000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
  });
  const token = jwt.sign({ id: user.id, role, sessionVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '7d' });
  return { user, token };
}

const me = (token) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
const save = (body) => request(app).put('/admin/maintenance').send(body);

test('off: the app works as usual, and its check says so', async () => {
  const check = await request(app).get('/api/maintenance').expect(200);
  assert.deepEqual(check.body, { maintenance: false, message: '', customMessage: '', retryAfter: 60 });
  for (const role of ['customer', 'provider', 'store']) {
    const { token } = await signedIn(role);
    assert.equal((await me(token).expect(200)).body.user.role, role);
  }
  const state = await request(app).get('/admin/maintenance').expect(200);
  assert.equal(state.body.enabled, false);
  assert.equal(state.body.text, '');
  assert.equal(state.body.defaultText, DEFAULT_MESSAGE);
  assert.equal(state.body.maxLength, 300);
});

test('on: customer, driver and store get 503 MAINTENANCE with the message; the rest keeps working', async () => {
  const accounts = await Promise.all(['customer', 'provider', 'store'].map(signedIn));
  const res = await save({ enabled: true, text: '  صيانة مجدولة حتى الساعة 3 فجراً.  ' }).expect(200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.enabled, true);
  assert.equal(res.body.text, 'صيانة مجدولة حتى الساعة 3 فجراً.');
  assert.match(res.body.message, /تم تشغيل وضع الصيانة/);

  for (const { token } of accounts) {
    const refused = await me(token).expect(503);
    assert.equal(refused.body.code, 'MAINTENANCE');
    assert.equal(refused.body.message, 'صيانة مجدولة حتى الساعة 3 فجراً.');
    assert.equal(refused.headers['retry-after'], '60');
    assert.equal(refused.headers['cache-control'], 'no-store');
  }
  // Signing in is refused too (no new sessions while it is on).
  const login = await request(app).post('/api/auth/login').send({ email: 'a@example.test', password: 'x', role: 'customer' }).expect(503);
  assert.equal(login.body.code, 'MAINTENANCE');

  // Still open: health, the app's own check, the update check, legal texts,
  // the dashboard's support inbox and the dashboard itself.
  assert.deepEqual((await request(app).get('/api/health').expect(200)).body, { status: 'ok' });
  const check = await request(app).get('/api/maintenance').expect(200);
  assert.deepEqual(check.body, { maintenance: true, message: 'صيانة مجدولة حتى الساعة 3 فجراً.', customMessage: 'صيانة مجدولة حتى الساعة 3 فجراً.', retryAfter: 60 });
  assert.equal((await request(app).get('/api/app/update?platform=android&build=3012').expect(200)).body.update, false);
  assert.notEqual((await request(app).get('/api/legal/privacy')).status, 503);
  assert.deepEqual((await request(app).get('/api/chat/admin/conversations').expect(200)).body, { inbox: true });
  assert.equal((await request(app).get('/admin/maintenance').expect(200)).body.enabled, true);
});

test('on without a message: the default one is shown', async () => {
  const { token } = await signedIn('customer');
  await save({ enabled: true, text: '   ' }).expect(200);
  assert.equal((await me(token).expect(503)).body.message, DEFAULT_MESSAGE);
  const check = (await request(app).get('/api/maintenance')).body;
  assert.equal(check.message, DEFAULT_MESSAGE);
  assert.equal(check.customMessage, '');
});

test('off again: everything comes back at once', async () => {
  const { token } = await signedIn('provider');
  await save({ enabled: true, text: 'نعود قريباً' }).expect(200);
  await me(token).expect(503);
  const res = await save({ enabled: false, text: 'نعود قريباً' }).expect(200);
  assert.match(res.body.message, /تم إيقاف وضع الصيانة/);
  await me(token).expect(200);
  assert.equal((await request(app).get('/api/maintenance')).body.maintenance, false);
  // The message is kept for the next time.
  assert.equal((await request(app).get('/admin/maintenance')).body.text, 'نعود قريباً');
});

test('the message is checked: text only, 300 characters at most', async () => {
  await save({ enabled: 'yes' }).expect(400);
  await save({ enabled: true, text: 42 }).expect(400);
  const tooLong = await save({ enabled: true, text: 'ص'.repeat(301) }).expect(400);
  assert.match(tooLong.body.message, /300/);
  assert.equal(await AppFeature.countDocuments({ key: 'maintenance' }), 0);
  await save({ enabled: false, text: 'ص'.repeat(300) }).expect(200);
  assert.equal((await AppFeature.findOne({ key: 'maintenance' }).lean()).message.length, 300);
});

test('only settings.maintenance switches it; every account reads it', async () => {
  adminUser = VIEWER;
  assert.equal((await request(app).get('/admin/maintenance').expect(200)).body.enabled, false);
  const denied = await save({ enabled: true, text: '' }).expect(403);
  assert.equal(denied.body.code, 'ADMIN_PERMISSION_DENIED');
  assert.equal(await AppFeature.countDocuments({ key: 'maintenance' }), 0);
  await request(app).get('/api/maintenance').expect(200, { maintenance: false, message: '', customMessage: '', retryAfter: 60 });

  adminUser = SWITCHER;
  await save({ enabled: true, text: '' }).expect(200);
  assert.equal((await request(app).get('/api/maintenance')).body.maintenance, true);
});

test('every change is in the staff activity log, with who and what', async () => {
  adminUser = SWITCHER;
  await save({ enabled: true, text: 'تحديث الخوادم' }).expect(200);
  adminUser = VIEWER;
  await save({ enabled: false }).expect(403);
  await new Promise((resolve) => setTimeout(resolve, 100));

  const entries = await StaffActivity.find().sort({ at: 1 }).lean();
  const done = entries.find((entry) => !entry.denied);
  assert.ok(done, 'the change is logged');
  assert.equal(done.action, 'تشغيل أو إيقاف وضع الصيانة');
  assert.equal(done.permission, 'settings.maintenance');
  assert.equal(done.actorName, 'موظف الصيانة');
  assert.equal(done.success, true);
  assert.match(done.message, /تم تشغيل وضع الصيانة/);
  const details = Object.fromEntries(done.details.map((detail) => [detail.key, detail.value]));
  assert.equal(details.enabled, 'نعم');
  assert.equal(details.text, 'تحديث الخوادم');

  const refused = entries.find((entry) => entry.denied);
  assert.ok(refused, 'the refused attempt is logged');
  assert.equal(refused.actorName, 'موظف الإعدادات');
});
