// One phone number and one email, one account (the owner, 2026-12-23;
// services/accountIdentity.js): whatever the account is (customer, driver,
// store, or a sign-up waiting for review) and whichever way it is made or
// changed. Real routes on a real MongoDB (in-memory replica set).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_VERIFICATION = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-one-account';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-one-account';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-one-account';
process.env.GOOGLE_OAUTH_CLIENT_IDS = 'web-client.apps.googleusercontent.com';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const StoreSection = require('../src/models/StoreSection');
const PendingProvider = require('../src/models/PendingProvider');
const PendingStore = require('../src/models/PendingStore');
const DeletedAccount = require('../src/models/DeletedAccount');
const IdentityLock = require('../src/models/IdentityLock');
const DemoKit = require('../src/models/DemoKit');
const { deleteAccount } = require('../src/services/accountDeletion');
const { emailKey, identityHold } = require('../src/services/accountIdentity');
const { createKit } = require('../src/services/demoKits');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');
const { setGoogleTokenVerifierForTests } = require('../src/services/googleSignIn');

const MODELS = [
  User, Order, Store, StoreOrder, StoreSection, PendingProvider, PendingStore, DeletedAccount, IdentityLock, DemoKit,
];
const PASSWORD = 'Cedar!River2026#Strong';
const GOVERNORATE = 'رام الله والبيرة';
const AREA = 'Al-Bireh';
const PHONE = '0599410001';
const ROLES = ['customer', 'provider', 'store'];

let replSet;
let app;
let section;
let ip = 0;
const from = () => { ip += 1; return `10.7.${ip >> 8}.${ip & 255}`; };

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  setGoogleTokenVerifierForTests(async (idToken) => JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()));
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_one_account'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {}, fetchSockets: async () => [] }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/middleware/auth'), require('../src/routes/users'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/orders', require('../src/routes/orders'));
  // Stand-in for the dashboard's session: the owner.
  app.use('/admin', (req, res, next) => {
    req.adminUser = { id: String(new mongoose.Types.ObjectId()), isOwner: true, permissions: [] };
    req.session = { admin: { id: req.adminUser.id, role: 'admin' } };
    next();
  }, require('../src/middleware/requireAdminPermission'));
  app.use('/admin/users', require('../src/routes/adminUsers'));
  app.use('/admin/drivers', require('../src/routes/adminDrivers'));
  app.use('/admin/stores', require('../src/routes/adminStores'));
  app.use('/admin/deleted-accounts', require('../src/routes/adminDeletedAccounts'));
});

after(async () => {
  setEmailDomainLookupForTests(null);
  setGoogleTokenVerifierForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
  section = await StoreSection.create({ name: 'مطاعم' });
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let n = 0;
/** The app's sign-up of each kind. */
function signUp(role, { email = `new${n += 1}@example.test`, phone = PHONE } = {}) {
  if (role === 'store') {
    return request(app).post('/api/stores/register').set('X-Forwarded-For', from()).send({
      ownerName: 'صاحب المتجر', email, password: PASSWORD, storeName: 'مطعم الزيتون', description: '', phone,
      governorate: GOVERNORATE, area: AREA, lat: 31.9038, lng: 35.2034, privacyPolicy: 'true', sectionId: String(section._id),
    });
  }
  return request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'صاحب الحساب', email, phone, password: PASSWORD, role, area: AREA, governorate: GOVERNORATE, privacyPolicy: true,
  });
}

/** A live account of [role], made directly. */
async function account(role, { email = `live${n += 1}@example.test`, phone = PHONE, ...extra } = {}) {
  n += 1;
  const user = await User.create({
    fullName: 'صاحب الحساب', email, password: await bcrypt.hash(PASSWORD, 4), role, status: 'active',
    area: AREA, governorate: GOVERNORATE, publicId: String(70000 + n), verified: true,
    phoneNumbers: phone ? [{ number: phone, primary: true }] : [], ...extra,
  });
  if (role === 'store') {
    user.store = await Store.create({
      userId: user._id, name: `متجر ${n}`, sectionId: section._id, phone, governorate: GOVERNORATE, area: AREA,
      location: { lat: 31.9038, lng: 35.2034 }, open: true,
    });
  }
  return user;
}

async function signedIn(user) {
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(login.status, 200, login.text);
  return (method, url, body) => request(app)[method](url)
    .set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from()).send(body);
}

const team = (method, url, body = {}) => request(app)[method](url).set('Accept', 'application/json').send(body);

