// The driver's photo and vehicle plate for the customer (the owner,
// 2026-12-12): the customer sees them only once they accepted the driver's
// offer (accepted, on the way, or delivered in the last 24 hours). The
// photo comes only through GET /api/orders/:id/driver-photo with the
// customer's session and no-store caching; before acceptance, another
// customer, the driver and a store are refused. The plate is entered by
// a staff member with drivers.edit in the dashboard, and the change is in
// the staff activity log. Real HTTP, real routes, the real admin sign-in,
// in-memory MongoDB replica set, a private documents folder.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-driver-identity';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-driver-identity';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-driver-identity';
const DOCUMENTS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-driver-identity-'));
process.env.PROVIDER_DOCUMENTS_DIR = DOCUMENTS_DIR;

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
const Offer = require('../src/models/Offer');
const RejectedOrder = require('../src/models/RejectedOrder');
const Notification = require('../src/models/Notification');
const AccountActivity = require('../src/models/AccountActivity');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');

const PASSWORD = 'Cedar!River2026#Strong';
const OWNER_EMAIL = 'owner@identity.example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'identity-staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x42]);

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.${Math.floor(ip / 250)}.${(ip % 250) + 1}`; };
const room = () => ({ emit: () => {}, except: () => room() });

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_driver_identity'));
  await Promise.all([
    Admin.createIndexes(), User.createIndexes(), Order.createIndexes(), Offer.createIndexes(),
    RejectedOrder.createIndexes(), StaffActivity.createIndexes(),
  ]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: room,
    in: () => ({ disconnectSockets: () => {}, fetchSockets: async () => [] }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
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
  // The staff log is written after each answer: let the last ones finish.
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
  fs.rmSync(DOCUMENTS_DIR, { recursive: true, force: true });
});

beforeEach(async () => {
  await Promise.all([
    Admin, User, Order, Offer, RejectedOrder, Notification, AccountActivity, StaffActivity,
  ].map((model) => model.collection.deleteMany({})));
  for (const name of fs.readdirSync(DOCUMENTS_DIR)) fs.rmSync(path.join(DOCUMENTS_DIR, name), { force: true });
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let n = 0;
async function account(role, extra = {}) {
  n += 1;
  const email = `${role}${n}@identity.example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(91000 + n),
    phoneNumbers: [{ number: `05996100${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, user, as };
}

/** Gives [driver] a personal photo, stored like the sign-up documents. */
async function givePhoto(driver, bytes = JPEG) {
  const storageKey = `${crypto.randomUUID()}.jpg`;
  fs.writeFileSync(path.join(DOCUMENTS_DIR, storageKey), bytes);
  await User.updateOne({ _id: driver.id }, {
    $push: {
      providerDocuments: {
        kind: 'personal_photo',
        storageKey,
        contentType: 'image/jpeg',
        size: bytes.length,
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      },
    },
  });
}

/** A new order of [customer] with an open offer of [driver]. */
async function orderWithOffer(customer, driver) {
  const created = await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread and milk', phone: '0599123456', location: 'Main street',
  }).expect(201);
  const offer = await driver.as(request(app).post('/api/offers'))
    .send({ orderId: created.body._id, price: 20, estimatedTime: 15 }).expect(201);
  return { orderId: created.body._id, offerId: offer.body._id };
}

const photoOf = (who, orderId) => who.as(request(app).get(`/api/orders/${orderId}/driver-photo`))
  .buffer(true)
  .parse((res, callback) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
  });

const acceptedProvider = (offers) => offers.find((offer) => offer.status === 'accepted')?.providerId;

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
    put: (url, body = {}) => call('put', url).send(body),
  };
}

async function staffWith(permissions) {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const created = await owner.post('/admin/staff', { fullName: 'موظف السائقين', email: STAFF_EMAIL, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(STAFF_EMAIL, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary,
    newPassword: STAFF_PASSWORD,
    confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return { id: created.body.account.id, staff: await browser(STAFF_EMAIL, STAFF_PASSWORD) };
}

async function activityOf(actorId, predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const entries = await StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
    if (entries.some(predicate)) return entries;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
}

const profileForm = (driver, fields) => ({
  fullName: driver.fullName,
  email: driver.email,
  phone: driver.phoneNumbers[0].number,
  governorate: GOVERNORATE,
  area: AREA,
  ...fields,
});

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('the photo: refused before acceptance, shown to the customer after, never to others', async () => {
  const customer = await account('customer');
  const otherCustomer = await account('customer');
  const driver = await account('provider', { vehiclePlate: '1234567-H' });
  const store = await account('store');
  await givePhoto(driver);
  const { orderId, offerId } = await orderWithOffer(customer, driver);

  // Before acceptance: no photo, and the offer carries neither photo nor plate.
  const early = await photoOf(customer, orderId);
  assert.equal(early.status, 403);
  assert.equal(early.body.toString().includes('DRIVER_PHOTO_NOT_AVAILABLE'), true);
  const openOffers = (await customer.as(request(app).get(`/api/offers/order/${orderId}`)).expect(200)).body;
  assert.equal(JSON.stringify(openOffers).includes('vehiclePlate'), false);
  assert.equal(JSON.stringify(openOffers).includes('hasPhoto'), false);
  const openOrder = (await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body;
  assert.equal(openOrder.providerVehiclePlate, undefined);
  assert.equal(openOrder.providerHasPhoto, undefined);

  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);

  // After acceptance: the picture itself, never cached.
  const photo = await photoOf(customer, orderId);
  assert.equal(photo.status, 200);
  assert.deepEqual(photo.body, JPEG);
  assert.equal(photo.headers['content-type'], 'image/jpeg');
  assert.match(photo.headers['cache-control'], /no-store/);
  assert.match(photo.headers['cache-control'], /private/);
  assert.equal(photo.headers['x-content-type-options'], 'nosniff');

  // The order and the accepted offer say a photo exists, with the plate.
  const tracked = (await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body;
  assert.equal(tracked.providerHasPhoto, true);
  assert.equal(tracked.providerVehiclePlate, '1234567-H');
  const offers = (await customer.as(request(app).get(`/api/offers/order/${orderId}`)).expect(200)).body;
  assert.equal(acceptedProvider(offers).hasPhoto, true);
  assert.equal(acceptedProvider(offers).vehiclePlate, '1234567-H');
  // Never the document list itself.
  assert.equal(JSON.stringify(offers).includes('providerDocuments'), false);
  assert.equal(JSON.stringify(tracked).includes('storageKey'), false);

  // Another customer, the driver and a store are refused.
  assert.equal((await photoOf(otherCustomer, orderId)).status, 403);
  assert.equal((await photoOf(driver, orderId)).status, 403);
  assert.equal((await photoOf(store, orderId)).status, 403);
  // Without a session: refused too.
  assert.equal((await request(app).get(`/api/orders/${orderId}/driver-photo`)).status, 401);
});

test('the photo stays for 24 hours after delivery, then goes; a cancelled order has none', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await givePhoto(driver);
  const { orderId, offerId } = await orderWithOffer(customer, driver);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);

  await Order.updateOne({ _id: orderId }, { $set: { status: 'completed', completedAt: new Date(Date.now() - 23 * 3600 * 1000) } });
  assert.equal((await photoOf(customer, orderId)).status, 200);
  const offers = (await customer.as(request(app).get(`/api/offers/order/${orderId}`)).expect(200)).body;
  assert.equal(acceptedProvider(offers).hasPhoto, true);

  await Order.updateOne({ _id: orderId }, { $set: { completedAt: new Date(Date.now() - 25 * 3600 * 1000) } });
  assert.equal((await photoOf(customer, orderId)).status, 403);
  const later = (await customer.as(request(app).get(`/api/offers/order/${orderId}`)).expect(200)).body;
  assert.equal(acceptedProvider(later).hasPhoto, undefined);
  assert.equal(acceptedProvider(later).vehiclePlate, undefined);

  await Order.updateOne({ _id: orderId }, { $set: { status: 'cancelled', completedAt: null } });
  assert.equal((await photoOf(customer, orderId)).status, 403);
});

test('a driver without a photo: the order says so and the photo answers 404', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, offerId } = await orderWithOffer(customer, driver);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);

  const tracked = (await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body;
  assert.equal(tracked.providerHasPhoto, false);
  assert.equal(tracked.providerVehiclePlate, '');
  const missing = await photoOf(customer, orderId);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.toString().includes('DRIVER_PHOTO_NOT_FOUND'), true);
});

test('the plate: a staff member with drivers.edit sets it, it is logged, and the customer sees it', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const { orderId, offerId } = await orderWithOffer(customer, driver);
  await customer.as(request(app).post(`/api/offers/${offerId}/accept`)).expect(200);
  const stored = await User.findById(driver.id).lean();

  const { id: staffId, staff } = await staffWith(['drivers.view', 'drivers.edit']);

  // Too long: refused, nothing saved.
  const tooLong = await staff.put(`/admin/drivers/${driver.id}/profile`, profileForm(stored, { vehiclePlate: 'x'.repeat(21) }));
  assert.equal(tooLong.body.success, false, tooLong.text);
  assert.equal((await User.findById(driver.id).lean()).vehiclePlate, '');

  const saved = await staff.put(`/admin/drivers/${driver.id}/profile`, profileForm(stored, { vehiclePlate: '  12-345-67  ' }));
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.body.success, true, saved.text);
  assert.equal(saved.body.driver.vehiclePlate, '12-345-67');
  assert.equal((await User.findById(driver.id).lean()).vehiclePlate, '12-345-67');

  // The dashboard's driver details carry it for the editor.
  const found = await staff.get(`/admin/drivers/search?id=${stored.publicId}`).expect(200);
  assert.equal(found.body.driver.vehiclePlate, '12-345-67');

  // The staff activity log: who changed it, from what to what.
  const entries = await activityOf(staffId, (entry) => entry.changes?.some((change) => change.field === 'vehiclePlate'));
  const entry = entries.find((item) => item.changes?.some((change) => change.field === 'vehiclePlate'));
  assert.ok(entry, 'the change is in the staff activity log');
  assert.equal(entry.permission, 'drivers.edit');
  assert.equal(String(entry.target.id), String(driver.id));
  const change = entry.changes.find((item) => item.field === 'vehiclePlate');
  assert.equal(change.label, 'رقم المركبة');
  assert.equal(change.to, '12-345-67');

  // The customer of the accepted order sees it.
  const tracked = (await customer.as(request(app).get(`/api/orders/${orderId}`)).expect(200)).body;
  assert.equal(tracked.providerVehiclePlate, '12-345-67');
  const offers = (await customer.as(request(app).get(`/api/offers/order/${orderId}`)).expect(200)).body;
  assert.equal(acceptedProvider(offers).vehiclePlate, '12-345-67');

  // A form that does not send the plate keeps it.
  const kept = await staff.put(`/admin/drivers/${driver.id}/profile`, profileForm(stored, {}));
  assert.equal(kept.body.success, true, kept.text);
  assert.equal((await User.findById(driver.id).lean()).vehiclePlate, '12-345-67');
});

test('a staff member who may only view drivers cannot set the plate', async () => {
  const driver = await account('provider');
  const stored = await User.findById(driver.id).lean();
  const { id: staffId, staff } = await staffWith(['drivers.view']);
  const refused = await staff.put(`/admin/drivers/${driver.id}/profile`, profileForm(stored, { vehiclePlate: '99-999-99' }));
  assert.equal(refused.status, 403, refused.text);
  assert.equal((await User.findById(driver.id).lean()).vehiclePlate, '');
  // The refused attempt is logged too.
  const entries = await activityOf(staffId, (entry) => entry.denied === true);
  assert.ok(entries.some((entry) => entry.denied === true && entry.permission === 'drivers.edit'));
});
