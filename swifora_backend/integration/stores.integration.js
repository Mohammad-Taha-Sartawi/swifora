// The stores, stage 1 (docs/stores/requirements.md): the dashboard switches
// the feature on, adds the sections of the تسوّق page, and approves or
// refuses the stores that sign up from the app (as for drivers). A store
// under review is told so when it signs in; once approved it signs in as a
// store and reads its own details. A real sign-in to the dashboard (session
// cookie, CSRF token, the permission check) and the real app routes, on a
// real MongoDB (in-memory replica set: approval is one transaction) and a
// private pictures folder.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-stores';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-stores';
const IMAGES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-store-images-'));
process.env.STORE_IMAGES_DIR = IMAGES_DIR;

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const PendingStore = require('../src/models/PendingStore');
const RejectedSignup = require('../src/models/RejectedSignup');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const AppFeature = require('../src/models/AppFeature');
const StaffActivity = require('../src/models/StaffActivity');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'stores-staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const STORE_PASSWORD = 'Olive!Branch2026#Store';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_stores'));
  await Promise.all([
    Admin.createIndexes(),
    User.createIndexes(),
    PendingStore.createIndexes(),
    Store.createIndexes(),
    StoreSection.createIndexes(),
    AppFeature.createIndexes(),
    StaffActivity.createIndexes(),
  ]);

  // The app and the dashboard as src/index.js mounts them.
  app = express();
  // Each app request comes from its own address: the sign-up and sign-in
  // limits count per address.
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
  app.use('/api/stores', require('../src/routes/storeCatalog'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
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
  if (replSet) await replSet.stop();
  fs.rmSync(IMAGES_DIR, { recursive: true, force: true });
});

beforeEach(async () => {
  await Promise.all([
    Admin.collection.deleteMany({}),
    User.collection.deleteMany({}),
    PendingStore.collection.deleteMany({}),
    RejectedSignup.collection.deleteMany({}),
    Store.collection.deleteMany({}),
    StoreSection.collection.deleteMany({}),
    AppFeature.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
  ]);
  for (const name of fs.readdirSync(IMAGES_DIR)) fs.rmSync(path.join(IMAGES_DIR, name), { force: true });
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
}

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const signedIn = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(signedIn.status, 302, signedIn.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url) => agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
  return {
    html: page.text,
    get: (url) => call('get', url),
    put: (url, body = {}) => call('put', url).send(body),
    post: (url, body = {}) => call('post', url).send(body),
    del: (url, body) => (body ? call('delete', url).send(body) : call('delete', url)),
    /** The section form as main.js sends it (FormData). */
    section: (method, url, { name, sortOrder = '0', active = 'true', image, formKind } = {}) => {
      let req = call(method, url).field('name', name).field('sortOrder', sortOrder).field('active', active);
      if (formKind !== undefined) req = req.field('formKind', formKind);
      if (image) req = req.attach('image', image, { filename: 'section.jpg', contentType: 'image/jpeg' });
      return req;
    },
  };
}

async function ownerBrowser() {
  await seedOwner();
  return browser(OWNER_EMAIL, OWNER_PASSWORD);
}

async function createStaff(owner, permissions) {
  const created = await owner.post('/admin/staff', { fullName: 'موظف المتاجر', email: STAFF_EMAIL, permissions });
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

async function openWithSection(owner, name = 'مطاعم') {
  const added = await owner.section('post', '/admin/stores/sections', { name, image: JPEG });
  assert.equal(added.status, 201, added.text);
  return (await StoreSection.findOne({ name }).lean())._id;
}

let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.7.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let storeCount = 0;
/** A store's sign-up from the app: the multipart form, with no picture (a
 * store has none); [logo] sends one as an older app did. */
function registerStore(fields = {}, { logo = null } = {}) {
  storeCount += 1;
  const values = {
    ownerName: 'صاحب المتجر',
    email: `store${storeCount}@example.test`,
    password: STORE_PASSWORD,
    storeName: `مطعم الزيتون ${storeCount}`,
    description: 'مشاوي وسلطات',
    phone: '0599123456',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    lat: '31.9038',
    lng: '35.2034',
    privacyPolicy: 'true',
    ...fields,
  };
  let req = request(app).post('/api/stores/register').set('X-Forwarded-For', from());
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) req = req.field(key, String(value));
  }
  if (logo) req = req.attach('logo', logo, { filename: 'logo.png', contentType: 'image/png' });
  return { req, values };
}

const storeLogin = (email, password = STORE_PASSWORD) => request(app)
  .post('/api/auth/login')
  .set('X-Forwarded-For', from())
  .send({ email, password, role: 'store' });

const storedImages = () => fs.readdirSync(IMAGES_DIR).sort();

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
// The owner (2026-12-12): the stores are always on, for everyone; the
// dashboard has no switch.
test('the stores are always on: the app sees the sections; the dashboard has no switch', async () => {
  assert.deepEqual((await request(app).get('/api/stores/status').expect(200)).body, { enabled: true });
  await StoreSection.create({ name: 'مطاعم' });
  const sections = (await request(app).get('/api/stores/sections').expect(200)).body;
  assert.equal(sections.enabled, true);
  assert.deepEqual(sections.sections.map((section) => section.name), ['مطاعم']);
  const owner = await ownerBrowser();
  await owner.get('/admin/stores/feature').expect(404);
  await owner.put('/admin/stores/feature', { enabled: false }).expect(404);
  assert.doesNotMatch(owner.html, /storeFeatureBar|المتاجر في التطبيق/);
});

