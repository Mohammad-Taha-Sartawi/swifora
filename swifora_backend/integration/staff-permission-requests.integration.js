// Any permission a staff member does not have can be asked of the owner
// (owner, 2026-12-14): a refused change is sent as a request and runs, as
// asked, once the owner approves it; a page the staff member cannot see can
// be opened for a day once the owner approves. Through a real sign-in,
// against the real routes, on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-permission-requests';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-permission-requests';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Order = require('../src/models/Order');
const StaffActivity = require('../src/models/StaffActivity');
const StaffRequest = require('../src/models/StaffRequest');
const StaffRequestFile = require('../src/models/StaffRequestFile');
const Ad = require('../src/models/Ad');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const alerts = require('../src/services/adminAlerts');
const { removeAdImageFiles } = require('../src/services/adImageStorage');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');
const { forgetViewGrants, VIEW_PERMISSIONS } = require('../src/services/permissionRequests');
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';

let mongoServer;
let app;
// What the server told the dashboards live: [room, event, data].
const emitted = [];

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_permission_requests'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes(), StaffRequest.createIndexes()]);

  // The dashboard as src/index.js mounts it.
  app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  const room = (name) => ({
    emit: (event, data) => emitted.push([name, event, data]),
    to: () => room(name),
    in: () => ({ disconnectSockets() {} }),
  });
  app.set('io', { to: room, in: () => ({ disconnectSockets() {} }), emit() {} });
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/drivers', ...gate, require('../src/routes/adminDrivers'));
  app.use('/admin/orders', ...gate, require('../src/routes/adminOrders'));
  app.use('/admin/ads', ...gate, require('../src/routes/adminAds'));
  app.use('/admin/staff-requests', ...gate, require('../src/routes/adminStaffRequests'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.get('/admin', ...gate, (req, res) => {
    res.render('index', {
      page: 'dashboard',
      adminTimeFormat: '12h',
      adminAccount: {
        fullName: req.adminUser.fullName,
        isOwner: req.adminUser.isOwner === true,
        permissions: req.adminUser.permissions,
        viewPermissions: VIEW_PERMISSIONS,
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
  forgetViewGrants();
  forgetRecentForTesting();
  await Promise.all([
    Admin.collection.deleteMany({}), User.collection.deleteMany({}), Order.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}), StaffRequest.collection.deleteMany({}),
    StaffRequestFile.collection.deleteMany({}),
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
  const call = (method, url, body, headers = {}) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    html: page.text,
    page: () => agent.get('/admin'),
    agent,
    token,
    get: (url) => call('get', url),
    post: (url, body = {}, headers) => call('post', url, body, headers),
    put: (url, body = {}, headers) => call('put', url, body, headers),
    delete: (url, headers) => call('delete', url, undefined, headers),
  };
}

// The dashboard sends the refused request again, to the owner.
const askOwner = (reason = '') => ({ 'x-owner-request': '1', 'x-owner-request-reason': encodeURIComponent(reason) });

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

let drivers = 0;
async function driver() {
  drivers += 1;
  return User.create({
    fullName: `سائق ${drivers}`, email: `d${drivers}@example.test`, password: 'x',
    role: 'provider', status: 'active', publicId: String(78000 + drivers),
    area: 'Al-Bireh', governorate: 'رام الله والبيرة', serviceTypes: ['product'],
    phoneNumbers: [{ number: `05990001${10 + drivers}`, primary: true }],
  });
}

async function logged(filter) {
  for (let i = 0; i < 400; i += 1) {
    const entry = await StaffActivity.findOne(filter).sort({ at: -1 }).lean();
    if (entry) return entry;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return null;
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('a refused change goes to the owner, and runs as asked once the owner approves', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);
  const target = await driver();

  // Refused, and the answer says it may be asked for.
  const refused = await staff.put(`/admin/drivers/${target._id}/status`, { status: 'blocked', reason: 'شكاوى متكررة' }).expect(403);
  assert.equal(refused.body.code, 'ADMIN_PERMISSION_DENIED');
  assert.equal(refused.body.requestable, true);
  assert.equal(refused.body.change, true);
  assert.equal(refused.body.permission, 'drivers.status');
  assert.equal(refused.body.permissionLabel, 'تجميد وتفعيل السائقين');
  assert.equal(refused.body.action, 'تجميد أو تفعيل سائق');
  assert.equal(await StaffRequest.countDocuments(), 0);

  // Sent again to the owner, with a reason.
  const sent = await staff.put(`/admin/drivers/${target._id}/status`, { status: 'blocked', reason: 'شكاوى متكررة' }, askOwner('اشتكى منه ثلاثة زبائن اليوم')).expect(202);
  assert.equal(sent.body.code, 'OWNER_REQUEST_SENT');
  assert.equal(sent.body.existing, false);
  assert.match(sent.body.request.summary, /^تجميد أو تفعيل سائق: سائق: سائق \d+ \(78\d+\)/);
  assert.ok(emitted.some(([room, event]) => room === 'owners' && event === 'staff_requests'));
  // Nothing changed yet.
  assert.equal((await User.findById(target._id).lean()).status, 'active');
  // The same again is the same request.
  const again = await staff.put(`/admin/drivers/${target._id}/status`, { status: 'blocked', reason: 'شكاوى متكررة' }, askOwner()).expect(202);
  assert.equal(again.body.existing, true);
  assert.equal(await StaffRequest.countDocuments(), 1);
  const kept = await StaffRequest.findOne().lean();
  assert.equal(kept.kind, 'action');
  assert.equal(kept.permission, 'drivers.status');
  assert.equal(kept.call.method, 'PUT');
  assert.equal(kept.call.path, `/admin/drivers/${target._id}/status`);
  assert.deepEqual(JSON.parse(kept.call.body), { status: 'blocked', reason: 'شكاوى متكررة' });
  assert.equal(kept.reason, 'اشتكى منه ثلاثة زبائن اليوم');

  // The request is in the log, in words.
  const asked = await logged({ action: 'تجميد أو تفعيل سائق', denied: true, message: /^طلب من المدير:/ });
  assert.ok(asked, 'the request is logged');
  assert.equal(asked.actorName, 'موظف 1');

  // The owner sees who, what and why.
  const list = await owner.get('/admin/staff-requests?status=pending').expect(200);
  const [shown] = list.body.requests;
  assert.equal(shown.kind, 'action');
  assert.equal(shown.kindLabel, 'إجراء ليس من صلاحياته');
  assert.equal(shown.permissionLabel, 'تجميد وتفعيل السائقين');
  assert.equal(shown.admin.name, 'موظف 1');
  assert.equal(shown.details.action, 'تجميد أو تفعيل سائق');
  assert.ok(shown.details.fields.some((field) => field.value === 'شكاوى متكررة'));
  // The staff member cannot approve it.
  await staff.post(`/admin/staff-requests/${shown.id}/approve`).expect(403);

  // Approved: it ran, as the staff member, as asked.
  const approved = await owner.post(`/admin/staff-requests/${shown.id}/approve`).expect(200);
  assert.equal(approved.body.request.status, 'used', approved.text);
  assert.equal(approved.body.request.result.ok, true);
  assert.match(approved.body.message, /^قبل المدير طلب موظف 1 ونُفِّذ: تجميد أو تفعيل سائق/);
  const frozen = await User.findById(target._id).lean();
  assert.equal(frozen.status, 'blocked');
  const saved = await StaffRequest.findById(shown.id).lean();
  assert.equal(saved.call.body, '');
  assert.ok(saved.usedAt);
  await owner.post(`/admin/staff-requests/${shown.id}/approve`).expect(409);

  // The staff member hears it.
  const told = emitted.find(([room, event]) => room === `admin:${saved.adminId}` && event === 'staff_request_decided');
  assert.ok(told, 'the staff member is told');
  assert.equal(told[2].status, 'used');
  const mine = (await staff.get('/admin/staff-requests/mine').expect(200)).body.requests[0];
  assert.equal(mine.status, 'used');

  // In the log: the staff member did it, with the owner's approval.
  const done = await logged({ action: 'تجميد أو تفعيل سائق', success: true });
  assert.equal(done.actorName, 'موظف 1');
  assert.equal(done.denied, false);
  const approval = done.details.find((detail) => detail.key === 'approval');
  assert.match(approval.value, /^وافق صاحب المنصة على طلب الموظف: تجميد أو تفعيل سائق.* السبب: اشتكى منه ثلاثة زبائن اليوم/);

  // The permission itself was not given: the next one is refused again.
  await staff.put(`/admin/drivers/${target._id}/status`, { status: 'active' }).expect(403);
});

test('a rejected request changes nothing; a request that cannot run any more says why', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);
  const first = await driver();
  const second = await driver();

  const one = await staff.put(`/admin/drivers/${first._id}/status`, { status: 'blocked' }, askOwner()).expect(202);
  const rejected = await owner.post(`/admin/staff-requests/${one.body.request.id}/reject`, { note: 'كلّمه أولاً' }).expect(200);
  assert.equal(rejected.body.request.status, 'rejected');
  assert.equal(rejected.body.request.reason, '');
  assert.equal((await User.findById(first._id).lean()).status, 'active');
  assert.equal((await StaffRequest.findById(one.body.request.id).lean()).call.body, '');
  const told = emitted.find(([, event, data]) => event === 'staff_request_decided' && data.id === one.body.request.id);
  assert.equal(told[2].status, 'rejected');
  assert.equal(told[2].decisionNote, 'كلّمه أولاً');

  // The driver is gone before the owner approves: the request fails, in words.
  const two = await staff.put(`/admin/drivers/${second._id}/status`, { status: 'blocked' }, askOwner()).expect(202);
  await User.deleteOne({ _id: second._id });
  const failed = await owner.post(`/admin/staff-requests/${two.body.request.id}/approve`).expect(200);
  assert.equal(failed.body.request.status, 'failed');
  assert.equal(failed.body.request.result.message, 'السائق غير موجود');
  assert.match(failed.body.message, /لكن تعذّر تنفيذه/);

  // Withdrawn before a decision.
  const three = await staff.put(`/admin/drivers/${first._id}/status`, { status: 'blocked' }, askOwner()).expect(202);
  await staff.post(`/admin/staff-requests/${three.body.request.id}/cancel`).expect(200);
  await owner.post(`/admin/staff-requests/${three.body.request.id}/approve`).expect(409);
  assert.equal((await User.findById(first._id).lean()).status, 'active');
});

test('the owner\'s own pages and the sensitive actions are not asked this way', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);

  // Staff accounts: the owner's only.
  const staffPage = await staff.post('/admin/staff', { fullName: 'x', email: 'x@example.test', permissions: [] }, askOwner()).expect(403);
  assert.equal(staffPage.body.requestable, undefined);
  // A request is not approved by asking for it.
  const decide = await staff.post('/admin/staff-requests/507f1f77bcf86cd799439011/approve', {}, askOwner()).expect(403);
  assert.equal(decide.body.requestable, undefined);
  assert.equal(await StaffRequest.countDocuments(), 0);
  // The owner just does it.
  const target = await driver();
  await owner.put(`/admin/drivers/${target._id}/status`, { status: 'blocked' }, askOwner()).expect(200);
  assert.equal(await StaffRequest.countDocuments(), 0);
});

test('a field of the driver form that needs another permission is asked for too', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view', 'drivers.edit']);
  const target = await driver();
  const profile = {
    fullName: target.fullName, email: target.email, phone: target.phoneNumbers[0].number, area: 'Al-Bireh',
    governorate: 'رام الله والبيرة', status: 'blocked', serviceTypes: ['product'],
  };
  const refused = await staff.put(`/admin/drivers/${target._id}/profile`, profile).expect(403);
  assert.equal(refused.body.message, 'ليس لديك صلاحية تجميد السائق أو تفعيله.');
  assert.equal(refused.body.permission, 'drivers.status');
  assert.equal(refused.body.requestable, true);
  const sent = await staff.put(`/admin/drivers/${target._id}/profile`, profile, askOwner('طلب الإدارة')).expect(202);
  const approved = await owner.post(`/admin/staff-requests/${sent.body.request.id}/approve`).expect(200);
  assert.equal(approved.body.request.status, 'used', approved.text);
  assert.equal((await User.findById(target._id).lean()).status, 'blocked');
});

