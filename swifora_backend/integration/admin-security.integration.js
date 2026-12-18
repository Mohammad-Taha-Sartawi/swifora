// Dashboard sign-in protections: two-factor sign-in required on every
// account, sign-out after 30 minutes without use, an alert to the owner on
// a sign-in from a new browser or a locked account, and recovery codes that
// work once. Real routes (sign-in form, session cookie, CSRF token,
// permission check) on a real MongoDB (in-memory).
const { after, afterEach, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-security';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-security';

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

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const MINUTE = 60 * 1000;

let mongoServer;
let app;
// The clock of the session check on /probe (sign-out after idle time).
let clockOffset = 0;
let pushes = [];

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_admin_security'));
  await Promise.all([Admin.createIndexes(), AdminPushSubscription.createIndexes(), StaffActivity.createIndexes()]);

  app = express();
  // Sign-in limits are per network: tests say which with X-Forwarded-For.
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
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  const clockGate = requireAdminSession.createRequireAdminSession({ clock: () => Date.now() + clockOffset });
  app.get('/admin/api/probe', clockGate, (req, res) => res.json({ success: true }));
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
        mustSetupTwoFactor: req.adminUser.mustSetupTwoFactor === true,
      },
    });
  });
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  clockOffset = 0;
  pushes = [];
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

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  const owner = await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  await ensureAdminOwner({ env: {} });
  return owner;
}

async function seedStaff(extra = {}) {
  return Admin.create({
    fullName: 'موظف الدعم',
    email: STAFF_EMAIL,
    password: await bcrypt.hash(STAFF_PASSWORD, 4),
    permissions: ['drivers.view'],
    ...extra,
  });
}

/** Signs in through the login form with [agent] (a browser). */
async function signIn(agent, email, password, twoFactorCode = '') {
  const page = await agent.get('/admin/login').expect(200);
  const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
  return agent.post('/admin/login').type('form').send({ identifier: email, password, twoFactorCode, _csrf: csrf });
}

/** A signed-in browser that calls the dashboard API like main.js does. */
async function browser(email, password, { agent = request.agent(app), twoFactorCode = '' } = {}) {
  const res = await signIn(agent, email, password, twoFactorCode);
  assert.equal(res.status, 302, res.text);
  assert.equal(res.headers.location, '/admin');
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body, idleSeconds) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    if (idleSeconds !== undefined) req = req.set('x-admin-idle-seconds', String(idleSeconds));
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    agent,
    html: page.text,
    get: (url, { idle } = {}) => call('get', url, undefined, idle),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
  };
}

