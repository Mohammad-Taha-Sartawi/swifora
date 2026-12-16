// A store's working hours (ساعات الدوام, 2026-12-12): the store sets them in
// its app, customers see them on its page and, while it is closed, when it
// opens next (on the lists too); the team reads them in the store's file.
// Without the automatic switch (integration/work-hours.integration.js),
// saving hours never opens or closes the store. The real app
// routes and the dashboard's store file, on a real MongoDB (in-memory
// replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-hours';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-hours';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { nextOpening } = require('../src/services/storeHours');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const PASSWORD = 'Olive!Branch2026#Store';
const RAMALLAH = 'رام الله والبيرة';

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_hours'));
  await Promise.all([
    Admin.createIndexes(),
    User.createIndexes(),
    Store.createIndexes(),
    StoreSection.createIndexes(),
    AppFeature.createIndexes(),
  ]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(emptyBody);
  app.use(cookieParser());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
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
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all([Admin, User, Store, StoreSection, AppFeature]
    .map((model) => model.collection.deleteMany({})));
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.9.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@hours.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(90000 + accountCount),
  });
}

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

async function makeStore({ open = false } = {}) {
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مطاعم' },
    { $setOnInsert: { name: 'مطاعم' } },
    { upsert: true, returnDocument: 'after' },
  );
  const user = await account('store');
  const store = await Store.create({
    userId: user._id,
    name: 'مطعم الزيتون',
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open,
  });
  return { store, section, token: await signIn(user) };
}

async function ownerBrowser() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const signedIn = await agent.post('/admin/login').type('form').send({ identifier: OWNER_EMAIL, password: OWNER_PASSWORD, _csrf: csrf });
  assert.equal(signedIn.status, 302, signedIn.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  return { get: (url) => agent.get(url).set('Accept', 'application/json').set('x-csrf-token', token) };
}

const bearer = (call, token) => call.set('Authorization', `Bearer ${token}`);
const saveHours = (token, hours) => bearer(request(app).put('/api/stores/me/hours'), token).send({ hours });

const range = (from, to) => ({ from, to });
const week = (days = {}) => Array.from({ length: 7 }, (_, index) => days[index] || []);
// Every day from midnight: the next opening is always tomorrow 00:00.
const EVERY_DAY = week(Object.fromEntries(Array.from({ length: 7 }, (_, index) => [index, [range('00:00', '23:00')]])));

