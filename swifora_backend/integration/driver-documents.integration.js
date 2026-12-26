// A driver's documents in the dashboard: a staff member with
// drivers.documentsManage adds pictures or PDF files to a driver, opens and
// deletes them; an account that may only view cannot change them. Every
// upload and deletion is in the staff activity log. A real sign-in (session
// cookie, CSRF token, the permission check) against the real routes, on a
// real MongoDB (in-memory) and a private documents folder.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-driver-docs';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-driver-docs';
const DOCUMENTS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-driver-docs-'));
process.env.PROVIDER_DOCUMENTS_DIR = DOCUMENTS_DIR;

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
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'docs-staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_driver_documents'));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes()]);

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
  fs.rmSync(DOCUMENTS_DIR, { recursive: true, force: true });
});

beforeEach(async () => {
  await Promise.all([
    Admin.collection.deleteMany({}),
    User.collection.deleteMany({}),
    StaffActivity.collection.deleteMany({}),
  ]);
  for (const name of fs.readdirSync(DOCUMENTS_DIR)) fs.rmSync(path.join(DOCUMENTS_DIR, name), { force: true });
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
}

let driverCount = 0;
async function seedDriver(extra = {}) {
  driverCount += 1;
  return User.create({
    fullName: `سائق ${driverCount}`,
    email: `doc-driver${driverCount}@example.test`,
    password: await bcrypt.hash('x', 4),
    role: 'provider',
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(82000 + driverCount),
    phoneNumbers: [{ number: `05994200${String(driverCount).padStart(2, '0')}`, primary: true }],
    serviceTypes: ['product'],
    ...extra,
  });
}

async function signIn(email, password) {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login').expect(200);
  const csrf = page.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  return { agent, res };
}

/** A signed-in browser that calls the dashboard like main.js does. */
async function browser(email, password) {
  const { agent, res } = await signIn(email, password);
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url) => agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
  return {
    html: page.text,
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url).send(body),
    del: (url) => call('delete', url),
    /** Sends the upload form: kind, description and one file. */
    upload: (driverId, { kind = 'driver_license', description = '', file, filename, contentType }) => {
      let req = call('post', `/admin/drivers/documents/${driverId}`).field('kind', kind).field('description', description);
      if (file) req = req.attach('file', file, { filename, contentType });
      return req;
    },
  };
}

