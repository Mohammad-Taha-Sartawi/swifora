// Team notes on a driver's or a customer's file: a staff member writes one,
// a colleague who opens the same file reads it, only its writer or the owner
// removes it, and the staff log says who wrote or removed what. A real
// sign-in against the real routes, on a real MongoDB (in-memory).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-notes';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-notes';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const StaffActivity = require('../src/models/StaffActivity');
const AccountNote = require('../src/models/AccountNote');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { forgetRecentForTesting } = require('../src/services/staffActivity');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const PHONE_BROWSER = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36';

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_account_notes'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes(), AccountNote.createIndexes()]);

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
  app.use('/admin/users', ...gate, require('../src/routes/adminUsers'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/activity', ...gate, require('../src/routes/adminActivity'));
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
  forgetRecentForTesting();
  await Promise.all([
    Admin.collection.deleteMany({}),
    User.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
    AccountNote.collection.deleteMany({}),
  ]);
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
}

async function seedDriver() {
  return User.create({
    fullName: 'سائق التجربة',
    email: 'driver1@example.test',
    password: await bcrypt.hash('x', 4),
    role: 'provider',
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: '81001',
    phoneNumbers: [{ number: '0599410001', primary: true }],
    serviceTypes: ['product'],
    isAvailable: true,
  });
}

/** A signed-in browser that calls the dashboard API like main.js does. */
async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').set('User-Agent', PHONE_BROWSER).type('form')
    .send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token)
      .set('User-Agent', PHONE_BROWSER);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
    del: (url) => call('delete', url),
  };
}

