// One employee at a time answers a support conversation (the owner,
// 2026-12-23, services/supportLock.js): the first who replies holds it, the
// others see it live and cannot write; «تم الحل», «سلّم المحادثة», the owner,
// or an hour without an answer frees it.
// A real sign-in against the real routes on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-lock';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-lock';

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
const SupportVoice = require('../src/models/SupportVoice');
const SupportLock = require('../src/models/SupportLock');
const Report = require('../src/models/Report');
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
  await mongoose.connect(mongoServer.getUri('swifora_support_lock'));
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
  app.use('/admin/reports', ...gate, require('../src/routes/adminReports'));
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/chat', require('../src/routes/chat'));
  app.get('/admin', ...gate, (req, res) => {
    res.render('index', {
      page: 'dashboard',
      adminTimeFormat: '12h',
      adminSession: requireAdminSession.adminSessionView(req.session.admin),
      adminAccount: {
        id: String(req.adminUser.id),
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
    ContactRequest.collection.deleteMany({}), SupportLock.collection.deleteMany({}),
    Report.collection.deleteMany({}),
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

async function staff(owner, n = 1) {
  const email = `staff${n}@example.test`;
  const created = await owner.post('/admin/staff', {
    fullName: ['', 'ريما', 'سعاد'][n], email, permissions: ['chat.send', 'chat.view', 'chat.resolve', 'reports.view', 'reports.reply', 'reports.status', 'reports.delete'],
  });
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
const write = (who, text) => request(app).post('/api/chat/send').set('Authorization', `Bearer ${who.token}`).send({ text }).expect(201);
const locksTold = () => emitted.filter((e) => e.event === 'support_lock').map((e) => [e.room, e.data.userId, e.data.lock?.name || null]);
const hourAgo = (extra = 1000) => new Date(Date.now() - 60 * 60 * 1000 - extra);

/** The owner, two employees and a customer who wrote. */
async function scene() {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rima = await staff(owner, 1);
  const suad = await staff(owner, 2);
  const who = await customer(1);
  await write(who, 'مرحبا، عندي مشكلة');
  emitted.length = 0;
  return { owner, rima, suad, who, id: String(who.user._id), reply: (by, text) => by.post(`/api/chat/admin/reply/${who.user._id}`, { text }) };
}

test('the first employee who replies holds it; the other gets 409 and nothing is sent', async () => {
  const { owner, rima, suad, who, id, reply } = await scene();
  assert.match(rima.html, /data-admin-id="[a-f0-9]{24}"/);
  assert.match(rima.html, /js\/support-lock\.js/);

  await reply(rima, 'أهلاً، معك ريما').expect(201);
  const refused = await reply(suad, 'أهلاً، معك سعاد').expect(409);
  assert.equal(refused.body.code, 'CHAT_LOCKED');
  assert.match(refused.body.message, /^الموظف ريما يباشر مع المستخدم/);
  assert.equal(refused.body.lock.name, 'ريما');
  // Every other way to write in it too: the account's chat and «تم الحل».
  assert.equal((await suad.post(`/admin/chat/send/user/${id}`, { text: 'من الباب التاني' })).status, 409);
  assert.equal((await suad.del(`/api/chat/admin/resolve/${id}`)).status, 409);
  await reply(rima, 'كيف بساعدك؟').expect(201);
  assert.deepEqual((await historyOf(who.token)).map((m) => m.text), ['مرحبا، عندي مشكلة', 'أهلاً، معك ريما', 'كيف بساعدك؟']);

  // Everybody sees who holds it, in the list and in the account's file.
  for (const by of [owner, rima, suad]) {
    const [conversation] = (await by.get('/api/chat/admin/conversations').expect(200)).body;
    assert.equal(conversation.lock.text, 'الموظف ريما يباشر مع المستخدم');
    assert.equal((await by.get(`/api/chat/admin/lock/${id}`).expect(200)).body.lock.name, 'ريما');
  }
  // ...and live: the lock, and each line to whoever has it open.
  assert.deepEqual(locksTold()[0], ['support', id, 'ريما']);
  const lines = emitted.filter((e) => e.event === 'support_staff_reply');
  assert.deepEqual(lines.map((e) => [e.room, e.data.userId, e.data.text]), [
    ['support', id, 'أهلاً، معك ريما'], ['support', id, 'كيف بساعدك؟'],
  ]);
});

test('two replies at the same moment: one is sent, the other refused', async () => {
  const { rima, suad, who, reply } = await scene();
  for (let round = 0; round < 4; round += 1) {
    await SupportLock.deleteMany({});
    const answers = await Promise.all([reply(rima, `ريما ${round}`), reply(suad, `سعاد ${round}`)]);
    assert.deepEqual(answers.map((r) => r.status).sort(), [201, 409], answers.map((r) => r.text).join('\n'));
  }
  assert.equal((await historyOf(who.token)).filter((m) => m.sender === 'admin').length, 4);
});

test('«سلّم المحادثة» is its holder\'s, and then any employee may answer', async () => {
  const { rima, suad, id, reply } = await scene();
  await reply(rima, 'أهلاً').expect(201);
  const notHers = await suad.post(`/api/chat/admin/lock/${id}/release`);
  assert.equal(notHers.status, 409);
  assert.match(notHers.body.message, /الموظف ريما يباشر مع المستخدم/);
  await rima.post(`/api/chat/admin/lock/${id}/release`).expect(200);
  assert.deepEqual(locksTold().at(-1), ['support', id, null]);
  await reply(suad, 'معك سعاد').expect(201);
  await reply(rima, 'رجعت').expect(409);
});

test('the owner writes without taking it; «استلمها أنت» takes it at any time', async () => {
  const { owner, rima, id, reply } = await scene();
  await reply(rima, 'أهلاً').expect(201);
  await reply(owner, 'من المدير').expect(201);
  assert.equal((await owner.get(`/api/chat/admin/lock/${id}`)).body.lock.name, 'ريما', 'writing does not take it');
  await reply(rima, 'مكمّلة').expect(201);

  assert.equal((await rima.post(`/api/chat/admin/lock/${id}/take`)).status, 403, 'an employee cannot take');
  const taken = await owner.post(`/api/chat/admin/lock/${id}/take`).expect(200);
  assert.equal(taken.body.lock.text, 'المدير يباشر مع المستخدم');
  const refused = await reply(rima, 'لسا').expect(409);
  assert.match(refused.body.message, /^المدير يباشر مع المستخدم/);
  await owner.post(`/api/chat/admin/lock/${id}/release`).expect(200);
  await reply(rima, 'رجعت').expect(201);
  // The owner opens it for everybody without taking it.
  await owner.post(`/api/chat/admin/lock/${id}/release`).expect(200);
  assert.equal(await SupportLock.countDocuments({}), 0);
});

test('an owner\'s reply to a free conversation leaves it free', async () => {
  const { owner, suad, id, reply } = await scene();
  await reply(owner, 'أهلاً').expect(201);
  assert.equal((await owner.get(`/api/chat/admin/lock/${id}`)).body.lock, null);
  await reply(suad, 'مكمّلة عنه').expect(201);
});

test('«تم الحل» frees it, and so does «تم الحل للكل»; an employee\'s leaves the others\' conversations', async () => {
  const { owner, rima, suad, who, id, reply } = await scene();
  await reply(rima, 'أهلاً').expect(201);
  await rima.del(`/api/chat/admin/resolve/${id}`).expect(200);
  assert.deepEqual(locksTold().at(-1), ['support', id, null]);
  await write(who, 'مشكلة ثانية');
  await reply(suad, 'معك سعاد').expect(201);

  const two = await customer(2);
  await write(two, 'وأنا كمان');
  const seenAt = new Date().toISOString();
  const ids = [id, String(two.user._id)];
  const done = (await rima.post('/api/chat/admin/resolve-all', { ids, seenAt }).expect(200)).body;
  assert.deepEqual([done.resolved, done.skipped, done.held], [1, 0, 1]);
  assert.match(done.message, /1 مع موظف ثاني/);
  assert.equal((await owner.get(`/api/chat/admin/lock/${id}`)).body.lock.name, 'سعاد');
  const all = (await owner.post('/api/chat/admin/resolve-all', { ids, seenAt }).expect(200)).body;
  assert.equal(all.resolved, 1);
  assert.equal(await SupportLock.countDocuments({}), 0);
});

test('an hour without an answer frees it; an answer, even late, keeps it', async () => {
  const { rima, suad, who, id, reply } = await scene();
  await reply(rima, 'أهلاً').expect(201);
  // Quiet for hours with nothing to answer: still hers.
  await SupportLock.updateOne({ _id: id }, { $set: { claimedAt: hourAgo(9e6), touchedAt: hourAgo(9e6) } });
  await reply(suad, 'معك سعاد').expect(409);

  await write(who, 'وينكم؟');
  const lock = (await suad.get(`/api/chat/admin/lock/${id}`)).body.lock;
  const minutes = (new Date(lock.freesAt) - Date.now()) / 60000;
  assert.ok(minutes > 59 && minutes <= 60, `frees in ${minutes} minutes`);
  // Her second line does not start the hour again.
  const since = (await SupportLock.findById(id).lean()).waitingSince;
  await write(who, 'ألو');
  assert.deepEqual((await SupportLock.findById(id).lean()).waitingSince, since);
  // Answered: nothing is waiting.
  await reply(rima, 'هيني').expect(201);
  assert.equal((await suad.get(`/api/chat/admin/lock/${id}`)).body.lock.freesAt, null);

  await write(who, 'طيب؟');
  await SupportLock.updateOne({ _id: id }, { $set: { waitingSince: hourAgo() } });
  assert.equal((await suad.get(`/api/chat/admin/lock/${id}`)).body.lock, null);
  await reply(suad, 'معك سعاد').expect(201);
  await reply(rima, 'متأخرة').expect(409);
});

test('a reply that could not be sent does not lock the conversation', async () => {
  const { rima, id, reply } = await scene();
  const create = ChatMessage.create;
  ChatMessage.create = async () => { throw new Error('down'); };
  try {
    assert.equal((await reply(rima, 'أهلاً')).status, 500);
  } finally {
    ChatMessage.create = create;
  }
  assert.equal((await rima.get(`/api/chat/admin/lock/${id}`)).body.lock, null);
});

test('a guest\'s conversation is held the same way', async () => {
  const { owner, rima, suad } = await scene();
  const guest = (await request(app).post('/api/chat/contact').send({ name: 'زائر', phone: '0599000111', text: 'لا أستطيع التسجيل' }).expect(201)).body;
  const key = `contact:${guest.contactId}`;
  await rima.post(`/api/chat/admin/reply/${key}`, { text: 'أهلاً' }).expect(201);
  assert.equal((await suad.post(`/api/chat/admin/reply/${key}`, { text: 'أهلين' })).status, 409);
  const listed = (await suad.get('/api/chat/admin/conversations')).body.find((c) => c.userId === key);
  assert.equal(listed.lock.name, 'ريما');
  assert.ok(emitted.some((e) => e.event === 'support_staff_reply' && e.data.userId === key && e.data.text === 'أهلاً'));
  await request(app).post(`/api/chat/contact/${guest.contactId}/messages`).set('x-contact-token', guest.accessToken).send({ text: 'شكراً' }).expect(201);
  assert.ok((await SupportLock.findById(key).lean()).waitingSince);
  assert.equal((await suad.del(`/api/chat/admin/resolve/${key}`)).status, 409);
  await owner.del(`/api/chat/admin/resolve/${key}`).expect(200);
  assert.equal(await SupportLock.countDocuments({ _id: key }), 0);
  const thread = (await ContactRequest.findById(guest.contactId).lean()).messages;
  assert.deepEqual(thread.map((m) => m.text).slice(0, 2), ['أهلاً', 'شكراً']);
});

test('a reply to a report waits for whoever answers that person; reports change state and come back', async () => {
  const { rima, suad, who, id, reply } = await scene();
  const report = await Report.create({
    reportId: 'R-1', reportType: 'user', reporterId: who.user._id, reporter: who.user.fullName,
    reportedPublicId: '770009', category: 'أخرى', content: 'تفاصيل البلاغ',
  });
  await reply(rima, 'أهلاً').expect(201);
  const refused = await suad.post(`/admin/reports/reply/${report.reportId}`, { text: 'بخصوص بلاغك' });
  assert.equal(refused.status, 409, refused.text);
  assert.match(refused.body.message, /ريما يباشر/);
  assert.equal((await Report.findOne({ reportId: 'R-1' })).replies.length, 0, 'nothing kept as sent');
  assert.equal((await rima.post(`/admin/reports/reply/${report.reportId}`, { text: 'بخصوص بلاغك' })).status, 200);

  const set = (status) => suad.put('/admin/reports/R-1/status', { status });
  assert.equal((await set('rejected').expect(200)).body.status, 'rejected');
  assert.ok((await Report.findOne({ reportId: 'R-1' })).expiresAt, 'closed: kept a year');
  await set('in-review').expect(200);
  const reopened = await Report.findOne({ reportId: 'R-1' });
  assert.deepEqual([reopened.status, reopened.expiresAt, reopened.closedAt], ['in-review', null, null]);
  assert.equal((await suad.put('/admin/reports/R-9/status', { status: 'resolved' })).status, 404);
  assert.equal((await suad.del('/admin/reports/R-9')).status, 404);
  assert.equal((await suad.del('/admin/reports/R-1')).body.success, true);
  assert.ok(id);
});

test('the app\'s history is the newest 200 lines, oldest first', async () => {
  const who = await customer(1);
  const start = Date.now() - 1000000;
  await ChatMessage.insertMany(Array.from({ length: 230 }, (_, i) => ({
    userId: who.user._id, sender: i % 2 ? 'admin' : 'user', text: `سطر ${i}`, createdAt: new Date(start + i * 1000),
  })));
  const history = await historyOf(who.token);
  assert.equal(history.length, 200);
  assert.equal(history[0].text, 'سطر 30');
  assert.equal(history.at(-1).text, 'سطر 229');
});
