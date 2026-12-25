// «اطلب تغيير بيانات المتجر» and the team's full edit (the owner,
// 2026-12-17): a store cannot change its details by itself; it writes what
// it wants changed, the team edits it from the store's edit window (which
// closes the request and tells the store) or refuses it with a reason. The
// team may change everything: a store's place, map point, hours, ID and
// pictures, a driver's other numbers and hours, a customer's other numbers.
// The real app routes and the dashboard, on a real MongoDB (in-memory
// replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-changes';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-changes';
const IMAGES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-change-images-'));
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
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreChangeRequest = require('../src/models/StoreChangeRequest');
const Notification = require('../src/models/Notification');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const PASSWORD = 'Olive!Branch2026#Store';
const RAMALLAH = 'رام الله والبيرة';
// The first bytes of a JPEG are all the server checks.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);

let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_changes'));
  await Promise.all([Admin, User, Store, StoreSection, StoreChangeRequest, Notification, AppFeature]
    .map((model) => model.createIndexes()));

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
  app.use('/api/stores', require('../src/routes/storeCatalog'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
  app.use('/admin/drivers', ...gate, require('../src/routes/adminDrivers'));
  app.use('/admin/users', ...gate, require('../src/routes/adminUsers'));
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
  await Promise.all([Admin, User, Store, StoreSection, StoreChangeRequest, Notification, AppFeature]
    .map((model) => model.collection.deleteMany({})));
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.8.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@changes.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(81000 + accountCount),
  });
}

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

async function makeStore() {
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مخابز' },
    { $setOnInsert: { name: 'مخابز' } },
    { upsert: true, returnDocument: 'after' },
  );
  const user = await account('store');
  const store = await Store.create({
    userId: user._id,
    name: 'مخبز الياسمين',
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open: true,
  });
  return { store, section, user, token: await signIn(user) };
}

async function customer() {
  return signIn(await account('customer'));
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
  const json = (call) => call.set('Accept', 'application/json').set('x-csrf-token', token);
  return {
    get: (url) => json(agent.get(url)),
    post: (url) => json(agent.post(url)),
    put: (url) => json(agent.put(url)),
    delete: (url) => json(agent.delete(url)),
  };
}

const as = (token) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  post: (url) => request(app).post(url).set('Authorization', `Bearer ${token}`),
  put: (url) => request(app).put(url).set('Authorization', `Bearer ${token}`),
  delete: (url) => request(app).delete(url).set('Authorization', `Bearer ${token}`),
});


const WEEK = [[{ from: '08:00', to: '16:00' }], [{ from: '08:00', to: '13:00' }, { from: '16:00', to: '22:00' }], [], [], [], [], []];

async function storeForm(admin, storeId, changes = {}) {
  const { store } = (await admin.get(`/admin/stores/${storeId}`).expect(200)).body;
  return {
    name: store.name,
    sectionId: store.sectionId,
    phone: store.phone,
    description: store.description,
    ownerName: store.ownerName,
    email: store.email,
    ...changes,
  };
}

test('the store asks for a change; the team edits from it, which closes it and tells the store', async () => {
  const { store, user, token } = await makeStore();
  const admin = await ownerBrowser();
  const app = as(token);

  // Nothing asked yet.
  assert.equal((await app.get('/api/stores/me/change-request').expect(200)).body.request, null);
  // Too short, then sent.
  assert.equal((await app.post('/api/stores/me/change-request').send({ message: 'غير' }).expect(400)).body.code, 'INVALID_MESSAGE');
  const sent = (await app.post('/api/stores/me/change-request')
    .send({ message: 'بدنا نغيّر الاسم لـ «مخبز الياسمين الجديد» وانتقلنا لنابلس' }).expect(201)).body.request;
  assert.equal(sent.status, 'pending');
  // One waiting request at a time.
  assert.equal((await app.post('/api/stores/me/change-request').send({ message: 'طلب ثاني لو سمحتوا' }).expect(409)).body.code, 'REQUEST_PENDING');

  // The team's list and the store's file show it.
  const list = (await admin.get('/admin/stores/change-requests').expect(200)).body.requests;
  assert.equal(list.length, 1);
  assert.equal(list[0].storeName, 'مخبز الياسمين');
  assert.equal(list[0].message, sent.message);
  const file = (await admin.get(`/admin/stores/${store._id}`).expect(200)).body.store;
  assert.equal(file.changeRequest.id, sent.id);

  // «حفظ وإغلاق الطلب»: name, place, map point, hours and ID at once.
  const saved = await admin.put(`/admin/stores/${store._id}/profile`).send(await storeForm(admin, store._id, {
    name: 'مخبز الياسمين الجديد',
    governorate: 'نابلس',
    area: 'نابلس',
    location: '32.2211, 35.2544',
    hours: WEEK,
    publicId: '99887766',
    changeRequestId: sent.id,
    // Another governorate is changed with a reason (services/governorateChanges.js).
    governorateReason: 'المتجر انتقل لنابلس',
  }));
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.body.success, true, saved.text);

  const now = await Store.findById(store._id).lean();
  assert.equal(now.name, 'مخبز الياسمين الجديد');
  assert.equal(now.governorate, 'نابلس');
  assert.equal(now.area, 'نابلس');
  assert.deepEqual(now.location, { lat: 32.2211, lng: 35.2544 });
  assert.deepEqual(now.hours, WEEK);
  assert.equal((await User.findById(user._id).lean()).publicId, '99887766');

  // Closed, gone from the list, and the store was told.
  assert.equal((await app.get('/api/stores/me/change-request').expect(200)).body.request.status, 'done');
  assert.equal((await admin.get('/admin/stores/change-requests').expect(200)).body.requests.length, 0);
  const notice = await Notification.findOne({ userId: user._id, type: 'store_change_request' }).lean();
  assert.equal(notice.title, 'تم تعديل بياناتك');

  // Saving again from the same (closed) request is refused, nothing else.
  const again = await admin.put(`/admin/stores/${store._id}/profile`).send(await storeForm(admin, store._id, { changeRequestId: sent.id }));
  assert.equal(again.status, 409);

  // Now it may ask again.
  await app.post('/api/stores/me/change-request').send({ message: 'بدنا نغيّر رقم الهاتف' }).expect(201);
});

