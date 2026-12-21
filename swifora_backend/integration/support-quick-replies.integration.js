// Ready replies in support chats, and a solved conversation that stays in
// the user's app for 24 hours (the owner, 2026-12-17).
// A real sign-in against the real routes on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-quick-replies';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-quick-replies';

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
const SupportQuickReply = require('../src/models/SupportQuickReply');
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
  await mongoose.connect(mongoServer.getUri('swifora_support_quick_replies'));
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
    SupportQuickReply.collection.deleteMany({}),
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
  return { html: page.text, get: (url) => call('get', url), post: (url, body = {}) => call('post', url, body), put: (url, body = {}) => call('put', url, body), del: (url) => call('delete', url) };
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


test('ready replies: the owner adds, changes and removes them; staff who answer only pick them', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.match(owner.html, /quick-replies\.js/);

  let list = await owner.get('/admin/api/quick-replies').expect(200);
  assert.deepEqual(list.body.replies, []);
  assert.equal(list.body.canManage, true);

  const links = 'جوجل بلاي: https://play.google.com/store/apps/details?id=com.swifora.app\nآب ستور: (الرابط)';
  const added = await owner.post('/admin/api/quick-replies', { title: 'رابط التطبيق', text: links }).expect(201);
  assert.equal(added.body.reply.text, links, 'its lines are kept');
  const bad = await owner.post('/admin/api/quick-replies', { title: '', text: 'x' }).expect(400);
  assert.match(bad.body.message, /اسم/);
  await owner.post('/admin/api/quick-replies', { title: 'أهلاً', text: 'أهلاً فيك، كيف بنساعدك؟' }).expect(201);

  const id = added.body.reply.id;
  const changed = await owner.put(`/admin/api/quick-replies/${id}`, { title: 'روابط التطبيق', text: links }).expect(200);
  assert.equal(changed.body.reply.title, 'روابط التطبيق');

  // A staff member who answers support: picks them, cannot change them.
  const helper = await staff(owner);
  list = await helper.get('/admin/api/quick-replies').expect(200);
  assert.deepEqual(list.body.replies.map((r) => r.title).sort(), ['أهلاً', 'روابط التطبيق'].sort());
  assert.equal(list.body.canManage, false);
  await helper.post('/admin/api/quick-replies', { title: 'x', text: 'y' }).expect(403);
  await helper.put(`/admin/api/quick-replies/${id}`, { title: 'x', text: 'y' }).expect(403);
  await helper.del(`/admin/api/quick-replies/${id}`).expect(403);
  assert.equal(await SupportQuickReply.countDocuments(), 2);

  await owner.del(`/admin/api/quick-replies/${id}`).expect(200);
  await owner.del(`/admin/api/quick-replies/${id}`).expect(404);
  assert.equal(await SupportQuickReply.countDocuments(), 1);
});

test('a solved conversation stays in the user\'s app for 24 hours, the last reply still unread', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { user, token } = await customer();
  const app_ = (method, url) => request(app)[method](url).set('Authorization', `Bearer ${token}`);

  await app_('post', '/api/chat/send').send({ text: 'ما وصلني الرمز' }).expect(201);
  await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'انحلت، جرّب هلأ' }).expect(201);
  const solved = await owner.del(`/api/chat/admin/resolve/${user._id}`).expect(200);
  assert.match(solved.body.message, /24 ساعة/);
  assert.match(solved.body.message, /تم إنهاء المحادثة/);

  // «تم إنهاء المحادثة» at the bottom (the owner, 2026-12-21), once.
  const end = await ChatMessage.findOne({ userId: user._id, kind: 'end' }).lean();
  assert.equal(end.sender, 'admin');
  assert.equal(end.text, 'تم إنهاء المحادثة من فريق الدعم. إذا احتجت أي مساعدة أخرى، أرسل لنا رسالة جديدة.');
  assert.ok(end.resolvedAt, 'archived with the conversation');
  await owner.del(`/api/chat/admin/resolve/${user._id}`).expect(200);
  assert.equal(await ChatMessage.countDocuments({ userId: user._id, kind: 'end' }), 1, 'no second end line with nothing open');

  // The dashboard: gone from the open list at once.
  const open = (await owner.get('/api/chat/admin/conversations').expect(200)).body;
  assert.ok(!open.some((c) => String(c.userId) === String(user._id)));

  // The app: still there, and the answer still counts as unread.
  let history = (await app_('get', '/api/chat/history').expect(200)).body;
  assert.deepEqual(history.map((m) => m.text), ['ما وصلني الرمز', 'انحلت، جرّب هلأ', 'تم إنهاء المحادثة من فريق الدعم. إذا احتجت أي مساعدة أخرى، أرسل لنا رسالة جديدة.']);
  assert.equal((await app_('get', '/api/chat/unread-count').expect(200)).body.count, 2);
  assert.equal(history[0].read, true, 'the user\'s line counts as seen');

  // A day later, the answer still unseen: it stays until they open it
  // (the owner, 2026-12-21).
  const dayAndHour = new Date(Date.now() - 25 * 60 * 60 * 1000);
  await ChatMessage.updateMany({ userId: user._id }, { $set: { resolvedAt: dayAndHour } });
  history = (await app_('get', '/api/chat/history').expect(200)).body;
  assert.equal(history.length, 3, 'unseen: still there');
  assert.equal((await app_('get', '/api/chat/unread-count').expect(200)).body.count, 2);
  // Opened: seen now, so it stays the day after that.
  await app_('put', '/api/chat/read').expect(200);
  history = (await app_('get', '/api/chat/history').expect(200)).body;
  assert.equal(history.length, 3, 'seen just now: still there for a day');
  assert.equal((await app_('get', '/api/chat/unread-count').expect(200)).body.count, 0);
  // A day after they saw it: gone from the app too (kept in the archive).
  await ChatMessage.updateMany({ userId: user._id, sender: 'admin' }, { $set: { readAt: dayAndHour } });
  history = (await app_('get', '/api/chat/history').expect(200)).body;
  assert.deepEqual(history, []);
  assert.equal((await app_('get', '/api/chat/unread-count').expect(200)).body.count, 0);
  assert.equal(await ChatMessage.countDocuments({ userId: user._id }), 3);

  // The archive shows it, marked, so the dashboard draws the grey line.
  const archive = (await owner.get('/api/chat/admin/archive').expect(200)).body;
  const item = archive.find((c) => String(c.key).startsWith(String(user._id)));
  const thread = (await owner.get(`/api/chat/admin/archive/${encodeURIComponent(item.key)}`).expect(200)).body;
  assert.equal(thread.at(-1).kind, 'end');
});
