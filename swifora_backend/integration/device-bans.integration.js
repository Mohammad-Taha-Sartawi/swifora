// New accounts here are not held for email confirmation
// (services/emailVerification.js, tested in email-verification.integration.js).
process.env.EMAIL_VERIFICATION = 'off';
// Blocking a frozen account's phones and number (services/accountBans.js):
// the app sends its device id, the dashboard freezes with "block the phones"
// and "block the number", a new customer from that phone waits for review,
// a driver's request is marked, one number belongs to one account, and
// activating lifts it all. Real routes, real MongoDB
// (in-memory), a real dashboard sign-in.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-device-bans';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-device-bans';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Device = require('../src/models/Device');
const AccountBan = require('../src/models/AccountBan');
const PendingProvider = require('../src/models/PendingProvider');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const accountBans = require('../src/services/accountBans');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const PASSWORD = 'Granite!Bay2026#User';
const PHONE_BROWSER = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36';

const PHONE_A = 'p:android,i:1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b,a:3f2a9c1d7e6b5a40';
const PHONE_A_REINSTALLED = 'p:android,i:9c1f6a02-6d55-4a8e-9b0e-0d3b2c8f4e11,a:3f2a9c1d7e6b5a40';
const PHONE_B = 'p:ios,i:5d0c8e3a-7f21-4b9c-8e6d-2a1f0b9c3d4e';

let mongoServer;
let app;
let ip = 0;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_device_bans'));
  await Promise.all([Admin, User, Device, AccountBan, PendingProvider].map((model) => model.createIndexes()));

  app = express();
  // Each sign-up comes from its own address (the sign-up limit is per address).
  app.set('trust proxy', 'loopback');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/middleware/auth'), require('../src/routes/users'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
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
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  accountBans.resetForTesting();
  await Promise.all([Admin, User, Device, AccountBan, PendingProvider].map((model) => model.collection.deleteMany({})));
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
function signUp({ email, phone, device, role = 'customer' }) {
  ip += 1;
  let req = request(app).post('/api/auth/register').set('X-Forwarded-For', `10.9.${ip >> 8}.${ip & 255}`);
  if (device) req = req.set('X-Device-Id', device);
  return req.send({
    fullName: 'زبون التجربة',
    email,
    phone,
    password: PASSWORD,
    role,
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    privacyPolicy: true,
  });
}

function signIn(email, device) {
  ip += 1;
  let req = request(app).post('/api/auth/login').set('X-Forwarded-For', `10.8.${ip >> 8}.${ip & 255}`);
  if (device) req = req.set('X-Device-Id', device);
  return req.send({ email, password: PASSWORD, role: 'customer' });
}

/** The dashboard, signed in as the owner, calling the API like main.js. */
async function dashboard() {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').set('User-Agent', PHONE_BROWSER).type('form')
    .send({ identifier: OWNER_EMAIL, password: OWNER_PASSWORD, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token)
      .set('User-Agent', PHONE_BROWSER);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    get: (url) => call('get', url),
    put: (url, body = {}) => call('put', url, body),
    del: (url) => call('delete', url),
  };
}