/** Everyone holding [phone], in accounts and waiting sign-ups. */
async function holders(phone = PHONE) {
  const forms = [phone, `+970${phone.slice(1)}`, `+972${phone.slice(1)}`];
  return await User.countDocuments({ 'phoneNumbers.number': { $in: forms } })
    + await PendingProvider.countDocuments({ phone: { $in: forms } })
    + await PendingStore.countDocuments({ phone: { $in: forms } });
}

const googleToken = (claims) => `fake.${Buffer.from(JSON.stringify({
  iss: 'https://accounts.google.com', aud: 'web-client.apps.googleusercontent.com', email_verified: true, ...claims,
})).toString('base64url')}.signature`;
const google = (claims, role = 'customer') => request(app).post('/api/auth/google').set('X-Forwarded-For', from())
  .send({ idToken: googleToken(claims), role });

// ------------------------------------------------------------------
// Signing up
// ------------------------------------------------------------------
for (const first of ROLES) {
  for (const second of ROLES) {
    test(`a ${first}'s number and email open no ${second} account`, async () => {
      const made = await signUp(first, { email: 'one@example.test' });
      assert.equal(made.status, 201, made.text);

      // The number, however it is written, with another email.
      for (const phone of [PHONE, '+970599410001', '00972 599-410-001', '٠٥٩٩٤١٠٠٠١']) {
        const res = await signUp(second, { phone });
        assert.equal(res.status, 409, `${phone}: ${res.text}`);
        assert.equal(res.body.code, 'PHONE_IN_USE');
      }
      // The email with another number.
      const mail = await signUp(second, { email: 'One@Example.test', phone: '0599410002' });
      assert.equal(mail.status, 400, mail.text);
      assert.equal(await holders(), 1);
      assert.equal(await holders('0599410002'), 0);
      // Another person signs up as always.
      const other = await signUp(second, { phone: '0599410003' });
      assert.equal(other.status, 201, other.text);
    });
  }
}

test('the same number and email sent from many phones at the same moment open one account', async () => {
  const phones = await Promise.all(Array.from({ length: 9 }, (_, i) => signUp(ROLES[i % 3])));
  assert.deepEqual(phones.map((res) => res.status).sort(), [201, ...Array(8).fill(409)], phones.map((r) => r.text).join('\n'));
  assert.equal(await holders(), 1);

  const mails = await Promise.all(Array.from({ length: 9 }, (_, i) => signUp(ROLES[i % 3], {
    email: 'race@example.test', phone: `05994200${String(10 + i)}`,
  })));
  assert.deepEqual(mails.map((res) => res.status).sort(), [201, ...Array(8).fill(400)], mails.map((r) => r.text).join('\n'));
  assert.equal(await IdentityLock.countDocuments(), 0, 'nothing stays held');
});

test('a mailbox written another way is the same email', async () => {
  assert.equal(emailKey('Moh.Ammad+x@GoogleMail.com'), 'mohammad@gmail.com');
  assert.equal(emailKey('moh.ammad@example.test'), 'moh.ammad@example.test');
  await signUp('customer', { email: 'moh.ammad@gmail.com' }).expect(201);
  for (const email of ['mohammad@gmail.com', 'm.o.hammad@gmail.com', 'mohammad+2@gmail.com', 'moh.ammad@googlemail.com']) {
    const res = await signUp('provider', { email, phone: '0599410002' });
    assert.equal(res.status, 400, `${email}: ${res.text}`);
  }
  // Near, but somebody else.
  for (const [i, email] of ['mohammad2@gmail.com', 'xmohammad@gmail.com', 'mohammad@outlook.com'].entries()) {
    const res = await signUp('customer', { email, phone: `059941001${i}` });
    assert.equal(res.status, 201, `${email}: ${res.text}`);
  }
});

test('Google: the same mailbox or number opens no second account', async () => {
  await signUp('provider', { email: 'moh.ammad@gmail.com' }).expect(201);
  await signUp('store', { email: 'shop@example.test', phone: '0599410005' }).expect(201);
  const live = await account('customer', { email: 'live.one@gmail.com', phone: '0599410006' });

  const otherSpelling = await google({ sub: 'g-1', email: 'liveone@gmail.com', name: 'Live One' });
  assert.equal(otherSpelling.status, 409, otherSpelling.text);
  assert.match(otherSpelling.body.error, new RegExp(live.email.replace('.', '\\.')));
  const waitingStore = await google({ sub: 'g-2', email: 'shop@example.test', name: 'Shop' });
  assert.equal(waitingStore.status, 409, waitingStore.text);
  assert.equal(waitingStore.body.code, 'EMAIL_PENDING');

  const fresh = await google({ sub: 'g-3', email: 'fresh@example.test', name: 'Fresh One' }).expect(200);
  const complete = (body) => request(app).post('/api/auth/google/complete').set('X-Forwarded-For', from())
    .send({ registrationToken: fresh.body.registrationToken, privacyPolicy: true, ...body });
  const taken = await complete({ phone: PHONE });
  assert.equal(taken.status, 409, taken.text);
  assert.equal(taken.body.code, 'PHONE_IN_USE');
  await complete({}).expect(201);
});