/** Turns on two-factor sign-in for the signed-in [b]; returns its secret. */
async function enableTwoFactor(b) {
  const setup = await b.post('/admin/2fa/setup');
  assert.equal(setup.status, 200, setup.text);
  assert.match(setup.body.qrSvg, /^<svg[\s\S]*<\/svg>\s*$/);
  assert.match(setup.body.otpauthUri, /^otpauth:\/\/totp\//);
  const enabled = await b.post('/admin/2fa/enable', { code: generateTotpCode(setup.body.secret) });
  assert.equal(enabled.status, 200, enabled.text);
  assert.equal(enabled.body.recoveryCodes.length > 0, true);
  return { secret: setup.body.secret, recoveryCodes: enabled.body.recoveryCodes };
}

async function waitForActivity(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const entries = await StaffActivity.find({}).sort({ at: 1, _id: 1 }).lean();
    if (entries.some(predicate)) return entries;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return StaffActivity.find({}).sort({ at: 1, _id: 1 }).lean();
}

async function waitForPushes(count) {
  for (let attempt = 0; attempt < 50 && pushes.length < count; attempt += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return pushes;
}

async function subscribe(admin, endpoint) {
  const fresh = await Admin.findById(admin._id).lean();
  await AdminPushSubscription.create({
    adminId: admin._id,
    endpoint,
    keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(16) },
    sessionVersion: fresh.sessionVersion || 0,
  });
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('with two-factor sign-in required, an account without it can do nothing until it turns it on', async () => {
  process.env.ADMIN_REQUIRE_2FA = 'on';
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  // The page opens, says so, and everything else is refused.
  assert.match(owner.html, /data-must-setup-two-factor="1"/);
  assert.match(owner.html, /id="twoFactorModal"/);
  const refused = await owner.get('/admin/staff');
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'ADMIN_TWO_FACTOR_REQUIRED');

  const { secret, recoveryCodes } = await enableTwoFactor(owner);

  // Turning it on renewed the session: the page opens normally now.
  const page = await owner.agent.get('/admin').expect(200);
  assert.match(page.text, /data-must-setup-two-factor="0"/);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const allowed = await owner.agent.get('/admin/staff').set('Accept', 'application/json').set('x-csrf-token', token);
  assert.equal(allowed.status, 200, allowed.text);

  // It cannot be turned off while it is required.
  const status = await owner.agent.get('/admin/2fa/status').set('Accept', 'application/json').set('x-csrf-token', token);
  assert.equal(status.body.enabled, true);
  assert.equal(status.body.required, true);
  const disable = await owner.agent.post('/admin/2fa/disable').set('x-csrf-token', token)
    .send({ password: OWNER_PASSWORD, code: recoveryCodes[0] });
  assert.equal(disable.status, 409);
  assert.equal((await Admin.findOne({ email: OWNER_EMAIL }).lean()).adminTotpEnabled, true);

  // Signing in now needs the code.
  const withoutCode = await signIn(request.agent(app), OWNER_EMAIL, OWNER_PASSWORD);
  assert.equal(withoutCode.status, 401);
  // A fresh code (the setup's code was already used in this time step).
  const later = generateTotpCode(secret, Date.now() + 30 * 1000);
  const withCode = await signIn(request.agent(app), OWNER_EMAIL, OWNER_PASSWORD, later);
  assert.equal(withCode.status, 302);
});

test('the owner resetting a staff password also restarts its two-factor setup', async () => {
  process.env.ADMIN_REQUIRE_2FA = 'on';
  const ownerAccount = await seedOwner();
  await Admin.updateOne({ _id: ownerAccount._id }, { $set: { adminTotpEnabled: true, adminTotpSecret: 'JBSWY3DPEHPK3PXP' } });
  const staff = await seedStaff({ adminTotpEnabled: true, adminTotpSecret: 'JBSWY3DPEHPK3PXP', adminTotpRecoveryCodeHashes: ['x'] });
  process.env.ADMIN_REQUIRE_2FA = 'off';
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD, {
    twoFactorCode: generateTotpCode('JBSWY3DPEHPK3PXP'),
  });

  const reset = await owner.post(`/admin/staff/${staff._id}/reset-password`);
  assert.equal(reset.status, 200, reset.text);
  assert.match(reset.body.message, /أُلغيت مصادقته الثنائية/);
  const after = await Admin.findById(staff._id).select('+adminTotpSecret +adminTotpRecoveryCodeHashes').lean();
  assert.equal(after.adminTotpEnabled, false);
  assert.equal(after.adminTotpSecret, '');
  assert.deepEqual(after.adminTotpRecoveryCodeHashes, []);
  assert.equal(after.mustChangePassword, true);
});

test('a recovery code signs in once; the same code is refused afterwards', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { recoveryCodes } = await enableTwoFactor(owner);

  const first = await signIn(request.agent(app), OWNER_EMAIL, OWNER_PASSWORD, recoveryCodes[1]);
  assert.equal(first.status, 302, first.text);
  const again = await signIn(request.agent(app), OWNER_EMAIL, OWNER_PASSWORD, recoveryCodes[1]);
  assert.equal(again.status, 401);

  const left = await Admin.findOne({ email: OWNER_EMAIL }).select('+adminTotpRecoveryCodeHashes').lean();
  assert.equal(left.adminTotpRecoveryCodeHashes.length, recoveryCodes.length - 1);
  const entries = await waitForActivity((entry) => entry.action === 'دخول برمز استرداد للمصادقة الثنائية');
  assert.ok(entries.some((entry) => entry.action === 'دخول برمز استرداد للمصادقة الثنائية'));
});