test('a store signs up, waits for review, is approved in the dashboard and signs in as a store', async () => {
  const owner = await ownerBrowser();
  // The dashboard has the three store pages and the sign-ups badge.
  assert.match(owner.html, /id="page-stores"/);
  assert.match(owner.html, /id="page-store-requests"/);
  assert.match(owner.html, /id="page-store-sections"/);
  assert.match(owner.html, /id="storeRequestsBadge"/);

  const sectionId = await openWithSection(owner);
  const sections = await request(app).get('/api/stores/sections').expect(200);
  assert.equal(sections.body.enabled, true);
  assert.equal(sections.body.sections.length, 1);
  assert.equal(sections.body.sections[0].name, 'مطاعم');
  assert.match(sections.body.sections[0].imageUrl, /^\/uploads\/stores\/[0-9a-f-]{36}\.jpg$/);

  const { req, values } = registerStore({ sectionId: String(sectionId), email: 'Olive.Store@Example.test' });
  const signedUp = await req;
  assert.equal(signedUp.status, 201, signedUp.text);
  assert.equal(signedUp.body.pending, true);
  assert.equal(storedImages().length, 1, 'only the section picture: a store has none');

  // Before approval: "under review", not "wrong password".
  const waiting = await storeLogin('olive.store@example.test');
  assert.equal(waiting.status, 200, waiting.text);
  assert.equal(waiting.body.code, 'ACCOUNT_PENDING_APPROVAL');
  assert.equal(waiting.body.token, undefined);

  const requests = await owner.get('/admin/stores/requests').expect(200);
  assert.equal(requests.body.length, 1);
  const [pending] = requests.body;
  assert.equal(pending.storeName, values.storeName);
  assert.equal(pending.email, 'olive.store@example.test');
  assert.equal(pending.sectionName, 'مطاعم');
  assert.deepEqual(pending.location, { lat: 31.9038, lng: 35.2034 });
  assert.equal(pending.password, undefined);

  const approved = await owner.post(`/admin/stores/requests/${pending.id}/approve`);
  assert.equal(approved.body.success, true, approved.text);
  assert.equal(await PendingStore.countDocuments(), 0);
  assert.equal((await owner.get('/admin/stores/requests').expect(200)).body.length, 0);

  const listed = await owner.get('/admin/stores').expect(200);
  assert.equal(listed.body.total, 1);
  assert.equal(listed.body.stores[0].name, values.storeName);
  assert.equal(listed.body.stores[0].email, 'olive.store@example.test');
  assert.equal(listed.body.stores[0].status, 'active');

  const signedIn = await storeLogin('olive.store@example.test');
  assert.equal(signedIn.status, 200, signedIn.text);
  assert.equal(typeof signedIn.body.token, 'string');
  assert.equal(signedIn.body.user.role, 'store');

  const me = await request(app).get('/api/stores/me').set('Authorization', `Bearer ${signedIn.body.token}`).expect(200);
  assert.equal(me.body.store.name, values.storeName);
  assert.equal(me.body.store.sectionName, 'مطاعم');
  assert.equal(me.body.store.ownerName, 'صاحب المتجر');
  assert.equal(me.body.store.phone, '0599123456');
  assert.equal(me.body.store.logoUrl, undefined);

  // The store's account is not a customer's or a driver's.
  const asCustomer = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: 'olive.store@example.test', password: STORE_PASSWORD, role: 'customer' });
  assert.equal(asCustomer.status, 400);
});

