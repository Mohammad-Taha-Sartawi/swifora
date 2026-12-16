// The official store's list of items (owner 2026-12-15): the store builds
// «قائمتي» (sections, items with options, متوفر / نفد / مخفي, pictures,
// logo and cover); customers read a store's list (never hidden items, «نفد»
// faded, approved pictures only); the team reviews pictures and can hide an
// item. The real app routes and the dashboard, on a real MongoDB
// (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-catalog';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-catalog';
const IMAGES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-catalog-images-'));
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
const Notification = require('../src/models/Notification');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { deleteStoreCatalog } = require('../src/services/storeCatalog');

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
  await mongoose.connect(replSet.getUri('swifora_store_catalog'));
  await Promise.all([Admin, User, Store, StoreSection, StoreCategory, StoreItem, Notification, AppFeature]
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
  await Promise.all([Admin, User, Store, StoreSection, StoreCategory, StoreItem, Notification, AppFeature]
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
    email: `${role}${accountCount}@catalog.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(80000 + accountCount),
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
  };
}

const as = (token) => ({
  get: (url) => request(app).get(url).set('Authorization', `Bearer ${token}`),
  post: (url) => request(app).post(url).set('Authorization', `Bearer ${token}`),
  put: (url) => request(app).put(url).set('Authorization', `Bearer ${token}`),
  delete: (url) => request(app).delete(url).set('Authorization', `Bearer ${token}`),
});

const imageFiles = () => fs.readdirSync(IMAGES_DIR);

const PIE = {
  name: 'فطيرة جبنة',
  description: 'جبنة بيضا وعكاوي',
  price: 4,
  unit: 'حبة',
  optionGroups: [
    { name: 'الحجم', min: 1, max: 1, options: [{ name: 'صغيرة', price: 0 }, { name: 'كبيرة', price: 3 }] },
    { name: 'إضافات', min: 0, max: 2, options: [{ name: 'زعتر', price: 1 }, { name: 'زيتون', price: 1 }] },
  ],
};

async function buildList(token) {
  const store = as(token);
  const pastry = (await store.post('/api/stores/me/catalog/categories').send({ name: 'معجنات' }).expect(201)).body.category;
  const sweets = (await store.post('/api/stores/me/catalog/categories').send({ name: 'حلويات' }).expect(201)).body.category;
  const pie = (await store.post('/api/stores/me/catalog/items').send({ ...PIE, categoryId: pastry.id }).expect(201)).body.item;
  const zaatar = (await store.post('/api/stores/me/catalog/items')
    .send({ name: 'مناقيش زعتر', price: '3.005', categoryId: pastry.id }).expect(201)).body.item;
  const maamoul = (await store.post('/api/stores/me/catalog/items')
    .send({ name: 'صينية معمول', price: 45, categoryId: sweets.id }).expect(201)).body.item;
  return { pastry, sweets, pie, zaatar, maamoul };
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('a store builds its list; a customer sees it, without hidden items, «نفد» faded', async () => {
  const { store: storeDoc, token } = await makeStore();
  const store = as(token);
  const { pastry, sweets, pie, zaatar, maamoul } = await buildList(token);

  assert.equal(pie.price, 4);
  assert.equal(pie.status, 'available');
  assert.equal(pie.optionGroups.length, 2);
  assert.deepEqual(pie.optionGroups[0].options.map((option) => [option.name, option.price]), [['صغيرة', 0], ['كبيرة', 3]]);
  // Prices are kept to agorot.
  assert.equal(zaatar.price, 3.01);
  assert.equal((await Store.findById(storeDoc._id).lean()).catalogCount, 3);

  // «نفد»: still shown, not orderable; hidden: not shown at all.
  await store.put(`/api/stores/me/catalog/items/${zaatar.id}/status`).send({ status: 'sold_out' }).expect(200);
  await store.put(`/api/stores/me/catalog/items/${maamoul.id}/status`).send({ status: 'hidden' }).expect(200);
  assert.equal((await Store.findById(storeDoc._id).lean()).catalogCount, 2);

  const mine = (await store.get('/api/stores/me/catalog').expect(200)).body;
  assert.deepEqual(mine.categories.map((category) => [category.name, category.items.map((item) => item.status)]),
    [['معجنات', ['available', 'sold_out']], ['حلويات', ['hidden']]]);

  const buyer = as(await customer());
  const seen = (await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200)).body;
  // A section with only hidden items is not shown.
  assert.deepEqual(seen.categories.map((category) => category.name), ['معجنات']);
  assert.deepEqual(seen.categories[0].items.map((item) => [item.name, item.available]),
    [['فطيرة جبنة', true], ['مناقيش زعتر', false]]);
  assert.equal(seen.categories[0].items[0].imageUrl, '');
  assert.equal('status' in seen.categories[0].items[0], false);

  // The store list says the store has a list.
  const page = (await buyer.get(`/api/stores/${storeDoc._id}`).expect(200)).body.store;
  assert.equal(page.hasCatalog, true);
  assert.equal(page.logoUrl, '');

  // «نفد» does not come back by itself: it stays until the store changes it.
  const later = (await store.get('/api/stores/me/catalog').expect(200)).body;
  assert.equal(later.categories[0].items[1].status, 'sold_out');
  await store.put(`/api/stores/me/catalog/items/${zaatar.id}/status`).send({ status: 'available' }).expect(200);

  // Reorder sections and items.
  await store.put('/api/stores/me/catalog/categories/order').send({ ids: [sweets.id, pastry.id] }).expect(200);
  await store.put(`/api/stores/me/catalog/categories/${pastry.id}/order`).send({ ids: [zaatar.id, pie.id] }).expect(200);
  const reordered = (await store.get('/api/stores/me/catalog').expect(200)).body.categories;
  assert.deepEqual(reordered.map((category) => category.name), ['حلويات', 'معجنات']);
  assert.deepEqual(reordered[1].items.map((item) => item.name), ['مناقيش زعتر', 'فطيرة جبنة']);
  // An order that misses one, or names another store's item, is refused.
  await store.put('/api/stores/me/catalog/categories/order').send({ ids: [sweets.id] }).expect(400);
  await store.put(`/api/stores/me/catalog/categories/${pastry.id}/order`).send({ ids: [zaatar.id, maamoul.id] }).expect(400);
});

test('«نفد أو مخفي»: the store finds its unavailable items, by name with any alef form', async () => {
  const { token } = await makeStore();
  const store = as(token);
  const { pastry, zaatar, maamoul, pie } = await buildList(token);
  await store.post('/api/stores/me/catalog/items').send({ name: 'أصابع زينب', price: 10, categoryId: pastry.id }).expect(201);
  await store.put(`/api/stores/me/catalog/items/${zaatar.id}/status`).send({ status: 'sold_out' }).expect(200);
  await store.put(`/api/stores/me/catalog/items/${maamoul.id}/status`).send({ status: 'hidden' }).expect(200);

  const unavailable = (await store.get('/api/stores/me/catalog/items?status=unavailable').expect(200)).body.items;
  assert.deepEqual(unavailable.map((item) => item.name).sort(), ['صينية معمول', 'مناقيش زعتر'].sort());

  const found = (await store.get(`/api/stores/me/catalog/items?q=${encodeURIComponent('اصابع')}`).expect(200)).body.items;
  assert.deepEqual(found.map((item) => item.name), ['أصابع زينب']);
  const none = (await store.get(`/api/stores/me/catalog/items?status=unavailable&q=${encodeURIComponent('فطيرة')}`).expect(200)).body.items;
  assert.deepEqual(none, []);
  assert.ok(pie.id);
});

test('wrong items, options and states are refused with a clear message', async () => {
  const { token } = await makeStore();
  const store = as(token);
  const { pastry, pie } = await buildList(token);
  const bad = [
    { name: '', price: 3 },
    { name: 'خبز', price: 0 },
    { name: 'خبز', price: -1 },
    { name: 'خبز', price: 10001 },
    { name: 'خبز', price: 'abc' },
    { name: 'خبز', price: 3, status: 'gone' },
    { name: 'خبز', price: 3, optionGroups: [{ name: 'الحجم', min: 1, max: 1, options: [] }] },
    { name: 'خبز', price: 3, optionGroups: [{ name: 'الحجم', min: 2, max: 1, options: [{ name: 'أ' }, { name: 'ب' }] }] },
    { name: 'خبز', price: 3, optionGroups: [{ name: 'الحجم', min: 0, max: 3, options: [{ name: 'أ' }, { name: 'ب' }] }] },
    { name: 'خبز', price: 3, optionGroups: [{ name: 'الحجم', options: [{ name: 'أ' }, { name: 'أ' }] }] },
    { name: 'خبز', price: 3, optionGroups: [{ name: 'إضافات', options: [{ name: 'جبنة', price: -2 }] }] },
  ];
  for (const body of bad) {
    const res = await store.post('/api/stores/me/catalog/items').send({ ...body, categoryId: pastry.id });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(typeof res.body.message, 'string');
  }
  // A section of another store, or none.
  const other = await makeStore();
  const theirs = (await as(other.token).post('/api/stores/me/catalog/categories').send({ name: 'خبز' }).expect(201)).body.category;
  await store.post('/api/stores/me/catalog/items').send({ name: 'خبز', price: 3, categoryId: theirs.id }).expect(404);
  await store.post('/api/stores/me/catalog/items').send({ name: 'خبز', price: 3 }).expect(404);
  // Another store's item.
  await as(other.token).put(`/api/stores/me/catalog/items/${pie.id}`).send({ price: 1 }).expect(404);

  // A section with items is not deleted; an empty one is.
  const notEmpty = await store.delete(`/api/stores/me/catalog/categories/${pastry.id}`).expect(409);
  assert.equal(notEmpty.body.code, 'CATEGORY_NOT_EMPTY');
  const empty = (await store.post('/api/stores/me/catalog/categories').send({ name: 'مشروبات' }).expect(201)).body.category;
  await store.delete(`/api/stores/me/catalog/categories/${empty.id}`).expect(200);

  // An edit changes only what was sent, and can move the item.
  const sweets = (await store.get('/api/stores/me/catalog').expect(200)).body.categories.find((c) => c.name === 'حلويات');
  const edited = (await store.put(`/api/stores/me/catalog/items/${pie.id}`).send({ price: 5, categoryId: sweets.id }).expect(200)).body.item;
  assert.equal(edited.price, 5);
  assert.equal(edited.name, 'فطيرة جبنة');
  assert.equal(edited.optionGroups.length, 2);
  assert.equal(edited.categoryId, sweets.id);

  // Customers and drivers cannot touch a list.
  await as(await customer()).post('/api/stores/me/catalog/categories').send({ name: 'x' }).expect(403);
});

test('pictures wait for the team; approved ones reach customers, refused ones tell the store why', async () => {
  const { store: storeDoc, user, token } = await makeStore();
  const store = as(token);
  const { pie } = await buildList(token);
  const buyer = as(await customer());

  // Not a picture.
  await store.put(`/api/stores/me/catalog/items/${pie.id}/image`).attach('image', Buffer.from('hello'), 'a.jpg').expect(400);

  const sent = (await store.put(`/api/stores/me/catalog/items/${pie.id}/image`).attach('image', JPEG, 'pie.jpg').expect(200)).body.item;
  assert.equal(sent.image.url, '');
  assert.match(sent.image.pendingUrl, /^\/uploads\/stores\/[0-9a-f-]{36}\.jpg$/);
  const logo = (await store.put('/api/stores/me/logo').attach('image', JPEG, 'logo.jpg').expect(200)).body.image;
  assert.match(logo.pendingUrl, /^\/uploads\/stores\//);
  await store.put('/api/stores/me/cover').attach('image', JPEG, 'cover.jpg').expect(200);
  assert.equal(imageFiles().length, 3);
  // Its own home shows them while they wait (the owner, 2026-12-16).
  let myProfile = (await store.get('/api/stores/me').expect(200)).body.store;
  assert.equal(myProfile.logo.pendingUrl, logo.pendingUrl);
  assert.equal(myProfile.logo.url, '');
  assert.match(myProfile.cover.pendingUrl, /^\/uploads\/stores\//);

  // Customers do not see waiting pictures.
  let seen = (await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200)).body;
  assert.equal(seen.categories[0].items[0].imageUrl, '');
  assert.equal((await buyer.get(`/api/stores/${storeDoc._id}`).expect(200)).body.store.logoUrl, '');

  // The team's list.
  const owner = await ownerBrowser();
  const waiting = (await owner.get('/admin/stores/image-reviews').expect(200)).body.images;
  assert.deepEqual(waiting.map((row) => row.kind).sort(), ['cover', 'item', 'logo']);
  assert.equal(waiting.find((row) => row.kind === 'item').itemName, 'فطيرة جبنة');

  // Approve the item picture and the logo.
  await owner.post(`/admin/stores/${storeDoc._id}/images/review`).send({ kind: 'item', itemId: pie.id, approve: true }).expect(200);
  await owner.post(`/admin/stores/${storeDoc._id}/images/review`).send({ kind: 'logo', approve: true }).expect(200);
  // A refusal needs a reason.
  await owner.post(`/admin/stores/${storeDoc._id}/images/review`).send({ kind: 'cover', approve: false }).expect(400);
  await owner.post(`/admin/stores/${storeDoc._id}/images/review`).send({ kind: 'cover', approve: false, reason: 'الصورة غير واضحة' }).expect(200);
  // Nothing left to review.
  await owner.post(`/admin/stores/${storeDoc._id}/images/review`).send({ kind: 'cover', approve: true }).expect(409);
  assert.deepEqual((await owner.get('/admin/stores/image-reviews').expect(200)).body.images, []);

  seen = (await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200)).body;
  assert.equal(seen.categories[0].items[0].imageUrl, sent.image.pendingUrl);
  const page = (await buyer.get(`/api/stores/${storeDoc._id}`).expect(200)).body.store;
  assert.equal(page.logoUrl, logo.pendingUrl);
  assert.equal(page.coverUrl, '');
  // The refused cover's file is gone; the store reads why, and is told.
  assert.equal(imageFiles().length, 2);
  const mine = (await store.get('/api/stores/me/catalog').expect(200)).body;
  assert.equal(mine.cover.rejectReason, 'الصورة غير واضحة');
  myProfile = (await store.get('/api/stores/me').expect(200)).body.store;
  assert.equal(myProfile.logo.url, logo.pendingUrl);
  assert.equal(myProfile.cover.rejectReason, 'الصورة غير واضحة');
  const notice = await Notification.findOne({ userId: user._id, type: 'store_catalog' }).lean();
  assert.match(notice.body, /صورة الغلاف: الصورة غير واضحة/);

  // A new picture waits while the approved one stays; approving it removes the old file.
  const second = (await store.put(`/api/stores/me/catalog/items/${pie.id}/image`).attach('image', JPEG, 'pie2.jpg').expect(200)).body.item;
  assert.equal(second.image.url, sent.image.pendingUrl);
  seen = (await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200)).body;
  assert.equal(seen.categories[0].items[0].imageUrl, sent.image.pendingUrl);
  await owner.post(`/admin/stores/${storeDoc._id}/images/review`).send({ kind: 'item', itemId: pie.id, approve: true }).expect(200);
  assert.equal(imageFiles().length, 2);

  // Deleting the item deletes its picture.
  await store.delete(`/api/stores/me/catalog/items/${pie.id}`).expect(200);
  assert.equal(imageFiles().length, 1);
  await deleteStoreCatalog(storeDoc._id, await Store.findById(storeDoc._id).select('logo cover').lean());
  assert.equal(imageFiles().length, 0);
  assert.equal(await StoreCategory.countDocuments({ storeId: storeDoc._id }), 0);
});

test('the team hides a wrong item from customers and shows it again; the store is told', async () => {
  const { store: storeDoc, user, token } = await makeStore();
  const { pie } = await buildList(token);
  const owner = await ownerBrowser();

  const listed = (await owner.get(`/admin/stores/${storeDoc._id}/catalog`).expect(200)).body;
  assert.equal(listed.catalogCount, 3);
  assert.equal(listed.categories[0].items[0].name, 'فطيرة جبنة');

  await owner.put(`/admin/stores/${storeDoc._id}/catalog/items/${pie.id}/hidden`).send({ hidden: true }).expect(400);
  const hidden = (await owner.put(`/admin/stores/${storeDoc._id}/catalog/items/${pie.id}/hidden`)
    .send({ hidden: true, reason: 'صنف ممنوع' }).expect(200)).body.item;
  assert.equal(hidden.adminHidden, true);
  assert.equal((await Store.findById(storeDoc._id).lean()).catalogCount, 2);

  const buyer = as(await customer());
  let seen = (await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200)).body;
  assert.equal(seen.categories[0].items.some((item) => item.name === 'فطيرة جبنة'), false);
  // The store sees it hidden by the team, with the reason; making it
  // available does not show it.
  await as(token).put(`/api/stores/me/catalog/items/${pie.id}/status`).send({ status: 'available' }).expect(200);
  const mine = (await as(token).get('/api/stores/me/catalog').expect(200)).body.categories[0].items[0];
  assert.equal(mine.adminHidden, true);
  assert.equal(mine.adminHiddenReason, 'صنف ممنوع');
  seen = (await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200)).body;
  assert.equal(seen.categories[0].items.some((item) => item.name === 'فطيرة جبنة'), false);
  assert.ok(await Notification.exists({ userId: user._id, type: 'store_catalog', title: 'أخفينا صنفاً من قائمتك' }));

  await owner.put(`/admin/stores/${storeDoc._id}/catalog/items/${pie.id}/hidden`).send({ hidden: false }).expect(200);
  seen = (await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200)).body;
  assert.equal(seen.categories[0].items[0].name, 'فطيرة جبنة');
  assert.equal((await Store.findById(storeDoc._id).lean()).catalogCount, 3);
});

test('a store whose account is frozen has no list for customers', async () => {
  const { store: storeDoc, user, token } = await makeStore();
  await buildList(token);
  const buyer = as(await customer());
  await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(200);
  await User.updateOne({ _id: user._id }, { $set: { status: 'blocked' } });
  await buyer.get(`/api/stores/${storeDoc._id}/catalog`).expect(404);
  await buyer.get(`/api/stores/${new mongoose.Types.ObjectId()}/catalog`).expect(404);
  await buyer.get('/api/stores/not-an-id/catalog').expect(404);
});
