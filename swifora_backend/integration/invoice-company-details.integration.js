// The company's tax details on every invoice (the owner, 2026-12-12): the
// name, the licensed dealer number and the address, saved in the
// dashboard's settings and shown on driver and store invoices. Each invoice
// keeps the details it was issued with; invoices issued before them show
// the current ones; with none set, invoices carry nothing of them.
// Real sign-in, CSRF and permission checks, real routes, in-memory MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-company';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-company';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-company';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreInvoice = require('../src/models/StoreInvoice');
const DriverInvoice = require('../src/models/DriverInvoice');
const CommissionSetting = require('../src/models/CommissionSetting');
const StaffActivity = require('../src/models/StaffActivity');
const Counter = require('../src/models/Counter');
const Notification = require('../src/models/Notification');
const AppFeature = require('../src/models/AppFeature');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');
const { setStoresEnabled } = require('../src/services/storeFeature');
const { issueDriverInvoice } = require('../src/services/driverInvoices');
const { adjustStoreBalance, recordStorePayment } = require('../src/services/storeBilling');

const OWNER_EMAIL = 'owner@company.example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';
const PASSWORD = 'Olive!Branch2026#Account';
const RAMALLAH = 'رام الله والبيرة';

const DETAILS = {
  companyName: 'سويفورا دليفري م.خ.م',
  companyDealerNumber: '562345678',
  companyAddress: 'رام الله — شارع الإرسال',
};
const SHOWN = { name: DETAILS.companyName, dealerNumber: DETAILS.companyDealerNumber, address: DETAILS.companyAddress };

