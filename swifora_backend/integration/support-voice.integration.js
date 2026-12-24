// «باسم مين بترد» above each support conversation (the owner, 2026-12-21):
// «موظفات» gives each conversation a name by turn (ريم، لانا، دانة، شهيناز،
// جنى), kept until «تم الحل»; «المدير» and «ميرنا» sign the owner's lines as
// they say. Staff accounts keep their own name and cannot choose.
// A real sign-in against the real routes on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-voice';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-voice';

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
const Counter = require('../src/models/Counter');
const ContactRequest = require('../src/models/ContactRequest');
const OwnerSetting = require('../src/models/OwnerSetting');
const SupportVoice = require('../src/models/SupportVoice');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const { DEFAULT } = require('../src/services/supportNames');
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
  await mongoose.connect(mongoServer.getUri('swifora_support_voice'));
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
  app.use('/admin/money-settings', ...gate, require('../src/routes/adminMoneySettings'));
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
    Counter.collection.deleteMany({}), SupportVoice.collection.deleteMany({}),
    ContactRequest.collection.deleteMany({}), OwnerSetting.collection.deleteMany({}),
  ]);
  resetOwnerSettingsCacheForTesting();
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

async function customer(n = 1) {
  const email = `customer${n}@example.test`;
  const user = await User.create({
    fullName: `زبون ${n}`, email, password: await bcrypt.hash(USER_PASSWORD, 4), role: 'customer', status: 'active',
    publicId: String(770000 + n), area: 'Al-Bireh', governorate: 'رام الله والبيرة',
    phoneNumbers: [{ number: `05990007${70 + n}`, primary: true }],
  });
  const login = await request(app).post('/api/auth/login').send({ email, password: USER_PASSWORD, role: 'customer' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { user, token: login.body.token };
}

const historyOf = async (token) => (await request(app).get('/api/chat/history').set('Authorization', `Bearer ${token}`).expect(200)).body;
const signatures = () => emitted.filter((e) => e.event === 'support_reply').map((e) => e.data.signature);

test('the owner picks «موظفات», «المدير» or «ميرنا» per conversation; each line keeps its name', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.doesNotMatch(owner.html, /supportSignatureOpen/, '«اسمك بمحادثات الدعم» is gone');
  assert.match(owner.html, /support-voice\.js/);

  const { user, token } = await customer();
  // A new conversation starts on «موظفات» with the first name.
  const first = (await owner.get(`/api/chat/admin/voice/${user._id}`).expect(200)).body;
  assert.equal(first.mode, 'staff');
  assert.equal(first.staffName, 'ريم');
  assert.deepEqual(first.signature, { title: 'موظفة', name: 'ريم' });
  // Opened again: the same name.
  assert.equal((await owner.get(`/api/chat/admin/voice/${user._id}`).expect(200)).body.staffName, 'ريم');

  const reem = { title: 'موظفة', name: 'ريم' };
  const reply = await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'أهلاً، كيف بساعدك؟' }).expect(201);
  assert.deepEqual(reply.body.signature, reem);

  const manager = await owner.put(`/api/chat/admin/voice/${user._id}`, { mode: 'manager' }).expect(200);
  assert.deepEqual(manager.body.signature, { title: 'فريق سويفورا', name: 'المدير' });
  await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'معك المدير.' }).expect(201);

  await owner.put(`/api/chat/admin/voice/${user._id}`, { mode: 'ai' }).expect(200);
  // The account card's chat speaks in the same voice.
  await owner.post(`/admin/chat/send/user/${user._id}`, { text: 'معك ميرنا.' }).expect(200);

  // Back to «موظفات»: still ريم in this conversation.
  const back = await owner.put(`/api/chat/admin/voice/${user._id}`, { mode: 'staff' }).expect(200);
  assert.equal(back.body.staffName, 'ريم');
  await owner.post(`/api/chat/admin/reply/${user._id}`, { text: 'رجعت ريم.' }).expect(201);

  const bad = await owner.put(`/api/chat/admin/voice/${user._id}`, { mode: 'boss' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /موظفات/);

  const expected = [reem, { title: 'فريق سويفورا', name: 'المدير' }, { title: 'مساعدة ذكاء اصطناعي', name: 'ميرنا' }, reem];
  assert.deepEqual(signatures(), expected);
  assert.deepEqual((await historyOf(token)).map((m) => m.signature), expected);
});

