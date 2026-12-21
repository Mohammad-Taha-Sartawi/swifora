// One year, then gone: support conversations resolved in the dashboard,
// broadcasts to drivers and users, and closed reports are kept a year and
// then removed by MongoDB (an expiry index on the record's date).
// Real routes (dashboard sign-in, CSRF, permissions; the app's sign-in for
// the user side) on a real MongoDB (in-memory).
process.env.EMAIL_DOMAIN_CHECK = 'off';
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-retention';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-retention';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-retention';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const ChatMessage = require('../src/models/ChatMessage');
const ContactRequest = require('../src/models/ContactRequest');
const BroadcastMessage = require('../src/models/BroadcastMessage');
const Report = require('../src/models/Report');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { RETENTION_MS, applyRetentionPolicies } = require('../src/services/dataRetention');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const USER_PASSWORD = 'Cedar!River2026#Strong';
const DAY_MS = 24 * 60 * 60 * 1000;

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_data_retention'));
  await Promise.all([
    Admin.createIndexes(),
    User.createIndexes(),
    ChatMessage.createIndexes(),
    ContactRequest.createIndexes(),
    BroadcastMessage.createIndexes(),
    Report.createIndexes(),
    StaffActivity.createIndexes(),
  ]);

  app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/reports', ...gate, require('../src/routes/adminReports'));
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/chat', require('../src/routes/chat'));
  app.get('/admin', ...gate, (req, res) => {
    res.render('index', {
      page: 'dashboard',
      adminTimeFormat: '12h',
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
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    Admin.collection.deleteMany({}),
    User.collection.deleteMany({}),
    ChatMessage.collection.deleteMany({}),
    ContactRequest.collection.deleteMany({}),
    BroadcastMessage.collection.deleteMany({}),
    Report.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
  ]);
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function owner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  await ensureAdminOwner({ env: {} });
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const signedIn = await agent.post('/admin/login').type('form')
    .send({ identifier: OWNER_EMAIL, password: OWNER_PASSWORD, _csrf: csrf });
  assert.equal(signedIn.status, 302, signedIn.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    html: page.text,
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
    del: (url) => call('delete', url),
  };
}

let seq = 0;
async function appUser(role = 'customer') {
  seq += 1;
  const email = `${role}${seq}@example.test`;
  const user = await User.create({
    fullName: `${role} ${seq}`,
    email,
    password: await bcrypt.hash(USER_PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(300000 + seq),
    phoneNumbers: [{ number: `059300${String(seq).padStart(4, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
  });
  const login = await request(app).post('/api/auth/login').send({ email, password: USER_PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { user, auth: { Authorization: `Bearer ${login.body.token}` } };
}

/** About a year from now (the request takes a moment). */
function assertAboutAYearFrom(date, from = Date.now()) {
  const delta = new Date(date).getTime() - from;
  assert.ok(Math.abs(delta - RETENTION_MS) < 60 * 1000, `expires ${new Date(date).toISOString()}`);
}

async function expiryIndex(Model, field) {
  const indexes = await Model.collection.indexes();
  return indexes.find((index) => Object.keys(index.key).join() === field && index.expireAfterSeconds === 0);
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('every kept collection has an expiry index on its date', async () => {
  assert.ok(await expiryIndex(ChatMessage, 'expiresAt'), 'chatmessages');
  assert.ok(await expiryIndex(ContactRequest, 'expiresAt'), 'contactrequests');
  assert.ok(await expiryIndex(BroadcastMessage, 'expireAt'), 'broadcastmessages');
  assert.ok(await expiryIndex(Report, 'expiresAt'), 'reports');

  // A broadcast sent now is kept a year.
  const sent = await BroadcastMessage.create({ target: 'drivers', title: 'تنبيه', body: 'نص', recipientCount: 1 });
  assertAboutAYearFrom(sent.expireAt, sent.sentAt.getTime());
});

const END = 'تم إنهاء المحادثة من فريق الدعم. إذا احتجت أي مساعدة أخرى، أرسل لنا رسالة جديدة.';

test('"حل المشكلة" moves a user conversation to the archive for a year instead of deleting it', async () => {
  const dashboard = await owner();
  const customer = await appUser('customer');

  const sent = await request(app).post('/api/chat/send').set(customer.auth).send({ text: 'الطلب تأخر' });
  assert.ok([200, 201].includes(sent.status), sent.text);
  const userId = customer.user._id.toString();
  const reply = await dashboard.post(`/api/chat/admin/reply/${userId}`, { text: 'نتابع الأمر' });
  assert.ok([200, 201].includes(reply.status), reply.text);

  const resolvedAt = Date.now();
  const resolved = await dashboard.del(`/api/chat/admin/resolve/${userId}`);
  assert.equal(resolved.status, 200, resolved.text);
  assert.match(resolved.body.message, /الأرشيف لمدة سنة/);

  // Nothing deleted: both messages kept, plus «تم إنهاء المحادثة»
  // (the owner, 2026-12-21), a year to go.
  const kept = await ChatMessage.find({ userId }).lean();
  assert.equal(kept.length, 3);
  for (const message of kept) {
    assert.ok(message.resolvedAt);
    assertAboutAYearFrom(message.expiresAt, resolvedAt);
  }

  // Gone from the open list and the open conversation at once.
  const open = await dashboard.get('/api/chat/admin/conversations');
  assert.equal(open.status, 200);
  assert.ok(!open.body.some((c) => String(c.userId) === userId));
  // Opened again, the dashboard still shows the whole conversation
  // (the owner, 2026-12-21), every line marked solved.
  const again = (await dashboard.get(`/api/chat/admin/messages/${userId}`)).body;
  assert.deepEqual(again.map((m) => m.text), ['الطلب تأخر', 'نتابع الأمر', END]);
  assert.ok(again.every((m) => m.resolvedAt));
  // The user's app keeps it for 24 hours (the owner, 2026-12-17), then not.
  assert.deepEqual((await request(app).get('/api/chat/history').set(customer.auth)).body.map((m) => m.text), ['الطلب تأخر', 'نتابع الأمر', END]);
  // A day after it was solved and seen (an unseen answer stays, the owner,
  // 2026-12-21).
  const dayAndHour = new Date(Date.now() - 25 * 60 * 60 * 1000);
  await ChatMessage.updateMany({ userId }, { $set: { resolvedAt: dayAndHour, read: true, readAt: dayAndHour } });
  assert.deepEqual((await request(app).get('/api/chat/history').set(customer.auth)).body, []);

  // In the archive, read only.
  const archive = await dashboard.get('/api/chat/admin/archive');
  assert.equal(archive.status, 200, archive.text);
  assert.equal(archive.body.length, 1);
  const [item] = archive.body;
  assert.equal(item.userName, customer.user.fullName);
  assert.equal(item.userRole, 'customer');
  assert.equal(item.messageCount, 3);
  assertAboutAYearFrom(item.expiresAt, resolvedAt);
  const opened = await dashboard.get(`/api/chat/admin/archive/${encodeURIComponent(item.key)}`);
  assert.equal(opened.status, 200, opened.text);
  assert.deepEqual(opened.body.map((m) => m.text), ['الطلب تأخر', 'نتابع الأمر', END]);

  // A new message starts a new open conversation; the archived one stays.
  await request(app).post('/api/chat/send').set(customer.auth).send({ text: 'مشكلة جديدة' }).expect((res) => {
    assert.ok([200, 201].includes(res.status), res.text);
  });
  assert.deepEqual((await request(app).get('/api/chat/history').set(customer.auth)).body.map((m) => m.text), ['مشكلة جديدة']);
  assert.equal((await dashboard.get('/api/chat/admin/archive')).body.length, 1);
  // The dashboard opens it whole (the owner, 2026-12-21): the solved part
  // first, then the new line, the only one still open.
  const whole = (await dashboard.get(`/api/chat/admin/messages/${userId}`)).body;
  assert.deepEqual(whole.map((m) => m.text), ['الطلب تأخر', 'نتابع الأمر', END, 'مشكلة جديدة']);
  assert.deepEqual(whole.map((m) => Boolean(m.resolvedAt)), [true, true, true, false]);

  // Bad and unknown keys.
  assert.equal((await dashboard.get('/api/chat/admin/archive/not-a-key')).status, 400);
  assert.equal((await dashboard.get(`/api/chat/admin/archive/${userId}%3A123`)).status, 404);
});

test('a resolved guest conversation is archived for a year; the guest writing again cancels that', async () => {
  const dashboard = await owner();
  const created = await request(app).post('/api/chat/contact').send({ name: 'زائر', email: 'guest@example.test', text: 'لا أستطيع التسجيل' });
  assert.equal(created.status, 201, created.text);
  const key = `contact:${created.body.contactId}`;

  const resolvedAt = Date.now();
  const resolved = await dashboard.del(`/api/chat/admin/resolve/${encodeURIComponent(key)}`);
  assert.equal(resolved.status, 200, resolved.text);
  let contact = await ContactRequest.findById(created.body.contactId).lean();
  assert.equal(contact.resolved, true);
  assertAboutAYearFrom(contact.expiresAt, resolvedAt);

  const archive = await dashboard.get('/api/chat/admin/archive');
  assert.deepEqual(archive.body.map((item) => item.key), [key]);
  assert.equal(archive.body[0].userRole, 'guest');
  const opened = await dashboard.get(`/api/chat/admin/archive/${encodeURIComponent(key)}`);
  assert.equal(opened.status, 200, opened.text);
  // The guest's line, then «تم إنهاء المحادثة» (the owner, 2026-12-21).
  assert.deepEqual(opened.body.map((m) => m.kind || m.sender), ['user', 'end']);
  assert.equal(opened.body[1].text, END);

  const again = await request(app)
    .post(`/api/chat/contact/${created.body.contactId}/messages`)
    .set('x-contact-token', created.body.accessToken)
    .send({ text: 'ما زالت المشكلة' });
  assert.equal(again.status, 201, again.text);
  contact = await ContactRequest.findById(created.body.contactId).lean();
  assert.equal(contact.resolved, false);
  assert.equal(contact.expiresAt, null);
  assert.deepEqual((await dashboard.get('/api/chat/admin/archive')).body, []);
});

test('a report closed as resolved or rejected is kept a year from closing; reopening keeps it', async () => {
  const dashboard = await owner();
  const reporter = await appUser('customer');
  await Report.create({
    reportId: 'R-1001',
    reportType: 'driver',
    reporterId: reporter.user._id,
    reporter: reporter.user.fullName,
    reportedPublicId: '81001',
    category: 'تأخير',
    content: 'تأخر السائق',
  });
  const setStatus = async (status) => {
    const res = await dashboard.put('/admin/reports/R-1001/status', { status });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.success, true, res.text);
    return Report.findOne({ reportId: 'R-1001' }).lean();
  };

  let report = await setStatus('in-progress');
  assert.equal(report.expiresAt, null);

  const closedAt = Date.now();
  report = await setStatus('resolved');
  assertAboutAYearFrom(report.expiresAt, closedAt);
  const firstExpiry = report.expiresAt.getTime();

  // Resolved → rejected: still closed, the year still runs from the first close.
  report = await setStatus('rejected');
  assert.equal(report.expiresAt.getTime(), firstExpiry);

  report = await setStatus('in-review');
  assert.equal(report.closedAt, null);
  assert.equal(report.expiresAt, null);
});

test('records from before the one-year rule are brought to it', async () => {
  const now = Date.now();
  const sentAt = new Date(now - 10 * DAY_MS);
  await BroadcastMessage.collection.insertOne({
    target: 'users', title: 'قديم', body: 'نص', recipientCount: 3, sentAt, expireAt: new Date(sentAt.getTime() + 30 * DAY_MS),
  });
  const contactResolvedAt = new Date(now - 20 * DAY_MS);
  await ContactRequest.collection.insertOne({
    name: 'زائر', email: 'old@example.test', text: 'قديم', resolved: true, resolvedAt: contactResolvedAt, messages: [], createdAt: contactResolvedAt,
  });
  await ContactRequest.collection.insertOne({
    name: 'زائر مفتوح', email: 'open@example.test', text: 'مفتوح', resolved: false, messages: [], createdAt: new Date(now),
  });
  const reportUpdatedAt = new Date(now - 5 * DAY_MS);
  const base = { reportType: 'user', reporter: 'x', reportedPublicId: '1', category: 'c', content: 'c', replies: [], createdAt: reportUpdatedAt, updatedAt: reportUpdatedAt };
  await Report.collection.insertMany([
    { ...base, reportId: 'OLD-1', status: 'resolved' },
    { ...base, reportId: 'OLD-2', status: 'in-review' },
  ]);

  const counts = await applyRetentionPolicies();
  assert.deepEqual(counts, { broadcasts: 1, contacts: 1, reports: 1 });

  const broadcast = await BroadcastMessage.findOne({ title: 'قديم' }).lean();
  assert.equal(broadcast.expireAt.getTime(), sentAt.getTime() + RETENTION_MS);
  const oldContact = await ContactRequest.findOne({ email: 'old@example.test' }).lean();
  assert.equal(oldContact.expiresAt.getTime(), contactResolvedAt.getTime() + RETENTION_MS);
  const openContact = await ContactRequest.findOne({ email: 'open@example.test' }).lean();
  assert.ok(!openContact.expiresAt);
  const closed = await Report.findOne({ reportId: 'OLD-1' }).lean();
  assert.equal(closed.expiresAt.getTime(), reportUpdatedAt.getTime() + RETENTION_MS);
  const open = await Report.findOne({ reportId: 'OLD-2' }).lean();
  assert.ok(!open.expiresAt);

  // Running it again changes nothing.
  assert.deepEqual(await applyRetentionPolicies(), { broadcasts: 0, contacts: 0, reports: 0 });
});
