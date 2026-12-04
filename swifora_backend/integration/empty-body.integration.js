// Review finding 19 (2026-12-04): a request sent without a body. Express 5
// leaves req.body undefined then, and routes that read req.body.x answered
// 500. The server now turns a missing body into {} right after its body
// parsers, so each route gives its own "missing field" answer; the
// governorate-level switch refuses a request that does not say on or off
// instead of switching it off. Real HTTP, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-emptybody';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-emptybody';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-emptybody';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const { seedLocationCatalog } = require('../src/services/locationCatalog');
const emptyBody = require('../src/middleware/emptyBody');

const PASSWORD = 'Cedar!River2026#Strong';
const RAMALLAH = 'رام الله والبيرة';

let mongoServer;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_empty_body'));
  await User.createIndexes();
  await seedLocationCatalog();
  app = express();
  app.set('trust proxy', 'loopback');
  // The same order as src/index.js.
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/reports', require('../src/routes/reports'));
});

afterEach(async () => {
  await User.deleteMany({});
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

let n = 0;
async function account(role, extra = {}) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: RAMALLAH,
    publicId: String(93000 + n),
    phoneNumbers: [{ number: `05993100${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

test('a report sent without a body is refused as incomplete, not a server error', async () => {
  const customer = await account('customer');
  const res = await customer.as(request(app).post('/api/reports'));
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(res.body.error, 'ID ووصف المشكلة مطلوبان');
});

test('an area change without a body is refused as an invalid area', async () => {
  const driver = await account('provider');
  const res = await driver.as(request(app).put('/api/users/area'));
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(res.body.code, 'INVALID_AREA');
  const stored = await User.findById(driver.id).lean();
  assert.equal(stored.area, 'Al-Bireh');
});

test('the governorate-level switch needs true or false; without it nothing changes', async () => {
  const driver = await account('provider', { governorateLevel: true });

  for (const body of [undefined, {}, { enabled: 'yes' }, { enabled: 1 }]) {
    const req = driver.as(request(app).put('/api/users/governorate-level'));
    const res = body === undefined ? await req : await req.send(body);
    assert.equal(res.status, 400, JSON.stringify({ body, answer: res.body }));
    assert.equal(res.body.code, 'INVALID_SETTING');
    assert.equal((await User.findById(driver.id).lean()).governorateLevel, true);
  }

  const off = await driver.as(request(app).put('/api/users/governorate-level')).send({ enabled: false });
  assert.equal(off.status, 200);
  assert.equal(off.body.enabled, false);
  const on = await driver.as(request(app).put('/api/users/governorate-level')).send({ enabled: true });
  assert.equal(on.status, 200);
  assert.equal(on.body.enabled, true);
});

test('the server gives every route a body, right after its body parsers', () => {
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.match(index, /const emptyBody = require\('\.\/middleware\/emptyBody'\);/);
  assert.match(index, /app\.use\(express\.json\(\)\);\r?\napp\.use\(express\.urlencoded\(\{ extended: true \}\)\);\r?\n(?:\/\/[^\n]*\n)*app\.use\(emptyBody\);/);
  // Before any route is mounted.
  assert.ok(index.indexOf('app.use(emptyBody);') < index.indexOf("app.use('/api/"));
});

test('the middleware keeps a body that came, and fills one that did not', () => {
  const run = (body) => {
    const req = { body };
    let called = false;
    emptyBody(req, {}, () => { called = true; });
    assert.ok(called);
    return req.body;
  };
  assert.deepEqual(run(undefined), {});
  assert.deepEqual(run(null), {});
  const sent = { a: 1 };
  assert.equal(run(sent), sent);
});
