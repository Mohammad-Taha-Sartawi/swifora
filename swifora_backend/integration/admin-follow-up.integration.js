// The dashboard's "تحتاج متابعة" page (GET /admin/api/attention): what
// waits for an admin's action, grouped by kind and counted as the home page
// cards and sidebar badges count it, each kind only for an account allowed
// to see it. A real sign-in (session cookie, CSRF token, the permission
// check) against the real routes, on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-follow-up';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-follow-up';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const PendingProvider = require('../src/models/PendingProvider');
const PendingStore = require('../src/models/PendingStore');
const ChatMessage = require('../src/models/ChatMessage');
const ContactRequest = require('../src/models/ContactRequest');
const Report = require('../src/models/Report');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const Feedback = require('../src/models/Feedback');
const StaffActivity = require('../src/models/StaffActivity');
const Order = require('../src/models/Order');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const ALL_KINDS = ['registrations', 'support', 'driver-reports', 'user-reports', 'deletion-requests', 'staff-activity', 'staff-requests', 'feedback', 'overdue-orders', 'store-requests', 'store-changes', 'driver-changes', 'driver-licences', 'driver-paper-reviews', 'store-reports', 'insurance-cases', 'broadcasts-missed'];

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_follow_up'));
  await Promise.all([
    Admin.createIndexes(), User.createIndexes(), PendingProvider.createIndexes(), Report.createIndexes(),
    AccountDeletionRequest.createIndexes(), StaffActivity.createIndexes(),
  ]);

  // The dashboard as src/index.js mounts it.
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
  app.use('/admin/drivers', ...gate, require('../src/routes/adminDrivers'));
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/orders', ...gate, require('../src/routes/adminOrders'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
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
    Admin.collection.deleteMany({}), User.collection.deleteMany({}), PendingProvider.collection.deleteMany({}),
    ChatMessage.collection.deleteMany({}), ContactRequest.collection.deleteMany({}), Report.collection.deleteMany({}),
    AccountDeletionRequest.collection.deleteMany({}), Feedback.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}), Order.collection.deleteMany({}), PendingStore.collection.deleteMany({}),
  ]);
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
}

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
  return {
    html: page.text,
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url, body),
  };
}