// The owner (2026-12-12): «إضافة متجر» as «إضافة سائق»: made active at once.
test('a store added from the dashboard is active at once; its owner signs in and must change the password', async () => {
  const owner = await ownerBrowser();
  const sectionId = await openWithSection(owner);
  // The button shows with the stores (main.js shows it on its tabs only).
  assert.match(owner.html, /data-subject-action="add-store" data-action-pages="stores store-requests"/);
  assert.match(owner.html, /data-subject-action="add-driver" data-action-pages="drivers pending-providers"/);
  assert.match(owner.html, /id="page-add-store"/);
  const form = {
    storeName: 'مطعم الزيتون', sectionId: String(sectionId), ownerName: 'سامر خليل', phone: '0599111222',
    email: 'zaytoon@example.test', password: 'Olive!Tree2026#Shop', passwordConfirm: 'Olive!Tree2026#Shop',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', commissionPlan: 'per_order',
    location: 'https://www.google.com/maps/place/x/@31.9,35.2,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d31.90385!4d35.20542',
  };
  for (const [change, message] of [
    [{ location: 'https://maps.app.goo.gl/abc' }, /موقع المتجر غير مفهوم/],
    [{ location: '0, 0' }, /موقع المتجر غير مفهوم/],
    [{ passwordConfirm: 'Other!Tree2026#Shop' }, /غير متطابقتين/],
    [{ sectionId: '' }, /اختر قسم المتجر/],
    [{ area: 'Nowhere' }, /اختر المحافظة/],
  ]) {
    const refused = await owner.post('/admin/stores', { ...form, ...change }).expect(400);
    assert.match(refused.body.message, message);
  }
  const added = await owner.post('/admin/stores', form).expect(200);
  assert.equal(added.body.success, true, added.text);
  const store = await Store.findById(added.body.id).lean();
  assert.deepEqual([store.name, store.location.lat, store.location.lng, store.phone], ['مطعم الزيتون', 31.90385, 35.20542, '0599111222']);
  const account = await User.findById(store.userId).lean();
  assert.deepEqual([account.role, account.status, account.mustChangePassword], ['store', 'active', true]);
  const signedIn = await storeLogin('zaytoon@example.test', 'Olive!Tree2026#Shop').expect(200);
  assert.equal(signedIn.body.user.mustChangePassword, true);
  // Plain coordinates too; the same email or number is refused.
  await owner.post('/admin/stores', form).expect(409);
  await owner.post('/admin/stores', { ...form, email: 'other@example.test' }).expect(409);
  const second = await owner.post('/admin/stores', {
    ...form, email: 'sea@example.test', phone: '0599111333', storeName: 'مخبز البحر', location: '31.50, 34.45',
  }).expect(200);
  assert.equal((await Store.findById(second.body.id).lean()).location.lat, 31.5);
  // In the staff log, with the store's name.
  let logged = null;
  for (let i = 0; i < 20 && !logged; i += 1) {
    logged = await StaffActivity.findOne({ action: 'إضافة متجر' }).lean();
    if (!logged) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(logged.target.kind, 'store');

  // Only an account allowed to add stores.
  const viewer = await createStaff(owner, ['stores.view']);
  await viewer.post('/admin/stores', { ...form, email: 'x@example.test', phone: '0599111444' }).expect(403);
});

test('the sections keep the order they were added in; a number sent is ignored', async () => {
  const owner = await ownerBrowser();
  for (const name of ['مطاعم', 'صيدليات', 'بقالة']) {
    const added = await owner.section('post', '/admin/stores/sections', { name, sortOrder: '9' });
    assert.equal(added.status, 201, added.text);
  }
  const listed = (await owner.get('/admin/stores/sections').expect(200)).body;
  assert.deepEqual(listed.map((section) => [section.name, section.sortOrder]), [['مطاعم', 0], ['صيدليات', 1], ['بقالة', 2]]);
  const pharmacies = listed[1];
  await owner.section('put', `/admin/stores/sections/${pharmacies.id}`, { name: 'صيدليات', sortOrder: '0' }).expect(200);
  const shown = (await request(app).get('/api/stores/sections').expect(200)).body.sections.map((section) => section.name);
  assert.deepEqual(shown, ['مطاعم', 'صيدليات', 'بقالة']);
});

test('a refused sign-up is deleted and told why; the email can sign up again', async () => {
  const owner = await ownerBrowser();
  const sectionId = await openWithSection(owner);
  const { req } = registerStore({ sectionId: String(sectionId), email: 'again@example.test' });
  assert.equal((await req).status, 201);

  const [pending] = (await owner.get('/admin/stores/requests').expect(200)).body;
  // A reason is required: it reaches the owner.
  const noReason = await owner.del(`/admin/stores/requests/${pending.id}/reject`);
  assert.equal(noReason.status, 400);
  assert.equal(await PendingStore.countDocuments(), 1);
  const refused = await owner.del(`/admin/stores/requests/${pending.id}/reject`, { reason: 'الموقع خارج مناطق الخدمة' });
  assert.equal(refused.body.success, true, refused.text);
  assert.equal(await PendingStore.countDocuments(), 0);

  // The owner is told why, not "wrong password"; a stranger is not.
  const loginAfter = await storeLogin('again@example.test');
  assert.equal(loginAfter.status, 403);
  assert.equal(loginAfter.body.code, 'SIGNUP_REJECTED');
  assert.match(loginAfter.body.error, /الموقع خارج مناطق الخدمة/);
  const stranger = await storeLogin('again@example.test', 'not-the-password-1');
  assert.equal(stranger.status, 400);
  assert.equal(stranger.body.code, 'INVALID_CREDENTIALS');

  const second = registerStore({ sectionId: String(sectionId), email: 'again@example.test' });
  assert.equal((await second.req).status, 201);
  // Waiting for review again: no longer refused.
  const waiting = await storeLogin('again@example.test');
  assert.equal(waiting.body.code, 'ACCOUNT_PENDING_APPROVAL');
  assert.equal(await RejectedSignup.countDocuments(), 0);
});

test('a store has no picture: one an older app sends is neither stored nor shown', async () => {
  const owner = await ownerBrowser();
  const sectionId = String(await openWithSection(owner));
  const { req } = registerStore({ sectionId, email: 'old.app@example.test' }, { logo: PNG });
  assert.equal((await req).status, 201);
  assert.equal(storedImages().length, 1, 'only the section picture');
  assert.equal((await PendingStore.findOne({ email: 'old.app@example.test' }).lean()).logoUrl, '');

  const [pending] = (await owner.get('/admin/stores/requests').expect(200)).body;
  assert.equal(pending.logoUrl, undefined);
  const approved = await owner.post(`/admin/stores/requests/${pending.id}/approve`);
  assert.equal(approved.body.success, true, approved.text);
  const [listed] = (await owner.get('/admin/stores').expect(200)).body.stores;
  assert.equal(listed.logoUrl, undefined);
});

// The owner (2026-12-17): the sign-up is an ordinary page, never closed for
// want of sections; the team picks the section on approval.
test('with no section at all a store signs up with what it sells; the team picks its section on approval', async () => {
  assert.equal(await StoreSection.countDocuments(), 0);
  const { req } = registerStore({ sectionNote: '  بيع منقوشة وفطاير  ', email: 'no.section@example.test' });
  assert.equal((await req).status, 201);
  const saved = await PendingStore.findOne({ email: 'no.section@example.test' }).lean();
  assert.equal(saved.sectionId, null);
  assert.equal(saved.sectionNote, 'بيع منقوشة وفطاير');

  const owner = await ownerBrowser();
  const [pending] = (await owner.get('/admin/stores/requests').expect(200)).body;
  assert.equal(pending.sectionId, '');
  assert.equal(pending.sectionName, '');
  assert.equal(pending.sectionNote, 'بيع منقوشة وفطاير');

  // Not without a section: it could not be found in تسوّق.
  const refused = await owner.post(`/admin/stores/requests/${pending.id}/approve`);
  assert.equal(refused.status, 400);
  assert.equal(refused.body.code, 'SECTION_REQUIRED');
  assert.equal((await owner.post(`/admin/stores/requests/${pending.id}/approve`, { sectionId: 'nope' })).status, 400);

  const bakery = await StoreSection.create({ name: 'مخابز' });
  const approved = await owner.post(`/admin/stores/requests/${pending.id}/approve`, { sectionId: String(bakery._id) });
  assert.equal(approved.status, 200, approved.text);
  const store = await Store.findOne({ name: saved.storeName }).lean();
  assert.equal(String(store.sectionId), String(bakery._id));
  assert.equal((await storeLogin('no.section@example.test')).status, 200);
});

test('the store picked a section: the team may approve it as it is or move it', async () => {
  const owner = await ownerBrowser();
  const sectionId = String(await openWithSection(owner));
  const other = await StoreSection.create({ name: 'حلويات' });
  assert.equal((await registerStore({ sectionId, email: 'moved@example.test', phone: '0599123401' }).req).status, 201);
  assert.equal((await registerStore({ sectionId, email: 'kept2@example.test', phone: '0599123402' }).req).status, 201);
  const list = (await owner.get('/admin/stores/requests').expect(200)).body;
  const moved = list.find((row) => row.email === 'moved@example.test');
  const kept = list.find((row) => row.email === 'kept2@example.test');
  assert.equal(moved.sectionId, sectionId);
  assert.equal((await owner.post(`/admin/stores/requests/${kept.id}/approve`)).status, 200);
  assert.equal((await owner.post(`/admin/stores/requests/${moved.id}/approve`, { sectionId: String(other._id) })).status, 200);
  const stores = await Store.find({}).lean();
  const sectionOf = (name) => String(stores.find((row) => row.name === name).sectionId);
  assert.equal(sectionOf(kept.storeName), sectionId);
  assert.equal(sectionOf(moved.storeName), String(other._id));
});

test('the sign-up checks every field and keeps no picture of a refused form', async () => {
  const owner = await ownerBrowser();
  const sectionId = String(await openWithSection(owner));
  const hidden = await StoreSection.create({ name: 'مخابز', active: false });

  const cases = [
    [{ sectionId, ownerName: '' }, {}, 'INVALID_NAME'],
    [{ sectionId, email: 'not-an-email' }, {}, 'INVALID_EMAIL'],
    [{ sectionId, password: 'short' }, {}, 'PASSWORD_POLICY'],
    [{ sectionId, storeName: 'ا' }, {}, 'INVALID_STORE_NAME'],
    [{ sectionId, description: 'و'.repeat(301) }, {}, 'INVALID_DESCRIPTION'],
    [{ sectionId, phone: '12' }, {}, 'INVALID_PHONE'],
    [{ sectionId, area: 'Nowhere' }, {}, 'INVALID_AREA'],
    [{ sectionId, lat: '0', lng: '0' }, {}, 'INVALID_LOCATION'],
    [{ sectionId, privacyPolicy: 'false' }, {}, 'PRIVACY_POLICY_REQUIRED'],
    [{ sectionId: String(hidden._id) }, {}, 'INVALID_SECTION'],
    [{ sectionId: 'nope' }, {}, 'INVALID_SECTION'],
    // No section and nothing said about what it sells.
    [{}, {}, 'SECTION_NOTE_REQUIRED'],
    [{ sectionNote: 'ا' }, {}, 'SECTION_NOTE_REQUIRED'],
  ];
  for (const [fields, options, code] of cases) {
    const { req } = registerStore(fields, options);
    const res = await req;
    assert.equal(res.status, 400, `${code}: ${res.text}`);
    assert.equal(res.body.code, code, res.text);
  }
  assert.equal(await PendingStore.countDocuments(), 0);
  assert.equal(storedImages().length, 1, 'only the section picture');
});

test('an email already used by an account or waiting for review cannot sign a store up', async () => {
  const owner = await ownerBrowser();
  const sectionId = String(await openWithSection(owner));
  await User.create({
    fullName: 'زبون',
    email: 'taken@example.test',
    password: await bcrypt.hash('x', 4),
    role: 'customer',
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: '91001',
    phoneNumbers: [{ number: '0599111111', primary: true }],
  });
  const taken = await registerStore({ sectionId, email: 'taken@example.test' }).req;
  assert.equal(taken.status, 400);
  assert.equal(taken.body.code, 'EMAIL_IN_USE');

  assert.equal((await registerStore({ sectionId, email: 'twice@example.test' }).req).status, 201);
  const twice = await registerStore({ sectionId, email: 'twice@example.test' }).req;
  assert.equal(twice.status, 400);
  assert.equal(twice.body.code, 'EMAIL_PENDING');

  // A customer's sign-up cannot take the email a store waits with.
  const customer = await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'Integration Customer',
    email: 'twice@example.test',
    phone: '0599000002',
    password: STORE_PASSWORD,
    role: 'customer',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    privacyPolicy: true,
  });
  assert.equal(customer.status, 400, customer.text);
  assert.equal(await User.countDocuments({ email: 'twice@example.test' }), 0);

  // A store does not sign up through the customers' and drivers' route.
  const wrongRoute = await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'Store Owner',
    email: 'wrong-route@example.test',
    phone: '0599000003',
    password: STORE_PASSWORD,
    role: 'store',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    privacyPolicy: true,
  });
  assert.equal(wrongRoute.status, 400);
  assert.equal(wrongRoute.body.error, 'Invalid registration role');
});

