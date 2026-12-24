// A driver's "تقرير رفض وتسليم الطلبات" in the dashboard (reports.view):
// only what the window shows, the customer's number with its end hidden,
// and the platform's commission only for an account with "رؤية أرباح
// المنصة" (owner decision 2026-12-04: the driver's earning may be seen).
// A real sign-in against the real routes, on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-driver-report';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-driver-report';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Order = require('../src/models/Order');
const RejectedOrder = require('../src/models/RejectedOrder');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'report-staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_driver_report'));
  await Promise.all([Admin.createIndexes(), User.createIndexes()]);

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
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
});

async function signIn(email, password) {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login').expect(200);
  const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  return { agent, res };
}

async function browser(email, password) {
  const { agent, res } = await signIn(email, password);
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url) => agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
  return {
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url).send(body),
  };
}

async function owner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  return browser(OWNER_EMAIL, OWNER_PASSWORD);
}

async function staffWith(ownerBrowser, permissions) {
  const created = await ownerBrowser.post('/admin/staff', { fullName: 'موظف الإبلاغات', email: STAFF_EMAIL, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(STAFF_EMAIL, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary,
    newPassword: STAFF_PASSWORD,
    confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(STAFF_EMAIL, STAFF_PASSWORD);
}

async function driverAndCustomer() {
  const password = await bcrypt.hash('x', 4);
  const driver = await User.create({
    fullName: 'سائق التقرير', email: 'report-driver@example.test', password, role: 'provider', publicId: '84001',
  });
  const customer = await User.create({
    fullName: 'زبون التقرير', email: 'report-customer@example.test', password, role: 'customer', publicId: '84002',
  });
  return { driver, customer };
}

function order(driver, customer, extra = {}) {
  return {
    customerId: customer._id,
    providerId: driver._id,
    type: 'product',
    description: 'علبة دواء',
    phone: '0599123456',
    location: 'شارع القدس، عمارة 4',
    area: 'Al-Bireh',
    status: 'completed',
    price: 25,
    providerEarning: 22,
    platformCommission: 3,
    completedAt: new Date(),
    ...extra,
  };
}

const REPORT_KEYS = [
  '_id', 'area', 'byStore', 'customerId', 'description', 'governorate', 'phone', 'price',
  'providerEarning', 'recordType', 'reportAt', 'type',
].sort();

test('without "رؤية أرباح المنصة": the window\'s fields and the driver\'s earning, no platform commission', async () => {
  const ownerBrowser = await owner();
  const staff = await staffWith(ownerBrowser, ['drivers.view', 'reports.view']);
  const { driver, customer } = await driverAndCustomer();
  const delivered = await Order.create(order(driver, customer));
  const turnedDown = await Order.create(order(driver, customer, { status: 'pending', providerId: null, completedAt: null }));
  await RejectedOrder.create({ providerId: driver._id, orderId: turnedDown._id, reason: 'offer_expired' });

  const res = await staff.get(`/admin/drivers/${driver._id}/reports`).expect(200);
  const entries = Object.fromEntries(res.body.report.map((entry) => [entry.recordType, entry]));

  assert.deepEqual(Object.keys(entries.delivered).sort(), REPORT_KEYS);
  assert.deepEqual(Object.keys(entries.rejected).sort(), [...REPORT_KEYS, 'reason'].sort());
  assert.equal(String(entries.delivered._id), String(delivered._id));
  // Filled only for an order a store asked for itself (its name, for the mark «طلب متجر»).
  assert.equal(entries.delivered.byStore, null);
  assert.equal(entries.delivered.providerEarning, 22);
  assert.equal(entries.delivered.price, 25);
  assert.deepEqual(entries.delivered.customerId, { fullName: customer.fullName, publicId: customer.publicId });
  // The customer's number, delivered or not, with its end hidden.
  assert.equal(entries.delivered.phone, '0599123***');
  assert.equal(entries.rejected.phone, '0599123***');
  assert.doesNotMatch(res.text, /platformCommission|شارع القدس|0599123456|report-customer@/);
  assert.equal(res.body.limited, false);
});

test('the owner (and money permission) also sees the platform commission', async () => {
  const ownerBrowser = await owner();
  const { driver, customer } = await driverAndCustomer();
  await Order.create(order(driver, customer));

  const res = await ownerBrowser.get(`/admin/drivers/${driver._id}/reports`).expect(200);
  assert.equal(res.body.report[0].platformCommission, 3);
  assert.equal(res.body.report[0].phone, '0599123***');
});

test('a driver with many orders gets the newest 200, and the window is told', async () => {
  const ownerBrowser = await owner();
  const { driver, customer } = await driverAndCustomer();
  const start = Date.now();
  await Order.insertMany(Array.from({ length: 205 }, (_, index) => order(driver, customer, {
    description: `طلب ${index}`,
    completedAt: new Date(start - index * 60000),
  })));

  const res = await ownerBrowser.get(`/admin/drivers/${driver._id}/reports`).expect(200);
  assert.equal(res.body.report.length, 200);
  assert.equal(res.body.limited, true);
  assert.equal(res.body.report[0].description, 'طلب 0');
  assert.equal(res.body.report[199].description, 'طلب 199');
});