let replSet;
let app;

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_invoice_company'));
  await Promise.all([
    Admin, User, Store, StoreSection, StoreBillingEntry, StoreInvoice, DriverInvoice, StaffActivity, AppFeature,
  ].map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {}, except: () => ({ emit: () => {} }) }),
    in: () => ({ emit: () => {}, disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
  app.use('/admin/account-reports', ...gate, require('../src/routes/adminAccountReports'));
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
  setEmailDomainLookupForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all([
    Admin, User, Store, StoreSection, StoreBillingEntry, StoreInvoice, DriverInvoice, CommissionSetting,
    StaffActivity, Counter, Notification, AppFeature,
  ].map((model) => model.collection.deleteMany({})));
  await setStoresEnabled(true);
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.31.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

async function browser(email, password) {
  const agent = request.agent(app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  const res = await agent.post('/admin/login').type('form').send({ identifier: email, password, _csrf: csrf });
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body, withToken = true) => {
    let req = agent[method](url).set('Accept', 'application/json');
    if (withToken) req = req.set('x-csrf-token', token);
    if (body !== undefined) req = req.send(body);
    return req;
  };
  return {
    html: page.text,
    get: (url) => call('get', url),
    page: (url) => agent.get(url).set('Accept', 'text/html'),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
    putWithoutToken: (url, body = {}) => call('put', url, body, false),
  };
}

async function owner() {
  await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
  assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  return browser(OWNER_EMAIL, OWNER_PASSWORD);
}

let staffCount = 0;
async function staffWith(ownerBrowser, permissions) {
  staffCount += 1;
  const email = `staff${staffCount}@company.example.test`;
  const created = await ownerBrowser.post('/admin/staff', { fullName: `موظف ${staffCount}`, email, permissions });
  assert.equal(created.body.success, true, created.text);
  const temporary = created.body.temporaryPassword;
  const first = await browser(email, temporary);
  const changed = await first.post('/admin/reset-password', {
    currentPassword: temporary, newPassword: STAFF_PASSWORD, confirmPassword: STAFF_PASSWORD,
  });
  assert.equal(changed.body.success, true, changed.text);
  return browser(email, STAFF_PASSWORD);
}

async function lastLog(action) {
  // The log line is written when the response finishes.
  for (let i = 0; i < 40; i += 1) {
    const entry = await StaffActivity.findOne({ action }).sort({ at: -1 }).lean();
    if (entry) return entry;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return null;
}

let accountCount = 0;
async function account(role) {
  accountCount += 1;
  const email = `${role}${accountCount}@company.example.test`;
  const user = await User.create({
    fullName: `حساب ${accountCount}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(93000 + accountCount),
    phoneNumbers: [{ number: `05996100${String(accountCount).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, login.text);
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { user, as };
}

async function openStore() {
  const section = await StoreSection.create({ name: 'مطاعم' });
  const { user, as } = await account('store');
  const store = await Store.create({
    userId: user._id,
    name: 'مطعم الزيتون',
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open: true,
  });
  return { store, as };
}

/** A driver invoice issued now (through the payment's own service). */
async function driverInvoiceNow(driverId) {
  const invoice = await issueDriverInvoice({ driverId, previous: {}, periodTo: new Date(), paidAmount: 5 });
  assert.ok(invoice, 'the invoice was issued');
  return String(invoice._id);
}

/** A driver invoice stored before this feature: no company in it at all. */
async function oldDriverInvoice(driverId) {
  const { insertedId } = await DriverInvoice.collection.insertOne({
    number: 900, code: 'INV-000900', driverId, driver: { name: 'سائق', publicId: '1' },
    issuedAt: new Date('2026-11-01T10:00:00Z'), periodTo: new Date('2026-11-01T10:00:00Z'), orders: [],
  });
  return String(insertedId);
}

/** A store invoice issued now: something owed, then paid in full. */
async function storeInvoiceNow(storeId) {
  await adjustStoreBalance(storeId, { amount: 10, note: 'رسوم تجريبية' });
  const paid = await recordStorePayment({ storeId, method: 'manual_admin' });
  return String(paid.invoice._id);
}

const driverCopy = async (driver, id) => (await driver.as(request(app).get(`/api/provider/invoices/${id}`)).expect(200)).body.invoice;
const storeCopy = async (store, id) => (await store.as(request(app).get(`/api/stores/me/billing/invoices/${id}`)).expect(200)).body.invoice;

// ------------------------------------------------------------------
// Saving the details
// ------------------------------------------------------------------
test('the owner saves the details with the CSRF token; they are read back trimmed, and the change is logged', async () => {
  const boss = await owner();
  assert.match(boss.html, /id="companyDetailsForm"/);

  const empty = await boss.get('/admin/api/company-details').expect(200);
  assert.deepEqual(empty.body, { success: true, details: { name: '', dealerNumber: '', address: '' } });

  // Without the CSRF token: refused, nothing saved.
  const forged = await boss.putWithoutToken('/admin/api/company-details', DETAILS);
  assert.equal(forged.status, 403);
  assert.equal((await CommissionSetting.findOne({ key: 'platform' }).lean())?.companyName || '', '');

  const saved = await boss.put('/admin/api/company-details', {
    companyName: `  ${DETAILS.companyName}  `,
    companyDealerNumber: ' 562 345 678 ',
    companyAddress: DETAILS.companyAddress,
  }).expect(200);
  assert.equal(saved.body.success, true);
  assert.deepEqual(saved.body.details, SHOWN);
  assert.deepEqual((await boss.get('/admin/api/company-details').expect(200)).body.details, SHOWN);

  const setting = await CommissionSetting.findOne({ key: 'platform' }).lean();
  assert.equal(setting.companyName, DETAILS.companyName);
  assert.equal(setting.companyDealerNumber, '562345678');
  assert.equal(setting.companyAddress, DETAILS.companyAddress);
  // The commission settings on the same document are untouched.
  assert.equal(setting.vatPercent, 16);

  const entry = await lastLog('تغيير بيانات الشركة على الفواتير');
  assert.ok(entry, 'the change is in the staff log');
  assert.equal(entry.success, true);
  assert.equal(entry.permission, 'commissions.settings');
  assert.match(entry.message, /اسم الشركة من «—» إلى «سويفورا دليفري م\.خ\.م»/);
  assert.match(entry.message, /رقم المشتغل المرخص من «—» إلى «562345678»/);
  const labels = entry.details.map((detail) => detail.label);
  assert.ok(labels.includes('اسم الشركة'));
  assert.ok(labels.includes('رقم المشتغل المرخص'));
  assert.ok(labels.includes('عنوان الشركة'));

  // Emptied again: all three cleared.
  const cleared = await boss.put('/admin/api/company-details', {
    companyName: '', companyDealerNumber: '', companyAddress: '   ',
  }).expect(200);
  assert.deepEqual(cleared.body.details, { name: '', dealerNumber: '', address: '' });
});

test('a wrong dealer number or a too long name or address is refused and nothing changes', async () => {
  const boss = await owner();
  await boss.put('/admin/api/company-details', DETAILS).expect(200);

  for (const [body, field] of [
    [{ ...DETAILS, companyDealerNumber: '12345' }, 'companyDealerNumber'],
    [{ ...DETAILS, companyDealerNumber: '56234567X' }, 'companyDealerNumber'],
    [{ ...DETAILS, companyName: 'ش'.repeat(121) }, 'companyName'],
    [{ ...DETAILS, companyAddress: 'ع'.repeat(201) }, 'companyAddress'],
  ]) {
    const res = await boss.put('/admin/api/company-details', body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
    assert.equal(res.body.success, false);
    assert.equal(res.body.field, field);
    assert.ok(res.body.message);
  }
  assert.deepEqual((await boss.get('/admin/api/company-details').expect(200)).body.details, SHOWN);
});

test('settings.view reads the details; only commissions.settings changes them', async () => {
  const boss = await owner();
  await boss.put('/admin/api/company-details', DETAILS).expect(200);

  const viewer = await staffWith(boss, ['settings.view']);
  assert.deepEqual((await viewer.get('/admin/api/company-details').expect(200)).body.details, SHOWN);
  const refused = await viewer.put('/admin/api/company-details', { ...DETAILS, companyName: 'غيره' });
  assert.equal(refused.status, 403);
  assert.equal((await CommissionSetting.findOne({ key: 'platform' }).lean()).companyName, DETAILS.companyName);
  const attempt = await lastLog('تغيير بيانات الشركة على الفواتير');
  assert.ok(attempt);

  const editor = await staffWith(boss, ['commissions.settings']);
  await editor.get('/admin/api/company-details').expect(200);
  const changed = await editor.put('/admin/api/company-details', { ...DETAILS, companyName: 'شركة أخرى' }).expect(200);
  assert.equal(changed.body.details.name, 'شركة أخرى');

  const neither = await staffWith(boss, ['drivers.view']);
  assert.equal((await neither.get('/admin/api/company-details')).status, 403);
});

// ------------------------------------------------------------------
// On the invoices
// ------------------------------------------------------------------
test('driver invoices: nothing while empty; the details when set, frozen at issue; older invoices show the current ones', async () => {
  const boss = await owner();
  const driver = await account('provider');
  const old = await oldDriverInvoice(driver.user._id);

  // Nothing set: the app's copy has no company, the printed page no block.
  const plain = await driverInvoiceNow(driver.user._id);
  assert.equal('company' in await driverCopy(driver, plain), false);
  assert.equal('company' in await driverCopy(driver, old), false);
  const plainPage = await boss.page(`/admin/account-reports/invoices/${plain}`).expect(200);
  assert.doesNotMatch(plainPage.text, /company-details|رقم المشتغل المرخص/);

  await boss.put('/admin/api/company-details', DETAILS).expect(200);
  const issued = await driverInvoiceNow(driver.user._id);
  assert.deepEqual((await driverCopy(driver, issued)).company, SHOWN);
  assert.deepEqual((await DriverInvoice.findById(issued).lean()).company, SHOWN);
  // Issued before the details existed: the current ones.
  assert.deepEqual((await driverCopy(driver, old)).company, SHOWN);
  assert.deepEqual((await driverCopy(driver, plain)).company, SHOWN);
  const page = await boss.page(`/admin/account-reports/invoices/${issued}`).expect(200);
  assert.match(page.text, /class="company-details"/);
  assert.match(page.text, /رقم المشتغل المرخص: <span dir="ltr">562345678<\/span>/);

  // Changed later: the issued invoice keeps what it was issued with.
  await boss.put('/admin/api/company-details', { ...DETAILS, companyAddress: 'نابلس' }).expect(200);
  assert.equal((await driverCopy(driver, issued)).company.address, DETAILS.companyAddress);
  assert.equal((await driverCopy(driver, old)).company.address, 'نابلس');
  const next = await driverInvoiceNow(driver.user._id);
  assert.equal((await driverCopy(driver, next)).company.address, 'نابلس');
});

test('store invoices: nothing while empty; the details when set, frozen at issue, in the app and the dashboard', async () => {
  const boss = await owner();
  const { store, as } = await openStore();
  const shop = { as };

  const plain = await storeInvoiceNow(store._id);
  assert.equal('company' in await storeCopy(shop, plain), false);
  const plainAdmin = await boss.get(`/admin/stores/${store._id}/billing/invoices/${plain}`).expect(200);
  assert.equal('company' in plainAdmin.body.invoice, false);

  await boss.put('/admin/api/company-details', DETAILS).expect(200);
  const issued = await storeInvoiceNow(store._id);
  assert.deepEqual((await storeCopy(shop, issued)).company, SHOWN);
  assert.deepEqual((await boss.get(`/admin/stores/${store._id}/billing/invoices/${issued}`).expect(200)).body.invoice.company, SHOWN);
  // Issued while empty: the current details.
  assert.deepEqual((await storeCopy(shop, plain)).company, SHOWN);

  await boss.put('/admin/api/company-details', { ...DETAILS, companyName: 'الاسم الجديد' }).expect(200);
  assert.equal((await storeCopy(shop, issued)).company.name, DETAILS.companyName);
  assert.equal((await storeCopy(shop, plain)).company.name, 'الاسم الجديد');
});
