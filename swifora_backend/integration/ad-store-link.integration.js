// «فتح صفحة متجر» (the owner, 2026-12-21): a tap on an app ad can open a
// store's page. The dashboard picks the store from a list; the server
// refuses a store that is not there; customers get the link while the store
// exists, drivers never (their app has no store page).
// A real sign-in against the real routes on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-adstore';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-adstore';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Ad = require('../src/models/Ad');
const Store = require('../src/models/Store');
const AdStat = require('../src/models/AdStat');
const AdEventUser = require('../src/models/AdEventUser');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const USER_PASSWORD = 'Olive!Brook2026#User';

let mongoServer;
let app;

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_ad_store_link'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes()]);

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
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/ads', ...gate, require('../src/routes/adminAds'));
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/ads', require('../src/routes/ads'));
  app.get('/admin', ...gate, (req, res) => {
    res.render('index', {
      page: 'dashboard',
      adminTimeFormat: '12h',
      adminSession: requireAdminSession.adminSessionView(req.session.admin),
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
  setEmailDomainLookupForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    Admin.collection.deleteMany({}), User.collection.deleteMany({}),
    Ad.collection.deleteMany({}), Store.collection.deleteMany({}),
    AdStat.collection.deleteMany({}), AdEventUser.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
  ]);
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
});

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return { html: page.text, get: (url) => call('get', url), post: (url, body = {}) => call('post', url, body), put: (url, body = {}) => call('put', url, body) };
}