test('sections: add, rename with a new picture, hide; one with stores is not deleted', async () => {
  const owner = await ownerBrowser();
  const sectionId = await openWithSection(owner, 'مطاعم');
  const [firstPicture] = storedImages();

  const duplicate = await owner.section('post', '/admin/stores/sections', { name: ' مطاعم ' });
  assert.equal(duplicate.status, 409, duplicate.text);
  const tooShort = await owner.section('post', '/admin/stores/sections', { name: 'م' });
  assert.equal(tooShort.status, 400);

  const renamed = await owner.section('put', `/admin/stores/sections/${sectionId}`, {
    name: 'مطاعم ومشاوي',
    image: JPEG,
  });
  assert.equal(renamed.body.success, true, renamed.text);
  assert.equal(storedImages().length, 1, 'the old picture is deleted');
  assert.notEqual(storedImages()[0], firstPicture);

  assert.equal((await registerStore({ sectionId: String(sectionId) }).req).status, 201);
  const listed = await owner.get('/admin/stores/sections').expect(200);
  assert.equal(listed.body[0].name, 'مطاعم ومشاوي');
  // The order is automatic: the order of adding (owner, 2026-12-12).
  assert.equal(listed.body[0].sortOrder, 0);
  assert.equal(listed.body[0].pending, 1);

  const kept = await owner.del(`/admin/stores/sections/${sectionId}`);
  assert.equal(kept.status, 409, kept.text);
  assert.equal(await StoreSection.countDocuments(), 1);

  const hidden = await owner.section('put', `/admin/stores/sections/${sectionId}`, { name: 'مطاعم ومشاوي', active: 'false' });
  assert.equal(hidden.body.success, true, hidden.text);
  assert.deepEqual((await request(app).get('/api/stores/sections').expect(200)).body.sections, []);

  const empty = await owner.section('post', '/admin/stores/sections', { name: 'صيدليات' });
  assert.equal(empty.status, 201);
  const emptyId = (await StoreSection.findOne({ name: 'صيدليات' }).lean())._id;
  const deleted = await owner.del(`/admin/stores/sections/${emptyId}`);
  assert.equal(deleted.body.success, true, deleted.text);
});