test('a deleted account gives its number and email back; a frozen one keeps them', async () => {
  const gone = await account('customer', { email: 'gone@example.test' });
  await User.updateOne({ _id: gone._id }, { $set: { status: 'blocked' } });
  await signUp('provider').expect(409);
  await deleteAccount(await User.findById(gone._id));
  await signUp('provider', { email: 'gone@example.test' }).expect(201);
});

// ------------------------------------------------------------------
// In the app
// ------------------------------------------------------------------
test('a first order cannot bring an account a number that another one has', async () => {
  await account('provider');
  const { store } = await account('store', { phone: '0599410008' });
  const customer = await account('customer', { phone: '' });
  const call = await signedIn(customer);
  const order = (phone) => call('post', '/api/orders', { type: 'product', description: 'خبز', location: 'الشارع الرئيسي', phone });
  const storeOrder = (phone) => call('post', '/api/store-orders', {
    storeId: String(store._id), description: 'شاورما', location: 'الشارع الرئيسي', phone,
  });

  for (const send of [order, storeOrder]) {
    const refused = await send(PHONE);
    assert.equal(refused.status, 409, refused.text);
    assert.equal(refused.body.code, 'PHONE_IN_USE');
  }
  assert.equal(await Order.countDocuments() + await StoreOrder.countDocuments(), 0);

  // Its own number: the order goes, and the number is the account's now.
  const sent = await order('0599410009');
  assert.equal(sent.status, 201, sent.text);
  assert.deepEqual((await User.findById(customer._id).lean()).phoneNumbers.map((p) => p.number), ['0599410009']);
  await signUp('provider', { phone: '0599410009' }).expect(409);
  // An account with a number orders for someone else with theirs, as before.
  const forOther = await order(PHONE);
  assert.equal(forOther.status, 201, forOther.text);
});

test('«phones» and the email change take nothing another account has', async () => {
  await account('provider', { email: 'driver@example.test' });
  const customer = await account('customer', { phone: '0599410002' });
  const call = await signedIn(customer);
  assert.equal((await call('post', '/api/users/phones', { number: '+970599410001' })).body.code, 'PHONE_IN_USE');
  assert.equal((await call('put', '/api/users/phones', { number: '0599410002', newNumber: PHONE })).body.code, 'PHONE_IN_USE');
  const email = await call('put', '/api/users/email', {
    currentPassword: PASSWORD, newEmail: 'driver@example.test', confirmEmail: 'driver@example.test',
  });
  assert.equal(email.status, 409, email.text);
  assert.equal(email.body.code, 'EMAIL_IN_USE');
  await call('post', '/api/users/phones', { number: '0599410003' }).expect(200);
  assert.equal(await holders(), 1);
});

// ------------------------------------------------------------------
// In the dashboard
// ------------------------------------------------------------------
const driverForm = (fields) => ({
  driverName: 'سائق جديد', driverEmail: 'added@example.test', driverPhone: PHONE, driverGovernorate: GOVERNORATE,
  driverArea: AREA, driverPassword: PASSWORD, driverPasswordConfirm: PASSWORD, password: PASSWORD, passwordConfirm: PASSWORD, ...fields,
});
const storeForm = (fields) => ({
  ownerName: 'صاحب المتجر', email: 'added-store@example.test', phone: PHONE, password: PASSWORD, passwordConfirm: PASSWORD,
  storeName: 'متجر جديد', sectionId: String(section._id), governorate: GOVERNORATE, area: AREA, location: '31.9038, 35.2034', ...fields,
});

test('the team adds no driver or store with a number or email in use, and is told whose', async () => {
  const customer = await account('customer', { email: 'c@example.test' });
  for (const [url, form] of [['/admin/drivers', driverForm], ['/admin/stores', storeForm]]) {
    const phone = await team('post', url, form());
    assert.equal(phone.body.success, false, phone.text);
    assert.match(phone.body.message, new RegExp(`${PHONE}.*حساب زبون \\(ID ${customer.publicId}\\)`));
    const mail = await team('post', url, form(url.endsWith('stores')
      ? { email: 'c@example.test', phone: '0599410002' } : { driverEmail: 'c@example.test', driverPhone: '0599410002' }));
    assert.equal(mail.body.success, false, mail.text);
    assert.match(mail.body.message, /البريد الإلكتروني مستخدم في حساب زبون/);
  }
  const ok = await team('post', '/admin/drivers', driverForm({ driverPhone: '0599410002' }));
  assert.equal(ok.body.success, true, ok.text);
  const store = await team('post', '/admin/stores', storeForm({ phone: '0599410003' }));
  assert.equal(store.body.success, true, store.text);
});

