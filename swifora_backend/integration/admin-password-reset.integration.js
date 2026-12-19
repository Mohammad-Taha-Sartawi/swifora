// «نسيت كلمة المرور؟» on the dashboard's sign-in page, for the platform
// owner only (owner, 2026-12-15): an emailed link, once, for 30 minutes.
// Through the real sign-in pages, on a real MongoDB (in-memory).
const { after, afterEach, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-password-reset';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-password-reset';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { createAdminBrowserHeaders } = require('../src/security/adminBrowserHeaders');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { generateTotpCode } = require('../src/security/totp');
const alerts = require('../src/services/adminAlerts');
const { LINK_TTL_MS, RESEND_COOLDOWN_MS, setAdminPasswordResetMailerForTests } = require('../src/services/adminPasswordReset');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const NEW_PASSWORD = 'Olive!Harbor2026#Fresh';
const STAFF_EMAIL = 'staff@example.test';

let mongoServer;
let app;
let mails = [];
let pushes = [];
let ipCount = 0;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_admin_password_reset'));
  await Promise.all([Admin.createIndexes(), AdminPushSubscription.createIndexes(), StaffActivity.createIndexes()]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', createAdminBrowserHeaders());
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.get('/admin', ...gate, (req, res) => res.send('dashboard'));
});

after(async () => {
  setAdminPasswordResetMailerForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  mails = [];
  pushes = [];
  setAdminPasswordResetMailerForTests({
    sendAdminPasswordReset: async (mail) => { mails.push({ kind: 'link', ...mail }); },
    sendAdminPasswordChanged: async (mail) => { mails.push({ kind: 'changed', ...mail }); },
  });
  alerts.resetForTesting();
  alerts.setSenderForTesting(async (subscription, payload) => {
    pushes.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
  });
  process.env.ADMIN_REQUIRE_2FA = 'off';
  await Promise.all([
    Admin.collection.deleteMany({}),
    AdminPushSubscription.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
  ]);
});

afterEach(() => {
  alerts.resetForTesting();
  delete process.env.ADMIN_REQUIRE_2FA;
});

// Each test from its own network, so the per-network limits stay apart.
function newBrowser() {
  ipCount += 1;
  const ip = `198.51.100.${120 + ipCount}`;
  const agent = request.agent(app);
  const wrap = (method) => (url) => agent[method](url).set('X-Forwarded-For', ip);
  return { agent, get: wrap('get'), post: wrap('post') };
}

const csrfOf = (html) => html.match(/name="_csrf" value="([^"]+)"/)[1];
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function waitFor(check) {
  for (let i = 0; i < 100; i += 1) {
    const value = await check();
    if (value) return value;
    await wait(20);
  }
  return null;
}

async function seedOwner(extra = {}) {
  const owner = await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4), ...extra });
  await ensureAdminOwner({ env: {} });
  return owner;
}

async function askForLink(b, email) {
  const page = await b.get('/admin/forgot-password').expect(200);
  return b.post('/admin/forgot-password').type('form').send({ email, _csrf: csrfOf(page.text) });
}

async function signIn(b, password, twoFactorCode = '') {
  const page = await b.get('/admin/login').expect(200);
  return b.post('/admin/login').type('form').send({ identifier: OWNER_EMAIL, password, twoFactorCode, _csrf: csrfOf(page.text) });
}

async function expectOk(pending) {
  const res = await pending;
  assert.equal(res.status, 200, res.text);
  return res;
}

function tokenFrom(mail) {
  return new URL(mail.link).searchParams.get('token');
}

test('the sign-in page links to «نسيت كلمة المرور؟», for the owner', async () => {
  const b = newBrowser();
  const login = await b.get('/admin/login').expect(200);
  assert.match(login.text, /href="\/admin\/forgot-password">نسيت كلمة المرور؟ \(لصاحب المنصة\)/);
  const page = await b.get('/admin/forgot-password').expect(200);
  assert.match(page.text, /لصاحب المنصة فقط/);
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.headers['referrer-policy'], 'same-origin');
});

