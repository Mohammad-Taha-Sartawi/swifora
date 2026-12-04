// Cleanup 2026-12-04: the server wrote a debugging line to its log for every
// new order ([CREATE], twice), every time a driver opened their home screen
// ([STATS], [PENDING]) and every live connection ("Socket connected ...").
// They filled the journal with areas and account ids and told nothing an
// error or the [SLOW] warning does not. Real HTTP, in-memory MongoDB
// replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-quietlog';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-quietlog';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-quietlog';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const { seedLocationCatalog } = require('../src/services/locationCatalog');

const PASSWORD = 'Cedar!River2026#Strong';
const RAMALLAH = 'رام الله والبيرة';

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_quiet_log'));
  await Promise.all([User.createIndexes(), Order.createIndexes()]);
  await seedLocationCatalog();
  const room = () => ({ emit() {}, except: () => room() });
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', { to: room, in: () => ({ disconnectSockets() {}, fetchSockets: async () => [] }) });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/provider', require('../src/routes/provider'));
});

afterEach(async () => {
  await Promise.all([User.deleteMany({}), Order.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: RAMALLAH,
    publicId: String(91000 + n),
    phoneNumbers: [{ number: `05993100${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
}

// Everything written with console.log while `work` runs.
async function logged(work) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => { lines.push(args.join(' ')); };
  try {
    await work();
  } finally {
    console.log = original;
  }
  return lines;
}

test('a new order and a driver opening their home screen write nothing to the log', async () => {
  const customer = await account('customer');
  const driver = await account('provider');

  const lines = await logged(async () => {
    await customer(request(app).post('/api/orders')).send({
      type: 'product', description: 'Bread', phone: '0599123456', location: 'Home',
    }).expect(201);
    await driver(request(app).get('/api/provider/stats')).expect(200);
    const pending = await driver(request(app).get('/api/provider/pending-orders')).expect(200);
    assert.equal(pending.body.length, 1, 'the driver still sees the order');
  });

  assert.deepEqual(lines, []);
});

test('a live connection is not written to the log', () => {
  // index.js starts the server when loaded, so its connection handler is
  // read as text.
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  const start = source.indexOf("io.on('connection'");
  assert.ok(start > 0);
  const handler = source.slice(start, source.indexOf('\n});', start));
  assert.doesNotMatch(handler, /console\.log/);
  assert.match(handler, /socket\.join\(`user:\$\{socket\.userId\}`\)/);
});
