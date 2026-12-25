// Sign in with Apple (iPhone): the same way as Google. Existing accounts
// sign in (and get linked), a new customer goes straight in, a new driver
// completes the details for admin review. Apple's name comes from the app;
// an Apple account that did not share its email can only sign back in.
// Real MongoDB (in-memory); Apple's signature check is replaced by a
// stand-in, the nonce check is the real one.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.PROVIDER_DOCUMENTS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-apple-signin-'));
process.env.JWT_SECRET = 'stars-integration-jwt-secret-2026-12-apple-a';
process.env.SESSION_SECRET = 'stars-integration-session-secret-2026-12-apple-b';
process.env.PASSWORD_RECOVERY_SECRET = 'stars-integration-recovery-secret-2026-12-apple-c';
process.env.APPLE_CLIENT_IDS = 'com.swifora.app';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const { setAppleTokenVerifierForTests, sha256Hex } = require('../src/services/appleSignIn');
const authRoutes = require('../src/routes/auth');
const User = require('../src/models/User');
const PendingProvider = require('../src/models/PendingProvider');

let mongoServer;
let app;

const RAW_NONCE = 'nonce-from-the-iphone-app-0001';

// "Tokens" are JSON of Apple's claims; the stand-in checks the audience.
function appleToken(claims) {
  return `fake.${Buffer.from(JSON.stringify({
    iss: 'https://appleid.apple.com',
    aud: 'com.swifora.app',
    email_verified: 'true',
    nonce: sha256Hex(RAW_NONCE),
    ...claims,
  })).toString('base64url')}.signature`;
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: {
      version: '8.2.6',
      downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries'),
    },
  });
  await mongoose.connect(mongoServer.getUri('swifora_apple_signin'));
  await User.syncIndexes();
  setAppleTokenVerifierForTests(async (identityToken, audience) => {
    const claims = JSON.parse(Buffer.from(identityToken.split('.')[1], 'base64url').toString());
    if (!audience.includes(claims.aud)) throw new Error('wrong audience');
    return claims;
  });
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', authRoutes);
});

after(async () => {
  setAppleTokenVerifierForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
  fs.rmSync(process.env.PROVIDER_DOCUMENTS_DIR, { recursive: true, force: true });
});

let clientIp = 0;
beforeEach(async () => {
  clientIp += 1;
  await Promise.all([User.deleteMany({}), PendingProvider.deleteMany({})]);
});

const from = () => `203.0.113.${clientIp}`;
const apple = (body) => request(app).post('/api/auth/apple').set('X-Forwarded-For', from())
  .send({ rawNonce: RAW_NONCE, ...body });
const complete = (body) => request(app).post('/api/auth/apple/complete').set('X-Forwarded-For', from()).send(body);

test('a new customer signs up with the name the app sent, then signs straight back in', async () => {
  const identityToken = appleToken({ sub: 'a-cust-1', email: 'x7y2@privaterelay.appleid.com' });
  const first = await apple({ identityToken, fullName: 'Lina Haddad', role: 'customer' }).expect(200);
  assert.equal(first.body.needsProfile, true);
  assert.deepEqual(first.body.profile, { fullName: 'Lina Haddad', email: 'x7y2@privaterelay.appleid.com', role: 'customer' });

  const done = await complete({
    registrationToken: first.body.registrationToken,
    privacyPolicy: true,
  }).expect(201);
  assert.ok(done.body.token);
  const saved = await User.findOne({ email: 'x7y2@privaterelay.appleid.com' }).lean();
  assert.equal(saved.appleId, 'a-cust-1');
  assert.equal(saved.fullName, 'Lina Haddad');
  assert.equal(saved.googleId, undefined);

  // Apple sends the name only the first time, and may leave the email out:
  // the Apple account alone finds the account.
  const again = await apple({ identityToken: appleToken({ sub: 'a-cust-1', email: undefined }), role: 'customer' }).expect(200);
  assert.ok(again.body.token);
  assert.equal(again.body.user.email, 'x7y2@privaterelay.appleid.com');
});

test('a new driver completes the details and waits for review; approval keeps the Apple account', async () => {
  const identityToken = appleToken({ sub: 'a-drv-1', email: 'driver.apple@example.test' });
  const first = await apple({ identityToken, fullName: 'Sami Driver', role: 'provider' }).expect(200);
  const done = await complete({
    registrationToken: first.body.registrationToken,
    phone: '0591234567',
    governorate: 'Salfit',
    area: 'Salfit',
    privacyPolicy: true,
  }).expect(201);
  assert.equal(done.body.pending, true);
  const pending = await PendingProvider.findOne({ email: 'driver.apple@example.test' }).lean();
  assert.equal(pending.appleId, 'a-drv-1');

  const waiting = await apple({ identityToken, role: 'provider' }).expect(200);
  assert.equal(waiting.body.code, 'ACCOUNT_PENDING_APPROVAL');
});