async function createStaff(owner, permissions) {
  const created = await owner.post('/admin/staff', { fullName: 'موظف الوثائق', email: STAFF_EMAIL, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(STAFF_EMAIL, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary,
    newPassword: STAFF_PASSWORD,
    confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return { id: created.body.account.id, staff: await browser(STAFF_EMAIL, STAFF_PASSWORD) };
}

async function activityOf(actorId, predicate = () => true) {
  // The log is written once the answer has been sent.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const entries = await StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
    if (entries.some(predicate)) return entries;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return StaffActivity.find({ actorId }).sort({ at: 1, _id: 1 }).lean();
}

const storedFiles = () => fs.readdirSync(DOCUMENTS_DIR).sort();

function binaryBody(res, callback) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
test('a staff member adds a picture and a PDF, opens them and deletes them; each step is logged', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { id: staffId, staff } = await createStaff(owner, ['drivers.view', 'drivers.documents', 'drivers.documentsManage']);
  const driver = await seedDriver();

  // The window carries the upload form and its button.
  assert.match(staff.html, /<form id="driverDocumentUploadForm"/);
  assert.match(staff.html, /data-admin-action="uploadDriverDocument"/);

  const picture = await staff.upload(driver._id, {
    kind: 'driver_license',
    description: 'الوجه الأمامي',
    file: JPEG,
    filename: 'licence.jpg',
    contentType: 'image/jpeg',
  });
  assert.equal(picture.status, 201, picture.text);
  assert.equal(picture.body.success, true);
  assert.equal(picture.body.message, 'انرفعت الوثيقة: رخصة القيادة — الوجه الأمامي');
  assert.equal(picture.body.document.contentType, 'image/jpeg');
  assert.equal(picture.body.document.uploadedByName, 'موظف الوثائق');
  assert.equal(picture.body.document.storageKey, undefined);

  const paper = await staff.upload(driver._id, {
    kind: 'vehicle_license',
    description: 'تجديد 2027',
    file: PDF,
    filename: 'vehicle.pdf',
    contentType: 'application/pdf',
  });
  assert.equal(paper.status, 201, paper.text);
  assert.equal(storedFiles().length, 2);
  assert.ok(storedFiles().some((name) => name.endsWith('.pdf')));

  // The list shows both, with their kind, description and who added them.
  const list = await staff.get(`/admin/drivers/documents/${driver._id}`).expect(200);
  assert.deepEqual(
    list.body.documents.map((entry) => [entry.kind, entry.description, entry.contentType, entry.uploadedByName]),
    [
      ['driver_license', 'الوجه الأمامي', 'image/jpeg', 'موظف الوثائق'],
      ['vehicle_license', 'تجديد 2027', 'application/pdf', 'موظف الوثائق'],
    ],
  );
  assert.deepEqual([list.body.complete, list.body.missing], [true, ['نوع المركبة']]);
  const [pictureId, paperId] = list.body.documents.map((entry) => entry.id);

  // Opening: the picture shows sandboxed, the PDF in the browser's viewer,
  // and either downloads with ?download=1.
  const shown = await staff.get(`/admin/drivers/documents/${driver._id}/files/${pictureId}`)
    .buffer(true).parse(binaryBody).expect(200);
  assert.equal(shown.headers['content-type'], 'image/jpeg');
  assert.match(shown.headers['content-disposition'], /^inline; filename="driver-license\.jpg"$/);
  assert.match(shown.headers['content-security-policy'], /sandbox/);
  assert.equal(shown.headers['x-content-type-options'], 'nosniff');
  assert.match(shown.headers['cache-control'], /no-store/);
  assert.deepEqual(shown.body, JPEG);

  const pdfShown = await staff.get(`/admin/drivers/documents/${driver._id}/files/${paperId}`)
    .buffer(true).parse(binaryBody).expect(200);
  assert.equal(pdfShown.headers['content-type'], 'application/pdf');
  assert.match(pdfShown.headers['content-disposition'], /^inline; filename="vehicle-license\.pdf"$/);
  // The browser's PDF viewer needs plugins and no sandbox; framing stays off.
  assert.equal(pdfShown.headers['content-security-policy'], "frame-ancestors 'none'");
  assert.equal(pdfShown.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(pdfShown.body, PDF);

  const downloaded = await staff.get(`/admin/drivers/documents/${driver._id}/files/${paperId}?download=1`).expect(200);
  assert.match(downloaded.headers['content-disposition'], /^attachment; filename="vehicle-license\.pdf"$/);

  // The small picture is for pictures only.
  await staff.get(`/admin/drivers/documents/${driver._id}/files/${pictureId}/preview`).expect(200);
  await staff.get(`/admin/drivers/documents/${driver._id}/files/${paperId}/preview`).expect(404);

  // A document is reachable only through its own driver.
  const other = await seedDriver();
  await staff.get(`/admin/drivers/documents/${other._id}/files/${pictureId}`).expect(404);
  await staff.del(`/admin/drivers/documents/${other._id}/files/${pictureId}`).expect(404);

  // Deleting removes the record and the file.
  const removed = await staff.del(`/admin/drivers/documents/${driver._id}/files/${paperId}`);
  assert.equal(removed.status, 200, removed.text);
  assert.equal(removed.body.message, 'انحذفت الوثيقة: رخصة المركبة — تجديد 2027');
  assert.equal(storedFiles().length, 1);
  assert.ok(!storedFiles().some((name) => name.endsWith('.pdf')));
  const after = await staff.get(`/admin/drivers/documents/${driver._id}`).expect(200);
  assert.deepEqual(after.body.documents.map((entry) => entry.id), [pictureId]);
  await staff.del(`/admin/drivers/documents/${driver._id}/files/${paperId}`).expect(404);

  // The staff activity log: who added what to which driver, what was
  // opened, and what was deleted.
  const entries = await activityOf(staffId, (entry) => entry.action === 'حذف وثيقة سائق');
  const uploads = entries.filter((entry) => entry.action === 'رفع وثيقة لسائق');
  assert.equal(uploads.length, 2);
  assert.equal(uploads[0].permission, 'drivers.documentsManage');
  assert.equal(uploads[0].success, true);
  assert.equal(uploads[0].target.kind, 'driver');
  assert.equal(uploads[0].target.id, String(driver._id));
  assert.match(uploads[0].target.label, /سائق 1/);
  assert.equal(uploads[0].message, 'انرفعت الوثيقة: رخصة القيادة — الوجه الأمامي');
  assert.deepEqual(
    uploads[1].details.map((detail) => [detail.label, detail.value]),
    [['نوع الوثيقة', 'رخصة المركبة'], ['الوصف', 'تجديد 2027']],
  );
  const deletion = entries.find((entry) => entry.action === 'حذف وثيقة سائق' && entry.success === true);
  assert.equal(deletion.message, 'انحذفت الوثيقة: رخصة المركبة — تجديد 2027');
  assert.equal(deletion.target.id, String(driver._id));
  assert.ok(entries.some((entry) => entry.action === 'فتح وثيقة سائق'));
  assert.ok(!entries.some((entry) => entry.action === 'معاينة صورة وثيقة سائق'));
});

test('an upload that is not a picture or a PDF, too big, renamed or without a file stores nothing', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedDriver();

  const refused = [
    [{ file: Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), filename: 'a.gif', contentType: 'image/gif' }, 415, 'DOCUMENT_TYPE_NOT_ALLOWED'],
    [{ file: Buffer.from('<html><script>alert(1)</script></html>'), filename: 'a.pdf', contentType: 'application/pdf' }, 415, 'DOCUMENT_TYPE_NOT_ALLOWED'],
    [{ file: PNG, filename: 'a.pdf', contentType: 'application/pdf' }, 415, 'DOCUMENT_TYPE_MISMATCH'],
    [{ file: Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]), filename: 'big.pdf', contentType: 'application/pdf' }, 413, 'DOCUMENT_TOO_LARGE'],
    [{}, 400, 'DOCUMENT_FILE_REQUIRED'],
    [{ kind: 'passport', file: PNG, filename: 'a.png', contentType: 'image/png' }, 400, 'DOCUMENT_KIND_INVALID'],
    [{ description: 'ا'.repeat(101), file: PNG, filename: 'a.png', contentType: 'image/png' }, 400, 'DOCUMENT_DESCRIPTION_TOO_LONG'],
  ];
  for (const [form, status, code] of refused) {
    const res = await owner.upload(driver._id, form);
    assert.equal(res.status, status, `${code}: ${res.text}`);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, code);
    assert.ok(res.body.message);
  }
  assert.deepEqual(storedFiles(), []);
  const stored = await User.findById(driver._id).select('+providerDocuments').lean();
  assert.deepEqual(stored.providerDocuments, []);

  // Not a driver: nothing stored either.
  const customer = await seedDriver({ role: 'customer' });
  const notDriver = await owner.upload(customer._id, { file: PNG, filename: 'a.png', contentType: 'image/png' });
  assert.equal(notDriver.status, 404);
  assert.deepEqual(storedFiles(), []);
});