test('the team edits no account onto a number in use; what an old account shares stays editable', async () => {
  await account('store', { phone: '0599410005' });
  // From before the rule: one person, two accounts, one number.
  const customer = await account('customer');
  const driver = await account('provider');
  const profile = (user, extra = {}) => ({
    fullName: user.fullName, email: user.email, phone: PHONE, publicId: user.publicId, governorate: GOVERNORATE, area: AREA,
    status: 'active', ...extra,
  });
  for (const [user, base] of [[customer, '/admin/users'], [driver, '/admin/drivers']]) {
    const url = `${base}/${user._id}/profile`;
    const same = await team('put', url, profile(user, { fullName: 'اسم جديد' }));
    assert.equal(same.body.success, true, same.text);
    for (const extra of [{ phone: '0599410005' }, { otherPhones: ['+970599410005'] }]) {
      const res = await team('put', url, profile(user, extra));
      assert.equal(res.body.success, false, res.text);
      assert.match(res.body.message, /حساب متجر/);
    }
  }
  const shop = await User.findOne({ role: 'store' }).lean();
  const store = await Store.findOne({ userId: shop._id }).lean();
  const storeEdit = (extra) => team('put', `/admin/stores/${store._id}/profile`, {
    name: store.name, description: '', ownerName: shop.fullName, phone: store.phone, email: shop.email,
    sectionId: String(store.sectionId), publicId: shop.publicId, ...extra,
  });
  assert.equal((await storeEdit({ phone: PHONE })).status, 409);
  assert.equal((await storeEdit({ email: driver.email })).status, 409);
  const saved = await storeEdit({ phone: '0599410007' });
  assert.equal(saved.body.success, true, saved.text);
});

test('a waiting sign-up whose number was taken meanwhile is not approved', async () => {
  const driver = await signUp('provider', { phone: '0599410001' });
  const shop = await signUp('store', { phone: '0599410002' });
  assert.deepEqual([driver.status, shop.status], [201, 201]);
  const waitingDriver = await PendingProvider.findOne().lean();
  const waitingStore = await PendingStore.findOne().lean();
  const urls = [`/admin/drivers/pending/${waitingDriver._id}/approve`, `/admin/stores/requests/${waitingStore._id}/approve`];
  const a = await account('customer', { phone: '0599410001' });
  const b = await account('customer', { phone: '0599410002' });
  for (const url of urls) {
    const res = await team('post', url);
    assert.equal(res.status, 409, res.text);
    assert.match(res.body.message, /حساب زبون/);
  }
  await User.deleteMany({ _id: { $in: [a._id, b._id] } });
  for (const url of urls) {
    const res = await team('post', url);
    assert.equal(res.body.success, true, res.text);
  }
  assert.equal(await holders('0599410001'), 1);
  assert.equal(await holders('0599410002'), 1);
});

test('a deleted account is not restored once its number is another\'s, written any way', async () => {
  const gone = await account('customer');
  await deleteAccount(await User.findById(gone._id));
  await account('provider', { phone: '+970599410001' });
  const archive = await DeletedAccount.findOne().lean();
  const res = await team('post', `/admin/deleted-accounts/${archive._id}/restore`);
  assert.equal(res.status, 409, res.text);
  assert.equal(await User.countDocuments({ _id: gone._id }), 0);
});

test('a «حساب عرض» keeps its three accounts and takes no number from anyone', async () => {
  await createKit({
    name: 'عرض', login: 'demo1', password: PASSWORD, storeName: 'متجر العرض', governorate: GOVERNORATE, area: AREA,
    location: '31.9038, 35.2034', phone: PHONE, sectionId: String(section._id),
  });
  assert.equal(await holders(), 3);
  await signUp('customer').expect(201);
  await signUp('provider').expect(409);
});

test('a held number is given to the next request, and one left behind ends by itself', async () => {
  const first = identityHold();
  await first.take({ email: 'a@example.test', phones: [PHONE] });
  const second = identityHold();
  let got = false;
  const waiting = second.take({ phones: ['+970599410001'] }).then(() => { got = true; });
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(got, false);
  await first.release();
  await waiting;
  // The second one's request died.
  await IdentityLock.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const third = identityHold();
  await third.take({ phones: [PHONE] });
  await second.release();
  assert.equal(await IdentityLock.countDocuments(), 1, 'the third still holds it');
  await third.release();
  assert.equal(await IdentityLock.countDocuments(), 0);
});
