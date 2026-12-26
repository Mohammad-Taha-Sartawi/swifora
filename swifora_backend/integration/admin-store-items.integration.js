// «أصناف المتجر» in the dashboard (the owner, 2026-12-24): the team adds,
// changes and deletes a store's items and their pictures, with the store's
// own rules (services/storeCatalog.js). The real app routes and dashboard
// routes, on a real MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-admin-store-items';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-admin-store-items';
const IMAGES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-team-items-'));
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
const StoreCategory = require('../src/models/StoreCategory');
const StoreItem = require('../src/models/StoreItem');
const StoreOrder = require('../src/models/StoreOrder');
const Notification = require('../src/models/Notification');
const AppFeature = require('../src/models/AppFeature');
const StaffActivity = require('../src/models/StaffActivity');
const StaffRequest = require('../src/models/StaffRequest');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { presentActivity } = require('../src/services/staffActivity');
const catalog = require('../src/services/storeCatalog');
const team = require('../src/services/storeItemsByTeam');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const PASSWORD = 'Olive!Branch2026#Store';
const RAMALLAH = 'رام الله والبيرة';
const MODELS = [Admin, User, Store, StoreSection, StoreCategory, StoreItem, StoreOrder, Notification, AppFeature, StaffActivity, StaffRequest];
// The first bytes of a JPEG are all the server checks.
const jpeg = (fill) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, fill)]);

