// A signed-in user gets a fresh 7-day session while they use the app
// (POST /api/auth/renew), so nobody is signed out mid-delivery; one not
// used for 7 days is. Signing out, a password change or a suspension still
// end every session, renewed ones included.
// Real HTTP and auth middleware, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-renewal';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-renewal';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-renewal';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');

const PASSWORD = 'Cedar!River2026#Strong';
const DAY_S = 24 * 60 * 60;
let mongo;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.104.${ip}`; };

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongo.getUri('swifora_session_renewal'));
  await User.createIndexes();
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', { in: () => ({ disconnectSockets: () => {} }), to: () => ({ emit: () => {} }) });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
});

afterEach(async () => {
  await User.deleteMany({});
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

let n = 0;
async function signedIn(role = 'customer') {
  n += 1;
  const email = `renew${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(64000 + n),
    phoneNumbers: [{ number: `05996000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { user, token: login.body.token };
}

const renew = (token) => request(app).post('/api/auth/renew')
  .set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from());
const me = (token) => request(app).get('/api/auth/me')
  .set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from());

/** The same session's token as if it had been issued [days] ago. */
function issuedDaysAgo(token, days) {
  const { id, role, sessionVersion } = jwt.decode(token);
  const iat = Math.floor(Date.now() / 1000) - days * DAY_S;
  return jwt.sign({ id, role, sessionVersion, iat }, process.env.JWT_SECRET, { expiresIn: '7d' });
}

test('a session in use gets a fresh 7 days', async () => {
  for (const role of ['customer', 'provider']) {
    const { token } = await signedIn(role);
    const old = issuedDaysAgo(token, 6); // a day left

    const res = await renew(old).expect(200);
    const fresh = jwt.decode(res.body.token);
    const now = Math.floor(Date.now() / 1000);
    assert.ok(Math.abs(fresh.exp - (now + 7 * DAY_S)) < 60, 'seven days from now');
    assert.equal(fresh.role, role);
    assert.equal(fresh.sessionVersion, jwt.decode(token).sessionVersion, 'the same session');
    assert.equal((await me(res.body.token).expect(200)).body.user.role, role);
  }
});

test('a session not used for 7 days is over: it cannot be renewed', async () => {
  const { token } = await signedIn();
  const expired = issuedDaysAgo(token, 8);
  const res = await renew(expired).expect(401);
  assert.equal(res.body.code, 'TOKEN_EXPIRED');
  await renew('not-a-token').expect(401);
  await request(app).post('/api/auth/renew').expect(401);
});

test('signing out ends the renewed session too, and the old one', async () => {
  const { token } = await signedIn();
  const fresh = (await renew(token).expect(200)).body.token;

  await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${fresh}`)
    .set('X-Forwarded-For', from()).expect(200);

  for (const t of [token, fresh]) {
    assert.equal((await renew(t).expect(401)).body.code, 'SESSION_INVALID');
    await me(t).expect(401);
  }
});

test('a suspended account cannot renew', async () => {
  const { user, token } = await signedIn('provider');
  await User.updateOne({ _id: user._id }, { $set: { status: 'suspended' } });
  const res = await renew(token).expect(403);
  assert.equal(res.body.code, 'ACCOUNT_INACTIVE');
});