test('30 minutes without use signs the session out; background refreshes do not keep it alive', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  // Used now and then: stays signed in, well past 30 minutes in total.
  clockOffset = 20 * MINUTE;
  assert.equal((await owner.get('/admin/api/probe', { idle: 0 })).status, 200);
  clockOffset = 40 * MINUTE;
  assert.equal((await owner.get('/admin/api/probe', { idle: 5 })).status, 200);

  // Then only background refreshes, reporting the person away.
  clockOffset = 60 * MINUTE;
  assert.equal((await owner.get('/admin/api/probe', { idle: 20 * 60 })).status, 200);
  clockOffset = 71 * MINUTE;
  const idle = await owner.get('/admin/api/probe', { idle: 31 * 60 });
  assert.equal(idle.status, 401);
  assert.equal(idle.body.code, 'ADMIN_SESSION_IDLE');

  // The session is gone, and the sign-in page says why.
  clockOffset = 0;
  const gone = await owner.get('/admin/api/probe', { idle: 0 });
  assert.equal(gone.status, 401);
  const login = await request(app).get('/admin/login?reason=idle').expect(200);
  assert.match(login.text, /تم تسجيل خروجك تلقائياً بعد 30 دقيقة/);
});

test('«احفظ هذا الجهاز»: open 7 days from sign-in, idle or not, then signed out; the box stays ticked on that browser', async () => {
  await seedOwner();
  const agent = request.agent(app);
  const page = await agent.get('/admin/login').expect(200);
  assert.match(page.text, /name="rememberDevice" value="1">/, 'not ticked on a new browser');
  const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form')
    .send({ identifier: OWNER_EMAIL, password: OWNER_PASSWORD, twoFactorCode: '', rememberDevice: '1', _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  // The browser keeps the saved session's cookie 7 days, a normal one 12 hours.
  const sidExpiry = (response) => {
    const sid = (response.headers['set-cookie'] || []).find((c) => c.startsWith('swifora_admin.sid='));
    assert.ok(sid, 'session cookie set');
    return Date.parse(sid.match(/Expires=([^;]+)/)[1]) - Date.now();
  };
  const DAY = 24 * 60 * MINUTE;
  const savedFor = sidExpiry(res);
  assert.ok(savedFor > 7 * DAY - 5 * MINUTE && savedFor <= 7 * DAY, String(savedFor));
  const plainAgent = request.agent(app);
  const plainPage = await plainAgent.get('/admin/login').expect(200);
  const plain = await plainAgent.post('/admin/login').type('form')
    .send({ identifier: OWNER_EMAIL, password: OWNER_PASSWORD, twoFactorCode: '', _csrf: plainPage.text.match(/name="_csrf" value="([^"]+)"/)[1] });
  assert.equal(plain.status, 302, plain.text);
  const plainFor = sidExpiry(plain);
  assert.ok(plainFor > 12 * 60 * MINUTE - 5 * MINUTE && plainFor <= 12 * 60 * MINUTE, String(plainFor));
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD, { agent: request.agent(app) });
  const dashboard = await agent.get('/admin').expect(200);
  assert.match(dashboard.text, /<meta name="admin-session" content="remembered" data-ends-at="\d+">/);
  assert.match(owner.html, /<meta name="admin-session" content="normal" data-ends-at="\d+">/);
  const token = dashboard.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const probe = (idle) => agent.get('/admin/api/probe').set('Accept', 'application/json')
    .set('x-csrf-token', token).set('x-admin-idle-seconds', String(idle));

  // Hours unused: still open (the other browser, not saved, is signed out).
  clockOffset = 5 * 60 * MINUTE;
  assert.equal((await probe(5 * 60 * 60)).status, 200);
  assert.equal((await owner.get('/admin/api/probe', { idle: 5 * 60 * 60 })).status, 401);
  clockOffset = 6 * DAY;
  assert.equal((await probe(2 * 24 * 60 * 60)).status, 200);
  // Past 7 days from sign-in: signed out.
  clockOffset = 7 * DAY + MINUTE;
  const ended = await probe(0);
  assert.equal(ended.status, 401);
  assert.equal(ended.body.code, 'ADMIN_SESSION_INVALID');
  clockOffset = 0;

  // The next sign-in on this browser has the box ticked, and says why it ended.
  const again = await agent.get('/admin/login?reason=expired').expect(200);
  assert.match(again.text, /name="rememberDevice" value="1" checked>/);
  assert.match(again.text, /انتهت مدة الدخول/);
});

test('a sign-in from a new browser alerts the owner; the same browser again does not', async () => {
  const ownerAccount = await seedOwner();
  const staff = await seedStaff();
  await subscribe(ownerAccount, 'https://fcm.googleapis.com/fcm/send/owner-device');
  await subscribe(staff, 'https://fcm.googleapis.com/fcm/send/staff-device');

  const staffBrowser = request.agent(app);
  const firstVisit = await browser(STAFF_EMAIL, STAFF_PASSWORD, { agent: staffBrowser });
  const sent = await waitForPushes(2);
  assert.deepEqual(
    sent.map((push) => `${push.kind}@${push.endpoint.split('/').pop()}`).sort(),
    ['new-device-self@staff-device', 'new-device@owner-device'],
  );
  assert.ok(!JSON.stringify(sent).includes(STAFF_EMAIL), 'no personal data in the alert');
  const entries = await waitForActivity((entry) => entry.action === 'تسجيل دخول من جهاز جديد');
  assert.ok(entries.some((entry) => entry.action === 'تسجيل دخول من جهاز جديد'));

  // The same browser (it keeps its device cookie): an ordinary sign-in.
  assert.equal((await firstVisit.post('/admin/logout')).status, 302);
  pushes = [];
  alerts.resetForTesting();
  alerts.setSenderForTesting(async (subscription, payload) => {
    pushes.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
  });
  await browser(STAFF_EMAIL, STAFF_PASSWORD, { agent: staffBrowser });
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.deepEqual(pushes, []);
  const devices = await Admin.findById(staff._id).select('+knownDevices').lean();
  assert.equal(devices.knownDevices.length, 1);
  assert.match(devices.knownDevices[0].hash, /^[a-f0-9]{64}$/);
});

test('repeated wrong passwords lock the account, log it, and alert the owner once', async () => {
  const ownerAccount = await seedOwner();
  const staff = await seedStaff();
  await subscribe(ownerAccount, 'https://fcm.googleapis.com/fcm/send/owner-lockout');
  await subscribe(staff, 'https://fcm.googleapis.com/fcm/send/staff-lockout');

  const attacker = request.agent(app);
  let last;
  for (let attempt = 0; attempt < 7; attempt += 1) {
    last = await signIn(attacker, STAFF_EMAIL, 'Wrong!Password2026#');
  }
  assert.equal(last.status, 429);
  const sent = await waitForPushes(2);
  assert.deepEqual(
    sent.map((push) => `${push.kind}@${push.endpoint.split('/').pop()}`).sort(),
    ['login-lockout-self@staff-lockout', 'login-lockout@owner-lockout'],
  );
  const entries = await waitForActivity((entry) => entry.action === 'إيقاف الدخول مؤقتاً بعد محاولات خاطئة متكررة');
  assert.equal(entries.filter((entry) => entry.action === 'إيقاف الدخول مؤقتاً بعد محاولات خاطئة متكررة').length, 1);
});

test('the dashboard asks browsers to switch off unused features and search engines to stay away', async () => {
  const login = await request(app).get('/admin/login').expect(200);
  assert.match(login.headers['permissions-policy'], /camera=\(\)/);
  assert.match(login.headers['permissions-policy'], /geolocation=\(\)/);
  assert.equal(login.headers['x-robots-tag'], 'noindex, nofollow, noarchive');
  assert.match(login.headers['content-security-policy'], /script-src 'self'/);
  assert.match(login.text, /<meta name="robots" content="noindex, nofollow">/);
});

/** A sign-in attempt from the network [ip], in a fresh browser. */
async function signInFrom(ip, email, password) {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login').set('X-Forwarded-For', ip).expect(200);
  const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
  return agent.post('/admin/login').set('X-Forwarded-For', ip).type('form')
    .send({ identifier: email, password, twoFactorCode: '', _csrf: csrf });
}

test('wrong passwords lock that network only: the owner still signs in from elsewhere', async () => {
  await seedOwner();
  let last;
  for (let attempt = 0; attempt < 7; attempt += 1) {
    last = await signInFrom('203.0.113.7', OWNER_EMAIL, 'Wrong!Password2026#');
  }
  assert.equal(last.status, 429);
  assert.match(last.text, /انتظر 15 دقيقة/);

  const owner = await signInFrom('198.51.100.20', OWNER_EMAIL, OWNER_PASSWORD);
  assert.equal(owner.status, 302);
  assert.equal(owner.headers.location, '/admin');
});

test('wrong passwords from many networks lock the account for an hour', async () => {
  // An account of its own: the hour-long lock outlives this test.
  const target = 'target@example.test';
  await seedStaff({ email: target });
  // 4 tries from each of 8 networks: under every per-network limit.
  for (let network = 1; network <= 8; network += 1) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await signInFrom(`192.0.2.${network}`, target, 'Wrong!Password2026#');
    }
  }
  const locked = await signInFrom('198.51.100.30', target, STAFF_PASSWORD);
  assert.equal(locked.status, 429);
  assert.match(locked.text, /حاول مرة أخرى بعد ساعة/);
});

