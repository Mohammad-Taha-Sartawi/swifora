// Old accounts' email confirmation (the owner, 2026-12-13: «ليّنة هلأ، إلزام
// لاحقاً"): asked kindly now, refused actions from the owner's day, a link
// from the dashboard (services/oldAccountsEmail.js).
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'stars-integration-jwt-secret-2026-01-a';
process.env.SESSION_SECRET = 'stars-integration-session-secret-2026-02-b';
process.env.PASSWORD_RECOVERY_SECRET = 'stars-integration-recovery-secret-2026-03-c';
delete process.env.EMAIL_VERIFICATION;
delete process.env.EMAIL_LINK_BASE_URL;

const { after, afterEach, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const AppFeature = require('../src/models/AppFeature');
const EmailVerification = require('../src/models/EmailVerification');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { verifyEmailPage, setEmailVerificationMailerForTests } = require('../src/services/emailVerification');
const {
  palestineDayStart,
  resetOldAccountsEmailCacheForTesting,
  warmOldAccountsEmail,
} = require('../src/services/oldAccountsEmail');
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const PASSWORD = 'Cedar!River2026#Strong';
const OWNER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'صاحب المنصة', email: 'owner@example.test', isOwner: true, permissions: [] };
const VIEWER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'موظف الإعدادات', email: 'viewer@example.test', isOwner: false, permissions: ['settings.view'] };

let mongo;
let app;
let adminUser = OWNER;
let sent = [];

let nextIp = 0;
function call(method, url) {
  nextIp += 1;
  return request(app)[method](url).set('X-Forwarded-For', `10.9.${(nextIp >> 8) & 255}.${nextIp & 255}`);
}

function tokenOf(mail) {
  const match = /\/verify-email\?token=([A-Za-z0-9_-]{43})/.exec(mail.link);
  assert.ok(match, `no token in ${mail.link}`);
  return match[1];
}

let phone = 100;
async function account(email, extra = {}) {
  phone += 1;
  return User.create({
    fullName: 'حساب قديم',
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role: 'customer',
    phoneNumbers: [{ number: `0599000${phone}`, primary: true }],
    ...extra,
  });
}

async function signIn(email, role = 'customer') {
  const login = await call('post', '/api/auth/login').send({ email, password: PASSWORD, role }).expect(200);
  return { user: login.body.user, auth: { Authorization: `Bearer ${login.body.token}` } };
}

/** The owner's day, written straight to the database (a past day cannot be saved from the dashboard). */
async function dayIs(deadline) {
  await AppFeature.updateOne({ key: 'oldAccountsEmail' }, { $set: { deadline, enabled: Boolean(deadline) } }, { upsert: true });
  resetOldAccountsEmailCacheForTesting();
  await warmOldAccountsEmail();
}

const isoDay = (date) => date.toISOString().slice(0, 10);

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongo.getUri('swifora_old_accounts_email'));
  await Promise.all([User.createIndexes(), AppFeature.createIndexes(), EmailVerification.init()]);
  setEmailVerificationMailerForTests({ async sendEmailVerification(mail) { sent.push(mail); } });
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', { in: () => ({ disconnectSockets: () => {} }), to: () => ({ emit: () => {} }) });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
  app.get('/verify-email', verifyEmailPage);
  // The admin session is tested elsewhere: here a signed-in account is assumed.
  app.use('/admin/email-confirmation', (req, _res, next) => {
    req.adminUser = adminUser;
    next();
  }, requireAdminPermission, require('../src/routes/adminEmailConfirmation'));
});

beforeEach(async () => {
  adminUser = OWNER;
  forgetRecentForTesting();
  await dayIs(null);
});

afterEach(async () => {
  sent = [];
  await Promise.all([User.deleteMany({}), AppFeature.deleteMany({}), EmailVerification.deleteMany({}), StaffActivity.deleteMany({})]);
});

