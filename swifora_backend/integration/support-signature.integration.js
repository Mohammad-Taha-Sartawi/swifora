// The owner's name in support chats (the owner, 2026-12-16): the owner picks
// «موظف» or «موظفة» and a name in حسابي; each support line they send keeps it,
// and the customer's app gets it with the line. A staff account's replies
// carry the name the owner gave it («موظف 1 · فريق الدعم»); staff cannot change it.
// A real sign-in against the real routes on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-signature';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-signature';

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
  await mongoose.connect(mongoServer.getUri('swifora_support_signature'));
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

async function staff(owner) {
  const email = 'staff1@example.test';
  const created = await owner.post('/admin/staff', { fullName: 'موظف 1', email, permissions: ['chat.send', 'chat.view'] });
  assert.equal(created.body.success, true, created.text);
  const first = await browser(email, created.body.temporaryPassword);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: created.body.temporaryPassword, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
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

test('the owner sets their name; their replies carry it to the app, old ones keep theirs', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.match(owner.html, /id="supportSignatureOpen"/, 'حسابي shows the owner the setting');
  assert.match(owner.html, /support-signature\.js/);

  assert.equal((await owner.get('/admin/api/support-signature').expect(200)).body.signature, null);
  const bad = await owner.put('/admin/api/support-signature', { title: 'مدير', name: 'سارة' });
  assert.equal(bad.status, 400);
  const badName = await owner.put('/admin/api/support-signature', { title: 'موظفة', name: '<b>سارة</b>' });
  assert.equal(badName.status, 400);

  const saved = await owner.put('/admin/api/support-signature', { title: 'موظفة', name: '  سارة  ' }).expect(200);
  assert.deepEqual(saved.body.signature, { title: 'موظفة', name: 'سارة' });
  assert.match(saved.body.message, /سارة · موظفة دعم/);

  const { user, token } = await customer();
  // Both reply routes: the conversation page and the account card's chat.
  const reply = await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'طلبك بالطريق.' }).expect(201);
  assert.deepEqual(reply.body.signature, { title: 'موظفة', name: 'سارة' });
  await owner.post(`/admin/chat/send/user/${user._id}`, { text: 'في اشي ثاني؟' }).expect(200);

  const live = emitted.filter((e) => e.event === 'support_reply');
  assert.equal(live.length, 2);
  for (const e of live) assert.deepEqual(e.data.signature, { title: 'موظفة', name: 'سارة' });

  // A new name does not change what was already sent.
  await owner.put('/admin/api/support-signature', { title: 'موظف', name: 'أحمد' }).expect(200);
  await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'تمام.' }).expect(201);

  const history = (await request(app).get('/api/chat/history').set('Authorization', `Bearer ${token}`).expect(200)).body;
  assert.deepEqual(history.map((m) => m.signature?.name), ['سارة', 'سارة', 'أحمد']);
  for (const m of history) assert.ok(m.createdAt, 'every line has its time');

  // «بدون اسم»: replies without a name again.
  await owner.put('/admin/api/support-signature', { clear: true }).expect(200);
  const plain = await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'بدون اسم.' }).expect(201);
  assert.equal(plain.body.signature, undefined);
});

test('staff replies carry their account name, and staff cannot set one', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  await owner.put('/admin/api/support-signature', { title: 'موظفة', name: 'سارة' }).expect(200);
  const helper = await staff(owner);
  assert.doesNotMatch(helper.html, /supportSignatureOpen/);

  assert.equal((await helper.put('/admin/api/support-signature', { title: 'موظف', name: 'خالد' })).status, 403);
  assert.equal((await helper.get('/admin/api/support-signature')).status, 403);

  const { user, token } = await customer();
  const staffName = { title: 'فريق الدعم', name: 'موظف 1' };
  const reply = await helper.post(`/api/chat/admin/reply/${user._id}`, { text: 'أهلاً.' }).expect(201);
  assert.deepEqual(reply.body.signature, staffName);
  await helper.post(`/admin/chat/send/user/${user._id}`, { text: 'كيف بساعدك؟' }).expect(200);
  const live = emitted.filter((e) => e.event === 'support_reply');
  assert.deepEqual(live.map((e) => e.data.signature), [staffName, staffName]);
  const history = (await request(app).get('/api/chat/history').set('Authorization', `Bearer ${token}`).expect(200)).body;
  assert.deepEqual(history.map((m) => m.signature), [staffName, staffName]);
  // The owner's choice is theirs only: it did not reach the staff lines.
  assert.ok(history.every((m) => m.signature.name !== 'سارة'));
});