// Security review 2026-12-04: whoever knew an email could keep its owner
// out of the dashboard with wrong passwords from a few networks.
test('wrong passwords from elsewhere do not lock out a browser the account already uses', async () => {
  const target = 'known-device@example.test';
  await seedStaff({ email: target });
  const own = request.agent(app);
  const first = await browser(target, STAFF_PASSWORD, { agent: own });
  assert.equal((await first.post('/admin/logout')).status, 302);

  for (let network = 1; network <= 8; network += 1) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await signInFrom(`192.0.2.${100 + network}`, target, 'Wrong!Password2026#');
    }
  }
  // A new browser is locked out, even with the right password.
  assert.equal((await signInFrom('198.51.100.40', target, STAFF_PASSWORD)).status, 429);

  // The account's own browser signs in.
  const page = await own.get('/admin/login').set('X-Forwarded-For', '198.51.100.41').expect(200);
  const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const back = await own.post('/admin/login').set('X-Forwarded-For', '198.51.100.41').type('form')
    .send({ identifier: target, password: STAFF_PASSWORD, twoFactorCode: '', _csrf: csrf });
  assert.equal(back.status, 302, back.text);
  assert.equal(back.headers.location, '/admin');
  const signedIn = await own.get('/admin').expect(200);
  const token = signedIn.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  assert.equal((await own.post('/admin/logout').set('x-csrf-token', token)).status, 302);

  // Its device cookie does not open another account's lock.
  await seedStaff({ email: 'other-target@example.test' });
  for (let network = 1; network <= 8; network += 1) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await signInFrom(`192.0.2.${150 + network}`, 'other-target@example.test', 'Wrong!Password2026#');
    }
  }
  const page2 = await own.get('/admin/login').set('X-Forwarded-For', '198.51.100.42').expect(200);
  const csrf2 = page2.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const other = await own.post('/admin/login').set('X-Forwarded-For', '198.51.100.42').type('form')
    .send({ identifier: 'other-target@example.test', password: STAFF_PASSWORD, twoFactorCode: '', _csrf: csrf2 });
  assert.equal(other.status, 429);
});

