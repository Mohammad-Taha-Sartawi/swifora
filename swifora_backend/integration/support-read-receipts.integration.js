// Seen ticks in support chats (the owner, 2026-12-16), like WhatsApp: one
// tick = the line reached the other side, two blue ticks = they saw it, on
// both sides. The side that wrote the lines is told at once (`support_read`).
// A real sign-in against the real routes on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-read-receipts';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-read-receipts';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const ChatMessage = require('../src/models/ChatMessage');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const USER_PASSWORD = 'Olive!Brook2026#User';

let mongoServer;
let app;
const emitted = [];

before(async () => {
  // Test addresses: no DNS lookup (example.test has no mail server).
  setEmailDomainLookupForTests(async () => 'ok');
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_support_read_receipts'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes()]);

  // The dashboard and the app's chat as src/index.js mounts them.
  app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.set('io', {
    to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }),
    in: () => ({ disconnectSockets: () => {} }),
  });
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/chat', ...gate, require('../src/routes/adminChat'));
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/chat', require('../src/routes/chat'));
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
      },
    });
  });
});

after(async () => {
  setEmailDomainLookupForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  emitted.length = 0;
  await Promise.all([
    Admin.collection.deleteMany({}), User.collection.deleteMany({}),
    ChatMessage.collection.deleteMany({}), StaffActivity.collection.deleteMany({}),
  ]);
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
});

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return { html: page.text, get: (url) => call('get', url), post: (url, body = {}) => call('post', url, body), put: (url, body = {}) => call('put', url, body) };
}

async function customer() {
  const email = 'customer1@example.test';
  const user = await User.create({
    fullName: 'زبون 1', email, password: await bcrypt.hash(USER_PASSWORD, 4), role: 'customer', status: 'active',
    publicId: '770001', area: 'Al-Bireh', governorate: 'رام الله والبيرة',
    phoneNumbers: [{ number: '0599000771', primary: true }],
  });
  const login = await request(app).post('/api/auth/login').send({ email, password: USER_PASSWORD, role: 'customer' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { user, token: login.body.token };
}

const reads = () => emitted.filter((e) => e.event === 'support_read');

test('a user line: one tick until the team opens it, then two blue ticks in the app at once', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { user, token } = await customer();
  const app_ = (method, url) => request(app)[method](url).set('Authorization', `Bearer ${token}`);

  const sent = await app_('post', '/api/chat/send').send({ text: 'مرحبا، عندي سؤال' }).expect(201);
  assert.equal(sent.body.read, false, 'one tick: it reached the team');
  assert.equal(reads().length, 0);

  // The dashboard opens the conversation.
  const list = await owner.get(`/api/chat/admin/messages/${user._id}`).expect(200);
  assert.equal(list.body[0].read, false);
  await owner.post(`/api/chat/admin/messages/${user._id}/read`).expect(200);

  assert.deepEqual(reads().map((e) => [e.room, e.data.sender, e.data.userId]), [[`user:${user._id}`, 'user', String(user._id)]]);
  const history = await app_('get', '/api/chat/history').expect(200);
  assert.equal(history.body[0].read, true, 'two blue ticks in the app');
  assert.ok(history.body[0].readAt);

  // Opening it again changes nothing and tells no one again.
  await owner.post(`/api/chat/admin/messages/${user._id}/read`).expect(200);
  assert.equal(reads().length, 1);
});

test('a support line: one tick until the user opens the chat, then blue in the dashboard at once', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { user, token } = await customer();
  const app_ = (method, url) => request(app)[method](url).set('Authorization', `Bearer ${token}`);

  const reply = await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'أهلا، كيف بنساعدك؟' }).expect(201);
  assert.equal(reply.body.read, false, 'one tick in the dashboard');

  await app_('put', '/api/chat/read').expect(200);
  assert.deepEqual(reads().map((e) => [e.room, e.data.sender, e.data.userId]), [['support', 'admin', String(user._id)]]);
  const list = await owner.get(`/api/chat/admin/messages/${user._id}`).expect(200);
  assert.equal(list.body[0].read, true, 'two blue ticks in the dashboard');
  assert.ok(list.body[0].readAt);

  // A second support line, then the user writes back without reopening: seen too.
  await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'ننتظر ردك' }).expect(201);
  await app_('post', '/api/chat/send').send({ text: 'شكرا' }).expect(201);
  assert.equal(reads().length, 2);
  assert.equal(await ChatMessage.countDocuments({ sender: 'admin', read: false }), 0);
});
