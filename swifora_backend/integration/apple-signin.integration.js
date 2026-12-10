// Sign in with Apple: the real identity-token check (signature, issuer,
// audience, expiry, nonce, verified email) against a key we make, served in
// place of Apple's key list; then the same account flow as Google: a new
// customer goes straight in, a new driver goes to review, an account with
// the same email is linked, and Google and Apple live side by side.
// Real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'stars-integration-jwt-secret-2026-01-a';
process.env.SESSION_SECRET = 'stars-integration-session-secret-2026-02-b';
process.env.PASSWORD_RECOVERY_SECRET = 'stars-integration-recovery-secret-2026-03-c';
delete process.env.APPLE_CLIENT_IDS;

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const { sha256Hex } = require('../src/services/appleSignIn');
const authRoutes = require('../src/routes/auth');
const User = require('../src/models/User');
const PendingProvider = require('../src/models/PendingProvider');

let mongoServer;
let app;
let keyFetches = 0;
const realFetch = global.fetch;

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
const KID = 'test-apple-key';

function appleToken(claims, { nonce = 'n'.repeat(32), key = privateKey, kid = KID, audience = 'com.swifora.app', issuer = 'https://appleid.apple.com', expiresIn = '10m' } = {}) {
  return jwt.sign(
    { email_verified: 'true', nonce: sha256Hex(nonce), ...claims },
    key,
    { algorithm: 'RS256', keyid: kid, audience, issuer, expiresIn },
  );
}