async function staffWith(owner, permissions) {
  const email = 'staff1@example.test';
  const created = await owner.post('/admin/staff', { fullName: 'موظف 1', email, permissions });
  assert.equal(created.body.success, true, created.text);
  const first = await browser(email, created.body.temporaryPassword);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: created.body.temporaryPassword, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

let phoneSeq = 0;
async function appUser(role, place = {}) {
  phoneSeq += 1;
  const email = `${role}${phoneSeq}@example.test`;
  const user = await User.create({
    fullName: `${role} ${phoneSeq}`, email, password: await bcrypt.hash(USER_PASSWORD, 4), role, status: 'active',
    publicId: String(880000 + phoneSeq), area: 'Al-Bireh', governorate: 'رام الله والبيرة', ...place,
    phoneNumbers: [{ number: `05990008${String(phoneSeq).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
  });
  const login = await request(app).post('/api/auth/login').send({ email, password: USER_PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return login.body.token;
}

async function makeStore(name) {
  const owner = await User.create({
    fullName: `صاحب ${name}`, email: `store-${name.length}-${Date.now()}@example.test`,
    password: await bcrypt.hash(USER_PASSWORD, 4), role: 'store', status: 'active',
    publicId: String(990000 + Math.floor(Math.random() * 9000)), area: 'Biddya', governorate: 'سلفيت',
  });
  return Store.create({
    userId: owner._id, name, sectionId: new mongoose.Types.ObjectId(), phone: '0599222333',
    governorate: 'سلفيت', area: 'Biddya', location: { lat: 32.1, lng: 35.1 },
  });
}

const ENDS = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
const adsFor = async (token) => (await request(app).get('/api/ads').set('Authorization', `Bearer ${token}`).expect(200)).body;

test('the owner links an ad to a store; customers get the link, drivers do not', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.match(owner.html, /<option value="store" data-ad-for="customers providers">يفتح صفحة متجر \(للزبائن\)<\/option>/);
  assert.match(owner.html, /id="adLinkStore"/);

  const pizza = await makeStore('بيتزا ومعجنات الشام');
  await makeStore('زرب ومندي الشام');
  const list = (await owner.get('/admin/ads/stores').expect(200)).body;
  assert.equal(list.success, true);
  assert.deepEqual(list.stores.map((s) => s.name).sort(), ['بيتزا ومعجنات الشام', 'زرب ومندي الشام'].sort());
  assert.deepEqual(Object.keys(list.stores[0]).sort(), ['_id', 'area', 'governorate', 'name']);

  const link = `store:${pizza._id}`;
  const created = await owner.post('/admin/ads', { title: 'أهلاً بأبو الأمير', endsAt: ENDS, link }).expect(201);
  assert.equal(created.body.ad.link, link);

  const shown = (await owner.get('/admin/ads').expect(200)).body;
  assert.equal(shown[0].storeName, 'بيتزا ومعجنات الشام');

  const customer = await appUser('customer');
  assert.equal((await adsFor(customer))[0].link, link);
  const driver = await appUser('provider');
  assert.equal((await adsFor(driver))[0].link, '', 'drivers have no store page');

  // The store goes away: the ad stays, opening nothing, and says so.
  await Store.deleteOne({ _id: pizza._id });
  assert.equal((await adsFor(customer))[0].link, '');
  assert.equal((await owner.get('/admin/ads').expect(200)).body[0].storeName, '');
});

test('a store that is not there, or a bad id, is refused on create and edit', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const gone = new mongoose.Types.ObjectId();
  const refused = await owner.post('/admin/ads', { title: 'x', endsAt: ENDS, link: `store:${gone}` }).expect(400);
  assert.equal(refused.body.message, 'المتجر اللي اخترته للإعلان مش موجود.');
  await owner.post('/admin/ads', { title: 'x', endsAt: ENDS, link: 'store:abc' }).expect(400);
  assert.equal(await Ad.countDocuments(), 0);

  const ad = (await owner.post('/admin/ads', { title: 'x', endsAt: ENDS }).expect(201)).body.ad;
  await owner.put(`/admin/ads/${ad._id}`, { title: 'x', endsAt: ENDS, link: `store:${gone}` }).expect(400);
  const store = await makeStore('متجر');
  const edited = await owner.put(`/admin/ads/${ad._id}`, { title: 'x', endsAt: ENDS, link: `store:${store._id}` }).expect(200);
  assert.equal(edited.body.ad.link, `store:${store._id}`);
});

test('each ad in the list carries its taps and views so far', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const store = await makeStore('بيتزا');
  const ad = (await owner.post('/admin/ads', { title: 'x', endsAt: ENDS, link: `store:${store._id}` }).expect(201)).body.ad;
  const other = (await owner.post('/admin/ads', { title: 'y', endsAt: ENDS }).expect(201)).body.ad;
  const events = (token, list) => request(app).post('/api/ads/events')
    .set('Authorization', `Bearer ${token}`).send({ events: list }).expect(204);

  const a = await appUser('customer');
  const b = await appUser('customer');
  await events(a, [{ adId: ad._id, type: 'impression' }, { adId: ad._id, type: 'tap' }, { adId: ad._id, type: 'tap' }]);
  await events(b, [{ adId: ad._id, type: 'impression' }, { adId: ad._id, type: 'tap' }, { adId: other._id, type: 'impression' }]);

  const list = (await owner.get('/admin/ads').expect(200)).body;
  const byId = new Map(list.map((row) => [row._id, row.stats]));
  assert.deepEqual(byId.get(ad._id), { impressions: 2, viewers: 2, taps: 3, tappers: 2 });
  assert.deepEqual(byId.get(other._id), { impressions: 1, viewers: 1, taps: 0, tappers: 0 });
});

test('the store list needs the ads view permission', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const noAds = await staffWith(owner, ['chat.view']);
  await noAds.get('/admin/ads/stores').expect(403);
});

test('an ad for chosen governorates: only the people registered there; the rest as today', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const ramallah = await appUser('customer');
  const nablus = await appUser('customer', { governorate: 'Nablus', area: 'Nablus' });
  const driver = await appUser('provider', { governorate: 'نابلس', area: 'Nablus' });
  const nowhere = await appUser('customer', { governorate: '', area: '' });
  const titles = async (token) => (await adsFor(token)).map((ad) => ad.title).sort();
  const make = async (title, extra) => (await owner.post('/admin/ads', { title, endsAt: ENDS, ...extra }).expect(201)).body.ad;

  const everywhere = await make('للكل');
  assert.deepEqual(everywhere.governorates, []);
  // An ad from before the choice has no such field at all.
  await Ad.collection.updateOne({ title: 'للكل' }, { $unset: { governorates: '' } });
  const local = await make('لنابلس', { governorates: 'نابلس، جنين' });
  assert.deepEqual(local.governorates, ['نابلس', 'جنين']);

  assert.deepEqual(await titles(ramallah), ['للكل']);
  assert.deepEqual(await titles(nablus), ['للكل', 'لنابلس'].sort());
  assert.deepEqual(await titles(driver), ['للكل', 'لنابلس'].sort());
  assert.deepEqual(await titles(nowhere), ['للكل']);
  await request(app).get('/api/ads').expect(401);

  // The answer is one person's: nothing on the way keeps it, and it does
  // not tell the app who else sees what.
  const answer = await request(app).get('/api/ads').set('Authorization', `Bearer ${nablus}`).expect(200);
  assert.equal(answer.headers['cache-control'], 'private, no-store');
  assert.equal(answer.body.some((ad) => 'governorates' in ad), false);

  // Edited: an older page that does not send the field keeps it; then changed.
  const put = (body) => owner.put(`/admin/ads/${local._id}`, { title: 'لنابلس', endsAt: ENDS, ...body });
  assert.deepEqual((await put({}).expect(200)).body.ad.governorates, ['نابلس', 'جنين']);
  assert.deepEqual((await put({ governorates: 'رام الله والبيرة' }).expect(200)).body.ad.governorates, ['رام الله والبيرة']);
  assert.deepEqual(await titles(nablus), ['للكل']);
  assert.deepEqual(await titles(ramallah), ['للكل', 'لنابلس'].sort());
  assert.deepEqual((await owner.get('/admin/ads').expect(200)).body.find((ad) => ad._id === local._id).governorates, ['رام الله والبيرة']);
  assert.match((await put({ governorates: 'نابلس، مكان' }).expect(400)).body.message, /محافظة/);
  assert.deepEqual((await put({ governorates: '' }).expect(200)).body.ad.governorates, []);
  assert.deepEqual(await titles(nowhere), ['للكل', 'لنابلس'].sort());

  const viewer = await staffWith(owner, ['ads.view']);
  await viewer.put(`/admin/ads/${local._id}`, { title: 'x', endsAt: ENDS, governorates: 'نابلس' }).expect(403);
});

test('five ads of another place do not push out the ones for all', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const customer = await appUser('customer');
  await owner.post('/admin/ads', { title: 'للكل', endsAt: ENDS, sortOrder: 9 }).expect(201);
  for (let i = 0; i < 5; i += 1) await owner.post('/admin/ads', { title: `نابلس ${i}`, endsAt: ENDS, governorates: 'نابلس', sortOrder: 0 }).expect(201);
  assert.deepEqual((await adsFor(customer)).map((ad) => ad.title), ['للكل']);
});