async function customer(email) {
  return User.findOne({ email }).lean();
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('a sign-up notes the phone, keeping only a keyed hash of its ids', async () => {
  await signUp({ email: 'first@example.test', phone: '0599410001', device: PHONE_A }).expect(201);
  const user = await customer('first@example.test');
  const devices = await Device.find({ 'users.userId': user._id }).lean();
  assert.equal(devices.length, 2, 'the install id and ANDROID_ID');
  assert.deepEqual(devices.map((d) => d.kind).sort(), ['android', 'install']);
  const stored = JSON.stringify(devices);
  assert.ok(!stored.includes('3f2a9c1d7e6b5a40') && !stored.includes('1b4e28ba'), 'no raw id is stored');
  devices.forEach((device) => assert.match(device.hash, /^[0-9a-f]{64}$/));
});

test('freezing with blocks holds the next sign-up from that phone, and activating it opens it', async () => {
  await signUp({ email: 'bad@example.test', phone: '0599410001', device: PHONE_A }).expect(201);
  const bad = await customer('bad@example.test');
  const owner = await dashboard();

  const frozen = await owner.put(`/admin/users/${bad._id}/status`, {
    status: 'blocked', reason: 'نشاط مشبوه', blockDevices: true, blockPhone: true,
  });
  assert.equal(frozen.body.success, true, frozen.text);
  const bans = await AccountBan.find({ active: true }).lean();
  assert.deepEqual(bans.map((ban) => ban.kind).sort(), ['device', 'device', 'phone']);
  assert.ok(bans.every((ban) => ban.reason === 'نشاط مشبوه' && String(ban.sourceUserId) === String(bad._id)));

  // Reinstalled app (new install id), same Android phone, new number and email.
  const again = await signUp({ email: 'again@example.test', phone: '0599410002', device: PHONE_A_REINSTALLED }).expect(201);
  assert.equal(again.body.pending, true);
  assert.equal(again.body.code, 'ACCOUNT_UNDER_REVIEW');
  assert.equal(again.body.token, undefined, 'no session for a held account');
  const held = await customer('again@example.test');
  assert.equal(held.status, 'pending');
  assert.equal(held.reviewHold.device, true);
  assert.equal(held.reviewHold.phone, false);
  assert.deepEqual(held.reviewHold.sourceUserIds.map(String), [String(bad._id)]);

  const refused = await signIn('again@example.test', PHONE_A_REINSTALLED).expect(403);
  assert.match(refused.body.error, /قيد المراجعة/);

  // The file shows why it waits, and the phone it shares with the frozen account.
  const view = await owner.get(`/admin/users/${held._id}/devices`).expect(200);
  assert.equal(view.body.reviewHold.device, true);
  assert.equal(view.body.reviewHold.sources[0].publicId, bad.publicId);
  const android = view.body.devices.find((device) => device.kind === 'android');
  assert.equal(android.blocked, true);
  assert.deepEqual(android.otherAccounts.map((account) => account.id), [String(bad._id)]);

  // "تفعيل" on the held account opens it.
  const opened = await owner.put(`/admin/users/${held._id}/status`, { status: 'active' });
  assert.equal(opened.body.success, true, opened.text);
  const now = await customer('again@example.test');
  assert.equal(now.status, 'active');
  assert.equal(now.reviewHold, null);
  await signIn('again@example.test', PHONE_A_REINSTALLED).expect(200);
});

test('a frozen customer\'s blocked number: no second account gets it; a driver request from its phone is marked', async () => {
  await signUp({ email: 'bad@example.test', phone: '0599410001', device: PHONE_A }).expect(201);
  const bad = await customer('bad@example.test');
  const owner = await dashboard();
  await owner.put(`/admin/users/${bad._id}/status`, { status: 'blocked', blockPhone: true }).expect(200);
  assert.equal(await AccountBan.countDocuments({ kind: 'device' }), 0, 'only what was ticked');

  // The frozen account still holds the number: one number, one account.
  const same = await signUp({ email: 'same@example.test', phone: '+970599410001', device: PHONE_B }).expect(409);
  assert.equal(same.body.code, 'PHONE_IN_USE');

  // Not a driver either (services/accountIdentity.js).
  await signUp({ email: 'driver@example.test', phone: '0599410001', device: PHONE_B, role: 'provider' }).expect(409);

  // Its owner deleted, the number is free but still blocked: marked.
  await User.deleteOne({ _id: bad._id });
  await signUp({ email: 'driver@example.test', phone: '0599410001', device: PHONE_B, role: 'provider' }).expect(201);
  const request = await PendingProvider.findOne({ email: 'driver@example.test' }).lean();
  assert.equal(request.banMatch.phone, true);
  assert.equal(request.banMatch.device, false);
});

test('activating the frozen account lifts its blocks', async () => {
  await signUp({ email: 'bad@example.test', phone: '0599410001', device: PHONE_A }).expect(201);
  const bad = await customer('bad@example.test');
  const owner = await dashboard();
  await owner.put(`/admin/users/${bad._id}/status`, { status: 'blocked', blockDevices: true, blockPhone: true }).expect(200);
  await owner.put(`/admin/users/${bad._id}/status`, { status: 'active' }).expect(200);
  assert.equal(await AccountBan.countDocuments({ active: true }), 0);

  const next = await signUp({ email: 'sister@example.test', phone: '0599410003', device: PHONE_A }).expect(201);
  assert.equal(typeof next.body.token, 'string', 'no review once the blocks are lifted');
});

test('one block lifted from the file; signing in to a live account from a blocked phone still works', async () => {
  await signUp({ email: 'bad@example.test', phone: '0599410001', device: PHONE_A }).expect(201);
  await signUp({ email: 'family@example.test', phone: '0599410004', device: PHONE_B }).expect(201);
  const bad = await customer('bad@example.test');
  const owner = await dashboard();
  await owner.put(`/admin/users/${bad._id}/status`, { status: 'blocked', blockDevices: true, blockPhone: true }).expect(200);

  // A family member's existing account, used on the blocked phone.
  await signIn('family@example.test', PHONE_A).expect(200);

  const view = await owner.get(`/admin/users/${bad._id}/devices`).expect(200);
  assert.equal(view.body.blocks.length, 3);
  const phoneBlock = view.body.blocks.find((block) => block.kind === 'phone');
  assert.equal(phoneBlock.label, '0599410001');
  assert.equal(phoneBlock.fromThisAccount, true);

  await owner.del(`/admin/users/${bad._id}/blocks/${phoneBlock.id}`).expect(200);
  await owner.del(`/admin/users/${bad._id}/blocks/${phoneBlock.id}`).expect(404);
  assert.equal(await AccountBan.countDocuments({ active: true }), 2);
});

test('a number another customer uses cannot be added to an account', async () => {
  await signUp({ email: 'one@example.test', phone: '0599410001', device: PHONE_A }).expect(201);
  const two = await signUp({ email: 'two@example.test', phone: '0599410002', device: PHONE_B }).expect(201);
  const res = await request(app).post('/api/users/phones')
    .set('Authorization', `Bearer ${two.body.token}`)
    .send({ number: '0599410001' })
    .expect(409);
  assert.equal(res.body.code, 'PHONE_IN_USE');
});