test('a script holding the cookie does not keep the session alive; opening a page does', async () => {
  await seedOwner();
  const script = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const person = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  clockOffset = 20 * MINUTE;
  // A request that reports no idle time and is not a page: not use.
  await script.agent.get('/admin/api/probe').set('Accept', 'application/json').expect(200);
  // The person opens a page.
  await person.agent.get('/admin/api/probe').set('Sec-Fetch-Mode', 'navigate').expect(200);

  clockOffset = 31 * MINUTE;
  const idle = await script.get('/admin/api/probe', { idle: 0 });
  assert.equal(idle.status, 401);
  assert.equal(idle.body.code, 'ADMIN_SESSION_IDLE');
  assert.equal((await person.get('/admin/api/probe', { idle: 0 })).status, 200);
});

test('taking away the chat permission takes the open dashboard out of the support room at once', async () => {
  await seedOwner();
  const staff = await seedStaff({ permissions: ['chat.view', 'drivers.view'] });
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const calls = [];
  app.set('io', {
    to: (room) => ({ emit: (event) => calls.push(`${room} ${event}`) }),
    in: (room) => ({
      socketsJoin: (target) => calls.push(`${room} join ${target}`),
      socketsLeave: (target) => calls.push(`${room} leave ${target}`),
      disconnectSockets: () => calls.push(`${room} disconnect`),
    }),
  });
  try {
    const res = await owner.put(`/admin/staff/${staff._id}`, { permissions: ['drivers.view'] });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.success, true);
    assert.deepEqual(calls, [
      `admin:${staff._id} admin_permissions_changed`,
      `admin:${staff._id} leave support`,
    ]);
  } finally {
    app.set('io', undefined);
  }
});

