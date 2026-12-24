// The hours support answers (the owner, 2026-12-24): whoever writes outside
// them gets the owner's text once in the closed period, and nothing else
// about the conversation changes. The real routes and sign-in on a real
// MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-hours';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-hours';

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
const SupportAutoReply = require('../src/models/SupportAutoReply');
const OwnerSetting = require('../src/models/OwnerSetting');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const { deleteAccount } = require('../src/services/accountDeletion');
const { DEFAULT, answerOutsideHours } = require('../src/services/supportHours');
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
  await mongoose.connect(mongoServer.getUri('swifora_support_hours'));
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
  app.use('/admin/money-settings', ...gate, require('../src/routes/adminMoneySettings'));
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
  resetOwnerSettingsCacheForTesting();
  await Promise.all([
    Admin.collection.deleteMany({}), User.collection.deleteMany({}),
    ChatMessage.collection.deleteMany({}), StaffActivity.collection.deleteMany({}),
    Counter.collection.deleteMany({}), SupportVoice.collection.deleteMany({}),
    ContactRequest.collection.deleteMany({}), SupportLock.collection.deleteMany({}),
    SupportAutoReply.collection.deleteMany({}), OwnerSetting.collection.deleteMany({}),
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
    fullName: ['', 'ريما', 'سعاد'][n], email, permissions: ['chat.send', 'chat.view', 'chat.resolve'],
  });
  assert.equal(created.body.success, true, created.text);
  const first = await browser(email, created.body.temporaryPassword);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: created.body.temporaryPassword, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