test('seeing a page: asked, approved for a day, reading only', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);
  assert.match(staff.html, /data-view-permissions="[^"]*\borders\.view\b/);

  const refused = await staff.get('/admin/orders').expect(403);
  assert.equal(refused.body.requestable, true);
  assert.equal(refused.body.change, false);
  assert.equal(refused.body.permission, 'orders.view');

  // Only what shows a page or a list may be asked to see; never twice.
  await staff.post('/admin/staff-requests', { kind: 'view', permission: 'drivers.delete' }).expect(400);
  await staff.post('/admin/staff-requests', { kind: 'view', permission: 'drivers.view' }).expect(400);
  const asked = await staff.post('/admin/staff-requests', { kind: 'view', permission: 'orders.view', page: 'الطلبات', reason: 'أتابع طلباً عالقاً' }).expect(200);
  assert.equal(asked.body.request.kind, 'view');
  assert.match(asked.body.request.summary, /^عرض صفحة «الطلبات»: عرض الطلبات وتفاصيلها/);
  const again = await staff.post('/admin/staff-requests', { kind: 'view', permission: 'orders.view' }).expect(200);
  assert.equal(again.body.existing, true);
  await staff.get('/admin/orders').expect(403);

  const approved = await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  assert.equal(approved.body.request.status, 'approved');
  assert.equal(approved.body.request.statusLabel, 'موافَق عليه — يستطيع العرض');
  const hours = (new Date(approved.body.request.approvedUntil) - Date.now()) / 3600000;
  assert.ok(hours > 23.9 && hours <= 24, String(hours));

  // Now the page opens, and the dashboard shows it.
  await staff.get('/admin/orders').expect(200);
  const page = await staff.page().expect(200);
  assert.match(page.text, /data-admin-permissions="[^"]*\borders\.view\b/);
  // Reading only: changing an order is still refused (and may be asked).
  const cancel = await staff.post('/admin/orders/507f1f77bcf86cd799439011/cancel', {}).expect(403);
  assert.equal(cancel.body.permission, 'orders.cancel');
  assert.equal(cancel.body.requestable, true);

  // Ended: refused again.
  await StaffRequest.updateOne({ _id: asked.body.request.id }, { $set: { approvedUntil: new Date(Date.now() - 1000) } });
  forgetViewGrants();
  await staff.get('/admin/orders').expect(403);
  const mine = (await staff.get('/admin/staff-requests/mine').expect(200)).body.requests[0];
  assert.equal(mine.status, 'expired');
  assert.equal(mine.statusLabel, 'موافَق عليه وانتهت مدة العرض');
});