test('the team refuses with a reason the store sees; it may then ask again', async () => {
  const { store, user, token } = await makeStore();
  const admin = await ownerBrowser();
  const app = as(token);
  const sent = (await app.post('/api/stores/me/change-request').send({ message: 'بدنا نغيّر القسم لحلويات' }).expect(201)).body.request;

  const noReason = await admin.post(`/admin/stores/${store._id}/change-requests/${sent.id}/reject`).send({ reason: '' });
  assert.equal(noReason.status, 400);
  const refused = await admin.post(`/admin/stores/${store._id}/change-requests/${sent.id}/reject`).send({ reason: 'القسم لازم يطابق اللي بتبيعه' });
  assert.equal(refused.status, 200, refused.text);

  const mine = (await app.get('/api/stores/me/change-request').expect(200)).body.request;
  assert.equal(mine.status, 'rejected');
  assert.equal(mine.rejectReason, 'القسم لازم يطابق اللي بتبيعه');
  const notice = await Notification.findOne({ userId: user._id, type: 'store_change_request' }).lean();
  assert.match(notice.body, /القسم لازم يطابق اللي بتبيعه/);
  // Refusing twice is refused.
  assert.equal((await admin.post(`/admin/stores/${store._id}/change-requests/${sent.id}/reject`).send({ reason: 'سبب آخر' })).status, 409);
  await app.post('/api/stores/me/change-request').send({ message: 'طيب بدنا نغيّر الوصف' }).expect(201);
});

test('the team puts a store photo or cover at once, and removes it', async () => {
  const { store } = await makeStore();
  const admin = await ownerBrowser();
  const put = await admin.put(`/admin/stores/${store._id}/images/logo`).attach('image', JPEG, 'logo.jpg');
  assert.equal(put.status, 200, put.text);
  assert.match(put.body.image.url, /\.jpg$/);
  assert.equal(put.body.image.pendingUrl, '');
  assert.equal((await Store.findById(store._id).lean()).logo.url, put.body.image.url);
  assert.equal(fs.readdirSync(IMAGES_DIR).length, 1);

  await admin.delete(`/admin/stores/${store._id}/images/logo`).expect(200);
  assert.equal((await Store.findById(store._id).lean()).logo.url || '', '');
  assert.equal(fs.readdirSync(IMAGES_DIR).length, 0);
  assert.equal((await admin.put(`/admin/stores/${store._id}/images/menu`).attach('image', JPEG, 'x.jpg')).status, 400);
});

test('a bad place, map point, hours or taken ID is refused and nothing changes', async () => {
  const { store } = await makeStore();
  const other = await account('customer');
  const admin = await ownerBrowser();
  const url = `/admin/stores/${store._id}/profile`;
  for (const [changes, status] of [
    [{ governorate: 'نابلس', area: 'Al-Bireh' }, 400],
    [{ location: 'مش رابط' }, 400],
    [{ hours: [[{ from: '25:00', to: '10:00' }]] }, 400],
    [{ publicId: other.publicId }, 409],
    [{ publicId: 'abc' }, 400],
  ]) {
    const res = await admin.put(url).send(await storeForm(admin, store._id, changes));
    assert.equal(res.status, status, `${JSON.stringify(changes)} → ${res.text}`);
  }
  const now = await Store.findById(store._id).lean();
  assert.equal(now.governorate, RAMALLAH);
  assert.deepEqual(now.location, { lat: 31.9038, lng: 35.2034 });
  // Hours null clears them.
  await Store.updateOne({ _id: store._id }, { $set: { hours: WEEK } });
  await admin.put(url).send(await storeForm(admin, store._id, { hours: null })).expect(200);
  assert.equal((await Store.findById(store._id).lean()).hours, null);
});