test('a sign-in page left open while someone signs in or out still lets the staff member in', async () => {
  await seedOwner();
  await seedStaff();
  // A network of its own, so earlier tests' sign-in limits do not count.
  const ip = '198.51.100.77';
  const plain = request.agent(app);
  const agent = {
    get: (url) => plain.get(url).set('X-Forwarded-For', ip),
    post: (url) => plain.post(url).set('X-Forwarded-For', ip),
  };

  // The staff member opens the sign-in page; the browser may not keep it.
  const stalePage = await agent.get('/admin/login').expect(200);
  assert.equal(stalePage.headers['cache-control'], 'no-store');
  const staleToken = stalePage.text.match(/name="_csrf" value="([^"]+)"/)[1];

  // Meanwhile the owner signs in and out in another tab of the same browser,
  // which replaces the session behind the open page.
  const ownerPage = await agent.get('/admin/login').expect(200);
  const ownerIn = await agent.post('/admin/login').type('form').send({
    identifier: OWNER_EMAIL,
    password: OWNER_PASSWORD,
    _csrf: ownerPage.text.match(/name="_csrf" value="([^"]+)"/)[1],
  });
  assert.equal(ownerIn.status, 302, ownerIn.text);
  const dashboard = await agent.get('/admin').expect(200);
  const dashboardToken = dashboard.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  assert.equal((await agent.post('/admin/logout').set('x-csrf-token', dashboardToken)).status, 302);

  // The old page is refused once, comes back fresh with the email kept...
  const refused = await agent.post('/admin/login').type('form')
    .send({ identifier: STAFF_EMAIL, password: STAFF_PASSWORD, _csrf: staleToken });
  assert.equal(refused.status, 403);
  assert.equal(refused.headers['cache-control'], 'no-store');
  assert.match(refused.text, /صفحة الدخول كانت قديمة/);
  assert.match(refused.text, new RegExp(`name="identifier"[^>]*value="${STAFF_EMAIL}"`));
  assert.doesNotMatch(refused.text, new RegExp(STAFF_PASSWORD));

  // ...and pressing sign-in again from it works.
  const freshToken = refused.text.match(/name="_csrf" value="([^"]+)"/)[1];
  assert.notEqual(freshToken, staleToken);
  const signedIn = await agent.post('/admin/login').type('form')
    .send({ identifier: STAFF_EMAIL, password: STAFF_PASSWORD, _csrf: freshToken });
  assert.equal(signedIn.status, 302, signedIn.text);
  assert.equal(signedIn.headers.location, '/admin');

  // A sign-in form sent from an old tab after that just opens the dashboard.
  const oldTab = await agent.post('/admin/login').type('form')
    .send({ identifier: STAFF_EMAIL, password: STAFF_PASSWORD, _csrf: freshToken });
  assert.equal(oldTab.status, 303);
  assert.equal(oldTab.headers.location, '/admin');
  await agent.get('/admin').expect(200);
});