// A real PNG the ads route accepts: wide, 240x108 (2.2 times as wide).
function makePng(width, height) {
  const zlib = require('node:zlib');
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 2; header[10] = 0; header[11] = 0; header[12] = 0;
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x80);
  for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PNG = makePng(240, 108);
const AD_ENDS_AT = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

function adUpload(staff, headers = {}) {
  let req = staff.agent.post('/admin/ads').set('Accept', 'application/json').set('x-csrf-token', staff.token);
  for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
  return req.field('title', 'عرض الشتاء').field('body', 'خصم على التوصيل').field('endsAt', AD_ENDS_AT).attach('images', PNG, 'ad.png');
}

async function removeAdFiles() {
  const ads = await Ad.find().lean();
  await removeAdImageFiles(ads.flatMap((ad) => ad.images || []).map((url) => ({ path: path.join(__dirname, '..', 'uploads', 'ads', path.basename(url)) })));
  await Ad.deleteMany({});
}

test('a change with a file: the owner opens the file, and approving runs it with that same file', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['ads.view']);
  try {
    const refused = await adUpload(staff).expect(403);
    assert.equal(refused.body.permission, 'ads.create');
    assert.equal(refused.body.requestable, true);

    const sent = await adUpload(staff, askOwner('حملة الشتاء')).expect(202);
    const kept = await StaffRequest.findById(sent.body.request.id).lean();
    assert.equal(kept.details.upload, true);
    assert.deepEqual(JSON.parse(kept.call.body), { title: 'عرض الشتاء', body: 'خصم على التوصيل', endsAt: AD_ENDS_AT });
    assert.equal(kept.details.files.length, 1);
    const [file] = kept.details.files;
    assert.equal(file.name, 'ad.png');
    assert.equal(file.size, PNG.length);
    assert.equal(file.field, 'images');
    assert.ok(file.id);
    assert.equal(await StaffRequestFile.countDocuments({ requestId: kept._id }), 1);
    // The same again is the same request.
    assert.equal((await adUpload(staff, askOwner()).expect(202)).body.existing, true);

    // The owner sees every field, and the file, and opens it.
    const [shown] = (await owner.get('/admin/staff-requests?status=pending').expect(200)).body.requests;
    assert.ok(shown.details.fields.some((field) => field.key === 'title' && field.value === 'عرض الشتاء'));
    assert.ok(shown.details.fields.some((field) => field.key === 'body' && field.value === 'خصم على التوصيل'));
    assert.match(shown.summary, /ملف مرفق: ad\.png/);
    const opened = await owner.agent.get(`/admin/staff-requests/${shown.id}/files/${file.id}`)
      .buffer(true).parse((res, done) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => done(null, Buffer.concat(chunks))); })
      .expect(200);
    assert.equal(opened.headers['content-type'], 'image/png');
    assert.match(opened.headers['content-security-policy'], /sandbox/);
    assert.ok(Buffer.compare(opened.body, PNG) === 0);
    // Only the owner opens it.
    await staff.get(`/admin/staff-requests/${shown.id}/files/${file.id}`).expect(403);

    // Approved: the ad is made, with that same image.
    const approved = await owner.post(`/admin/staff-requests/${shown.id}/approve`).expect(200);
    assert.equal(approved.body.request.status, 'used', approved.text);
    const ad = await Ad.findOne({ title: 'عرض الشتاء' }).lean();
    assert.ok(ad, 'the ad was made');
    assert.equal(ad.images.length, 1);
    const stored = fs.readFileSync(path.join(__dirname, '..', 'uploads', 'ads', path.basename(ad.images[0])));
    assert.ok(Buffer.compare(stored, PNG) === 0);
    // Its file is not kept any more, and nothing is left to redo.
    assert.equal(await StaffRequestFile.countDocuments({ requestId: kept._id }), 0);
    await adUpload(staff).expect(403);
  } finally {
    await removeAdFiles();
  }
});