test('an existing account with the same email gets linked; another Apple account cannot take it', async () => {
  await User.create({
    fullName: 'Existing',
    email: 'existing@example.test',
    password: await bcrypt.hash('Cedar!River2026#Strong', 4),
    role: 'customer',
    verified: true,
    googleId: 'g-existing',
    phoneNumbers: [{ number: '0590000001', primary: true }],
  });
  const res = await apple({
    identityToken: appleToken({ sub: 'a-existing', email: 'existing@example.test' }),
    role: 'customer',
  }).expect(200);
  assert.ok(res.body.token);
  const linked = await User.findOne({ email: 'existing@example.test' }).lean();
  assert.equal(linked.appleId, 'a-existing');
  assert.equal(linked.googleId, 'g-existing', 'Google stays linked too');

  const other = await apple({
    identityToken: appleToken({ sub: 'a-someone-else', email: 'existing@example.test' }),
    role: 'customer',
  }).expect(409);
  assert.equal(other.body.code, 'APPLE_ACCOUNT_MISMATCH');

  const asDriver = await apple({
    identityToken: appleToken({ sub: 'a-existing', email: 'existing@example.test' }),
    role: 'provider',
  }).expect(400);
  assert.equal(asDriver.body.code, 'ROLE_MISMATCH');
});

test('a new Apple account without an email is asked to share it', async () => {
  const res = await apple({
    identityToken: appleToken({ sub: 'a-hidden', email: undefined, email_verified: undefined }),
    role: 'customer',
  }).expect(400);
  assert.equal(res.body.code, 'APPLE_EMAIL_MISSING');
  assert.equal(await User.countDocuments(), 0);
});

test('a wrong nonce, a foreign app, a Google registration and stores are refused', async () => {
  const wrongNonce = await apple({
    identityToken: appleToken({ sub: 'a-1', email: 'a1@example.test' }),
    rawNonce: 'not-the-nonce-inside-the-token',
    role: 'customer',
  }).expect(401);
  assert.equal(wrongNonce.body.code, 'APPLE_TOKEN_INVALID');

  const foreign = await apple({
    identityToken: appleToken({ sub: 'a-1', email: 'a1@example.test', aud: 'com.someone.else' }),
    role: 'customer',
  }).expect(401);
  assert.equal(foreign.body.code, 'APPLE_TOKEN_INVALID');

  await apple({ identityToken: appleToken({ sub: 'a-1', email: 'a1@example.test' }), role: 'store' }).expect(400);

  // A registration made for Google does not complete an Apple sign-up.
  const jwt = require('jsonwebtoken');
  const googleRegistration = jwt.sign(
    { purpose: 'google-registration', sub: 'g-1', email: 'g1@example.test', name: 'G', role: 'customer' },
    process.env.JWT_SECRET,
    { expiresIn: '30m' },
  );
  const crossed = await complete({ registrationToken: googleRegistration, privacyPolicy: true }).expect(401);
  assert.equal(crossed.body.code, 'APPLE_REGISTRATION_EXPIRED');
});

// The app already on the stores (release 1b296a6) sends the raw nonce as
// `nonce`, and the live server has no APPLE_CLIENT_IDS: both still work.
test('the app on the stores sends "nonce": it signs in as well, with no APPLE_CLIENT_IDS', async () => {
  const saved = process.env.APPLE_CLIENT_IDS;
  process.env.APPLE_CLIENT_IDS = '';
  try {
    const res = await request(app).post('/api/auth/apple').set('X-Forwarded-For', from())
      .send({ nonce: RAW_NONCE, identityToken: appleToken({ sub: 'store-app-1', email: 'store.app@privaterelay.appleid.com' }), fullName: 'زبون أبل', role: 'customer' })
      .expect(200);
    assert.equal(res.body.needsProfile, true, JSON.stringify(res.body));
  } finally {
    process.env.APPLE_CLIENT_IDS = saved;
  }
});

test('a new driver sends his vehicle and its papers in the same step; half of them keeps nothing', async () => {
  const { registrationToken } = (await apple({ identityToken: appleToken({ sub: 'papers-1', email: 'papers@example.test' }), fullName: 'Papers Driver', role: 'provider' }).expect(200)).body;
  const send = (parts) => {
    const words = { registrationToken, fullName: 'Papers Driver', phone: '0591234567', governorate: 'Salfit', area: 'Salfit', privacyPolicy: true };
    const form = request(app).post('/api/auth/apple/complete').set('X-Forwarded-For', from())
      .field('signup', JSON.stringify(words)).field('vehicleType', 'ebike');
    return parts.reduce((sending, part) => sending.attach(part, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]), 'p.jpg'), form);
  };
  const half = await send(['identityFront']).expect(400);
  assert.deepEqual([half.body.code, half.body.part], ['PAPER_MISSING', 'identityBack']);
  assert.equal(await PendingProvider.countDocuments(), 0);
  const done = await send(['identityFront', 'identityBack']).expect(201);
  assert.deepEqual([done.body.pending, done.body.papersReceived], [true, true]);
  const pending = await PendingProvider.findOne({ email: 'papers@example.test' }).select('+providerDocuments').lean();
  assert.deepEqual([pending.papers.vehicleType, pending.providerDocuments.map((paper) => paper.side)], ['ebike', ['front', 'back']]);
  assert.equal(fs.readdirSync(process.env.PROVIDER_DOCUMENTS_DIR).length, 2);
});