test('the owner gets a link, chooses a new password, and every session ends', async () => {
  const ownerAccount = await seedOwner();
  await AdminPushSubscription.create({
    adminId: ownerAccount._id, endpoint: 'https://fcm.googleapis.com/fcm/send/owner-phone',
    keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(16) }, sessionVersion: 0,
  });
  // Signed in on another device, which the change signs out.
  const other = newBrowser();
  assert.equal((await signIn(other, OWNER_PASSWORD)).status, 302);
  await other.get('/admin').expect(200);

  const b = newBrowser();
  const sent = await expectOk(askForLink(b, '  Owner@Example.test '));
  assert.match(sent.text, /تحقّق من بريدك/);
  const mail = await waitFor(() => mails.find((m) => m.kind === 'link'));
  assert.ok(mail, 'the link was emailed');
  assert.equal(mail.to, OWNER_EMAIL);
  assert.equal(mail.name, 'صاحب المنصة');
  assert.match(mail.link, /\/admin\/password-reset\?token=[A-Za-z0-9_-]{43}$/);
  const token = tokenFrom(mail);
  // Only its hash is kept.
  const kept = await Admin.findById(ownerAccount._id).select('+passwordResetTokenHash').lean();
  assert.notEqual(kept.passwordResetTokenHash, token);
  assert.match(kept.passwordResetTokenHash, /^[a-f0-9]{64}$/);

  const form = await b.get(`/admin/password-reset?token=${token}`).expect(200);
  assert.match(form.text, /اختر كلمة مرور جديدة/);
  assert.equal(form.headers['referrer-policy'], 'same-origin');
  const csrf = csrfOf(form.text);
  const short = await b.post('/admin/password-reset').type('form')
    .send({ token, newPassword: 'short', confirmPassword: 'short', _csrf: csrf }).expect(400);
  assert.match(short.text, /حرفاً على الأقل/);
  const mismatch = await b.post('/admin/password-reset').type('form')
    .send({ token, newPassword: NEW_PASSWORD, confirmPassword: `${NEW_PASSWORD}x`, _csrf: csrf }).expect(400);
  assert.match(mismatch.text, /غير متطابقين/);

  const done = await b.post('/admin/password-reset').type('form')
    .send({ token, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD, _csrf: csrf }).expect(303);
  assert.equal(done.headers.location, '/admin/login?reason=password-reset');
  const notice = await b.get('/admin/login').query({ reason: 'password-reset' }).expect(200);
  assert.match(notice.text, /تم تغيير كلمة المرور/);

  // The owner's phone heard of it before the change, and the email came.
  assert.ok(pushes.some((push) => push.kind === 'password-reset'));
  assert.ok(await waitFor(() => mails.find((m) => m.kind === 'changed' && m.to === OWNER_EMAIL)));
  // The other device is signed out.
  const out = await other.get('/admin');
  assert.notEqual(out.status, 200);
  // The old password no longer signs in; the new one does.
  assert.equal((await signIn(newBrowser(), OWNER_PASSWORD)).status, 401);
  assert.equal((await signIn(newBrowser(), NEW_PASSWORD)).status, 302);
  // The link works once.
  await b.get(`/admin/password-reset?token=${token}`).expect(410);
  // In the log.
  const logged = await waitFor(() => StaffActivity.findOne({ action: 'تغيير كلمة المرور عبر رابط البريد' }).lean());
  assert.ok(logged);
  assert.equal(logged.actorName, 'صاحب المنصة');
});

test('a staff email, an unknown email and a frozen owner get the same page and no email', async () => {
  await seedOwner();
  await Admin.create({ fullName: 'موظف', email: STAFF_EMAIL, password: await bcrypt.hash('Maple!Stone2026#Staff', 4), permissions: ['drivers.view'] });
  const b = newBrowser();
  const staffPage = await expectOk(askForLink(b, STAFF_EMAIL));
  const unknownPage = await expectOk(askForLink(b, 'nobody@example.test'));
  assert.equal(staffPage.text.replace(/name="_csrf" value="[^"]+"/, ''), unknownPage.text.replace(/name="_csrf" value="[^"]+"/, ''));
  await Admin.updateOne({ email: OWNER_EMAIL }, { $set: { status: 'inactive' } });
  await expectOk(askForLink(b, OWNER_EMAIL));
  await wait(300);
  assert.deepEqual(mails, []);
});

test('one email every two minutes; a newer link replaces the older one', async () => {
  await seedOwner();
  const b = newBrowser();
  await expectOk(askForLink(b, OWNER_EMAIL));
  await expectOk(askForLink(b, OWNER_EMAIL));
  await waitFor(() => mails.length);
  await wait(200);
  assert.equal(mails.length, 1);
  const first = tokenFrom(mails[0]);
  await Admin.updateOne({ email: OWNER_EMAIL }, { $set: { passwordResetRequestedAt: new Date(Date.now() - RESEND_COOLDOWN_MS - 1000) } });
  await expectOk(askForLink(b, OWNER_EMAIL));
  await waitFor(() => mails.length === 2);
  assert.equal(mails.length, 2);
  await b.get(`/admin/password-reset?token=${first}`).expect(410);
  await b.get(`/admin/password-reset?token=${tokenFrom(mails[1])}`).expect(200);
});

test('a link older than 30 minutes, or made up, does not work', async () => {
  await seedOwner();
  const b = newBrowser();
  await expectOk(askForLink(b, OWNER_EMAIL));
  const mail = await waitFor(() => mails[0]);
  await Admin.updateOne({ email: OWNER_EMAIL }, { $set: { passwordResetExpiresAt: new Date(Date.now() - 1000) } });
  const expired = await b.get(`/admin/password-reset?token=${tokenFrom(mail)}`).expect(410);
  assert.match(expired.text, /غير صالح أو انتهت صلاحيته/);
  await b.get(`/admin/password-reset?token=${'A'.repeat(43)}`).expect(410);
  await b.get('/admin/password-reset?token=x').expect(410);
  // Posting with an expired link changes nothing.
  const page = await b.get('/admin/forgot-password').expect(200);
  await b.post('/admin/password-reset').type('form')
    .send({ token: tokenFrom(mail), newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD, _csrf: csrfOf(page.text) }).expect(410);
  assert.equal((await signIn(newBrowser(), OWNER_PASSWORD)).status, 302);
  assert.ok(LINK_TTL_MS === 30 * 60 * 1000);
});

test('two-factor sign-in is still asked after the reset', async () => {
  const secret = 'JBSWY3DPEHPK3PXP';
  await seedOwner({ adminTotpEnabled: true, adminTotpSecret: secret });
  const b = newBrowser();
  await expectOk(askForLink(b, OWNER_EMAIL));
  const token = tokenFrom(await waitFor(() => mails[0]));
  const form = await b.get(`/admin/password-reset?token=${token}`).expect(200);
  await b.post('/admin/password-reset').type('form')
    .send({ token, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD, _csrf: csrfOf(form.text) }).expect(303);
  assert.equal((await signIn(newBrowser(), NEW_PASSWORD)).status, 401);
  assert.equal((await signIn(newBrowser(), NEW_PASSWORD, generateTotpCode(secret))).status, 302);
  const fresh = await Admin.findOne({ email: OWNER_EMAIL }).lean();
  assert.equal(fresh.adminTotpEnabled, true);
});