test('a file changed after the owner saw it does not run', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['ads.view']);
  try {
    const sent = await adUpload(staff, askOwner()).expect(202);
    const other = Buffer.from(PNG);
    other[other.length - 5] ^= 0xff;
    await StaffRequestFile.updateOne({ requestId: sent.body.request.id }, { $set: { data: other } });
    const approved = await owner.post(`/admin/staff-requests/${sent.body.request.id}/approve`).expect(200);
    assert.equal(approved.body.request.status, 'failed');
    assert.match(approved.body.request.result.message, /الملفات المرفقة بالطلب لم تعد كما رآها المدير/);
    assert.equal(await Ad.countDocuments(), 0);
    assert.equal(await StaffRequestFile.countDocuments({ requestId: sent.body.request.id }), 0);
  } finally {
    await removeAdFiles();
  }
});

test('the owner sees everything the request sends, in full, before deciding', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);
  const target = await driver();
  const body = { status: 'blocked', reason: 'ب'.repeat(400) };
  for (let i = 1; i <= 14; i += 1) body[`extra${i}`] = `قيمة ${i}`;
  body.someId = '507f1f77bcf86cd799439011';
  body.link = 'https://example.com/a?b=c';
  body.nested = { inner: { deep: 'عميق' }, list: [1, 2] };
  body.newPassword = 'Secret-2026-value';
  const sent = await staff.put(`/admin/drivers/${target._id}/status?mode=fast`, body, askOwner()).expect(202);
  const [shown] = (await owner.get('/admin/staff-requests?status=pending').expect(200)).body.requests;
  assert.equal(shown.id, sent.body.request.id);
  const byKey = new Map(shown.details.fields.map((field) => [field.key, field.value]));
  assert.equal(byKey.get('reason'), 'ب'.repeat(400));
  for (let i = 1; i <= 14; i += 1) assert.equal(byKey.get(`extra${i}`), `قيمة ${i}`);
  assert.equal(byKey.get('someId'), '507f1f77bcf86cd799439011');
  assert.equal(byKey.get('link'), 'https://example.com/a?b=c');
  assert.equal(byKey.get('nested.inner.deep'), 'عميق');
  assert.equal(byKey.get('nested.list'), '1، 2');
  assert.equal(byKey.get('?mode'), 'fast');
  assert.equal(byKey.get('newPassword'), '(مخفية: يحدّدها الموظف)');
  assert.ok(!JSON.stringify(shown).includes('Secret-2026-value'));
  assert.deepEqual(shown.details.call, { method: 'PUT', path: `/admin/drivers/${target._id}/status?mode=fast` });
});