test('only a store asks for changes', async () => {
  const token = await signIn(await account('customer'));
  assert.equal((await as(token).post('/api/stores/me/change-request').send({ message: 'بدي أغيّر اسمي' })).status, 403);
});

test('the team sets a driver\'s other numbers and hours, and a customer\'s other numbers', async () => {
  const admin = await ownerBrowser();
  const driver = await account('provider');
  await User.updateOne({ _id: driver._id }, { $set: { phoneNumbers: [{ number: '0599111222', primary: true }] } });
  const otherDriver = await account('provider');
  await User.updateOne({ _id: otherDriver._id }, { $set: { phoneNumbers: [{ number: '0598777666', primary: true }] } });

  const driverForm = (changes) => ({
    fullName: 'سائق التجربة', email: driver.email, phone: '0599111222',
    governorate: RAMALLAH, area: 'Al-Bireh', publicId: driver.publicId, ...changes,
  });
  const saved = await admin.put(`/admin/drivers/${driver._id}/profile`).send(driverForm({
    otherPhones: ['0597333444', '', '0599111222', '0597333444'],
    workHours: { hours: WEEK, auto: false },
  }));
  assert.equal(saved.body.success, true, saved.text);
  let now = await User.findById(driver._id).lean();
  assert.deepEqual(now.phoneNumbers.map((entry) => [entry.number, entry.primary]), [['0599111222', true], ['0597333444', false]]);
  assert.deepEqual(now.workHours.hours, WEEK);
  assert.equal(now.workHours.auto, false);
  // The search the dashboard opens it with carries both.
  const found = (await admin.get(`/admin/drivers/search?id=${driver.publicId}`).expect(200)).body.driver;
  assert.deepEqual(found.otherPhones, ['0597333444']);
  assert.deepEqual(found.workHours, { hours: WEEK, auto: false });

  // Another driver's number, a bad number, four numbers: refused.
  for (const otherPhones of [['0598777666'], ['123'], ['0597000001', '0597000002', '0597000003', '0597000004']]) {
    const res = await admin.put(`/admin/drivers/${driver._id}/profile`).send(driverForm({ otherPhones }));
    assert.equal(res.body.success, false, JSON.stringify(otherPhones));
  }
  // Emptied: only the main number is left; hours cleared.
  await admin.put(`/admin/drivers/${driver._id}/profile`).send(driverForm({ otherPhones: [], workHours: { hours: null, auto: true } })).expect(200);
  now = await User.findById(driver._id).lean();
  assert.equal(now.phoneNumbers.length, 1);
  assert.equal(now.workHours.hours, null);
  assert.equal(now.workHours.auto, false);

  const buyer = await account('customer');
  await User.updateOne({ _id: buyer._id }, { $set: { phoneNumbers: [{ number: '0569222333', primary: true }] } });
  const res = await admin.put(`/admin/users/${buyer._id}/profile`).send({
    fullName: 'زبون التجربة', email: buyer.email, phone: '0569222333',
    governorate: RAMALLAH, area: 'Al-Bireh', publicId: buyer.publicId,
    otherPhones: ['0569444555'],
  });
  assert.equal(res.body.success, true, res.text);
  assert.deepEqual((await User.findById(buyer._id).lean()).phoneNumbers.map((entry) => entry.number), ['0569222333', '0569444555']);
  const user = (await admin.get(`/admin/users/search?id=${buyer.publicId}`).expect(200)).body.user;
  assert.deepEqual(user.otherPhones, ['0569444555']);
});

// «خطة الدفع» at the top of the store's file (the owner, 2026-12-21).
test('the store file carries its payment plan for the label at the top', async () => {
  const { store } = await makeStore();
  const admin = await ownerBrowser();
  let file = (await admin.get(`/admin/stores/${store._id}`).expect(200)).body.store;
  assert.deepEqual(file.paymentPlan, { plan: 'none', pendingPlan: null });
  await Store.updateOne({ _id: store._id }, { $set: { 'billing.plan': 'commission', 'billing.commissionType': 'fixed', 'billing.commissionValue': 1 } });
  file = (await admin.get(`/admin/stores/${store._id}`).expect(200)).body.store;
  assert.deepEqual(file.paymentPlan, { plan: 'commission', pendingPlan: null });
  await Store.updateOne({ _id: store._id }, { $set: { 'billing.plan': 'subscription', 'billing.subscriptionAmount': 50, 'billing.pendingPlan': 'commission' } });
  file = (await admin.get(`/admin/stores/${store._id}`).expect(200)).body.store;
  assert.deepEqual(file.paymentPlan, { plan: 'subscription', pendingPlan: 'per_order' });
});