test('«تم الحل» ends the name: the next conversation gets the next one, by turn', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const one = await customer(1);
  const two = await customer(2);
  const app1 = (url) => request(app).post(url).set('Authorization', `Bearer ${one.token}`);

  await app1('/api/chat/send').send({ text: 'مشكلة أولى' }).expect(201);
  assert.equal((await owner.get(`/api/chat/admin/voice/${one.user._id}`).expect(200)).body.staffName, 'ريم');
  assert.equal((await owner.get(`/api/chat/admin/voice/${two.user._id}`).expect(200)).body.staffName, 'لانا');

  // The end line goes out in the conversation's voice, then the name ends.
  await owner.del(`/api/chat/admin/resolve/${one.user._id}`).expect(200);
  const end = await ChatMessage.findOne({ userId: one.user._id, kind: 'end' }).lean();
  assert.deepEqual(end.signature, { title: 'موظفة', name: 'ريم' });
  assert.equal(await SupportVoice.countDocuments({ userId: one.user._id }), 0);

  // The same person writes again: a new conversation, the next name.
  await app1('/api/chat/send').send({ text: 'مشكلة ثانية' }).expect(201);
  assert.equal((await owner.get(`/api/chat/admin/voice/${one.user._id}`).expect(200)).body.staffName, 'دانة');
  const reply = await owner.post(`/api/chat/admin/reply/${one.user._id}`, { text: 'أهلين.' }).expect(201);
  assert.deepEqual(reply.body.signature, { title: 'موظفة', name: 'دانة' });
});

test('staff replies carry their account name, and staff cannot choose a voice', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const helper = await staff(owner);
  assert.doesNotMatch(helper.html, /support-voice\.js/);

  const { user, token } = await customer();
  await owner.put(`/api/chat/admin/voice/${user._id}`, { mode: 'manager' }).expect(200);
  assert.equal((await helper.get(`/api/chat/admin/voice/${user._id}`)).status, 403);
  assert.equal((await helper.put(`/api/chat/admin/voice/${user._id}`, { mode: 'ai' })).status, 403);

  const staffName = { title: 'فريق الدعم', name: 'موظف 1' };
  const reply = await helper.post(`/api/chat/admin/reply/${user._id}`, { text: 'أهلاً.' }).expect(201);
  assert.deepEqual(reply.body.signature, staffName);
  await helper.post(`/admin/chat/send/user/${user._id}`, { text: 'كيف بساعدك؟' }).expect(200);
  assert.deepEqual(signatures(), [staffName, staffName]);
  // The owner's choice is theirs only: it did not reach the staff lines.
  assert.deepEqual((await historyOf(token)).map((m) => m.signature), [staffName, staffName]);
});

test('«تم الحل للكل» solves every listed conversation at once; one written to meanwhile stays open', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.match(owner.html, /id="resolveAllChatsButton"/);
  const one = await customer(1);
  const two = await customer(2);
  const send = (who, text) => request(app).post('/api/chat/send').set('Authorization', `Bearer ${who.token}`).send({ text }).expect(201);
  await send(one, 'مشكلة الأول');
  await send(two, 'مشكلة الثاني');
  const guest = await request(app).post('/api/chat/contact').send({ name: 'زائر', email: 'guest@example.test', text: 'لا أستطيع التسجيل' });
  assert.equal(guest.status, 201, guest.text);
  const guestKey = `contact:${guest.body.contactId}`;

  const list = (await owner.get('/api/chat/admin/conversations').expect(200)).body;
  const ids = list.map((c) => c.userId);
  assert.equal(ids.length, 3);
  const seenAt = new Date().toISOString();
  // The second customer writes again after the list was loaded.
  await new Promise((r) => setTimeout(r, 20));
  await send(two, 'وكمان اشي');

  const bad = await owner.post('/api/chat/admin/resolve-all', { ids: [], seenAt });
  assert.equal(bad.status, 400);

  const done = (await owner.post('/api/chat/admin/resolve-all', { ids, seenAt }).expect(200)).body;
  assert.equal(done.resolved, 2);
  assert.equal(done.skipped, 1);
  assert.match(done.message, /تم حل 2 محادثة/);
  assert.match(done.message, /1 وصلها رسالة جديدة/);

  // The first customer: solved, with its end line; the guest too; the second still open.
  const end = await ChatMessage.findOne({ userId: one.user._id, kind: 'end' }).lean();
  assert.ok(end?.resolvedAt);
  assert.equal(await ChatMessage.countDocuments({ userId: one.user._id, resolvedAt: null }), 0);
  const contact = await ContactRequest.findById(guest.body.contactId).lean();
  assert.equal(contact.resolved, true);
  assert.equal(contact.messages.at(-1).kind, 'end');
  const open = (await owner.get('/api/chat/admin/conversations').expect(200)).body.map((c) => c.userId);
  assert.deepEqual(open, [String(two.user._id)]);
  assert.ok(!open.includes(guestKey));
});

