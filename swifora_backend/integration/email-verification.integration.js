// Confirming a new account's email with a link (services/emailVerification.js).
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'stars-integration-jwt-secret-2026-01-a';
process.env.SESSION_SECRET = 'stars-integration-session-secret-2026-02-b';
process.env.PASSWORD_RECOVERY_SECRET = 'stars-integration-recovery-secret-2026-03-c';
delete process.env.EMAIL_VERIFICATION;
delete process.env.EMAIL_LINK_BASE_URL;

const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const authRoutes = require('../src/routes/auth');
const userRoutes = require('../src/routes/users');
const notificationRoutes = require('../src/routes/notifications');
const User = require('../src/models/User');
const PendingProvider = require('../src/models/PendingProvider');
const EmailVerification = require('../src/models/EmailVerification');
const {
  verifyEmailPage,
  setEmailVerificationMailerForTests,
  approvedAccountVerificationFields,
  messageLinkForAccount,
  DAILY_SEND_LIMIT,
} = require('../src/services/emailVerification');

const PASSWORD = 'Cedar!River2026#Strong';
let mongoServer;
let app;
let sent = [];
let mailFails = false;

function customer(email, phone = '0599000001') {
  return {
    fullName: 'زبون التأكيد',
    email,
    phone,
    password: PASSWORD,
    role: 'customer',
    area: 'Ramallah',
    privacyPolicy: true,
  };
}

// Each request from its own network address, past the sign-up limits.
let nextIp = 0;
function call(method, url) {
  nextIp += 1;
  return request(app)[method](url).set('X-Forwarded-For', `10.7.${(nextIp >> 8) & 255}.${nextIp & 255}`);
}

function tokenOf(mail) {
  const match = /\/verify-email\?token=([A-Za-z0-9_-]{43})/.exec(mail.link);
  assert.ok(match, `no token in ${mail.link}`);
  return match[1];
}

async function allowNextSend(email) {
  // Moves the address's last email back past the one-minute wait.
  await EmailVerification.updateOne(
    { email },
    { $set: { sends: [new Date(Date.now() - 2 * 60 * 1000)] } },
  );
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
    instance: { dbName: 'swifora_email_verification' },
  });
  await mongoose.connect(mongoServer.getUri());
  await EmailVerification.init();
  setEmailVerificationMailerForTests({
    async sendEmailVerification(mail) {
      if (mailFails) throw new Error('SMTP down');
      sent.push(mail);
    },
  });
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.get('/verify-email', verifyEmailPage);
});

afterEach(async () => {
  sent = [];
  mailFails = false;
  delete process.env.EMAIL_VERIFICATION;
  await Promise.all([
    User.deleteMany({}),
    PendingProvider.deleteMany({}),
    EmailVerification.deleteMany({}),
  ]);
});