before(async () => {
  global.fetch = async (url) => {
    assert.equal(String(url), 'https://appleid.apple.com/auth/keys');
    keyFetches += 1;
    const jwk = publicKey.export({ format: 'jwk' });
    return new Response(JSON.stringify({ keys: [{ ...jwk, kid: KID, alg: 'RS256', use: 'sig' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  mongoServer = await MongoMemoryServer.create({
    binary: {
      version: '8.2.6',
      downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries'),
    },
  });
  await mongoose.connect(mongoServer.getUri('swifora_apple_signin'));
  await User.syncIndexes();
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', authRoutes);
});

after(async () => {
  global.fetch = realFetch;
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

let clientIp = 0;
beforeEach(async () => {
  clientIp += 1;
  await Promise.all([User.deleteMany({}), PendingProvider.deleteMany({})]);
});

const from = () => `198.51.${Math.floor(clientIp / 250)}.${clientIp % 250 + 1}`;
const apple = (body) => request(app).post('/api/auth/apple').set('X-Forwarded-For', from()).send(body);
const complete = (body) => request(app).post('/api/auth/apple/complete').set('X-Forwarded-For', from()).send(body);
const NONCE = 'n'.repeat(32);

test('a new customer signs up with Apple and signs in again next time', async () => {
  const identityToken = appleToken({ sub: 'a-cust-1', email: 'Hidden@PrivateRelay.AppleID.com' });
  const first = await apple({ identityToken, nonce: NONCE, fullName: 'Apple Customer', role: 'customer' }).expect(200);
  assert.equal(first.body.needsProfile, true);
  assert.deepEqual(first.body.profile, { fullName: 'Apple Customer', email: 'hidden@privaterelay.appleid.com', role: 'customer' });

  // A Google registration token is not an Apple one, nor the other way.
  const google = await request(app).post('/api/auth/google/complete').set('X-Forwarded-For', from())
    .send({ registrationToken: first.body.registrationToken, privacyPolicy: true });
  assert.notEqual(google.status, 201);

  const done = await complete({ registrationToken: first.body.registrationToken, privacyPolicy: true }).expect(201);
  assert.ok(done.body.token);
  const saved = await User.findOne({ email: 'hidden@privaterelay.appleid.com' }).select('+password').lean();
  assert.equal(saved.appleId, 'a-cust-1');
  assert.equal(saved.fullName, 'Apple Customer');
  assert.equal(saved.googleId, undefined);
  assert.equal(await bcrypt.compare('', saved.password), false);

  // Apple sends no name the second time: straight in all the same.
  const again = await apple({ identityToken, nonce: NONCE, role: 'customer' }).expect(200);
  assert.ok(again.body.token);
  assert.equal(again.body.user.email, 'hidden@privaterelay.appleid.com');
});

test('without a name from Apple the email gives one', async () => {
  const identityToken = appleToken({ sub: 'a-cust-2', email: 'sara.k@example.test' });
  const { registrationToken } = (await apple({ identityToken, nonce: NONCE, role: 'customer' }).expect(200)).body;
  await complete({ registrationToken, privacyPolicy: true }).expect(201);
  const saved = await User.findOne({ appleId: 'a-cust-2' }).lean();
  assert.ok(saved.fullName.length >= 2);
});

test('a new driver completes the details and waits for review', async () => {
  const identityToken = appleToken({ sub: 'a-drv-1', email: 'driver@example.test' });
  const { registrationToken } = (await apple({ identityToken, nonce: NONCE, fullName: 'Apple Driver', role: 'provider' }).expect(200)).body;
  const incomplete = await complete({ registrationToken, privacyPolicy: true }).expect(400);
  assert.equal(incomplete.body.code, 'PROFILE_INCOMPLETE');
  const sent = await complete({
    registrationToken,
    phone: '0591234567',
    governorate: 'Ramallah',
    area: 'Al-Bireh',
    serviceTypes: ['goods'],
    privacyPolicy: true,
  });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.pending, true);
  const pending = await PendingProvider.findOne({ email: 'driver@example.test' }).lean();
  assert.equal(pending.appleId, 'a-drv-1');
  const again = await apple({ identityToken, nonce: NONCE, role: 'provider' }).expect(200);
  assert.equal(again.body.pending, true);
});

test('an existing account with the same email is linked, Google stays linked too', async () => {
  await User.create({
    fullName: 'Both Ways',
    email: 'both@example.test',
    password: await bcrypt.hash('Password123!', 4),
    role: 'customer',
    googleId: 'g-both',
    verified: true,
    publicId: 'C-APPLE01',
  });
  const identityToken = appleToken({ sub: 'a-both', email: 'both@example.test' });
  const signedIn = await apple({ identityToken, nonce: NONCE, role: 'customer' }).expect(200);
  assert.ok(signedIn.body.token);
  const account = await User.findOne({ email: 'both@example.test' }).lean();
  assert.equal(account.appleId, 'a-both');
  assert.equal(account.googleId, 'g-both');

  // Another Apple account with the same email is refused.
  const other = appleToken({ sub: 'a-someone-else', email: 'both@example.test' });
  const refused = await apple({ identityToken: other, nonce: NONCE, role: 'customer' }).expect(409);
  assert.equal(refused.body.code, 'APPLE_ACCOUNT_MISMATCH');
});

test('the wrong role is refused', async () => {
  await User.create({
    fullName: 'Customer Only',
    email: 'customer.only@example.test',
    password: await bcrypt.hash('Password123!', 4),
    role: 'customer',
    appleId: 'a-role',
    publicId: 'C-APPLE02',
  });
  const identityToken = appleToken({ sub: 'a-role', email: 'customer.only@example.test' });
  const refused = await apple({ identityToken, nonce: NONCE, role: 'provider' }).expect(400);
  assert.equal(refused.body.code, 'ROLE_MISMATCH');
});

test('tokens Apple did not issue for this app and this request are refused', async () => {
  const claims = { sub: 'a-bad', email: 'bad@example.test' };
  const cases = [
    ['wrong nonce', { identityToken: appleToken(claims), nonce: 'x'.repeat(32) }],
    ['no nonce', { identityToken: appleToken(claims) }],
    ['other app', { identityToken: appleToken(claims, { audience: 'com.example.other' }), nonce: NONCE }],
    ['not Apple', { identityToken: appleToken(claims, { issuer: 'https://evil.example' }), nonce: NONCE }],
    ['wrong key', { identityToken: appleToken(claims, { key: otherKey }), nonce: NONCE }],
    ['unknown key id', { identityToken: appleToken(claims, { kid: 'nope' }), nonce: NONCE }],
    ['expired', { identityToken: appleToken(claims, { expiresIn: -10 }), nonce: NONCE }],
    ['unverified email', { identityToken: appleToken({ ...claims, email_verified: 'false' }), nonce: NONCE }],
    ['no email', { identityToken: appleToken({ sub: 'a-bad' }), nonce: NONCE }],
    ['not a token', { identityToken: 'x'.repeat(40), nonce: NONCE }],
    ['unsigned', { identityToken: jwt.sign({ ...claims, nonce: sha256Hex(NONCE) }, null, { algorithm: 'none', audience: 'com.swifora.app', issuer: 'https://appleid.apple.com' }), nonce: NONCE }],
  ];
  for (const [name, body] of cases) {
    clientIp += 1; // each case from its own address (sign-in rate limit)
    const reply = await apple({ ...body, role: 'customer' });
    assert.equal(reply.status, 401, name);
    assert.equal(reply.body.code, 'APPLE_TOKEN_INVALID', name);
  }
  assert.equal(await User.countDocuments(), 0);
  // Apple's key list is fetched once and kept, not on every sign-in; an
  // unknown key id may fetch it again once a minute at most.
  assert.ok(keyFetches <= 2, `fetched ${keyFetches} times`);
});