test('a driver keeps at most 30 documents', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const full = Array.from({ length: 30 }, (_, index) => ({
    kind: 'other',
    storageKey: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000.png`,
    contentType: 'image/png',
    size: 10,
    sha256: 'b'.repeat(64),
  }));
  const driver = await seedDriver({ providerDocuments: full });

  const res = await owner.upload(driver._id, { file: PNG, filename: 'a.png', contentType: 'image/png' });
  assert.equal(res.status, 409, res.text);
  assert.equal(res.body.code, 'DOCUMENT_LIMIT');
  // The file written before the check is removed again.
  assert.deepEqual(storedFiles(), []);
});

test('an account that may only view the documents cannot add or delete them; the attempt is logged', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedDriver();
  const added = await owner.upload(driver._id, { file: PNG, filename: 'a.png', contentType: 'image/png', kind: 'personal_photo' });
  assert.equal(added.status, 201, added.text);
  const documentId = added.body.document.id;

  const { id: staffId, staff } = await createStaff(owner, ['drivers.view', 'drivers.documents']);

  // Viewing works.
  const list = await staff.get(`/admin/drivers/documents/${driver._id}`).expect(200);
  assert.equal(list.body.documents.length, 1);
  await staff.get(`/admin/drivers/documents/${driver._id}/files/${documentId}`).expect(200);

  // Adding and deleting do not.
  const upload = await staff.upload(driver._id, { file: PDF, filename: 'a.pdf', contentType: 'application/pdf' });
  assert.equal(upload.status, 403);
  assert.equal(upload.body.code, 'ADMIN_PERMISSION_DENIED');
  const removal = await staff.del(`/admin/drivers/documents/${driver._id}/files/${documentId}`);
  assert.equal(removal.status, 403);
  assert.equal(storedFiles().length, 1);
  const stored = await User.findById(driver._id).select('+providerDocuments').lean();
  assert.equal(stored.providerDocuments.length, 1);

  const entries = await activityOf(staffId, (entry) => entry.denied === true && entry.action === 'حذف وثيقة سائق');
  const denied = entries.filter((entry) => entry.denied === true).map((entry) => [entry.action, entry.permission]);
  assert.deepEqual(denied, [
    ['رفع وثيقة لسائق', 'drivers.documentsManage'],
    ['حذف وثيقة سائق', 'drivers.documentsManage'],
  ]);

  // Without drivers.documents nothing is shown at all.
  await StaffActivity.deleteMany({});
  await Admin.deleteOne({ email: STAFF_EMAIL });
  const { staff: blind } = await createStaff(owner, ['drivers.view']);
  await blind.get(`/admin/drivers/documents/${driver._id}`).expect(403);
  await blind.get(`/admin/drivers/documents/${driver._id}/files/${documentId}/preview`).expect(403);
});

// ------------------------------------------------------------------
// Deleting a driver, and uploads that fail half-way
// ------------------------------------------------------------------
const { deleteAccount } = require('../src/services/accountDeletion');
const DeletedAccount = require('../src/models/DeletedAccount');
const { purgeDeletedAccount } = require('../src/services/deletedAccounts');

test('a deleted driver\'s files stay with "حسابات محذوفة" until it is purged', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedDriver();
  const other = await seedDriver();
  await owner.upload(driver._id, { file: JPEG, filename: 'id.jpg', contentType: 'image/jpeg', kind: 'identity_document' }).expect(201);
  await owner.upload(driver._id, { file: PDF, filename: 'licence.pdf', contentType: 'application/pdf' }).expect(201);
  await owner.upload(other._id, { file: PNG, filename: 'p.png', contentType: 'image/png', kind: 'personal_photo' }).expect(201);
  const othersFile = (await User.findById(other._id).select('+providerDocuments').lean())
    .providerDocuments[0].storageKey;
  assert.equal(storedFiles().length, 3);

  const res = await owner.del(`/admin/drivers/${driver._id}`).expect(200);
  assert.equal(res.body.success, true, res.text);

  assert.equal(await User.countDocuments({ _id: driver._id }), 0);
  // Kept three months with the archive, which lists both.
  assert.equal(storedFiles().length, 3);
  const archive = await DeletedAccount.findOne({ userId: driver._id }).lean();
  assert.equal(archive.documents.length, 2);

  await purgeDeletedAccount(archive);
  assert.deepEqual(storedFiles(), [othersFile], 'only the other driver\'s file is left');
});

test('a deletion request or a users-page deletion archives the files too', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedDriver();
  await owner.upload(driver._id, { file: PNG, filename: 'p.png', contentType: 'image/png', kind: 'personal_photo' }).expect(201);
  assert.equal(storedFiles().length, 1);

  // Loaded the way the deletion-request and users routes load it: without
  // the document list.
  await deleteAccount(await User.findById(driver._id));

  const archive = await DeletedAccount.findOne({ userId: driver._id }).lean();
  assert.equal(archive.documents.length, 1);
  assert.equal(storedFiles().length, 1);
  await purgeDeletedAccount(archive);
  assert.deepEqual(storedFiles(), []);
});

test('a file whose record cannot be saved is not left on disk', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedDriver();
  const original = User.updateOne;
  User.updateOne = async () => { throw new Error('write failed'); };
  try {
    const res = await owner.upload(driver._id, { file: PNG, filename: 'a.png', contentType: 'image/png' });
    assert.equal(res.status, 500, res.text);
  } finally {
    User.updateOne = original;
  }
  assert.deepEqual(storedFiles(), []);
});

test('a driver deleted while a file uploads is "not found", not "30 documents"', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedDriver();
  const original = User.updateOne;
  User.updateOne = async function deleteFirst(...args) {
    User.updateOne = original;
    await User.collection.deleteOne({ _id: driver._id });
    return original.apply(this, args);
  };
  try {
    const res = await owner.upload(driver._id, { file: PNG, filename: 'a.png', contentType: 'image/png' });
    assert.equal(res.status, 404, res.text);
    assert.equal(res.body.code, 'DRIVER_NOT_FOUND');
  } finally {
    User.updateOne = original;
  }
  assert.deepEqual(storedFiles(), []);
});

test('the staff log names the kind "other" in Arabic', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const ownerId = String((await Admin.findOne({ email: OWNER_EMAIL }).lean())._id);
  const driver = await seedDriver();
  await owner.upload(driver._id, { file: PNG, filename: 'a.png', contentType: 'image/png', kind: 'other' }).expect(201);

  const entries = await activityOf(ownerId, (entry) => entry.action === 'رفع وثيقة لسائق');
  const upload = entries.find((entry) => entry.action === 'رفع وثيقة لسائق');
  assert.ok(upload, 'the upload is logged');
  assert.deepEqual(
    upload.details.map((detail) => [detail.label, detail.value]),
    [['نوع الوثيقة', 'أخرى']],
  );
});
