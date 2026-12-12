// "حسابات محذوفة" (owner decision 2026-12-04): a deleted customer or driver
// is kept three months with everything that was theirs, can be restored or
// deleted for good, and is then purged without leaving their name, phone or
// files on the server; orders, invoices and payments stay without identity.
// A real sign-in (session cookie, CSRF token, the permission check) against
// the real routes, on a real MongoDB (in-memory) and a private documents
// folder.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-deleted-accounts';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-deleted-accounts';
const DOCUMENTS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-deleted-accounts-'));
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
const Order = require('../src/models/Order');
const ChatMessage = require('../src/models/ChatMessage');
const OrderChatMessage = require('../src/models/OrderChatMessage');
const Rating = require('../src/models/Rating');
const CustomerRating = require('../src/models/CustomerRating');
const Report = require('../src/models/Report');
const DriverInvoice = require('../src/models/DriverInvoice');
const CommissionPayment = require('../src/models/CommissionPayment');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const StaffActivity = require('../src/models/StaffActivity');
const DeletedAccount = require('../src/models/DeletedAccount');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { deleteAccount } = require('../src/services/accountDeletion');
const {
  DELETED_ACCOUNT_RETENTION_MS,
  purgeExpiredDeletedAccounts,
} = require('../src/services/deletedAccounts');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_EMAIL = 'archive-staff@example.test';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const ACCOUNT_PASSWORD = 'Olive!Tree2026#Driver';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_deleted_accounts'));
  await Promise.all([
    Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes(), DeletedAccount.createIndexes(),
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
  app.use('/admin/users', ...gate, require('../src/routes/adminUsers'));
  app.use('/admin/deletion-requests', ...gate, require('../src/routes/adminDeletionRequests'));
  app.use('/admin/deleted-accounts', ...gate, require('../src/routes/adminDeletedAccounts'));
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
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
  for (const name of fs.readdirSync(DOCUMENTS_DIR)) fs.rmSync(path.join(DOCUMENTS_DIR, name), { force: true });
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
async function seedOwner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  return String((await Admin.findOne({ email: OWNER_EMAIL }).lean())._id);
}

let accountCount = 0;
async function seedAccount(role, extra = {}) {
  accountCount += 1;
  return User.create({
    fullName: role === 'provider' ? `سائق محذوف ${accountCount}` : `زبون محذوف ${accountCount}`,
    email: `deleted${accountCount}@example.test`,
    password: await bcrypt.hash(ACCOUNT_PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(83000 + accountCount),
    phoneNumbers: [{ number: `05994300${String(accountCount).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
    sessionVersion: 3,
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
    upload: (driverId, { kind = 'driver_license', file, filename, contentType }) => call('post', `/admin/drivers/documents/${driverId}`)
      .field('kind', kind).field('description', '').attach('file', file, { filename, contentType }),
  };
}

async function createStaff(owner, permissions) {
  const created = await owner.post('/admin/staff', { fullName: 'موظفة الأرشيف', email: STAFF_EMAIL, permissions });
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

/** Waits for the staff log entry written after the answer was sent. */
async function logEntry(predicate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const entry = (await StaffActivity.find({}).lean()).find(predicate);
    if (entry) return entry;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

const storedFiles = () => fs.readdirSync(DOCUMENTS_DIR).sort();

/** A driver with two documents, a support chat and a finished order. */
async function driverWithHistory(owner) {
  const driver = await seedAccount('provider');
  const customer = await seedAccount('customer');
  await owner.upload(driver._id, { file: PNG, filename: 'id.png', contentType: 'image/png', kind: 'identity_document' }).expect(201);
  await owner.upload(driver._id, { file: PDF, filename: 'l.pdf', contentType: 'application/pdf' }).expect(201);
  // Written in the same millisecond, as a quick reply can be.
  const sentAt = new Date();
  await ChatMessage.insertMany([
    { userId: driver._id, sender: 'user', text: 'بدي أحذف حسابي لو سمحت', createdAt: sentAt },
    { userId: driver._id, sender: 'admin', text: 'وصلنا طلبك', createdAt: sentAt },
  ]);
  const order = await Order.create({
    customerId: customer._id,
    providerId: driver._id,
    type: 'product',
    description: 'علبة دواء من صيدلية البيرة',
    phone: customer.phoneNumbers[0].number,
    location: 'شارع القدس، عمارة 4',
    area: 'Al-Bireh',
    status: 'completed',
    price: 25,
    platformCommission: 3,
    acceptedAt: new Date(),
    completedAt: new Date(),
  });
  return { driver, customer, order };
}

// ------------------------------------------------------------------
// Deleting moves the account to the archive
// ------------------------------------------------------------------
test('deleting a driver keeps everything in "حسابات محذوفة" for three months', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { driver } = await driverWithHistory(owner);

  const res = await owner.del(`/admin/drivers/${driver._id}`).expect(200);
  assert.equal(res.body.success, true, res.text);
  assert.match(res.body.message, /حسابات محذوفة/);

  // Out of `users` (the email, phone and ID are free again)...
  assert.equal(await User.countDocuments({ _id: driver._id }), 0);
  assert.equal(await ChatMessage.countDocuments({ userId: driver._id }), 0);
  await User.create({
    fullName: 'شخص جديد',
    email: driver.email,
    password: 'x',
    role: 'customer',
    publicId: driver.publicId,
    phoneNumbers: driver.phoneNumbers,
  });

  // ...and kept, with its files, chat and who deleted it.
  const archive = await DeletedAccount.findOne({ userId: driver._id }).select('+account').lean();
  assert.equal(archive.role, 'provider');
  assert.equal(archive.source, 'drivers_page');
  assert.equal(archive.deletedBy.isOwner, true);
  assert.equal(archive.account.email, driver.email);
  assert.ok(await bcrypt.compare(ACCOUNT_PASSWORD, archive.account.password));
  assert.equal(archive.documents.length, 2);
  assert.equal(archive.supportMessages.length, 2);
  assert.equal(archive.commissionDue, 3);
  assert.equal(archive.purgeAt.getTime() - archive.deletedAt.getTime(), DELETED_ACCOUNT_RETENTION_MS);
  assert.equal(DELETED_ACCOUNT_RETENTION_MS, 90 * 24 * 60 * 60 * 1000);
  assert.equal(storedFiles().length, 2);
});

test('a deletion request and the customers page archive the account too', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const customer = await seedAccount('customer');
  const requester = await seedAccount('customer');
  const deletionRequest = await AccountDeletionRequest.create({
    userId: requester._id, role: 'customer', fullName: requester.fullName, email: requester.email, publicId: requester.publicId,
  });

  await owner.del(`/admin/users/${customer._id}`).expect(200);
  const approved = await owner.post(`/admin/deletion-requests/${deletionRequest._id}/approve`).expect(200);
  assert.equal(approved.body.success, true, approved.text);

  const sources = Object.fromEntries(
    (await DeletedAccount.find({}).lean()).map((archive) => [String(archive.userId), archive.source]),
  );
  assert.deepEqual(sources, {
    [String(customer._id)]: 'users_page',
    [String(requester._id)]: 'deletion_request',
  });
});

test('if the archive cannot be written, nothing is deleted', async () => {
  const driver = await seedAccount('provider');
  const original = DeletedAccount.create;
  DeletedAccount.create = async () => { throw new Error('archive write failed'); };
  try {
    await assert.rejects(deleteAccount(await User.findById(driver._id)), /archive write failed/);
  } finally {
    DeletedAccount.create = original;
  }
  assert.equal(await User.countDocuments({ _id: driver._id }), 1);
});

// ------------------------------------------------------------------
// The page: tabs, search, details, documents
// ------------------------------------------------------------------
test('the list has a tab per kind, the usual search, and never the stored account', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const driver = await seedAccount('provider');
  const customers = [await seedAccount('customer'), await seedAccount('customer')];
  for (const account of [driver, ...customers]) await deleteAccount(await User.findById(account._id));

  const drivers = await owner.get('/admin/deleted-accounts?role=provider').expect(200);
  assert.deepEqual(drivers.body.counts, { customer: 2, provider: 1, store: 0 });
  assert.deepEqual(drivers.body.accounts.map((row) => row.fullName), [driver.fullName]);
  assert.equal(drivers.body.accounts[0].daysLeft, 90);
  assert.doesNotMatch(drivers.text, /password|\$2[aby]\$/);

  const search = async (q) => (await owner.get(`/admin/deleted-accounts?role=customer&q=${encodeURIComponent(q)}`).expect(200))
    .body.accounts.map((row) => row.fullName);
  const target = customers[1];
  assert.deepEqual(await search(target.fullName), [target.fullName]);
  assert.deepEqual(await search(target.email.toUpperCase()), [target.fullName]);
  assert.deepEqual(await search(`#${target.publicId}`), [target.fullName]);
  // The number written another way.
  assert.deepEqual(await search(`+970 ${target.phoneNumbers[0].number.slice(1)}`), [target.fullName]);
  assert.deepEqual(await search('لا أحد'), []);
});

test('the details show everything that was theirs; the commission only with the money permission', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { driver } = await driverWithHistory(owner);
  await CommissionPayment.create({ driverId: driver._id, amount: 12, paidAt: new Date('2026-11-15T10:00:00Z') });
  await owner.del(`/admin/drivers/${driver._id}`).expect(200);
  const archive = await DeletedAccount.findOne({ userId: driver._id }).lean();

  const res = await owner.get(`/admin/deleted-accounts/${archive._id}`).expect(200);
  const details = res.body.account;
  assert.equal(details.personal.email, driver.email);
  assert.deepEqual(details.personal.phones, [{ number: driver.phoneNumbers[0].number, primary: true }]);
  assert.equal(details.documents.length, 2);
  assert.equal(details.orders.total, 1);
  assert.deepEqual(details.orders.statusCounts, { completed: 1 });
  assert.deepEqual(details.supportMessages.map((m) => m.sender), ['user', 'admin']);
  assert.equal(details.commission.due, 3);
  assert.equal(details.commission.lastPayment.amount, 12);
  assert.doesNotMatch(res.text, /password|\$2[aby]\$|storageKey/);

  // Each document opens (and downloads).
  const image = details.documents.find((d) => d.contentType === 'image/png');
  const file = await owner.get(`/admin/deleted-accounts/${archive._id}/documents/${image.id}`).expect(200);
  assert.equal(file.headers['content-type'], 'image/png');
  const download = await owner.get(`/admin/deleted-accounts/${archive._id}/documents/${image.id}?download=1`).expect(200);
  assert.match(download.headers['content-disposition'], /^attachment/);

  // A member of staff without "رؤية أرباح المنصة" sees the rest.
  const { staff } = await createStaff(owner, ['deletedAccounts.view']);
  const plain = await staff.get(`/admin/deleted-accounts/${archive._id}`).expect(200);
  assert.equal(plain.body.account.commission, undefined);
  assert.equal(plain.body.account.documents.length, 2);
});

// ------------------------------------------------------------------
// Restore
// ------------------------------------------------------------------
test('restoring brings the account back as it was; old sign-ins stop working', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { driver } = await driverWithHistory(owner);
  await owner.del(`/admin/drivers/${driver._id}`).expect(200);
  const archive = await DeletedAccount.findOne({ userId: driver._id }).lean();

  const res = await owner.post(`/admin/deleted-accounts/${archive._id}/restore`).expect(200);
  assert.equal(res.body.success, true, res.text);

  const restored = await User.findById(driver._id).select('+password +providerDocuments').lean();
  assert.equal(restored.email, driver.email);
  assert.equal(restored.publicId, driver.publicId);
  assert.ok(await bcrypt.compare(ACCOUNT_PASSWORD, restored.password), 'same password');
  assert.equal(restored.sessionVersion, 4);
  assert.equal(restored.providerDocuments.length, 2);
  assert.equal(await ChatMessage.countDocuments({ userId: driver._id }), 2);
  assert.equal(await DeletedAccount.countDocuments({}), 0);
  assert.equal(storedFiles().length, 2);

  // Already restored: gone from the page.
  await owner.post(`/admin/deleted-accounts/${archive._id}/restore`).expect(404);
});

test('an account whose phone is used by someone new is not restored', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const customer = await seedAccount('customer');
  await deleteAccount(await User.findById(customer._id));
  const phone = customer.phoneNumbers[0].number;
  await seedAccount('customer', { phoneNumbers: [{ number: phone, primary: true }] });
  const archive = await DeletedAccount.findOne({ userId: customer._id }).lean();

  const res = await owner.post(`/admin/deleted-accounts/${archive._id}/restore`).expect(409);
  assert.equal(res.body.code, 'PHONE_TAKEN');
  assert.equal(res.body.message, `لا يمكن الاسترجاع: رقم الهاتف ${phone} مستخدم في حساب آخر الآن.`);
  assert.equal(await User.countDocuments({ _id: customer._id }), 0);
  assert.equal(await DeletedAccount.countDocuments({}), 1);
});

// ------------------------------------------------------------------
// Purge: "حذف نهائي" and after three months
// ------------------------------------------------------------------
test('deleting for good leaves no name, phone, chat or file; the figures stay', async () => {
  const ownerId = await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const { driver, customer, order } = await driverWithHistory(owner);
  await OrderChatMessage.create({
    orderId: order._id, customerId: customer._id, providerId: driver._id, sender: 'provider', text: 'وصلت', expiresAt: new Date(Date.now() + 86400000),
  });
  await Rating.create({ orderId: order._id, customerId: customer._id, providerId: driver._id, rating: 5, comment: 'ممتاز' });
  await CustomerRating.create({ orderId: order._id, customerId: customer._id, providerId: driver._id, rating: 4, comment: 'زبون محترم' });
  await Report.create({
    reportId: 'RPT-1', reportType: 'driver', reporter: customer.fullName, reporterId: customer._id,
    reportedPublicId: driver.publicId, reportedUserId: driver._id, category: 'تأخير', content: 'تأخر',
  });
  await DriverInvoice.create({
    number: 1, code: 'INV-1', driverId: driver._id, issuedAt: new Date(), periodTo: new Date(),
    driver: { name: driver.fullName, publicId: driver.publicId, phone: driver.phoneNumbers[0].number, governorate: 'رام الله والبيرة', area: 'Al-Bireh' },
    orders: [{ orderId: order._id, customerName: customer.fullName, customerPublicId: customer.publicId, price: 25, commission: 3 }],
    commission: 3,
  });
  await CommissionPayment.create({ driverId: driver._id, amount: 3 });

  // The driver is deleted; the customer, deleted later, is purged too.
  await owner.del(`/admin/drivers/${driver._id}`).expect(200);
  await owner.del(`/admin/users/${customer._id}`).expect(200);
  const driverArchive = await DeletedAccount.findOne({ userId: driver._id }).lean();
  const customerArchive = await DeletedAccount.findOne({ userId: customer._id }).lean();
  await owner.get(`/admin/deleted-accounts/${driverArchive._id}`).expect(200);
  assert.ok(await logEntry((entry) => entry.action === 'فتح تفاصيل حساب محذوف'));

  const res = await owner.del(`/admin/deleted-accounts/${driverArchive._id}`).expect(200);
  assert.equal(res.body.success, true, res.text);
  await owner.del(`/admin/deleted-accounts/${customerArchive._id}`).expect(200);

  assert.equal(await DeletedAccount.countDocuments({}), 0);
  assert.deepEqual(storedFiles(), []);
  assert.equal(await OrderChatMessage.countDocuments({}), 0);
  assert.equal(await Rating.countDocuments({}), 0, 'ratings of the driver go');
  assert.equal(await CustomerRating.countDocuments({}), 0, 'ratings of the customer go');
  assert.equal(await Report.countDocuments({}), 0);

  // The order, the invoice and the payment stay, amounts and dates only.
  const kept = await Order.findById(order._id).lean();
  assert.equal(kept.price, 25);
  assert.equal(kept.platformCommission, 3);
  assert.equal(kept.phone, '');
  assert.equal(kept.location, '');
  assert.equal(kept.description, '—');
  const invoice = await DriverInvoice.findOne({}).lean();
  assert.equal(invoice.commission, 3);
  assert.deepEqual(
    { ...invoice.driver },
    { name: 'حساب محذوف', publicId: '', phone: '', governorate: '', area: '' },
  );
  assert.equal(invoice.orders[0].customerName, 'حساب محذوف');
  assert.equal(invoice.orders[0].customerPublicId, '');
  assert.equal(await CommissionPayment.countDocuments({ driverId: driver._id }), 1);

  // The staff log keeps what was done, not to whom.
  await logEntry((entry) => entry.action === 'حذف حساب نهائياً' && entry.actorId === ownerId);
  const log = JSON.stringify(await StaffActivity.find({}).lean());
  for (const personal of [driver.fullName, customer.fullName, driver.email, driver.phoneNumbers[0].number, customer.publicId]) {
    assert.ok(!log.includes(personal), `${personal} is still in the staff log`);
  }
});

test('the sweep purges only the accounts deleted more than three months ago', async () => {
  const old = await seedAccount('customer');
  const recent = await seedAccount('customer');
  await deleteAccount(await User.findById(old._id));
  await deleteAccount(await User.findById(recent._id));
  await DeletedAccount.updateOne({ userId: old._id }, { $set: { purgeAt: new Date(Date.now() - 1000) } });

  assert.equal(await purgeExpiredDeletedAccounts(), 1);
  assert.deepEqual(
    (await DeletedAccount.find({}).lean()).map((archive) => String(archive.userId)),
    [String(recent._id)],
  );
});

// ------------------------------------------------------------------
// Permissions
// ------------------------------------------------------------------
test('opening the page and restoring or deleting for good are separate permissions', async () => {
  await seedOwner();
  const owner = await browser(OWNER_EMAIL, OWNER_PASSWORD);
  const customer = await seedAccount('customer');
  await deleteAccount(await User.findById(customer._id));
  const archive = await DeletedAccount.findOne({}).lean();

  const { staff } = await createStaff(owner, ['deletedAccounts.view']);
  await staff.get('/admin/deleted-accounts?role=customer').expect(200);
  await staff.get(`/admin/deleted-accounts/${archive._id}`).expect(200);
  await staff.post(`/admin/deleted-accounts/${archive._id}/restore`).expect(403);
  await staff.del(`/admin/deleted-accounts/${archive._id}`).expect(403);
  assert.equal(await DeletedAccount.countDocuments({}), 1);
  // The menu item is there for this account.
  assert.match(staff.html, /data-page="deleted-accounts"/);

  await Admin.deleteOne({ email: STAFF_EMAIL });
  const { staff: other } = await createStaff(owner, ['users.view']);
  await other.get('/admin/deleted-accounts?role=customer').expect(403);
  await other.get(`/admin/deleted-accounts/${archive._id}`).expect(403);
});