after(async () => {
  setEmailVerificationMailerForTests(null);
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

test('a new customer gets the link, browses only, and the link confirms the email once', async () => {
  const reg = await call('post', '/api/auth/register').send(customer('new.one@example.com')).expect(201);
  assert.equal(reg.body.user.emailVerificationPending, true);
  assert.deepEqual(reg.body.emailVerification, { sent: true, email: 'new.one@example.com' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'new.one@example.com');
  assert.equal(sent[0].name, 'زبون التأكيد');
  assert.match(sent[0].link, /^http:\/\/127\.0\.0\.1:\d+\/verify-email\?token=/);
  const token = tokenOf(sent[0]);

  // Only the token's hash is kept.
  const record = await EmailVerification.findOne({ email: 'new.one@example.com' }).lean();
  assert.notEqual(record.tokenHash, token);
  assert.equal(record.tokenHash.length, 64);

  const auth = { Authorization: `Bearer ${reg.body.token}` };
  // Browsing works.
  const me = await call('get', '/api/auth/me').set(auth).expect(200);
  assert.equal(me.body.user.emailVerificationPending, true);
  await call('get', '/api/notifications').set(auth).expect(200);
  // An action does not.
  const blocked = await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' }).expect(403);
  assert.equal(blocked.body.code, 'EMAIL_NOT_VERIFIED');
  assert.match(blocked.body.error, /أكّد بريدك/);
  // Signing out still does.
  // (checked last, since it ends the session)

  const page = await call('get', `/verify-email?token=${token}`).expect(200);
  assert.match(page.text, /تم تأكيد بريدك الإلكتروني/);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.match(page.headers['cache-control'], /no-store/);
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);

  const user = await User.findOne({ email: 'new.one@example.com' }).lean();
  assert.equal(user.verified, true);
  assert.ok(user.emailVerifiedAt);

  // Exactly once: the second visit says it was used.
  const again = await call('get', `/verify-email?token=${token}`).expect(200);
  assert.match(again.text, /مؤكَّد من قبل/);

  const meAfter = await call('get', '/api/auth/me').set(auth).expect(200);
  assert.equal(meAfter.body.user.emailVerificationPending, false);
  const area = await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' });
  assert.notEqual(area.body.code, 'EMAIL_NOT_VERIFIED');

  await call('post', '/api/auth/logout').set(auth).expect(200);
});

test('an unconfirmed account may still sign out, resend, and fix its email or password', async () => {
  const reg = await call('post', '/api/auth/register').send(customer('fixer@example.com')).expect(201);
  const auth = { Authorization: `Bearer ${reg.body.token}` };
  await allowNextSend('fixer@example.com');
  const resend = await call('post', '/api/auth/email-verification/resend').set(auth).expect(200);
  assert.deepEqual(resend.body, { sent: true, email: 'fixer@example.com' });
  const wrongPassword = await call('put', '/api/users/password').set(auth)
    .send({ currentPassword: 'wrong-password-123', newPassword: 'Another!Strong2026#Pw' });
  assert.notEqual(wrongPassword.body.code, 'EMAIL_NOT_VERIFIED');

  // A changed email gets its own link, and must be confirmed in turn.
  const changed = await call('put', '/api/users/email').set(auth)
    .send({ currentPassword: PASSWORD, newEmail: 'fixed@example.com', confirmEmail: 'fixed@example.com' })
    .expect(200);
  assert.deepEqual(changed.body.emailVerification, { sent: true, email: 'fixed@example.com' });
  assert.equal(sent.at(-1).to, 'fixed@example.com');
  // The old address's link no longer confirms anything.
  const oldToken = tokenOf(sent[1]);
  const oldPage = await call('get', `/verify-email?token=${oldToken}`).expect(400);
  assert.match(oldPage.text, /غير صالح/);
  assert.equal((await User.findOne({ email: 'fixed@example.com' }).lean()).verified, false);
  await call('get', `/verify-email?token=${tokenOf(sent.at(-1))}`).expect(200);
  assert.equal((await User.findOne({ email: 'fixed@example.com' }).lean()).verified, true);
});

test('resending waits a minute, stops at five a day, and replaces the earlier link', async () => {
  const reg = await call('post', '/api/auth/register').send(customer('limits@example.com')).expect(201);
  const auth = { Authorization: `Bearer ${reg.body.token}` };
  const first = tokenOf(sent[0]);

  const soon = await call('post', '/api/auth/email-verification/resend').set(auth).expect(429);
  assert.equal(soon.body.code, 'EMAIL_VERIFICATION_COOLDOWN');
  assert.ok(soon.body.retryAfterSeconds > 0 && soon.body.retryAfterSeconds <= 60);
  assert.equal(sent.length, 1);

  // Four more emails, each a minute apart.
  for (let i = 0; i < DAILY_SEND_LIMIT - 1; i += 1) {
    const record = await EmailVerification.findOne({ email: 'limits@example.com' }).lean();
    await EmailVerification.updateOne(
      { email: 'limits@example.com' },
      { $set: { sends: record.sends.map((d) => new Date(new Date(d).getTime() - 2 * 60 * 1000)) } },
    );
    await call('post', '/api/auth/email-verification/resend').set(auth).expect(200);
  }
  assert.equal(sent.length, DAILY_SEND_LIMIT);
  const record = await EmailVerification.findOne({ email: 'limits@example.com' }).lean();
  await EmailVerification.updateOne(
    { email: 'limits@example.com' },
    { $set: { sends: record.sends.map((d) => new Date(new Date(d).getTime() - 2 * 60 * 1000)) } },
  );
  const daily = await call('post', '/api/auth/email-verification/resend').set(auth).expect(429);
  assert.equal(daily.body.code, 'EMAIL_VERIFICATION_DAILY_LIMIT');
  assert.ok(daily.body.retryAfterSeconds > 60);
  assert.equal(sent.length, DAILY_SEND_LIMIT);

  // Only the latest link works.
  await call('get', `/verify-email?token=${first}`).expect(400);
  await call('get', `/verify-email?token=${tokenOf(sent.at(-1))}`).expect(200);
  const done = await call('post', '/api/auth/email-verification/resend').set(auth).expect(200);
  assert.deepEqual(done.body, { alreadyVerified: true });
});

test('a link expires after 24 hours; a made-up link is refused', async () => {
  await call('post', '/api/auth/register').send(customer('late@example.com')).expect(201);
  await EmailVerification.updateOne({ email: 'late@example.com' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const late = await call('get', `/verify-email?token=${tokenOf(sent[0])}`).expect(400);
  assert.match(late.text, /انتهت صلاحية الرابط/);
  assert.equal((await User.findOne({ email: 'late@example.com' }).lean()).verified, false);

  await call('get', '/verify-email?token=' + 'A'.repeat(43)).expect(400);
  await call('get', '/verify-email?token=short').expect(400);
  await call('get', '/verify-email').expect(400);
});

test('a mail failure does not stop the sign-up', async () => {
  mailFails = true;
  const reg = await call('post', '/api/auth/register').send(customer('nomail@example.com')).expect(201);
  assert.equal(typeof reg.body.token, 'string');
  assert.equal(reg.body.emailVerification.sent, false);
  assert.equal(reg.body.emailVerification.code, 'EMAIL_VERIFICATION_SEND_FAILED');
});

test('accounts from before, and EMAIL_VERIFICATION=off, are never asked', async () => {
  await User.create({
    fullName: 'زبون قديم',
    email: 'old@example.com',
    password: await require('bcryptjs').hash(PASSWORD, 4),
    role: 'customer',
    phoneNumbers: [{ number: '0599000009', primary: true }],
  });
  const login = await call('post', '/api/auth/login')
    .send({ email: 'old@example.com', password: PASSWORD, role: 'customer' }).expect(200);
  assert.equal(login.body.user.emailVerificationPending, false);
  const auth = { Authorization: `Bearer ${login.body.token}` };
  const area = await call('put', '/api/users/area').set(auth).send({ area: 'Nablus' });
  assert.notEqual(area.body.code, 'EMAIL_NOT_VERIFIED');

  process.env.EMAIL_VERIFICATION = 'off';
  const reg = await call('post', '/api/auth/register').send(customer('off@example.com', '0599000002')).expect(201);
  assert.equal(reg.body.user.emailVerificationPending, false);
  assert.equal(reg.body.emailVerification, null);
  assert.equal(sent.length, 0);
});

test('a driver confirms while under review, and approval carries it to the account', async () => {
  const reg = await call('post', '/api/auth/register').send({
    ...customer('driver@example.com', '0599000003'),
    role: 'provider',
    commissionPlan: 'per_order',
  }).expect(201);
  assert.equal(reg.body.pending, true);
  assert.equal(reg.body.emailVerification.sent, true);

  const login = await call('post', '/api/auth/login')
    .send({ email: 'driver@example.com', password: PASSWORD, role: 'provider' }).expect(200);
  assert.equal(login.body.code, 'ACCOUNT_PENDING_APPROVAL');
  assert.equal(login.body.emailVerificationPending, true);
  assert.match(login.body.message, /أكّد بريدك/);

  // Resending needs the password.
  await call('post', '/api/auth/email-verification/resend-pending')
    .send({ email: 'driver@example.com', password: 'Wrong!Password2026', role: 'provider' }).expect(400);
  await allowNextSend('driver@example.com');
  await call('post', '/api/auth/email-verification/resend-pending')
    .send({ email: 'driver@example.com', password: PASSWORD, role: 'provider' }).expect(200);
  assert.equal(sent.length, 2);

  await call('get', `/verify-email?token=${tokenOf(sent[1])}`).expect(200);
  const pending = await PendingProvider.findOne({ email: 'driver@example.com' }).lean();
  assert.equal(pending.emailVerified, true);
  const after = await call('post', '/api/auth/login')
    .send({ email: 'driver@example.com', password: PASSWORD, role: 'provider' }).expect(200);
  assert.equal(after.body.emailVerificationPending, false);
  const again = await call('post', '/api/auth/email-verification/resend-pending')
    .send({ email: 'driver@example.com', password: PASSWORD, role: 'provider' }).expect(200);
  assert.deepEqual(again.body, { alreadyVerified: true });

  assert.deepEqual(approvedAccountVerificationFields(pending), {
    verified: true,
    emailVerifiedAt: pending.emailVerifiedAt,
    emailVerificationRequired: true,
  });
  assert.deepEqual(approvedAccountVerificationFields({}), {
    verified: false,
    emailVerifiedAt: null,
    emailVerificationRequired: false,
  });
});

// The link the team sends by SMS or WhatsApp when the email does not arrive
// (the owner, 2026-12-16).
function messageToken(link) {
  const match = /^https:\/\/api\.swifora\.com\/verify-email\?token=([A-Za-z0-9_-]{43})$/.exec(link);
  assert.ok(match, `not a link: ${link}`);
  return match[1];
}

test('a message link confirms once, beside the emailed link, and says it came by message', async () => {
  await call('post', '/api/auth/register').send(customer('by.message@example.com')).expect(201);
  const emailed = tokenOf(sent[0]);
  const user = await User.findOne({ email: 'by.message@example.com' }).lean();

  const first = messageToken(await messageLinkForAccount(user._id));
  const link = await messageLinkForAccount(user._id);
  const token = messageToken(link);
  const record = await EmailVerification.findOne({ email: 'by.message@example.com' }).lean();
  // Only the hash, beside the email's own.
  assert.equal(record.messageTokenHash.length, 64);
  assert.notEqual(record.messageTokenHash, record.tokenHash);
  assert.equal(record.sends.length, 1);

  // A newer message link replaces the older one.
  const stale = await call('get', `/verify-email?token=${first}`).expect(400);
  assert.match(stale.text, /غير صالح/);

  const page = await call('get', `/verify-email?token=${token}`).expect(200);
  assert.match(page.text, /تم تأكيد بريدك الإلكتروني/);
  const confirmed = await User.findOne({ _id: user._id }).lean();
  assert.equal(confirmed.verified, true);
  assert.equal(confirmed.emailVerifiedVia, 'message');
  const again = await call('get', `/verify-email?token=${token}`).expect(200);
  assert.match(again.text, /مؤكَّد من قبل/);

  // Confirmed: no new link; the emailed one still works and proves the inbox.
  assert.equal(await messageLinkForAccount(user._id), '');
  await call('get', `/verify-email?token=${emailed}`).expect(200);
  assert.equal((await User.findOne({ _id: user._id }).lean()).emailVerifiedVia, 'email');
});

test('a message link expires after 24 hours', async () => {
  await call('post', '/api/auth/register').send(customer('late.message@example.com')).expect(201);
  const user = await User.findOne({ email: 'late.message@example.com' }).lean();
  const token = messageToken(await messageLinkForAccount(user._id));
  await EmailVerification.updateOne(
    { email: 'late.message@example.com' },
    { $set: { messageExpiresAt: new Date(Date.now() - 1000) } },
  );
  const page = await call('get', `/verify-email?token=${token}`).expect(400);
  assert.match(page.text, /انتهت صلاحية الرابط/);
  assert.equal((await User.findOne({ _id: user._id }).lean()).verified, false);
});

test('an old account gets a message link only from its card, with no email record yet', async () => {
  const old = await User.create({
    fullName: 'حساب قديم',
    email: 'old.account@example.com',
    phoneNumbers: [{ number: '0599000099', primary: true }],
    password: PASSWORD,
    role: 'store',
    area: 'Ramallah',
  });
  // Not asked at approval (it is not waiting for a link) …
  assert.equal(await messageLinkForAccount(old._id), '');
  // … but its card may send one.
  const token = messageToken(await messageLinkForAccount(old._id, { anyUnconfirmed: true }));
  await call('get', `/verify-email?token=${token}`).expect(200);
  const after = await User.findOne({ _id: old._id }).lean();
  assert.equal(after.verified, true);
  assert.equal(after.emailVerifiedVia, 'message');
});