async function person(role = 'customer', n = 1, extra = {}) {
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `زبون ${n}`, email, password: await bcrypt.hash(USER_PASSWORD, 4), role, status: 'active',
    publicId: String(770000 + n), area: 'Al-Bireh', governorate: 'رام الله والبيرة',
    phoneNumbers: [{ number: `05990007${70 + n}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}), ...extra,
  });
  const login = await request(app).post('/api/auth/login').send({ email, password: USER_PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { user, token: login.body.token };
}

const historyOf = async (who) => (await request(app).get('/api/chat/history').set('Authorization', `Bearer ${who.token}`).expect(200)).body;
const write = (who, text) => request(app).post('/api/chat/send').set('Authorization', `Bearer ${who.token}`).send({ text }).expect(201);
// The message goes after the answer to the person's own.
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
/** Waits for the message that goes by itself; a slow machine is not a failure. */
async function arrives(check) {
  for (let i = 0; i < 100 && !await check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  await settle();
}
const autoOf = (rows) => rows.filter((row) => row.kind === 'auto');
const URL = '/admin/money-settings/support-hours';

/** Hours that are open now, or closed since at least an hour ago, today's clock. */
function hoursNow({ open }) {
  const minutes = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Hebron', hour: '2-digit', hourCycle: 'h23' }).format(new Date())) * 60;
  const at = (offset) => {
    const value = (minutes + offset + 2 * 24 * 60) % (24 * 60);
    return `${String(Math.floor(value / 60)).padStart(2, '0')}:00`;
  };
  const range = open ? { from: at(-120), to: at(180) } : { from: at(180), to: at(-120) };
  return Array.from({ length: 7 }, () => [range]);
}
const turnOn = async (owner, extra = {}, version = 0) => {
  const res = await owner.put(URL, { ...DEFAULT, enabled: true, hours: hoursNow({ open: false }), text: 'خارج الدوام', textEn: 'Closed now', ...extra, version });
  assert.equal(res.status, 200, res.text);
};

test('off until the owner turns it on, and quiet inside the hours', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const who = await person();
  assert.deepEqual((await owner.get(URL).expect(200)).body, { success: true, value: DEFAULT, defaultValue: DEFAULT, version: 0 });
  await write(who, 'مرحبا');
  await settle();
  assert.equal((await historyOf(who)).length, 1);

  await turnOn(owner, { hours: hoursNow({ open: true }) });
  await write(who, 'مرحبا كمان');
  await settle();
  assert.equal((await historyOf(who)).length, 2);
  assert.equal(await SupportAutoReply.countDocuments(), 0);
});

test('customers, drivers and stores: once in the closed period, however many messages at once', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  await turnOn(owner);
  for (const [i, role] of ['customer', 'provider', 'store'].entries()) {
    const who = await person(role, i + 1);
    emitted.length = 0;
    await Promise.all([1, 2, 3, 4, 5].map((k) => write(who, `رسالة ${k}`)));
    await arrives(() => ChatMessage.exists({ userId: who.user._id, kind: 'auto' }));
    await write(who, 'وبعدين؟');
    await settle();
    const rows = await historyOf(who);
    assert.equal(rows.length, 7, role);
    const [line] = autoOf(rows);
    assert.equal(line.sender, 'admin');
    assert.equal(line.text, 'خارج الدوام\n\nClosed now');
    // Live to the person's open chat, once.
    const live = emitted.filter((e) => e.event === 'support_reply');
    assert.deepEqual(live.map((e) => [e.room, e.data.kind]), [[`user:${who.user._id}`, 'auto']]);
  }

  // The next closed period: once more.
  const [first] = await SupportAutoReply.find({}).lean();
  await SupportAutoReply.updateOne({ _id: first._id }, { $set: { toldAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
  const user = await User.findById(first._id).lean();
  await Promise.all([1, 2, 3].map(() => answerOutsideHours({ io: null, user })));
  assert.equal(await ChatMessage.countDocuments({ userId: user._id, kind: 'auto' }), 2);
});

test('it is not an answer: still unread and first in the list, nobody holds it, «تم الحل للكل» as before', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rima = await staff(owner, 1);
  await turnOn(owner);
  const who = await person();
  const id = String(who.user._id);
  emitted.length = 0;
  await write(who, 'وين طلبي؟');
  await arrives(() => ChatMessage.exists({ userId: id, kind: 'auto' }));

  const [conversation] = (await rima.get('/api/chat/admin/conversations').expect(200)).body;
  assert.equal(conversation.lastMessage, 'وين طلبي؟');
  assert.equal(conversation.unread, 1);
  assert.equal(conversation.lock ?? null, null);
  assert.equal(await SupportLock.countDocuments(), 0);
  // The team hears about the person's line only, as it did.
  assert.equal(emitted.filter((e) => e.room === 'support' && e.event === 'support_message').length, 1);
  assert.equal(await StaffActivity.countDocuments({ action: /رد|الدعم/, actorName: { $ne: 'صاحب المنصة' } }), 0);
  const thread = (await rima.get(`/api/chat/admin/messages/${id}`).expect(200)).body;
  assert.deepEqual((thread.messages || thread).map((row) => row.kind || ''), ['', 'auto']);

  // Seen before the person's line: it is left open, whatever went by itself.
  const line = await ChatMessage.findOne({ userId: id, sender: { $ne: 'admin' } }).lean();
  const early = await owner.post('/api/chat/admin/resolve-all', { ids: [id], seenAt: new Date(line.createdAt.getTime() - 1000).toISOString() }).expect(200);
  assert.equal(early.body.skipped, 1, early.text);
  assert.equal(await ChatMessage.countDocuments({ userId: id, resolvedAt: { $ne: null } }), 0);

  // A person of the team answers as always, and holds it from then.
  await rima.post(`/api/chat/admin/reply/${id}`, { text: 'أهلاً' }).expect(201);
  assert.equal((await rima.get('/api/chat/admin/conversations').expect(200)).body[0].lock.name, 'ريما');
});

test('a guest without an account gets it in the conversation their app reads', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  await turnOn(owner, { textEn: '' });
  const sent = await request(app).post('/api/chat/contact').send({ name: 'زائر', email: 'guest@example.test', text: 'كيف بسجّل؟' }).expect(201);
  const { contactId, accessToken } = sent.body;
  await arrives(() => ContactRequest.exists({ _id: contactId, 'messages.kind': 'auto' }));
  const contact = await ContactRequest.findById(contactId).lean();
  assert.deepEqual(contact.messages.map((m) => [m.sender, m.kind, m.text]), [['admin', 'auto', 'خارج الدوام']]);
  assert.equal(contact.read, false);
  const [row] = (await owner.get('/api/chat/admin/conversations').expect(200)).body;
  assert.match(row.lastMessage, /كيف بسجّل؟/);
  const again = await request(app).post(`/api/chat/contact/${contactId}/messages`)
    .set('X-Contact-Token', accessToken).send({ text: 'حدا هون؟', accessToken });
  assert.equal(again.status, 201, again.text);
  await settle();
  assert.equal(autoOf((await ContactRequest.findById(contactId).lean()).messages).length, 1);
});

test('a «حساب عرض» gets nothing, and a deleted account leaves nothing', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  await turnOn(owner);
  const demo = await person('customer', 1);
  await answerOutsideHours({ io: null, user: { _id: demo.user._id, demoKitId: 'kit' } });
  assert.equal(await ChatMessage.countDocuments(), 0);
  assert.equal(await SupportAutoReply.countDocuments(), 0);

  await write(demo, 'مرحبا');
  await arrives(() => ChatMessage.exists({ kind: 'auto' }));
  assert.equal(await SupportAutoReply.countDocuments(), 1);
  await deleteAccount(await User.findById(demo.user._id), { io: null });
  assert.equal(await SupportAutoReply.countDocuments(), 0);
});

test('the owner only; a wrong value, an old page and a double press are refused', async () => {
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rima = await staff(owner, 1);
  await rima.get(URL).expect(403);
  await rima.put(URL, { ...DEFAULT, version: 0 }).expect(403);
  assert.match(owner.html, /id="page-support-hours"/);

  for (const wrong of [{ enabled: 'on' }, { hours: [] }, { text: '' }]) {
    const res = await owner.put(URL, { ...DEFAULT, ...wrong, version: 0 }).expect(400);
    assert.match(res.body.message, /[ء-ي]/);
  }
  assert.equal(await OwnerSetting.countDocuments(), 0);
  const twice = await Promise.all([1, 2].map(() => owner.put(URL, { ...DEFAULT, enabled: true, version: 0 })));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  assert.ok(await StaffActivity.exists({ action: 'تغيير دوام الدعم', success: true }));
});