let staffCount = 0;
async function staffWith(owner, permissions) {
  staffCount += 1;
  const email = `staff${staffCount}@example.test`;
  const created = await owner.post('/admin/staff', { fullName: `موظف ${staffCount}`, email, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000);

/** Something waiting in every section, and things that no longer wait. */
async function seedWaitingItems() {
  const [customer, driver] = await User.insertMany([
    { fullName: 'زبون المتابعة', email: 'c@example.test', password: 'x', role: 'customer', status: 'active', publicId: '61001' },
    { fullName: 'سائق المتابعة', email: 'd@example.test', password: 'x', role: 'provider', status: 'active', publicId: '62001' },
  ]);

  await PendingProvider.insertMany([
    { fullName: 'سائق جديد 1', email: 'p1@example.test', phone: '0599000001', password: 'x', area: 'البيرة', createdAt: minutesAgo(30) },
    { fullName: 'سائق جديد 2', email: 'p2@example.test', phone: '0599000002', password: 'x', createdAt: minutesAgo(5) },
  ]);

  await ChatMessage.insertMany([
    { userId: customer._id, sender: 'user', text: 'مرحبا', read: false, createdAt: minutesAgo(9) },
    { userId: customer._id, sender: 'user', text: 'هل من رد؟', read: false, createdAt: minutesAgo(8) },
    { userId: customer._id, sender: 'admin', text: 'أهلاً', read: false, createdAt: minutesAgo(7) },
    { userId: driver._id, sender: 'user', text: 'قرأها المدير', read: true, createdAt: minutesAgo(6) },
    // Resolved conversations are in the archive, not waiting.
    { userId: driver._id, sender: 'user', text: 'محلولة', read: false, resolvedAt: minutesAgo(1), createdAt: minutesAgo(4) },
  ]);
  await ContactRequest.insertMany([
    { name: 'زائر جديد', text: 'سؤال من زائر', read: false, createdAt: minutesAgo(3), lastMessageAt: minutesAgo(3) },
    { name: 'زائر مقروء', text: 'قديم', read: true },
    { name: 'زائر محلول', text: 'انتهى', read: false, resolved: true },
  ]);

  const report = (n, reportType, status) => ({
    reportId: `R-${n}`, reportType, reporter: 'مبلّغ', reportedPublicId: reportType === 'driver' ? '62001' : '61001',
    category: 'سلوك', content: `بلاغ رقم ${n}`, status,
  });
  await Report.insertMany([
    report(1, 'driver', 'in-review'), report(2, 'driver', 'in-progress'), report(3, 'driver', 'resolved'),
    report(4, 'user', 'in-review'), report(5, 'user', 'rejected'),
    report(6, 'store', 'in-review'), report(7, 'store', 'resolved'),
  ]);

  await PendingStore.collection.insertOne({
    ownerName: 'صاحب متجر جديد', email: 's1@example.test', password: 'x', storeName: 'مخبز الحارة',
    sectionId: new mongoose.Types.ObjectId(), phone: '0599000009', governorate: 'رام الله والبيرة', area: 'البيرة',
    location: { lat: 31.9, lng: 35.2 }, createdAt: minutesAgo(3),
  });

  await AccountDeletionRequest.insertMany([
    { userId: customer._id, role: 'customer', fullName: customer.fullName, publicId: '61001', status: 'pending' },
    { userId: driver._id, role: 'provider', fullName: driver.fullName, publicId: '62001', status: 'cancelled' },
  ]);

  await Feedback.insertMany([
    { userId: customer._id, role: 'customer', fullName: customer.fullName, category: 'suggestion', message: 'فكرة جديدة', status: 'new' },
    { userId: driver._id, role: 'provider', fullName: driver.fullName, category: 'improvement', message: 'تحسين', status: 'new' },
    { userId: driver._id, role: 'provider', fullName: driver.fullName, category: 'feedback', message: 'قديمة', status: 'read' },
  ]);

  await StaffActivity.insertMany([
    { actorName: 'موظف سابق', actorIsOwner: false, action: 'تجميد أو تفعيل سائق', at: minutesAgo(2) },
    { actorName: 'صاحب المنصة', actorIsOwner: true, action: 'فتح لوحة التحكم', at: minutesAgo(2) },
  ]);
  return { customer, driver };
}

const groupsOf = (body) => Object.fromEntries(body.groups.map((group) => [group.key, group]));

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('the owner sees every kind, counted as the home page cards count it', async () => {
  await seedOwner();
  const { customer } = await seedWaitingItems();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  const res = await owner.get('/admin/api/attention').expect(200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(res.body.groups.map((group) => group.key), ALL_KINDS, 'in the home page order');
  const groups = groupsOf(res.body);
  assert.equal(groups.registrations.count, 2);
  assert.equal(groups.support.count, 3, 'two unread messages and one unread guest request');
  assert.equal(groups['driver-reports'].count, 2);
  assert.equal(groups['user-reports'].count, 1);
  assert.equal(groups['deletion-requests'].count, 1);
  assert.equal(groups['staff-activity'].count, 1, 'the staff, not the owner');
  assert.equal(groups.feedback.count, 2);
  assert.equal(groups['store-requests'].count, 1);
  assert.equal(groups['store-reports'].count, 1);
  assert.equal(res.body.total, 14);
  // A store's join request and the report about a store, with what opens them.
  assert.equal(groups['store-requests'].items[0].title, 'مخبز الحارة');
  assert.match(groups['store-requests'].items[0].detail, /صاحب متجر جديد/);
  assert.deepEqual(groups['store-reports'].items.map((item) => item.id), ['R-6']);

  // The same numbers as the badges' own sources.
  const stats = (await owner.get('/admin/api/stats').expect(200)).body;
  assert.equal(groups['driver-reports'].count, stats.driverReportsPending);
  assert.equal(groups['user-reports'].count, stats.userReportsPending);
  assert.equal(groups['store-reports'].count, stats.storeReportsPending);
  assert.equal(groups['deletion-requests'].count, stats.deletionRequestsPending);
  assert.equal(groups.feedback.count, stats.feedbackNew);
  const pending = (await owner.get('/admin/drivers/pending').expect(200)).body;
  assert.equal(groups.registrations.count, pending.length);
  const unseen = (await owner.get('/admin/staff/activity/unseen').expect(200)).body;
  assert.equal(groups['staff-activity'].count, unseen.count);

  // The newest items, with what the page needs to open them.
  assert.deepEqual(groups.registrations.items.map((item) => item.title), ['سائق جديد 2', 'سائق جديد 1']);
  const [guest, conversation] = groups.support.items;
  assert.equal(guest.id.startsWith('contact:'), true);
  assert.equal(guest.title, 'زائر جديد');
  assert.equal(conversation.id, String(customer._id));
  assert.equal(conversation.publicId, '61001');
  assert.equal(conversation.role, 'customer');
  assert.match(conversation.detail, /2 رسالة غير مقروءة/);
  assert.deepEqual(groups['driver-reports'].items.map((item) => item.id).sort(), ['R-1', 'R-2']);
  assert.equal(groups['deletion-requests'].items[0].title, customer.fullName);
  assert.equal(groups.feedback.items.length, 2);

  // After the owner reviews the activity log, it no longer waits.
  await owner.post('/admin/staff/activity/seen').expect(200);
  const later = groupsOf((await owner.get('/admin/api/attention').expect(200)).body);
  assert.equal(later['staff-activity'].count, 0);
});

test('a staff account gets only the kinds it may see; nothing else is counted', async () => {
  await seedOwner();
  await seedWaitingItems();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  const reports = await staffWith(owner, ['reports.view']);
  const body = (await reports.get('/admin/api/attention').expect(200)).body;
  assert.deepEqual(body.groups.map((group) => group.key), ['driver-reports', 'user-reports', 'store-reports']);
  assert.equal(body.total, 4);
  const text = JSON.stringify(body);
  for (const hidden of ['سائق جديد', 'زائر جديد', 'فكرة جديدة', 'موظف سابق', 'registrations', 'support', 'feedback', 'staff-activity', 'deletion-requests']) {
    assert.equal(text.includes(hidden), false, hidden);
  }

  const inbox = await staffWith(owner, ['chat.view', 'feedback.view', 'deletionRequests.view', 'registrations.view']);
  const inboxBody = (await inbox.get('/admin/api/attention').expect(200)).body;
  assert.deepEqual(inboxBody.groups.map((group) => group.key), ['registrations', 'support', 'deletion-requests', 'feedback']);
  assert.equal(inboxBody.total, 2 + 3 + 1 + 2);

  // No section with waiting items: an empty page, no counts at all.
  const customers = await staffWith(owner, ['users.view']);
  assert.deepEqual((await customers.get('/admin/api/attention').expect(200)).body, { groups: [], total: 0 });
  // Drivers' new names and licences (2026-12-24).
  const drivers = await staffWith(owner, ['drivers.view']);
  const theirs = (await drivers.get('/admin/api/attention').expect(200)).body;
  assert.deepEqual(theirs.groups.map((group) => group.key), ['driver-changes', 'driver-licences']);
});

test('the list is on the home page; signed out, nothing is told', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  assert.match(owner.html, /<div id="page-home" class="page-section active-page">[\s\S]*?<h2 id="homeWaitingTitle">بتستناك هلأ /);
  // The old home cards are gone: the list is the one place.
  assert.doesNotMatch(owner.html, /attention-card|dashAttentionTitle/);

  const res = await request(app).get('/admin/api/attention').set('Accept', 'application/json');
  assert.ok([401, 302, 403].includes(res.status), String(res.status));
  assert.equal(JSON.stringify(res.body || {}).includes('groups'), false);
});

// Review finding 12 (2026-12-04): nothing ends an order a driver took and
// never finished, and nothing told the team. "طلبات طوّلت": accepted 6 hours
// ago and not started, or on the way for 3 hours.
test('orders a driver took long ago wait under "طلبات طوّلت", as the orders badge counts them', async () => {
  await seedOwner();
  const [customer, driver] = await User.insertMany([
    { fullName: 'زبون الطلبات', email: 'oc@example.test', password: 'x', role: 'customer', status: 'active', publicId: '61101' },
    { fullName: 'سائق الطلبات', email: 'od@example.test', password: 'x', role: 'provider', status: 'active', publicId: '62101' },
  ]);
  const hoursAgo = (hours) => minutesAgo(hours * 60);
  const order = (description, fields) => ({
    customerId: customer._id, providerId: driver._id, type: 'product', description, phone: '0599000011', ...fields,
  });
  const [acceptedLong, acceptedRecent, onTheWayLong, startedRecently, onTheWayNoStart, done, open] = await Order.insertMany([
    order('مقبول منذ 7 ساعات', { status: 'accepted', acceptedAt: hoursAgo(7) }),
    order('مقبول منذ 5 ساعات', { status: 'accepted', acceptedAt: hoursAgo(5) }),
    order('بالطريق منذ 4 ساعات', { status: 'fulfilling', acceptedAt: hoursAgo(5), fulfillingAt: hoursAgo(4) }),
    order('بدأ منذ ساعتين', { status: 'fulfilling', acceptedAt: hoursAgo(8), fulfillingAt: hoursAgo(2) }),
    order('بالطريق بلا وقت بدء', { status: 'fulfilling', acceptedAt: hoursAgo(4) }),
    order('مكتمل', { status: 'completed', acceptedAt: hoursAgo(10), completedAt: hoursAgo(9) }),
    order('مفتوح', { status: 'pending', providerId: null, createdAt: hoursAgo(10) }),
  ]);
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);

  const groups = groupsOf((await owner.get('/admin/api/attention').expect(200)).body);
  const overdue = groups['overdue-orders'];
  assert.equal(overdue.count, 3);
  // The longest-waiting first, with what the team needs to call.
  assert.deepEqual(overdue.items.map((item) => item.id), [acceptedLong, onTheWayLong, onTheWayNoStart].map((o) => String(o._id)));
  assert.equal(overdue.items[0].title, `طلب ${String(acceptedLong._id).slice(-8)} — انقبل ولسا ما بلّش: مقبول منذ 7 ساعات`);
  assert.match(overdue.items[1].title, /قيد التوصيل: بالطريق منذ 4 ساعات$/);
  assert.equal(overdue.items[0].detail, 'السائق: سائق الطلبات (ID 62101) · الزبون: زبون الطلبات (ID 61101)');
  assert.equal(new Date(overdue.items[1].at).getTime(), onTheWayLong.fulfillingAt.getTime(), 'on the way since its start');

  const stats = (await owner.get('/admin/api/stats').expect(200)).body;
  assert.equal(stats.overdueOrders, 3, 'the orders badge counts the same');

  const listed = (await owner.get('/admin/orders?status=overdue').expect(200)).body;
  assert.deepEqual(listed.orders.map((o) => String(o._id)).sort(),
    [acceptedLong, onTheWayLong, onTheWayNoStart].map((o) => String(o._id)).sort());
  for (const notOverdue of [acceptedRecent, startedRecently, done, open]) {
    assert.equal(listed.orders.some((o) => String(o._id) === String(notOverdue._id)), false, notOverdue.description);
  }

  // Only for an account that may see the orders.
  const reports = await staffWith(owner, ['reports.view']);
  assert.equal(groupsOf((await reports.get('/admin/api/attention').expect(200)).body)['overdue-orders'], undefined);
  assert.equal((await reports.get('/admin/api/stats').expect(200)).body.overdueOrders, undefined);
  const orders = await staffWith(owner, ['orders.view']);
  assert.equal(groupsOf((await orders.get('/admin/api/attention').expect(200)).body)['overdue-orders'].count, 3);

  // Their count on the orders tab, and the orders filter.
  assert.match(owner.html, /class="subject-tab" data-page="orders"[^\n]*id="overdueOrdersBadge"/);
  assert.match(owner.html, /<option value="overdue">طوّلت \(تحتاج متابعة\)<\/option>/);
});

// Only to show (the owner, 2026-12-18): the accounts on each kind of phone.
test('the figures count the accounts on Android, iPhone and the web link, each once, without deleted ones', async () => {
  const PushToken = require('../src/models/PushToken');
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const [a, b, c, gone] = await User.insertMany([
    { fullName: 'أندرويد بجوالين', email: 'pa@example.test', password: 'x', role: 'customer', status: 'active', publicId: '63001' },
    { fullName: 'آيفون', email: 'pb@example.test', password: 'x', role: 'provider', status: 'active', publicId: '63002' },
    { fullName: 'الاثنين', email: 'pc@example.test', password: 'x', role: 'customer', status: 'active', publicId: '63003' },
    { fullName: 'محذوف', email: 'pd@example.test', password: 'x', role: 'customer', status: 'active', publicId: '63004', deleted: true },
  ]);
  await PushToken.insertMany([
    { userId: a._id, token: 't1', platform: 'android' },
    { userId: a._id, token: 't2', platform: 'android' },
    { userId: b._id, token: 't3', platform: 'ios' },
    { userId: c._id, token: 't4', platform: 'ios' },
    { userId: c._id, token: 't5', platform: 'android' },
    { userId: gone._id, token: 't6', platform: 'ios' },
    { userId: new mongoose.Types.ObjectId(), token: 't7', platform: 'android' },
    { userId: b._id, token: 't8', platform: 'web' },
  ]);
  // An account known only from the phone id its requests carry.
  const d = await User.create({ fullName: 'بلا إشعارات', email: 'pe@example.test', password: 'x', role: 'customer', status: 'active', publicId: '63005' });
  const now = new Date();
  await require('../src/models/Device').create({
    hash: 'h1', kind: 'install', platform: 'ios', firstSeenAt: now, lastSeenAt: now,
    users: [{ userId: d._id, role: 'customer', firstSeenAt: now, lastSeenAt: now }, { userId: b._id, role: 'provider', firstSeenAt: now, lastSeenAt: now }],
  });
  const stats = (await owner.get('/admin/api/stats?fresh=1').expect(200)).body;
  // The web link too (2026-12-18): b also signed in there.
  assert.deepEqual(stats.phoneUsers, { android: 2, ios: 3, web: 1 });
});