test('an address too long to show in full is refused, not cut', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);
  const target = await driver();
  const refused = await staff.put(`/admin/drivers/${target._id}/status?pad=${'x'.repeat(520)}`, { status: 'blocked' }, askOwner()).expect(400);
  assert.equal(refused.body.code, 'OWNER_REQUEST_INVALID');
  assert.match(refused.body.message, /أطول من المسموح/);
  assert.equal(await StaffRequest.countDocuments(), 0);
});

test('the owner\'s phone is told who asks for what', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const staff = await staffWith(owner, ['drivers.view']);
  const target = await driver();
  const ownerAdmin = await Admin.findOne({ email: OWNER_EMAIL }).lean();
  await AdminPushSubscription.create({
    adminId: ownerAdmin._id, endpoint: 'https://fcm.googleapis.com/fcm/send/owner-device',
    keys: { p256dh: 'p', auth: 'a' }, sessionVersion: ownerAdmin.sessionVersion || 0,
  });
  const pushes = [];
  alerts.setSenderForTesting(async (sub, payload) => { pushes.push(JSON.parse(payload)); });
  try {
    await staff.put(`/admin/drivers/${target._id}/status`, { status: 'blocked' }, askOwner()).expect(202);
    for (let i = 0; i < 200 && !pushes.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].kind, 'staff-request');
    assert.equal(pushes[0].page, 'staff-requests');
    assert.match(pushes[0].body, /^موظف \d+ ما عنده صلاحية «تجميد وتفعيل السائقين»، وبدو: تجميد أو تفعيل سائق \(سائق: سائق \d+ \(78\d+\)\)\. افتح «طلبات الموظفين» لتوافق أو ترفض\.$/);
    assert.ok(emitted.some(([room, event, data]) => room === 'owners' && event === 'staff_requests' && data.created === true));
  } finally {
    alerts.resetForTesting();
    await AdminPushSubscription.deleteMany({});
  }
});