test('the owner\'s own names: the new conversations take them, an open one keeps what it began with', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const url = '/admin/money-settings/support-names';
  assert.deepEqual((await owner.get(url).expect(200)).body.value, DEFAULT);
  await (await staff(owner)).get(url).expect(403);

  const running = await customer(1);
  const say = (person, text) => request(app).post('/api/chat/send').set('Authorization', `Bearer ${person.token}`).send({ text }).expect(201);
  await say(running, 'مشكلة');
  const voice = (person, mode) => owner.put(`/api/chat/admin/voice/${person.user._id}`, { mode }).expect(200);
  assert.equal((await owner.get(`/api/chat/admin/voice/${running.user._id}`).expect(200)).body.staffName, 'ريم');

  const body = { ...DEFAULT, names: ['سما'], staffTitle: 'مسؤولة دعم', managerName: 'أبو علي', aiName: 'نور', aiMore: 'من سويفورا', endText: 'خلصنا، وبأي وقت احكي معنا.' };
  assert.match((await owner.put(url, { ...body, names: [], version: 0 }).expect(400)).body.message, /واحد على الأقل/);
  const saved = (await owner.put(url, { ...body, version: 0 }).expect(200)).body;
  assert.match(saved.message, /اسم المدير من «المدير» إلى «أبو علي»/);
  assert.equal((await owner.put(url, { ...body, names: ['غيرها'], version: 0 }).expect(409)).body.code, 'SETTING_CHANGED');

  assert.deepEqual((await voice(running, 'manager')).body.signature, { title: 'فريق سويفورا', name: 'المدير' });
  assert.deepEqual((await voice(running, 'ai')).body.signature, { title: 'مساعدة ذكاء اصطناعي', name: 'ميرنا' });
  assert.deepEqual((await voice(running, 'staff')).body.signature, { title: 'موظفة', name: 'ريم' });
  // The sentence is the one of now, in the voice it was.
  await owner.del(`/api/chat/admin/resolve/${running.user._id}`).expect(200);
  const end = await ChatMessage.findOne({ userId: running.user._id, kind: 'end' }).lean();
  assert.deepEqual([end.text, end.signature], ['خلصنا، وبأي وقت احكي معنا.', { title: 'موظفة', name: 'ريم' }]);

  await say(running, 'مشكلة جديدة');
  assert.deepEqual((await owner.get(`/api/chat/admin/voice/${running.user._id}`)).body.signature, { title: 'مسؤولة دعم', name: 'سما' });
  assert.deepEqual((await voice(running, 'ai')).body.signature, { title: 'مساعدة ذكاء اصطناعي من سويفورا', name: 'نور' });
  await owner.post(`/api/chat/admin/reply/${running.user._id}`, { text: 'أهلين' }).expect(201);
  assert.deepEqual((await historyOf(running.token)).at(-1).signature, { title: 'مساعدة ذكاء اصطناعي من سويفورا', name: 'نور' });
});

test('«تم الحل للكل» needs the right to solve chats', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const helper = await staff(owner);
  const { user } = await customer();
  await request(app).post('/api/chat/send').set('Authorization', `Bearer ${(await request(app).post('/api/auth/login').send({ email: 'customer1@example.test', password: USER_PASSWORD, role: 'customer' })).body.token}`).send({ text: 'مرحبا' }).expect(201);
  const res = await helper.post('/api/chat/admin/resolve-all', { ids: [String(user._id)], seenAt: new Date().toISOString() });
  assert.equal(res.status, 403);
  assert.equal(await ChatMessage.countDocuments({ userId: user._id, resolvedAt: null }), 1);
});