test('a staff member who may only view sees the stores pages but cannot approve, refuse, edit sections or switch', async () => {
  const owner = await ownerBrowser();
  const sectionId = await openWithSection(owner);
  assert.equal((await registerStore({ sectionId: String(sectionId) }).req).status, 201);
  const staff = await createStaff(owner, ['stores.view']);

  assert.equal((await staff.get('/admin/stores/requests')).status, 200);
  assert.equal((await staff.get('/admin/stores/sections')).status, 200);
  assert.equal((await staff.get('/admin/stores')).status, 200);

  const [pending] = (await staff.get('/admin/stores/requests')).body;
  assert.equal((await staff.post(`/admin/stores/requests/${pending.id}/approve`)).status, 403);
  assert.equal((await staff.del(`/admin/stores/requests/${pending.id}/reject`)).status, 403);
  assert.equal((await staff.section('post', '/admin/stores/sections', { name: 'مخابز' })).status, 403);
  assert.equal((await staff.del(`/admin/stores/sections/${sectionId}`)).status, 403);
  assert.equal(await PendingStore.countDocuments(), 1);
  assert.equal(await StoreSection.countDocuments(), 1);
  assert.equal((await request(app).get('/api/stores/status')).body.enabled, true);

  // With stores.approve the same request goes through.
  const another = await createStaffWithApproval(owner);
  const approved = await another.post(`/admin/stores/requests/${pending.id}/approve`);
  assert.equal(approved.body.success, true, approved.text);
});