/** A browser on its own network, so other tests' sign-in limits do not count. */
function browserFrom(ip) {
  const plain = request.agent(app);
  return {
    get: (url) => plain.get(url).set('X-Forwarded-For', ip),
    post: (url) => plain.post(url).set('X-Forwarded-For', ip),
    async signIn(email, password) {
      const page = await this.get('/admin/login').expect(200);
      const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
      return this.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
    },
    async token() {
      const page = await this.get('/admin').expect(200);
      return page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
    },
  };
}

test('a temporary password signs in for three days only', async () => {
  await seedOwner();
  const DAY = 24 * 60 * 60 * 1000;

  const old = await seedStaff({ mustChangePassword: true, temporaryPasswordSetAt: new Date(Date.now() - 3 * DAY - 60 * 1000) });
  const late = await browserFrom('198.51.100.81').signIn(STAFF_EMAIL, STAFF_PASSWORD);
  assert.equal(late.status, 403);
  assert.match(late.text, /انتهت صلاحية كلمة المرور المؤقتة/);

  // A new temporary password from the owner works again.
  await Admin.updateOne({ _id: old._id }, { $set: { temporaryPasswordSetAt: new Date(Date.now() - 2 * DAY) } });
  const fresh = await browserFrom('198.51.100.82').signIn(STAFF_EMAIL, STAFF_PASSWORD);
  assert.equal(fresh.status, 302, fresh.text);

  // Accounts from before the field (no date) are not locked out.
  await Admin.updateOne({ _id: old._id }, { $set: { temporaryPasswordSetAt: null } });
  const legacy = await browserFrom('198.51.100.83').signIn(STAFF_EMAIL, STAFF_PASSWORD);
  assert.equal(legacy.status, 302, legacy.text);
});

test('two-factor setup waits until the temporary password is replaced', async () => {
  await seedOwner();
  const staff = await seedStaff({ mustChangePassword: true, temporaryPasswordSetAt: new Date() });
  const b = browserFrom('198.51.100.84');
  assert.equal((await b.signIn(STAFF_EMAIL, STAFF_PASSWORD)).status, 302);
  const token = await b.token();

  for (const url of ['/admin/2fa/setup', '/admin/2fa/enable']) {
    const refused = await b.post(url).set('x-csrf-token', token).set('Accept', 'application/json').send({ code: '123456' });
    assert.equal(refused.status, 403, url);
    assert.equal(refused.body.code, 'MUST_CHANGE_PASSWORD', url);
  }
  assert.equal((await Admin.findById(staff._id).select('+adminTotpSecret').lean()).adminTotpSecret || '', '');

  const newPassword = 'Member-own-password-2026';
  const changed = await b.post('/admin/reset-password').set('x-csrf-token', token).set('Accept', 'application/json')
    .send({ currentPassword: STAFF_PASSWORD, newPassword, confirmPassword: newPassword });
  assert.equal(changed.body.success, true, JSON.stringify(changed.body));
  const after = await Admin.findById(staff._id).lean();
  assert.equal(after.mustChangePassword, false);
  assert.equal(after.temporaryPasswordSetAt, null);

  const setup = await b.post('/admin/2fa/setup').set('x-csrf-token', token).set('Accept', 'application/json').send({});
  assert.equal(setup.status, 200, setup.text);
  assert.equal(setup.body.success, true);
});

test('creating a staff account or giving it a new temporary password starts its three days', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const created = await owner.post('/admin/staff', { fullName: 'موظف جديد', email: 'new.member@example.com', permissions: ['drivers.view'] });
  assert.equal(created.body.success, true, JSON.stringify(created.body));
  const member = await Admin.findOne({ email: 'new.member@example.com' }).lean();
  assert.equal(member.mustChangePassword, true);
  assert.ok(Date.now() - new Date(member.temporaryPasswordSetAt).getTime() < 60 * 1000);

  await Admin.updateOne({ _id: member._id }, { $set: { temporaryPasswordSetAt: new Date(0) } });
  const reset = await owner.post(`/admin/staff/${member._id}/reset-password`);
  assert.equal(reset.body.success, true, JSON.stringify(reset.body));
  const again = await Admin.findById(member._id).lean();
  assert.ok(Date.now() - new Date(again.temporaryPasswordSetAt).getTime() < 60 * 1000);
});
