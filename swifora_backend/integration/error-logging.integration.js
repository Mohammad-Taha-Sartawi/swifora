// A request that fails inside the server: the person gets the generic
// message and an error id, and the server log gets that id with the
// request, the signed-in account and the real cause. Real HTTP, in-memory
// MongoDB.
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-error-log';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-error-log';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-error-log';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Feedback = require('../src/models/Feedback');

const PASSWORD = 'Cedar!River2026#Strong';
let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_error_log'));
  await User.init();
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/feedback', require('../src/routes/feedback'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

/** Runs [fn] with console.error captured; returns what it wrote. */
async function captureErrors(fn) {
  const written = [];
  const original = console.error;
  console.error = (...args) => { written.push(args.join(' ')); };
  try {
    return { result: await fn(), log: written.join('\n') };
  } finally {
    console.error = original;
  }
}

test('a failing request is logged with its id, path, account and cause', async () => {
  const user = await User.create({
    fullName: 'Customer One',
    email: 'customer1@example.test',
    password: await bcrypt.hash(PASSWORD, 4),
    role: 'customer',
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: '70901',
    phoneNumbers: [{ number: '0599400901', primary: true }],
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', '198.51.100.90')
    .send({ email: 'customer1@example.test', password: PASSWORD, role: 'customer' });
  assert.equal(login.status, 200, JSON.stringify(login.body));

  const originalCreate = Feedback.create;
  Feedback.create = async () => {
    const error = new Error('disk is full\nsecond line');
    error.code = 'ENOSPC';
    throw error;
  };
  let response;
  let log;
  try {
    ({ result: response, log } = await captureErrors(() => request(app)
      .post('/api/feedback?token=should-not-be-logged')
      .set('Authorization', `Bearer ${login.body.token}`)
      .set('X-Forwarded-For', '198.51.100.91')
      .send({ category: 'suggestion', message: 'رسالة خاصة لا تُكتب في السجل' })));
  } finally {
    Feedback.create = originalCreate;
  }

  // The person sees only the generic message, plus the id.
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { error: 'Server error' });
  const id = response.headers['x-error-id'];
  assert.match(id, /^[0-9a-f]{12}$/);

  // The log has the id on every line, the request, the account and the cause.
  const lines = log.split('\n');
  assert.ok(lines.length >= 2, log);
  for (const line of lines) assert.ok(line.startsWith(`[${id}] `), line);
  assert.match(lines[0], new RegExp(`server error ${id}: POST /api/feedback by customer:${user._id}: Error \\[ENOSPC\\]: disk is full second line$`));
  assert.match(log, /at .*src[\\/]routes[\\/]feedback\.js:\d+/);
  // ...and nothing the person sent.
  assert.doesNotMatch(log, /should-not-be-logged/);
  assert.doesNotMatch(log, /رسالة خاصة/);
  assert.doesNotMatch(log, new RegExp(login.body.token.slice(-20)));
});