after(async () => {
  setEmailVerificationMailerForTests(null);
  resetOldAccountsEmailCacheForTesting();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

test('now: an old account is asked kindly, may do everything, and confirms with the link it asks for', async () => {
  await account('old.kind@example.com');
  const { user, auth } = await signIn('old.kind@example.com');
  assert.equal(user.emailVerificationPending, false);
  assert.equal(user.emailConfirmationSuggested, true);
  assert.equal(user.emailConfirmationDeadline, null);

  const area = await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' });
  assert.notEqual(area.body.code, 'EMAIL_NOT_VERIFIED');

  const resend = await call('post', '/api/auth/email-verification/resend').set(auth).expect(200);
  assert.deepEqual(resend.body, { sent: true, email: 'old.kind@example.com' });
  await call('get', `/verify-email?token=${tokenOf(sent[0])}`).expect(200);

  const me = await call('get', '/api/auth/me').set(auth).expect(200);
  assert.equal(me.body.user.emailConfirmationSuggested, false);
  assert.equal(me.body.user.emailVerificationPending, false);
  const again = await call('post', '/api/auth/email-verification/resend').set(auth).expect(200);
  assert.deepEqual(again.body, { alreadyVerified: true });
});

test('an address already proved (link, recovery code, Google or Apple) is never asked', async () => {
  await account('proved@example.com', { verified: true });
  await account('google@example.com', { googleId: 'g-123' });
  for (const email of ['proved@example.com', 'google@example.com']) {
    const { user } = await signIn(email);
    assert.equal(user.emailConfirmationSuggested, false, email);
    assert.equal(user.emailVerificationPending, false, email);
  }
});

test('the dashboard counts old accounts and saves the day; a wrong or past day is refused', async () => {
  await account('c1@example.com');
  await account('d1@example.com', { role: 'provider' });
  await account('ok@example.com', { verified: true });
  const state = await request(app).get('/admin/email-confirmation').expect(200);
  assert.deepEqual(state.body.counts, { customer: 1, provider: 1, store: 0, total: 2 });
  assert.equal(state.body.deadline, null);

  for (const deadline of ['2026-02-30', '13/01/2027', isoDay(new Date(Date.now() - 86400000))]) {
    const refused = await request(app).put('/admin/email-confirmation').send({ deadline }).expect(400);
    assert.match(refused.body.message, /[؀-ۿ]/, deadline);
  }

  const day = isoDay(new Date(Date.now() + 14 * 86400000));
  const saved = await request(app).put('/admin/email-confirmation').send({ deadline: day }).expect(200);
  const [year, month, date] = day.split('-').map(Number);
  assert.equal(saved.body.deadline, palestineDayStart(year, month, date).toISOString());
  assert.match(saved.body.message, /يتصفّح فقط/);

  // Before the day: still kind, and the app is told the day.
  const { user } = await signIn('c1@example.com');
  assert.equal(user.emailConfirmationSuggested, true);
  assert.equal(user.emailConfirmationDeadline, saved.body.deadline);

  // Only settings.emailConfirmation may change it; settings.view reads it.
  adminUser = VIEWER;
  await request(app).get('/admin/email-confirmation').expect(200);
  await request(app).put('/admin/email-confirmation').send({ deadline: null }).expect(403);
  adminUser = OWNER;
  const cleared = await request(app).put('/admin/email-confirmation').send({ deadline: null }).expect(200);
  assert.equal(cleared.body.deadline, null);
  const log = await StaffActivity.find({ action: 'تحديد موعد إلزام الحسابات القديمة بتأكيد البريد', success: true }).lean();
  assert.equal(log.length, 2);
});

test('from the day: an old account that has not confirmed only browses, until it confirms', async () => {
  await account('late@example.com');
  await account('new.rules@example.com', { verified: true });
  await dayIs(new Date(Date.now() - 60 * 1000));

  const { user, auth } = await signIn('late@example.com');
  assert.equal(user.emailVerificationPending, true);
  assert.equal(user.emailConfirmationSuggested, false);
  await call('get', '/api/auth/me').set(auth).expect(200);
  const blocked = await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' }).expect(403);
  assert.equal(blocked.body.code, 'EMAIL_NOT_VERIFIED');

  // A confirmed account is not touched.
  const fine = await signIn('new.rules@example.com');
  const area = await call('put', '/api/users/area').set(fine.auth).send({ area: 'Nablus' });
  assert.notEqual(area.body.code, 'EMAIL_NOT_VERIFIED');

  // Asking for the link is still allowed, and the link opens everything.
  await call('post', '/api/auth/email-verification/resend').set(auth).expect(200);
  await call('get', `/verify-email?token=${tokenOf(sent.at(-1))}`).expect(200);
  const open = await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' });
  assert.notEqual(open.body.code, 'EMAIL_NOT_VERIFIED');
});

test('clearing the day goes back to asking kindly', async () => {
  await account('back@example.com');
  await dayIs(new Date(Date.now() - 60 * 1000));
  const { auth } = await signIn('back@example.com');
  await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' }).expect(403);
  await request(app).put('/admin/email-confirmation').send({ deadline: null }).expect(200);
  const area = await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' });
  assert.notEqual(area.body.code, 'EMAIL_NOT_VERIFIED');
});

test('the team emails the link from the account card; a confirmed account is refused', async () => {
  const old = await account('card@example.com', { role: 'provider' });
  const proved = await account('card.ok@example.com', { verified: true });
  const done = await request(app).post(`/admin/email-confirmation/send/${old._id}`).expect(200);
  assert.match(done.body.message, /card@example\.com/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'card@example.com');
  await request(app).post(`/admin/email-confirmation/send/${proved._id}`).expect(409);
  await request(app).post(`/admin/email-confirmation/send/${new mongoose.Types.ObjectId()}`).expect(404);

  adminUser = VIEWER;
  await request(app).post(`/admin/email-confirmation/send/${old._id}`).expect(403);

  // Written in the staff log, on the account.
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  const line = await StaffActivity.findOne({ action: 'إرسال رابط تأكيد البريد إلى حساب', success: true }).lean();
  assert.equal(line?.target?.id, String(old._id));
});