/** The answer must match nextOpening just before or just after it (midnight may pass). */
async function expectNextOpening(call, read) {
  const before = nextOpening(EVERY_DAY);
  const res = await call;
  const after = nextOpening(EVERY_DAY);
  const value = read(res);
  assert.ok(
    JSON.stringify(value) === JSON.stringify(before) || JSON.stringify(value) === JSON.stringify(after),
    `${JSON.stringify(value)} vs ${JSON.stringify(before)}`,
  );
  assert.equal(value.daysAhead, 1);
  assert.equal(value.time, '00:00');
  return res;
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('a store saves its hours, reads them back, and its open switch does not move', async () => {
  const { store, token } = await makeStore({ open: false });

  // Not set at first.
  const fresh = await bearer(request(app).get('/api/stores/me'), token).expect(200);
  assert.equal(fresh.body.store.hours, null);

  const sent = week({
    0: [range('16:00', '23:00'), range('09:00', '13:00')],
    3: [range('18:00', '02:00')],
  });
  const saved = await saveHours(token, sent).expect(200);
  // Sorted by start; everything else closed.
  assert.deepEqual(saved.body.hours[0], [range('09:00', '13:00'), range('16:00', '23:00')]);
  assert.deepEqual(saved.body.hours[3], [range('18:00', '02:00')]);
  assert.deepEqual(saved.body.hours[1], []);

  const me = await bearer(request(app).get('/api/stores/me'), token).expect(200);
  assert.deepEqual(me.body.store.hours, saved.body.hours);
  // Without the automatic switch they only show.
  assert.equal(me.body.store.autoOpen, false);
  assert.equal(me.body.store.open, false);
  assert.equal((await Store.findById(store._id).lean()).open, false);
  await bearer(request(app).put('/api/stores/me/open'), token).send({ open: true }).expect(200);
  await saveHours(token, week()).expect(200);
  assert.equal((await Store.findById(store._id).lean()).open, true);

  // null clears them.
  assert.deepEqual((await saveHours(token, null).expect(200)).body, { hours: null, auto: false, open: true });
  assert.equal((await Store.findById(store._id).lean()).hours, null);
});

test('hours that are not valid are refused and the saved ones stay', async () => {
  const { store, token } = await makeStore();
  await saveHours(token, week({ 1: [range('08:00', '16:00')] })).expect(200);

  const refused = [
    week().slice(0, 6),
    week({ 0: [range('09:00', '09:00')] }),
    week({ 0: [range('9:00', '17:00')] }),
    week({ 0: [range('06:00', '08:00'), range('09:00', '11:00'), range('12:00', '14:00')] }),
    'always',
  ];
  for (const hours of refused) {
    const res = await saveHours(token, hours);
    assert.equal(res.status, 400, JSON.stringify(hours));
    assert.equal(res.body.code, 'INVALID_HOURS');
  }
  const overlap = await saveHours(token, week({ 0: [range('09:00', '14:00'), range('13:00', '18:00')] }));
  assert.deepEqual([overlap.status, overlap.body.code, overlap.body.error], [400, 'INVALID_HOURS', 'فترتا الدوام في اليوم نفسه متداخلتان.']);
  // No body at all.
  assert.equal((await bearer(request(app).put('/api/stores/me/hours'), token)).status, 400);

  assert.deepEqual((await Store.findById(store._id).lean()).hours[1], [range('08:00', '16:00')]);
});

test('only the signed-in store sets its hours', async () => {
  const customer = await account('customer');
  const customerToken = await signIn(customer);
  assert.equal((await saveHours(customerToken, week())).status, 403);
  assert.equal((await request(app).put('/api/stores/me/hours').send({ hours: week() })).status, 401);
});

test('customers see the hours on the store page and, while it is closed, when it opens next', async () => {
  const { store, section, token: storeToken } = await makeStore({ open: false });
  const customer = await account('customer');
  const token = await signIn(customer);
  const page = () => bearer(request(app).get(`/api/stores/${store._id}`), token);
  const list = () => bearer(request(app).get('/api/stores/list'), token)
    .query({ sectionId: String(section._id), governorate: RAMALLAH });

  // No hours: nothing to show.
  const bare = await page().expect(200);
  assert.equal(bare.body.store.hours, null);
  assert.equal(bare.body.store.nextOpening, null);
  assert.equal((await list().expect(200)).body.stores[0].nextOpening, null);

  await saveHours(storeToken, EVERY_DAY).expect(200);
  const shown = await expectNextOpening(page().expect(200), (res) => res.body.store.nextOpening);
  assert.deepEqual(shown.body.store.hours, EVERY_DAY);
  const listed = await expectNextOpening(list().expect(200), (res) => res.body.stores[0].nextOpening);
  // The list carries the next opening only, not the whole week.
  assert.equal(listed.body.stores[0].hours, undefined);

  // Open: no «يفتح ...» line, the hours still on its page.
  await bearer(request(app).put('/api/stores/me/open'), storeToken).send({ open: true }).expect(200);
  const open = await page().expect(200);
  assert.equal(open.body.store.nextOpening, null);
  assert.deepEqual(open.body.store.hours, EVERY_DAY);
  assert.equal((await list().expect(200)).body.stores[0].nextOpening, null);

  // Frozen for unpaid dues: it cannot open, so no time is promised.
  await Store.updateOne({ _id: store._id }, { $set: { open: false, 'billing.frozenAt': new Date() } });
  assert.equal((await page().expect(200)).body.store.nextOpening, null);
});

test('the team reads the hours in the store file', async () => {
  const owner = await ownerBrowser();
  const { store, token } = await makeStore();
  const before = await owner.get(`/admin/stores/${store._id}`).expect(200);
  assert.equal(before.body.store.hours, null);
  await saveHours(token, week({ 6: [range('20:00', '00:00')] })).expect(200);
  const file = await owner.get(`/admin/stores/${store._id}`).expect(200);
  assert.deepEqual(file.body.store.hours[6], [range('20:00', '00:00')]);
  assert.deepEqual(file.body.store.hours[0], []);
});