let replSet;
let app;
// What reached the store's open app: [room, event].
const emitted = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_admin_store_items'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  const room = (name) => ({ emit: (event) => emitted.push([name, event]), to: () => room(name), in: () => ({ disconnectSockets() {} }) });
  app.set('io', { to: room, in: () => ({ disconnectSockets() {} }), emit() {} });
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(emptyBody);
  app.use(cookieParser());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/stores', require('../src/routes/storeCatalog'));
  app.use('/api/notifications', require('../src/routes/notifications'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
  app.use('/admin/store-items', ...gate, require('../src/routes/adminStoreItems'));
  app.use('/admin/staff-requests', ...gate, require('../src/routes/adminStaffRequests'));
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
  emitted.length = 0;
  for (const file of fs.readdirSync(IMAGES_DIR)) fs.unlinkSync(path.join(IMAGES_DIR, file));
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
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
    email: `${role}${accountCount}@items.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(81000 + accountCount),
  });
}

const as = (token) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  post: (url) => request(app).post(url).set('Authorization', `Bearer ${token}`),
  put: (url) => request(app).put(url).set('Authorization', `Bearer ${token}`),
  delete: (url) => request(app).delete(url).set('Authorization', `Bearer ${token}`),
});

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return as(res.body.token);
}

const buyer = async () => signIn(await account('customer'));

const PIE = {
  name: 'فطيرة جبنة',
  description: 'جبنة بيضا',
  price: 10,
  unit: 'حبة',
  optionGroups: [
    { name: 'الحجم', max: 1, options: [{ name: 'صغيرة', price: 0 }, { name: 'كبيرة', price: 3 }] },
    { name: 'إضافات', max: 2, options: [{ name: 'زعتر', price: 1 }, { name: 'زيتون', price: 1 }, { name: 'سماق', price: 1 }] },
  ],
};

/** A store with two sections and one item, made from its own app. */
async function makeStore(sectionName = 'مخابز') {
  const section = await StoreSection.findOneAndUpdate(
    { name: sectionName }, { $setOnInsert: { name: sectionName } }, { upsert: true, returnDocument: 'after' },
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
  const shop = await signIn(user);
  const add = async (name) => (await shop.post('/api/stores/me/catalog/categories').send({ name }).expect(201)).body.category;
  const pastry = await add('معجنات');
  const sweets = await add('حلويات');
  const pie = (await shop.post('/api/stores/me/catalog/items').send({ ...PIE, categoryId: pastry.id }).expect(201)).body.item;
  return { store, id: String(store._id), user, shop, pastry, sweets, pie };
}

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const signedIn = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(signedIn.status, 302, signedIn.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method) => (url, headers = {}) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
    return req;
  };
  return { get: call('get'), post: call('post'), put: call('put'), delete: call('delete') };
}

async function ownerBrowser() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  return browser(OWNER_EMAIL, OWNER_PASSWORD);
}

let staffCount = 0;
async function staffBrowser(owner, permissions) {
  staffCount += 1;
  const email = `staff${staffCount}@items.example.test`;
  const created = await owner.post('/admin/staff').send({ fullName: `موظف ${staffCount}`, email, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password')
    .send({ currentPassword: temporary, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

/** The store's items as the dashboard reads them. */
async function listed(admin, id) {
  const { body } = await admin.get(`/admin/stores/${id}/catalog`).expect(200);
  return { ...body, items: body.categories.flatMap((category) => category.items) };
}

const seenByCustomers = async (customer, id) => (await customer.get(`/api/stores/${id}/catalog`).expect(200)).body.categories
  .flatMap((category) => category.items);

const notices = (user) => Notification.find({ userId: user._id, type: 'store_catalog' }).sort({ createdAt: 1, _id: 1 }).lean();

/** The newest done [action] of the activity log, as the owner reads it. */
async function logged(action, count = 1) {
  for (let i = 0; i < 200; i += 1) {
    const entries = await StaffActivity.find({ action, success: true }).sort({ at: -1 }).lean();
    if (entries.length >= count) return presentActivity(entries[0]);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`no line for ${action}`);
}

const imageFiles = () => fs.readdirSync(IMAGES_DIR);
const newId = () => String(new mongoose.Types.ObjectId());

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('the list says everything about an item: pictures, choices, its offer, when it changed, and what the form needs', async () => {
  const { id, shop, pie, pastry } = await makeStore();
  const owner = await ownerBrowser();
  await shop.put(`/api/stores/me/catalog/items/${pie.id}/deal`).send({ price: 8, days: 3 }).expect(200);

  const list = await listed(owner, id);
  assert.deepEqual(list.categories.map((category) => category.name), ['معجنات', 'حلويات']);
  const [item] = list.items;
  assert.equal(item.description, 'جبنة بيضا');
  assert.deepEqual(item.optionGroups[1].options.map((option) => [option.name, option.price]), [['زعتر', 1], ['زيتون', 1], ['سماق', 1]]);
  assert.equal(item.deal.price, 8);
  assert.equal(item.deal.listPrice, 10);
  assert.ok(new Date(item.deal.endsAt) > new Date());
  assert.equal(item.version, (await StoreItem.findById(pie.id).lean()).updatedAt.toISOString());
  assert.equal(item.updatedAt, item.version);
  assert.equal(item.categoryId, pastry.id);
  assert.equal(list.sellsByWeight, false);
  assert.deepEqual([list.limits.images, list.limits.name, list.limits.price], [3, 60, 10000]);
  // The store's own answer is as before.
  const own = (await shop.get('/api/stores/me/catalog').expect(200)).body.categories[0].items[0];
  assert.equal('version' in own, false);

  const butcher = await makeStore('لحوم ودواجن');
  assert.equal((await listed(owner, butcher.id)).sellsByWeight, true);
});

test('adding an item: the store\'s own rules, once however often it is pressed; the store and the log are told', async () => {
  const { id, user, sweets } = await makeStore();
  const owner = await ownerBrowser();
  const customer = await buyer();
  const url = `/admin/store-items/${id}/items`;

  const refusals = [
    [{ price: 5, categoryId: sweets.id }, 400, /اسم الصنف مطلوب/],
    [{ name: 'س'.repeat(61), price: 5, categoryId: sweets.id }, 400, /اسم الصنف مطلوب، 60/],
    [{ name: 'معمول', price: 0, categoryId: sweets.id }, 400, /سعر الصنف مطلوب/],
    [{ name: 'معمول', price: 10001, categoryId: sweets.id }, 400, /سعر الصنف مطلوب/],
    [{ name: 'معمول', price: 5 }, 404, /القسم غير موجود/],
    [{ name: 'معمول', price: 5, categoryId: sweets.id, status: 'gone' }, 400, /حالة الصنف/],
    [{ name: 'معمول', price: 5, categoryId: sweets.id, optionGroups: [{ name: 'الحجم', options: [] }] }, 400, /أضف خياراً واحداً/],
    [{ name: 'معمول', price: 5, categoryId: sweets.id, newId: 'x' }, 400, /حدّث الصفحة/],
  ];
  for (const [body, status, message] of refusals) {
    const res = await owner.post(url).send(body);
    assert.equal(res.status, status, res.text);
    assert.match(res.body.message, message);
  }
  assert.equal(await StoreItem.countDocuments(), 1);
  assert.equal((await notices(user)).length, 0);

  const body = { name: ' معمول  بالتمر ', price: '12.505', description: 'طازة', categoryId: sweets.id, newId: newId() };
  // Pressed twice at the same moment, and once more later.
  const answers = await Promise.all([owner.post(url).send(body), owner.post(url).send(body)]);
  answers.push(await owner.post(url).send(body));
  for (const res of answers) {
    assert.equal(res.status, 201, res.text);
    assert.equal(res.body.item.id, body.newId);
  }
  assert.equal(await StoreItem.countDocuments({ storeId: id }), 2);
  const added = await StoreItem.findById(body.newId).lean();
  assert.equal(added.name, 'معمول بالتمر');
  assert.equal(added.price, 12.51);
  assert.equal((await Store.findById(id).lean()).catalogCount, 2);
  assert.ok((await seenByCustomers(customer, id)).some((item) => item.name === 'معمول بالتمر'));

  const told = await notices(user);
  assert.deepEqual(told.map((notice) => [notice.title, notice.body]),
    [['أضفنا صنفاً لقائمتك', 'أضاف فريق Swifora «معمول بالتمر» لقسم «حلويات» بسعر 12.51 ₪.']]);
  const line = await logged('إضافة صنف لمتجر', 3);
  assert.match(line.headline, /^إضافة «معمول بالتمر» لأصناف متجر مخبز الياسمين/);

  // The same id with something else written: said, not dropped in silence.
  const other = await owner.post(url).send({ ...body, name: 'معمول بالجوز' }).expect(409);
  assert.equal(other.body.code, 'ITEM_ALREADY_ADDED');
  // Another store's id is not this store's item.
  const second = await makeStore();
  const mixed = await owner.post(`/admin/store-items/${second.id}/items`).send({ ...body, categoryId: second.sweets.id }).expect(409);
  assert.equal(mixed.body.code, 'INVALID_NEW_ID');
  await owner.post(`/admin/store-items/${newId()}/items`).send(body).expect(404);
});

test('a section of the store\'s list: added once, told without ringing, up to the store\'s limit', async () => {
  const { id, user } = await makeStore();
  const owner = await ownerBrowser();
  const body = { name: 'عصائر', newId: newId() };
  const url = `/admin/store-items/${id}/categories`;
  await Promise.all([owner.post(url).send(body).expect(201), owner.post(url).send(body).expect(201)]);
  assert.equal(await StoreCategory.countDocuments({ storeId: id, name: 'عصائر' }), 1);
  assert.deepEqual((await notices(user)).map((notice) => notice.body), ['أضاف فريق Swifora قسم «عصائر» لقائمتك.']);
  assert.match((await owner.post(url).send({ name: '  ' }).expect(400)).body.message, /اسم القسم مطلوب/);
  await StoreCategory.insertMany(Array.from({ length: catalog.ITEM_LIMITS.categories - 3 }, (_, i) => ({ storeId: id, name: `ق ${i}` })));
  assert.equal((await owner.post(url).send({ name: 'واحد زيادة' }).expect(409)).body.code, 'CATALOG_LIMIT');
});

test('editing changes only what was sent; the log says old and new; orders already sent keep their price', async () => {
  const { id, user, pie, sweets } = await makeStore();
  const owner = await ownerBrowser();
  const customer = await buyer();
  const placed = (await customer.post('/api/store-orders').send({
    storeId: id, items: [{ itemId: pie.id, quantity: 2 }], phone: '0599000111', location: 'البيرة', seenTotal: 20,
  }).expect(201)).body.order;
  await StoreItem.updateOne({ _id: pie.id }, { $set: { image: { url: '/uploads/stores/a.jpg', pendingUrl: '/uploads/stores/b.jpg', pendingAt: new Date() }, sortOrder: 7 } });

  const [before] = (await listed(owner, id)).items;
  const edited = await owner.put(`/admin/store-items/${id}/items/${pie.id}`)
    .send({ version: before.version, itemName: before.name, name: 'فطيرة جبنة كبيرة', price: '12' }).expect(200);
  assert.equal(edited.body.item.price, 12);
  assert.notEqual(edited.body.item.version, before.version);

  const now = await StoreItem.findById(pie.id).lean();
  assert.equal(now.name, 'فطيرة جبنة كبيرة');
  // What the form did not send is as it was: choices with their ids (they
  // are in customers' carts), «لحد 2», the waiting picture, the order.
  assert.deepEqual(now.optionGroups.map((group) => [group.max, group.options.map((option) => String(option._id))]),
    pie.optionGroups.map((group) => [group.max, group.options.map((option) => option.id)]));
  assert.equal(now.description, 'جبنة بيضا');
  assert.equal(now.unit, 'حبة');
  assert.equal(now.image.pendingUrl, '/uploads/stores/b.jpg');
  assert.equal(now.sortOrder, 7);

  // The order sent keeps its price; a cart priced on the old one is told.
  assert.equal((await StoreOrder.findById(placed.id).lean()).listTotal, 20);
  const stale = await (await buyer()).post('/api/store-orders').send({
    storeId: id, items: [{ itemId: pie.id, quantity: 2 }], phone: '0599000111', location: 'البيرة', seenTotal: 20,
  }).expect(409);
  assert.equal(stale.body.code, 'PRICES_CHANGED');

  const line = await logged('تعديل صنف لمتجر');
  assert.equal(line.headline, 'تعديل «فطيرة جبنة» من أصناف متجر مخبز الياسمين');
  assert.deepEqual(line.changes, [
    { label: 'اسم الصنف', from: 'فطيرة جبنة', to: 'فطيرة جبنة كبيرة' },
    { label: 'السعر', from: '10 ₪', to: '12 ₪' },
  ]);
  assert.match(line.note, /السعر: 12 ₪ \(كان 10 ₪\)/);
  assert.deepEqual((await notices(user)).map((notice) => [notice.title, notice.body]),
    [['عدّلنا صنفاً في قائمتك', 'عدّل فريق Swifora «فطيرة جبنة»: الاسم صار «فطيرة جبنة كبيرة»، والسعر صار 12 ₪ (كان 10 ₪).']]);

  // Moving it to another section, and the store's rules on a wrong value.
  const moved = await owner.put(`/admin/store-items/${id}/items/${pie.id}`)
    .send({ version: edited.body.item.version, categoryId: sweets.id }).expect(200);
  assert.equal(moved.body.item.categoryId, sweets.id);
  const wrong = await owner.put(`/admin/store-items/${id}/items/${pie.id}`)
    .send({ version: moved.body.item.version, price: 'كثير' }).expect(400);
  assert.match(wrong.body.message, /سعر الصنف مطلوب/);
});

test('selling by weight: the unit stays «كيلو», and goes when it is sold by the piece again', async () => {
  const { id, pie } = await makeStore('لحوم ودواجن');
  const owner = await ownerBrowser();
  const url = `/admin/store-items/${id}/items/${pie.id}`;
  const [{ version }] = (await listed(owner, id)).items;
  const weighed = (await owner.put(url).send({ version, sellBy: 'weight', unit: '' }).expect(200)).body.item;
  assert.deepEqual([weighed.sellBy, weighed.unit], ['weight', 'كيلو']);
  const same = (await owner.put(url).send({ version: weighed.version, unit: 'علبة' }).expect(200)).body.item;
  assert.deepEqual([same.sellBy, same.unit], ['weight', 'كيلو']);
  const piece = (await owner.put(url).send({ version: same.version, sellBy: 'piece', unit: '' }).expect(200)).body.item;
  assert.deepEqual([piece.sellBy, piece.unit], ['piece', '']);
});

test('a change the store made meanwhile is never overwritten', async () => {
  const { id, shop, pie, user } = await makeStore();
  const owner = await ownerBrowser();
  const item = `/admin/store-items/${id}/items/${pie.id}`;
  const [{ version }] = (await listed(owner, id)).items;
  await shop.put(`/api/stores/me/catalog/items/${pie.id}`).send({ price: 15 }).expect(200);

  for (const res of [
    await owner.put(item).send({ version, price: 11 }),
    await owner.put(`${item}/status`).send({ version, status: 'sold_out' }),
    await owner.delete(item).send({ version }),
    await owner.put(`${item}/pictures/main`).send({ version, url: '/x' }),
    await owner.delete(`${item}/pictures`).send({ version, url: '/x' }),
    await owner.post(`${item}/pictures`).field('version', version).attach('image', jpeg(1), 'a.jpg'),
  ]) {
    assert.equal(res.status, 409, res.text);
    assert.equal(res.body.code, 'ITEM_CHANGED');
    assert.match(res.body.message, /الصنف تغيّر/);
  }
  // The refused picture is not left on the disk.
  assert.deepEqual(imageFiles(), []);
  const now = await StoreItem.findById(pie.id).lean();
  assert.deepEqual([now.price, now.status], [15, 'available']);
  assert.equal((await notices(user)).length, 0);

  // No version, or another name than the one shown: refused too.
  assert.equal((await owner.put(item).send({ price: 11 }).expect(400)).body.code, 'VERSION_REQUIRED');
  const fresh = now.updatedAt.toISOString();
  await owner.delete(item).send({ version: fresh, itemName: 'صنف ثاني' }).expect(409);
  // Two of the team on the same item at once: one goes through.
  const race = await Promise.all([11, 12, 13].map((price) => owner.put(item).send({ version: fresh, price })));
  assert.deepEqual(race.map((res) => res.status).sort(), [200, 409, 409]);
});

test('between reading and saving, a store\'s change still wins (the save itself checks)', async () => {
  const { id, pie } = await makeStore();
  const { updatedAt } = await StoreItem.findById(pie.id).lean();
  const version = updatedAt.toISOString();
  // The store saves right after the team's change was read.
  const original = StoreItem.findOne;
  StoreItem.findOne = function findThenStoreSaves(...args) {
    const query = original.apply(this, args);
    const exec = query.exec.bind(query);
    query.exec = async (...rest) => {
      const doc = await exec(...rest);
      if (doc?.save) await StoreItem.collection.updateOne({ _id: doc._id }, { $set: { price: 99, updatedAt: new Date(updatedAt.getTime() + 5) } });
      return doc;
    };
    return query;
  };
  try {
    await assert.rejects(team.editItem(id, pie.id, { version, price: 11 }), { code: 'ITEM_CHANGED' });
  } finally {
    StoreItem.findOne = original;
  }
  assert.equal((await StoreItem.findById(pie.id).lean()).price, 99);
});

test('«نفد» and «متوفر»: customers see it, quick changes of one item are one notification', async () => {
  const { id, pie, user } = await makeStore();
  const owner = await ownerBrowser();
  const customer = await buyer();
  const url = `/admin/store-items/${id}/items/${pie.id}`;
  let [{ version }] = (await listed(owner, id)).items;
  const change = async (path, body) => {
    const res = await owner.put(`${url}${path}`).send({ version, ...body }).expect(200);
    version = res.body.item.version;
    return res.body.item;
  };

  assert.equal((await change('/status', { status: 'sold_out' })).status, 'sold_out');
  assert.equal((await seenByCustomers(customer, id))[0].available, false);
  const line = await logged('تغيير صنف لمتجر إلى «نفد» أو «متوفر»');
  assert.deepEqual(line.changes, [{ label: 'الحالة', from: 'متوفر', to: 'نفد' }]);
  assert.deepEqual((await notices(user)).map((notice) => notice.body), ['عدّل فريق Swifora «فطيرة جبنة»: صار «نفد».']);

  await change('', { price: 11 });
  await change('', { price: 14 });
  assert.equal((await notices(user)).length, 1);
  assert.equal((await notices(user))[0].body, 'عدّل فريق Swifora «فطيرة جبنة»: السعر صار 14 ₪ (كان 10 ₪)، وصار «نفد».');
  // It rang once (one new notification reached the open app).
  assert.equal(emitted.filter(([room, event]) => room === `user:${user._id}` && event === 'notification_new').length, 1);

  // What the app reads holds nothing of the bookkeeping.
  const own = await signIn(user);
  const seen = (await own.get('/api/notifications').expect(200)).text;
  assert.match(seen, /14 ₪/);
  assert.doesNotMatch(seen, /groupKey|groupFacts/);

  // Read by the store: the next change is a new notification.
  await Notification.updateMany({ userId: user._id }, { $set: { read: true } });
  await change('/status', { status: 'available' });
  assert.deepEqual((await notices(user)).map((notice) => notice.body).slice(1), ['عدّل فريق Swifora «فطيرة جبنة»: صار متوفر.']);
  // Later than the few minutes: a new one too.
  await Notification.updateMany({ userId: user._id }, { $set: { createdAt: new Date(Date.now() - 11 * 60 * 1000) } });
  await change('/status', { status: 'sold_out' });
  assert.equal((await notices(user)).length, 3);
  // Undone at once: said plainly.
  await change('/status', { status: 'available' });
  assert.ok((await notices(user)).some((notice) => notice.body === 'رجّع فريق Swifora «فطيرة جبنة» زي ما كان.'));

  await owner.put(`${url}/status`).send({ version, status: 'maybe' }).expect(400);
});

test('deleting an item takes its pictures; the store and the log are told what it was', async () => {
  const { id, pie, user, shop } = await makeStore();
  const owner = await ownerBrowser();
  await shop.put(`/api/stores/me/catalog/items/${pie.id}/image`).attach('image', jpeg(1), 'a.jpg').expect(200);
  assert.equal(imageFiles().length, 1);
  const [{ version, name }] = (await listed(owner, id)).items;
  const url = `/admin/store-items/${id}/items/${pie.id}`;
  const twice = await Promise.all([1, 2].map(() => owner.delete(url).send({ version, itemName: name })));
  assert.equal(twice.filter((res) => res.status === 200).length, 1);
  assert.equal(await StoreItem.countDocuments(), 0);
  assert.deepEqual(imageFiles(), []);
  assert.equal((await Store.findById(id).lean()).catalogCount, 0);
  assert.deepEqual((await notices(user)).map((notice) => notice.body), ['حذف فريق Swifora «فطيرة جبنة» من قائمتك.']);
  const done = await logged('حذف صنف لمتجر');
  assert.equal(done.headline, 'حذف «فطيرة جبنة» من أصناف متجر مخبز الياسمين');
  assert.deepEqual(done.changes.slice(0, 2), [
    { label: 'اسم الصنف', from: 'فطيرة جبنة', to: 'انحذف' }, { label: 'السعر', from: '10 ₪', to: 'انحذف' },
  ]);
  await owner.delete(url).send({ version }).expect(404);
});

test('pictures by the team: shown at once, up to 3, the main one chosen, an approved one deleted', async () => {
  const { id, pie, user } = await makeStore();
  const owner = await ownerBrowser();
  const customer = await buyer();
  const url = `/admin/store-items/${id}/items/${pie.id}/pictures`;
  let [{ version }] = (await listed(owner, id)).items;
  const upload = (fill) => owner.post(url).field('version', version).attach('image', jpeg(fill), 'p.jpg');

  const notPicture = await owner.post(url).field('version', version).attach('image', Buffer.from('<svg></svg>'), 'p.jpg').expect(400);
  assert.match(notPicture.body.message, /JPG أو PNG أو WebP/);
  const tooBig = await owner.post(url).field('version', version).attach('image', Buffer.concat([jpeg(1), Buffer.alloc(3 * 1024 * 1024)]), 'p.jpg').expect(400);
  assert.match(tooBig.body.message, /3 ميغابايت/);

  let item;
  for (const fill of [1, 2, 3]) {
    const res = await upload(fill);
    assert.equal(res.status, 201, res.text);
    ({ item } = res.body);
    version = item.version;
  }
  const urls = [item.image.url, ...item.moreImages.map((image) => image.url)];
  assert.equal(new Set(urls).size, 3);
  assert.equal(imageFiles().length, 3);
  assert.deepEqual((await seenByCustomers(customer, id))[0].imageUrls, urls);
  // Nothing waits for a review.
  assert.equal((await owner.get('/admin/stores/image-reviews').expect(200)).body.total, 0);

  const fourth = await upload(4).expect(409);
  assert.equal(fourth.body.code, 'ITEM_IMAGES_FULL');
  assert.equal(imageFiles().length, 3);

  item = (await owner.put(`${url}/main`).send({ version, url: urls[2] }).expect(200)).body.item;
  version = item.version;
  assert.deepEqual((await seenByCustomers(customer, id))[0].imageUrls, [urls[2], urls[1], urls[0]]);

  item = (await owner.delete(url).send({ version, url: urls[2] }).expect(200)).body.item;
  version = item.version;
  assert.deepEqual((await seenByCustomers(customer, id))[0].imageUrls, [urls[1], urls[0]]);
  assert.equal(imageFiles().length, 2);
  // A picture that is not on the item.
  assert.equal((await owner.delete(url).send({ version, url: urls[2] }).expect(409)).body.code, 'NO_SUCH_IMAGE');
  await owner.delete(url).send({ version, url: '' }).expect(409);

  // One notification for all of it.
  assert.deepEqual((await notices(user)).map((notice) => notice.body),
    ['عدّل فريق Swifora «فطيرة جبنة»: انضافت 3 صور، وانحذفت صورة، وتغيّرت الصورة الرئيسية.']);
  assert.match((await logged('حذف صورة لصنف متجر')).headline, /^حذف صورة «فطيرة جبنة» من أصناف متجر/);
});

test('a picture the store sent stays waiting beside the team\'s, and is still approved or refused', async () => {
  const { id, pie, shop } = await makeStore();
  const owner = await ownerBrowser();
  const customer = await buyer();
  const url = `/admin/store-items/${id}/items/${pie.id}/pictures`;
  const review = (body) => owner.post(`/admin/stores/${id}/images/review`).send({ kind: 'item', itemId: pie.id, ...body });
  await shop.put(`/api/stores/me/catalog/items/${pie.id}/image`).attach('image', jpeg(1), 'a.jpg').expect(200);

  let [item] = (await listed(owner, id)).items;
  const waiting = item.image.pendingUrl;
  item = (await owner.post(url).field('version', item.version).attach('image', jpeg(2), 'b.jpg').expect(201)).body.item;
  assert.equal(item.image.pendingUrl, waiting);
  const ours = item.moreImages[0].url;
  assert.deepEqual((await seenByCustomers(customer, id))[0].imageUrls, [ours]);

  // Approving is no change of the item's words: the page's version holds.
  await review({ approve: true, pendingUrl: waiting }).expect(200);
  assert.deepEqual((await seenByCustomers(customer, id))[0].imageUrls, [waiting, ours]);

  // The store sends another for the main one; the team deletes the shown
  // one: the new one keeps waiting, and can be refused.
  await shop.put(`/api/stores/me/catalog/items/${pie.id}/image`).attach('image', jpeg(3), 'c.jpg').expect(200);
  [item] = (await listed(owner, id)).items;
  const next = item.image.pendingUrl;
  item = (await owner.delete(url).send({ version: item.version, url: waiting }).expect(200)).body.item;
  assert.deepEqual([item.image.url, item.image.pendingUrl], ['', next]);
  assert.deepEqual((await seenByCustomers(customer, id))[0].imageUrls, [ours]);
  assert.equal((await owner.get('/admin/stores/image-reviews').expect(200)).body.total, 1);
  await review({ approve: false, reason: 'صورة مش واضحة', pendingUrl: next }).expect(200);
  [item] = (await listed(owner, id)).items;
  assert.equal(item.image.url, ours);
  assert.equal(imageFiles().length, 1);
});

test('an old item with no picture fields and no «updatedAt» is changed the same way', async () => {
  const { id, pie } = await makeStore();
  const owner = await ownerBrowser();
  await StoreItem.collection.updateOne({ _id: new mongoose.Types.ObjectId(pie.id) }, { $unset: { image: 1, moreImages: 1, updatedAt: 1, sellBy: 1 } });
  const [item] = (await listed(owner, id)).items;
  assert.deepEqual([item.version, item.updatedAt], ['', null]);
  const url = `/admin/store-items/${id}/items/${pie.id}`;
  const pictured = (await owner.post(`${url}/pictures`).field('version', '').attach('image', jpeg(1), 'a.jpg').expect(201)).body.item;
  assert.ok(pictured.image.url);
  await owner.put(url).send({ version: '', price: 9 }).expect(409);
  await owner.put(url).send({ version: pictured.version, price: 9 }).expect(200);
});

test('staff: seeing needs «stores.view», changing «stores.items»; without it the owner is asked and it runs as asked', async () => {
  const { id, pie, user } = await makeStore();
  const owner = await ownerBrowser();
  const viewer = await staffBrowser(owner, ['stores.view', 'stores.catalog', 'stores.edit']);
  const [{ version, name }] = (await listed(viewer, id)).items;
  const url = `/admin/store-items/${id}/items/${pie.id}`;
  const calls = [
    () => viewer.post(`/admin/store-items/${id}/categories`).send({ name: 'ق' }),
    () => viewer.post(`/admin/store-items/${id}/items`).send({}),
    () => viewer.put(url).send({ version, price: 11 }),
    () => viewer.put(`${url}/status`).send({ version, status: 'sold_out' }),
    () => viewer.delete(url).send({ version }),
    () => viewer.post(`${url}/pictures`).send({}),
    () => viewer.delete(`${url}/pictures`).send({ version }),
    () => viewer.put(`${url}/pictures/main`).send({ version }),
  ];
  for (const call of calls) {
    const res = await call().expect(403);
    assert.equal(res.body.permission, 'stores.items');
    assert.equal(res.body.requestable, true);
  }
  assert.equal((await StoreItem.findById(pie.id).lean()).price, 10);

  const ask = { 'x-owner-request': '1', 'x-owner-request-reason': encodeURIComponent('المتجر اتصل') };
  const picture = await viewer.post(`${url}/pictures`, ask).field('version', version).field('itemName', name)
    .attach('image', jpeg(1), 'a.jpg').expect(202);
  assert.deepEqual(imageFiles(), []);
  const pictured = await owner.post(`/admin/staff-requests/${picture.body.request.id}/approve`).expect(200);
  assert.equal(pictured.body.request.status, 'used', pictured.text);
  assert.equal(imageFiles().length, 1);
  assert.equal((await notices(user)).length, 1);

  // Moving it: the owner reads the section's name, and it must be the real one.
  const [{ version: fresh }] = (await listed(viewer, id)).items;
  const other = (await listed(viewer, id)).categories[1];
  const move = { version: fresh, itemName: name, categoryId: other.id };
  const wrongName = await owner.put(url).send({ ...move, categoryName: 'قسم ثاني' }).expect(409);
  assert.equal(wrongName.body.code, 'CATEGORY_CHANGED');
  const asked = await viewer.put(url, ask).send({ ...move, categoryName: other.name }).expect(202);
  assert.match(asked.body.request.summary, /القسم \(categoryName\): حلويات/);
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  assert.equal(String((await StoreItem.findById(pie.id).lean()).categoryId), other.id);

  // Asked on an item that has changed since: approved, and still refused.
  const old = await viewer.put(url, ask).send({ version, itemName: name, price: 11 }).expect(202);
  await owner.post(`/admin/staff-requests/${old.body.request.id}/approve`);
  assert.equal((await StoreItem.findById(pie.id).lean()).price, 10);

  const [now] = (await listed(viewer, id)).items;
  const sent = await viewer.delete(url, ask).send({ version: now.version, itemName: name }).expect(202);
  // The owner reads which item it is.
  assert.match(sent.body.request.summary, /حذف صنف لمتجر: متجر: مخبز الياسمين .*فطيرة جبنة/);
  const approved = await owner.post(`/admin/staff-requests/${sent.body.request.id}/approve`).expect(200);
  assert.equal(approved.body.request.status, 'used', approved.text);
  assert.equal(await StoreItem.countDocuments(), 0);
  assert.equal((await notices(user)).length, 2);

  const keeper = await staffBrowser(owner, ['stores.view', 'stores.items']);
  const [, sweets] = (await listed(keeper, id)).categories;
  await keeper.post(`/admin/store-items/${id}/items`).send({ name: 'كنافة', price: 20, categoryId: sweets.id }).expect(201);
  // «stores.items» alone does not open the list.
  const blind = await staffBrowser(owner, ['stores.items']);
  await blind.get(`/admin/stores/${id}/catalog`).expect(403);
});