async function createStaffWithApproval(owner) {
  const email = 'stores-approver@example.test';
  const created = await owner.post('/admin/staff', { fullName: 'موظف القبول', email, permissions: ['stores.view', 'stores.approve'] });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary,
    newPassword: STAFF_PASSWORD,
    confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

test('an approval whose email was taken meanwhile is refused and the request kept', async () => {
  const owner = await ownerBrowser();
  const sectionId = await openWithSection(owner);
  assert.equal((await registerStore({ sectionId: String(sectionId), email: 'race@example.test' }).req).status, 201);
  // Written straight to the database: the sign-up routes would refuse it.
  await User.create({
    fullName: 'زبون',
    email: 'race@example.test',
    password: await bcrypt.hash('x', 4),
    role: 'customer',
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: '91002',
    phoneNumbers: [{ number: '0599222222', primary: true }],
  });
  const [pending] = (await owner.get('/admin/stores/requests')).body;
  const refused = await owner.post(`/admin/stores/requests/${pending.id}/approve`);
  assert.equal(refused.status, 409, refused.text);
  assert.equal(await PendingStore.countDocuments(), 1);
  assert.equal(await Store.countDocuments(), 0);
});

// ------------------------------------------------------------------
// Stage 2: the customer's تسوّق and the store's open/closed switch
// ------------------------------------------------------------------
const CUSTOMER_PASSWORD = 'Fig!Garden2026#Customer';
const RAMALLAH = 'رام الله والبيرة';

let accountCount = 0;
async function account(role, { status = 'active', deleted = false, password = STORE_PASSWORD } = {}) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@browse.example.test`,
    password: await bcrypt.hash(password, 4),
    role,
    status,
    deleted,
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(70000 + accountCount),
  });
}

async function shop(section, name, { governorate = RAMALLAH, open, owner } = {}) {
  const user = owner || await account('store');
  return Store.create({
    userId: user._id,
    name,
    sectionId: section._id,
    phone: '0599123456',
    governorate,
    area: 'Al-Bireh',
    location: { lat: 31.9, lng: 35.2 },
    description: `وصف ${name}`,
    ...(open === undefined ? {} : { open }),
  });
}

async function signIn(user, role, password) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password, role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

const browse = (token, query) => request(app).get('/api/stores/list').query(query).set('Authorization', `Bearer ${token}`);

test('a customer browses a section: their governorate first, a search looks everywhere, open stores first', async () => {
  const food = await StoreSection.create({ name: 'مطاعم' });
  const bakeries = await StoreSection.create({ name: 'مخابز' });
  const zaytoon = await shop(food, 'مطعم الزيتون', { open: true });
  await shop(food, 'مطعم السنابل');
  const sea = await shop(food, 'مطعم البحر', { governorate: 'نابلس', open: true });
  await shop(bakeries, 'مخبز الأمل', { open: true });
  const blocked = await shop(food, 'مطعم موقوف', { open: true, owner: await account('store', { status: 'blocked' }) });
  await shop(food, 'مطعم محذوف', { open: true, owner: await account('store', { deleted: true }) });

  const customer = await account('customer', { password: CUSTOMER_PASSWORD });
  const token = await signIn(customer, 'customer', CUSTOMER_PASSWORD);

  // Each section says how many stores customers can find in it, in every
  // governorate, open or closed; blocked and deleted owners' are not counted.
  const counted = await request(app).get('/api/stores/sections').expect(200);
  assert.deepEqual(
    counted.body.sections.map((section) => [section.name, section.storesCount]),
    [['مطاعم', 3], ['مخابز', 1]],
  );

  const home = await browse(token, { sectionId: String(food._id), governorate: RAMALLAH }).expect(200);
  assert.equal(home.body.enabled, true);
  assert.equal(home.body.total, 2);
  assert.deepEqual(home.body.stores.map((store) => [store.name, store.open]), [['مطعم الزيتون', true], ['مطعم السنابل', false]]);
  assert.deepEqual(home.body.stores[0], {
    id: String(zaytoon._id),
    name: 'مطعم الزيتون',
    sectionId: String(food._id),
    sectionName: 'مطاعم',
    description: 'وصف مطعم الزيتون',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9, lng: 35.2 },
    open: true,
    // Open: no «يفتح ...» line (services/storeHours.js).
    nextOpening: null,
    // Nobody rated it yet.
    rating: { average: 0, count: 0 },
    // Its ID (its account's); not verified by the team yet.
    publicId: (await User.findById(zaytoon.userId).select('publicId').lean()).publicId,
    verified: false,
    // No approved logo or cover, no list of items (the official store).
    logoUrl: '',
    coverUrl: '',
    hasCatalog: false,
  });

  // Another governorate, then a search by name in every governorate.
  const nablus = await browse(token, { sectionId: String(food._id), governorate: 'نابلس' }).expect(200);
  assert.deepEqual(nablus.body.stores.map((store) => store.name), ['مطعم البحر']);
  // The app's list sends the governorate's English name.
  const english = await browse(token, { sectionId: String(food._id), governorate: 'Nablus' }).expect(200);
  assert.deepEqual(english.body.stores.map((store) => store.name), ['مطعم البحر']);
  const search = await browse(token, { sectionId: String(food._id), governorate: RAMALLAH, q: 'مطعم ال' }).expect(200);
  assert.deepEqual(search.body.stores.map((store) => store.name), ['مطعم البحر', 'مطعم الزيتون', 'مطعم السنابل']);
  const pattern = await browse(token, { sectionId: String(food._id), q: '.*' }).expect(200);
  assert.equal(pattern.body.total, 0);

  // One store as the customer opens it; a blocked owner's store is not shown.
  const one = await request(app).get(`/api/stores/${sea._id}`).set('Authorization', `Bearer ${token}`).expect(200);
  assert.equal(one.body.store.name, 'مطعم البحر');
  assert.equal(one.body.store.phone, undefined);
  await request(app).get(`/api/stores/${blocked._id}`).set('Authorization', `Bearer ${token}`).expect(404);
  await request(app).get('/api/stores/not-an-id').set('Authorization', `Bearer ${token}`).expect(404);

  // Only a customer browses.
  const storeToken = await signIn(await User.findById(zaytoon.userId), 'store', STORE_PASSWORD);
  assert.equal((await browse(storeToken, { sectionId: String(bakeries._id) })).status, 403);
  await request(app).get('/api/stores/list').query({ sectionId: String(bakeries._id) }).expect(401);

  // A hidden section shows nothing; an unknown one is refused.
  await StoreSection.updateOne({ _id: food._id }, { active: false });
  assert.equal((await browse(token, { sectionId: String(food._id) })).body.code, 'INVALID_SECTION');
  await request(app).get(`/api/stores/${zaytoon._id}`).set('Authorization', `Bearer ${token}`).expect(404);
  assert.equal((await browse(token, {})).status, 400);

});

test('the list comes in pages of 20', async () => {
  const food = await StoreSection.create({ name: 'مطاعم' });
  for (let n = 0; n < 21; n += 1) await shop(food, `مطعم ${String(n).padStart(2, '0')}`);
  const customer = await account('customer', { password: CUSTOMER_PASSWORD });
  const token = await signIn(customer, 'customer', CUSTOMER_PASSWORD);
  const page1 = await browse(token, { sectionId: String(food._id), governorate: RAMALLAH }).expect(200);
  assert.deepEqual([page1.body.stores.length, page1.body.total, page1.body.pages], [20, 21, 2]);
  const page2 = await browse(token, { sectionId: String(food._id), governorate: RAMALLAH, page: 2, pageSize: 100 }).expect(200);
  assert.deepEqual(page2.body.stores.map((store) => store.name), ['مطعم 20']);
});

test('a store opens and closes itself, starts closed, and customers see it', async () => {
  const owner = await ownerBrowser();
  const food = await StoreSection.create({ name: 'مطاعم' });
  const store = await shop(food, 'مطعم الزيتون');
  assert.equal((await Store.findById(store._id).lean()).open, false);
  const storeToken = await signIn(await User.findById(store.userId), 'store', STORE_PASSWORD);
  const customer = await account('customer', { password: CUSTOMER_PASSWORD });
  const customerToken = await signIn(customer, 'customer', CUSTOMER_PASSWORD);
  const setOpen = (token, body) => request(app).put('/api/stores/me/open').set('Authorization', `Bearer ${token}`).send(body);

  assert.equal((await setOpen(storeToken, { open: 'yes' })).status, 400);
  assert.deepEqual((await setOpen(storeToken, { open: true }).expect(200)).body, { open: true });
  const me = await request(app).get('/api/stores/me').set('Authorization', `Bearer ${storeToken}`).expect(200);
  assert.equal(me.body.store.open, true);
  const seen = await browse(customerToken, { sectionId: String(food._id), governorate: RAMALLAH }).expect(200);
  assert.equal(seen.body.stores[0].open, true);
  assert.equal((await owner.get('/admin/stores').expect(200)).body.stores[0].open, true);

  assert.deepEqual((await setOpen(storeToken, { open: false }).expect(200)).body, { open: false });
  assert.equal((await setOpen(customerToken, { open: true })).status, 403);
  assert.equal((await Store.findById(store._id).lean()).open, false);
});

test('the dashboard store list searches by store name (أ/ا, ة/ه alike), phone, ID or owner', async () => {
  const owner = await ownerBrowser();
  const sectionId = await openWithSection(owner);
  const approve = async (fields) => {
    const { req } = registerStore({ sectionId: String(sectionId), ...fields });
    assert.equal((await req).status, 201);
    const [pending] = (await owner.get('/admin/stores/requests').expect(200)).body;
    assert.equal((await owner.post(`/admin/stores/requests/${pending.id}/approve`)).body.success, true);
  };
  await approve({ storeName: 'حلويات الزهرة', ownerName: 'سامي عودة', email: 'zahra@example.test', phone: '0599111222' });
  await approve({ storeName: 'صيدلية أحمد', ownerName: 'ليلى ناصر', email: 'pharma@example.test', phone: '0568333444' });

  const names = async (q) => (await owner.get(`/admin/stores?q=${encodeURIComponent(q)}`).expect(200)).body.stores.map((s) => s.name).sort();
  assert.deepEqual(await names(''), ['حلويات الزهرة', 'صيدلية أحمد']);
  // The store's name, written either way.
  assert.deepEqual(await names('الزهره'), ['حلويات الزهرة']);
  assert.deepEqual(await names('احمد'), ['صيدلية أحمد']);
  // The store's phone, any way it is written.
  assert.deepEqual(await names('+970 568 333 444'), ['صيدلية أحمد']);
  // The owner's name, email or ID.
  assert.deepEqual(await names('سامي'), ['حلويات الزهرة']);
  assert.deepEqual(await names('pharma@example.test'), ['صيدلية أحمد']);
  const zahraOwner = await User.findOne({ email: 'zahra@example.test' }).lean();
  assert.deepEqual(await names(`ID ${zahraOwner.publicId}`), ['حلويات الزهرة']);
  // Nothing matching: an empty list, and the total says so.
  const none = await owner.get('/admin/stores?q=nothing-like-this').expect(200);
  assert.deepEqual(none.body.stores, []);
  assert.equal(none.body.total, 0);
  // A customer's account is not a store's owner.
  await User.create({ role: 'customer', fullName: 'سامي الزبون', email: 'sami.customer@example.test', phone: '0599000111', password: 'x'.repeat(60), status: 'active' });
  assert.deepEqual(await names('سامي'), ['حلويات الزهرة']);
});

test('each section gives its stores their own add-item form: guessed from its name, or picked by staff', async () => {
  const owner = await ownerBrowser();
  const kinds = (await owner.get('/admin/stores/section-kinds').expect(200)).body.kinds;
  assert.ok(kinds.some((kind) => kind.id === 'perfume' && kind.weight === false));
  assert.ok(kinds.some((kind) => kind.id === 'meat' && kind.weight === true));
  assert.equal(kinds.at(-1).id, 'general');

  const perfumeId = await openWithSection(owner, 'عطور وتجميل');
  const listed = (await owner.get('/admin/stores/sections').expect(200)).body;
  assert.deepEqual([listed[0].formKind, listed[0].kind], ['', 'perfume']);
  const store = await shop(await StoreSection.findById(perfumeId), 'عطور الشرق');
  const storeToken = await signIn(await User.findById(store.userId), 'store', STORE_PASSWORD);
  const me = () => request(app).get('/api/stores/me').set('Authorization', `Bearer ${storeToken}`).expect(200);
  assert.equal((await me()).body.store.sectionKind, 'perfume');

  // A name no word fits: the neutral form, until staff pick one.
  const renamed = await owner.section('put', `/admin/stores/sections/${perfumeId}`, { name: 'متفرقات' });
  assert.equal(renamed.body.success, true, renamed.text);
  assert.equal((await me()).body.store.sectionKind, 'general');
  const picked = await owner.section('put', `/admin/stores/sections/${perfumeId}`, { name: 'متفرقات', formKind: 'gifts' });
  assert.equal(picked.body.success, true, picked.text);
  assert.equal((await me()).body.store.sectionKind, 'gifts');
  // The store app's list screen reads it with its items.
  const catalog = await request(app).get('/api/stores/me/catalog').set('Authorization', `Bearer ${storeToken}`).expect(200);
  assert.deepEqual(catalog.body.section, { name: 'متفرقات', kind: 'gifts' });
  const wrong = await owner.section('put', `/admin/stores/sections/${perfumeId}`, { name: 'متفرقات', formKind: 'rockets' });
  assert.equal(wrong.status, 400);
  assert.equal((await StoreSection.findById(perfumeId).lean()).formKind, 'gifts');
});

// The owner, 2026-12-19: sections with stores first, then the empty ones
// («قريباً»), each part in the team's order.
test('the sections with stores come before the empty ones', async () => {
  const restaurants = await StoreSection.create({ name: 'مطاعم', sortOrder: 0 });
  const meat = await StoreSection.create({ name: 'لحوم ودواجن', sortOrder: 1 });
  const pharmacies = await StoreSection.create({ name: 'صيدليات', sortOrder: 2 });
  await StoreSection.create({ name: 'بقالة', sortOrder: 3 });
  await shop(meat, 'مشاوي ولحوم يافا');
  await shop(pharmacies, 'صيدلية الشفاء');
  // A store whose account is not active does not count.
  await shop(restaurants, 'مطعم موقوف', { owner: await account('store', { status: 'blocked' }) });

  const shown = (await request(app).get('/api/stores/sections').expect(200)).body.sections;
  assert.deepEqual(shown.map((section) => [section.name, section.storesCount]),
    [['لحوم ودواجن', 1], ['صيدليات', 1], ['مطاعم', 0], ['بقالة', 0]]);
});