/** Owner creates a staff account; the staff member replaces the password. */
async function createStaff(owner, email, permissions) {
  const created = await owner.post('/admin/staff', { fullName: 'موظف المتابعة', email, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary,
    newPassword: STAFF_PASSWORD,
    confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return { id: created.body.account.id, staff: await browser(email, STAFF_PASSWORD) };
}

/** The log is written when the answer has been sent: wait for [count] lines. */
async function logOf(actorId, predicate, count = 1) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const entries = await StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
    if (entries.filter(predicate).length >= count) return entries;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------

async function seedCustomer() {
  return User.create({
    fullName: 'زبون التجربة',
    email: 'customer1@example.test',
    password: await bcrypt.hash('x', 4),
    role: 'customer',
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: '91001',
    phoneNumbers: [{ number: '0599410002', primary: true }],
  });
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('a note one staff member writes is read by a colleague who opens the same file', async () => {
  await seedOwner();
  const driver = await seedDriver();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rana = await createStaff(owner, 'rana@example.test', ['drivers.view']);
  const sami = await createStaff(owner, 'sami@example.test', ['drivers.view']);
  const url = `/admin/drivers/${driver._id}/notes`;

  const empty = await sami.staff.get(url).expect(200);
  assert.deepEqual([empty.body.notes, empty.body.total], [[], 0]);

  const added = await rana.staff.post(url, { note: '  اتصل يشتكي من تأخير الدفعة،\nوعدناه نرد عليه بكرة  ' }).expect(201);
  assert.equal(added.body.success, true);
  assert.equal(added.body.note.text, 'اتصل يشتكي من تأخير الدفعة،\nوعدناه نرد عليه بكرة');

  const seen = await sami.staff.get(url).expect(200);
  assert.equal(seen.body.total, 1);
  const [note] = seen.body.notes;
  assert.equal(note.text, 'اتصل يشتكي من تأخير الدفعة،\nوعدناه نرد عليه بكرة');
  assert.equal(note.authorName, 'موظف المتابعة');
  assert.deepEqual([note.mine, note.canRemove, note.authorIsOwner], [false, false, false]);
  assert.match(note.createdAtText, /\d/);

  const own = (await rana.staff.get(url).expect(200)).body.notes[0];
  assert.deepEqual([own.mine, own.canRemove], [true, true]);
  const asOwner = (await owner.get(url).expect(200)).body.notes[0];
  assert.deepEqual([asOwner.mine, asOwner.canRemove], [false, true]);

  // Newest first.
  await owner.post(url, { note: 'تم التواصل معه وانحلت المشكلة' }).expect(201);
  const both = (await sami.staff.get(url).expect(200)).body.notes;
  assert.deepEqual(both.map((n) => [n.text.slice(0, 6), n.authorIsOwner]), [['تم الت', true], ['اتصل ي', false]]);
});

test('only the writer or the owner removes a note', async () => {
  await seedOwner();
  const driver = await seedDriver();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rana = await createStaff(owner, 'rana@example.test', ['drivers.view']);
  const sami = await createStaff(owner, 'sami@example.test', ['drivers.view']);
  const url = `/admin/drivers/${driver._id}/notes`;

  const first = (await rana.staff.post(url, { note: 'ملاحظة رنا الأولى' }).expect(201)).body.note.id;
  const second = (await rana.staff.post(url, { note: 'ملاحظة رنا الثانية' }).expect(201)).body.note.id;

  const refused = await sami.staff.del(`${url}/${first}`).expect(403);
  assert.equal(refused.body.success, false);
  assert.equal(await AccountNote.countDocuments(), 2);

  await rana.staff.del(`${url}/${first}`).expect(200);
  await owner.del(`${url}/${second}`).expect(200);
  // Removed notes go to the archive: no longer shown, still kept.
  assert.equal(await AccountNote.countDocuments({ removedAt: null }), 0);
  assert.equal(await AccountNote.countDocuments(), 2);
  await owner.del(`${url}/${second}`).expect(404);
});

test('a removed note goes to the file\'s archive, with who removed it and when', async () => {
  await seedOwner();
  const driver = await seedDriver();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rana = await createStaff(owner, 'rana@example.test', ['drivers.view']);
  const sami = await createStaff(owner, 'sami@example.test', ['drivers.view']);
  const nobody = await createStaff(owner, 'nobody@example.test', ['users.view']);
  const url = `/admin/drivers/${driver._id}/notes`;

  const kept = (await rana.staff.post(url, { note: 'ملاحظة باقية' }).expect(201)).body.note.id;
  const gone = (await rana.staff.post(url, { note: 'ملاحظة للأرشيف' }).expect(201)).body.note.id;
  let shown = (await sami.staff.get(url).expect(200)).body;
  assert.equal(shown.total, 2);
  assert.equal(shown.archived, 0);
  assert.deepEqual((await sami.staff.get(`${url}/archive`).expect(200)).body.notes, []);

  await owner.del(`${url}/${gone}`).expect(200);

  shown = (await sami.staff.get(url).expect(200)).body;
  assert.deepEqual(shown.notes.map((n) => n.id), [kept]);
  assert.equal(shown.total, 1);
  assert.equal(shown.archived, 1);

  const archive = (await sami.staff.get(`${url}/archive`).expect(200)).body;
  assert.equal(archive.total, 1);
  const [note] = archive.notes;
  assert.equal(note.id, gone);
  assert.equal(note.text, 'ملاحظة للأرشيف');
  assert.ok(note.removedAt);
  assert.ok(note.removedAtText);
  assert.ok(note.removedByName);
  assert.equal(note.canRemove, undefined, 'an archived note is not removed again');

  // The archive needs the same permission as the file.
  await nobody.staff.get(`${url}/archive`).expect(403);
  // An archived note cannot be removed twice.
  await owner.del(`${url}/${gone}`).expect(404);
});

test('a note needs text, a real file of the right kind, and the permission to open it', async () => {
  await seedOwner();
  const driver = await seedDriver();
  const customer = await seedCustomer();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rana = await createStaff(owner, 'rana@example.test', ['drivers.view']);

  await rana.staff.post(`/admin/drivers/${driver._id}/notes`, { note: '   ' }).expect(400);
  await rana.staff.post(`/admin/drivers/${driver._id}/notes`, {}).expect(400);
  await rana.staff.post(`/admin/drivers/${driver._id}/notes`, { note: 'x'.repeat(1001) }).expect(400);
  await rana.staff.post(`/admin/drivers/${driver._id}/notes`, { note: 'x'.repeat(1000) }).expect(201);
  // A customer is not a driver, an unknown id is nobody, a bad id is refused.
  await rana.staff.post(`/admin/drivers/${customer._id}/notes`, { note: 'خطأ' }).expect(404);
  await rana.staff.post(`/admin/drivers/${new mongoose.Types.ObjectId()}/notes`, { note: 'خطأ' }).expect(404);
  await rana.staff.get('/admin/drivers/not-an-id/notes').expect(404);

  // Without "users.view" a customer's notes are neither read nor written.
  await rana.staff.get(`/admin/users/${customer._id}/notes`).expect(403);
  await rana.staff.post(`/admin/users/${customer._id}/notes`, { note: 'ممنوع' }).expect(403);
  // The owner may, and a driver's note never shows on a customer's file.
  await owner.post(`/admin/users/${customer._id}/notes`, { note: 'زبون مهم' }).expect(201);
  const customerNotes = (await owner.get(`/admin/users/${customer._id}/notes`).expect(200)).body.notes;
  assert.deepEqual(customerNotes.map((n) => n.text), ['زبون مهم']);
  assert.equal(await AccountNote.countDocuments({ kind: 'driver' }), 1);
});

test('the staff log says who wrote or removed a note, on whom, and what it said', async () => {
  await seedOwner();
  const driver = await seedDriver();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const rana = await createStaff(owner, 'rana@example.test', ['drivers.view']);
  const url = `/admin/drivers/${driver._id}/notes`;

  const id = (await rana.staff.post(url, { note: 'طلب تغيير رقم الهاتف' }).expect(201)).body.note.id;
  await rana.staff.del(`${url}/${id}`).expect(200);

  const entries = await logOf(rana.id, (entry) => /ملاحظة/.test(entry.action), 2);
  const notes = entries.filter((entry) => /ملاحظة/.test(entry.action));
  assert.deepEqual(notes.map((entry) => entry.action), ['كتابة ملاحظة على سائق', 'حذف ملاحظة عن سائق']);
  for (const entry of notes) {
    assert.equal(entry.success, true);
    assert.equal(entry.target.kind, 'driver');
    assert.equal(entry.target.id, String(driver._id));
    assert.match(entry.target.label, /سائق التجربة/);
    const detail = entry.details.find((d) => d.key === 'note');
    assert.deepEqual([detail?.label, detail?.value], ['الملاحظة', 'طلب تغيير رقم الهاتف']);
  }
});
