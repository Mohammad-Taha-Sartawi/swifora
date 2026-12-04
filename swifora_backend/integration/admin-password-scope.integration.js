// Security review 2026-12-04: "تغيير كلمة مرور مستخدم" (users.password)
// changed a driver's password too, so a staff account without
// "drivers.password" could set one and sign in to the driver app as that
// driver. Each permission now reaches its own accounts only, and neither a
// deleted account. Real routes, real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-password-scope';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-password-scope';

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
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const ORIGINAL = 'Olive!Grove2026';
const CHOSEN = 'Hebron!Hills2026';

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_admin_password_scope'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes()]);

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
  app.use('/admin/users', ...gate, require('../src/routes/adminUsers'));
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
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  forgetRecentForTesting();
  await Promise.all([Admin.collection.deleteMany({}), User.collection.deleteMany({}), StaffActivity.collection.deleteMany({})]);
});

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  return {
    put: (url, body = {}) => agent.put(url).set('Accept', 'application/json').set('x-csrf-token', token).send(body),
    post: (url, body = {}) => agent.post(url).set('Accept', 'application/json').set('x-csrf-token', token).send(body),
  };
}

async function createStaff(owner, permissions) {
  const created = await owner.post('/admin/staff', { fullName: 'موظف الزبائن', email: 'staff@example.test', permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser('staff@example.test', temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser('staff@example.test', STAFF_PASSWORD);
}

async function account(fields) {
  return User.create({
    fullName: 'حساب', password: await bcrypt.hash(ORIGINAL, 4), status: 'active',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', ...fields,
  });
}

const stillOriginal = async (id) => bcrypt.compare(ORIGINAL, (await User.findById(id).select('+password').lean()).password);
const body = { password: CHOSEN, confirmPassword: CHOSEN };

test('"تغيير كلمة مرور مستخدم" reaches customers only, never a driver or a deleted account', async () => {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await createStaff(owner, ['users.view', 'users.password', 'drivers.view']);

  const driver = await account({ role: 'provider', email: 'driver@example.test', publicId: '62014', serviceTypes: ['product'] });
  const customer = await account({ role: 'customer', email: 'customer@example.test', publicId: '52017' });
  const gone = await account({ role: 'customer', email: 'gone@example.test', publicId: '52018', deleted: true });

  // A driver through the customers' route: refused, password untouched.
  const onDriver = await staff.put(`/admin/users/${driver._id}/password`, body);
  assert.equal(onDriver.body.success, false, onDriver.text);
  assert.equal(await stillOriginal(driver._id), true);
  // The drivers' route needs "drivers.password", which it lacks.
  assert.equal((await staff.put(`/admin/drivers/${driver._id}/password`, body)).status, 403);
  assert.equal(await stillOriginal(driver._id), true);

  // A deleted customer: refused.
  assert.equal((await staff.put(`/admin/users/${gone._id}/password`, body)).body.success, false);
  assert.equal(await stillOriginal(gone._id), true);

  // A customer: done, as before.
  const onCustomer = await staff.put(`/admin/users/${customer._id}/password`, body);
  assert.equal(onCustomer.body.success, true, onCustomer.text);
  assert.equal(await stillOriginal(customer._id), false);
});

test('"تغيير كلمة مرور سائق" refuses a deleted driver', async () => {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const gone = await account({ role: 'provider', email: 'gone-driver@example.test', publicId: '62019', serviceTypes: ['product'], deleted: true });
  const live = await account({ role: 'provider', email: 'live-driver@example.test', publicId: '62020', serviceTypes: ['product'] });

  assert.equal((await owner.put(`/admin/drivers/${gone._id}/password`, body)).body.success, false);
  assert.equal(await stillOriginal(gone._id), true);
  const done = await owner.put(`/admin/drivers/${live._id}/password`, body);
  assert.equal(done.body.success, true, done.text);
  assert.equal(await stillOriginal(live._id), false);
});
