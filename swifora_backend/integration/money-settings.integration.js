// The owner's money settings (2026-12-24): how to pay the platform, the
// lowest delivery price, the free days of new accounts and the refusals
// before a freeze. Default = as before; each change, refusal and what the
// app receives. Real routes and permission gate, in-memory MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-money-settings';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-money-settings';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-money-settings';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Store = require('../src/models/Store');
const StoreOrder = require('../src/models/StoreOrder');
const StoreSection = require('../src/models/StoreSection');
const DeliveryReturn = require('../src/models/DeliveryReturn');
const Notification = require('../src/models/Notification');
const OwnerSetting = require('../src/models/OwnerSetting');
const PendingProvider = require('../src/models/PendingProvider');
const PendingStore = require('../src/models/PendingStore');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const contactLinks = require('../src/services/contactLinks');
const { recordStoreRefusal } = require('../src/services/customerRefusals');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');

const MODELS = [User, Order, Offer, Store, StoreOrder, StoreSection, DeliveryReturn, Notification, OwnerSetting, PendingProvider, PendingStore];
const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const DAY = 24 * 60 * 60 * 1000;
const OWNER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'صاحب المنصة', isOwner: true, permissions: [] };
const STAFF = { id: new mongoose.Types.ObjectId().toString(), fullName: 'موظف', isOwner: false, permissions: ['users.view', 'settings.view', 'dashboard.money'] };

let replSet;
let app;
let admin;
let ip = 0;
const from = () => { ip += 1; return `198.51.103.${ip % 250}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_money_settings'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }), in: () => ({ disconnectSockets: () => {} }), sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/money-settings', require('../src/routes/moneySettings'));
  app.use('/api/contact-links', require('../src/routes/contactLinks'));
  app.use('/admin', (req, res, next) => {
    req.session = { admin: { id: admin.id, role: 'admin' } };
    req.adminUser = admin;
    next();
  });
  app.use('/admin/money-settings', requireAdminPermission, require('../src/routes/adminMoneySettings'));
  app.use('/admin/drivers', requireAdminPermission, require('../src/routes/adminDrivers'));
  app.use('/admin/stores', requireAdminPermission, require('../src/routes/adminStores'));
  app.use('/admin/users', requireAdminPermission, require('../src/routes/adminUsers'));
});
after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});
beforeEach(async () => {
  admin = OWNER;
  resetOwnerSettingsCacheForTesting();
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
});

let n = 0;
async function account(role, extra = {}) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`, email, password: await bcrypt.hash(PASSWORD, 4), role, status: 'active',
    area: AREA, governorate: GOVERNORATE, publicId: String(83000 + n),
    phoneNumbers: [{ number: `05998000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from()).send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}
const setting = (name) => request(app).get(`/admin/money-settings/${name}`);
const save = (name, body) => request(app).put(`/admin/money-settings/${name}`).send(body);
const contact = (extra = {}) => ({
  whatsapp: '', bank: { name: '', holder: '', account: '' }, wallet: { name: '', number: '' }, version: 0, ...extra,
});

test('how to pay: nothing set is empty; the owner sets it, signed-in drivers and stores read it', async () => {
  const driver = await account('provider');
  const store = await account('store');
  const customer = await account('customer');
  const path1 = '/api/money-settings/payment-contact';
  const empty = { whatsapp: '', bank: { name: '', holder: '', account: '' }, wallet: { name: '', number: '' } };
  assert.deepEqual((await driver.as(request(app).get(path1)).expect(200)).body, empty);
  assert.deepEqual((await setting('payment-contact').expect(200)).body, { success: true, value: empty, defaultValue: empty, version: 0 });

  const saved = await save('payment-contact', contact({
    whatsapp: '00970 599-000-111', wallet: { name: 'محفظة تجربة', number: '0599000222' },
  })).expect(200);
  assert.equal(saved.body.version, 1);
  // Old and new, for the question on the page and for the staff log.
  assert.match(saved.body.message, /واتساب الدفع من «فاضي» إلى «\+970599000111»/);
  assert.match(saved.body.message, /رقم المحفظة من «فاضي» إلى «0599000222»/);

  for (const user of [driver, store]) {
    const body = (await user.as(request(app).get(path1)).expect(200)).body;
    assert.equal(body.whatsapp, '+970599000111');
    assert.equal(body.wallet.name, 'محفظة تجربة');
  }
  await customer.as(request(app).get(path1)).expect(403);
  await request(app).get(path1).expect(401);

  // The same page saved again from an older copy: refused, nothing lost.
  const stale = await save('payment-contact', contact({ whatsapp: '+970599000999' })).expect(409);
  assert.equal(stale.body.code, 'SETTING_CHANGED');
  assert.equal((await OwnerSetting.findOne({ key: 'paymentContact' }).lean()).value.whatsapp, '+970599000111');

  // Two windows at the same time: one is saved.
  const both = await Promise.all(['+970599000333', '+970599000444'].map((whatsapp) => save('payment-contact', contact({ whatsapp, version: 1 }))));
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);

  // Emptied again: back to the number written in the app.
  await save('payment-contact', contact({ version: 2 })).expect(200);
  assert.deepEqual((await driver.as(request(app).get(path1)).expect(200)).body, empty);
});

test('how to pay: wrong input is refused in words', async () => {
  for (const [body, message] of [
    [{ whatsapp: 'abc' }, /واتساب مش صحيح/],
    [{ bank: { name: 'بنك', holder: '', account: '' } }, /اكتب الثلاثة/],
    [{ bank: { name: 'بنك', holder: 'شخص', account: 'PS00TEST000000000000000000000' } }, /IBAN مش صحيح/],
    [{ wallet: { name: 'محفظة', number: '' } }, /اسمها ورقمها/],
  ]) {
    const res = await save('payment-contact', contact(body)).expect(400);
    assert.match(res.body.message, message);
  }
  assert.equal(await OwnerSetting.countDocuments(), 0);
});

test('«تواصل معنا»: what the terms say until the owner fills it in; everybody reads it, no sign-in', async () => {
  const read = () => request(app).get('/api/contact-links').expect(200);
  const first = await read();
  assert.deepEqual(first.body, contactLinks.DEFAULT);
  assert.match(first.headers['cache-control'], /public, max-age=300/);
  const links = { ...contactLinks.DEFAULT, whatsapp: '0590000001', phone: '', instagram: 'instagram.com/example' };
  const saved = await save('contact-links', { ...links, version: 0 }).expect(200);
  assert.match(saved.body.message, /^تواصل معنا: واتساب من «.+» إلى «\+970590000001»، الهاتف من «.+» إلى «فاضي»، إنستغرام من «فاضي»/);
  const next = (await read()).body;
  assert.deepEqual(next, { ...links, whatsapp: '+970590000001', instagram: 'https://instagram.com/example' }, 'an emptied one is empty, not the default again');
  // Pressed twice, or saved over somebody's change: refused, nothing moves.
  assert.equal((await save('contact-links', { ...links, website: 'https://example.test', version: 0 }).expect(409)).body.code, 'SETTING_CHANGED');
  assert.match((await save('contact-links', { ...links, tiktok: 'https://example.test/@x', version: 1 }).expect(400)).body.message, /تيك توك/);
  assert.deepEqual((await read()).body, next);
});

test('the settings are the owner\'s only', async () => {
  admin = STAFF;
  for (const name of ['payment-contact', 'offer-pricing', 'free-days', 'refusal-limit', 'support-hours', 'contact-links', 'payment-code-hours']) {
    await setting(name).expect(403);
    await save(name, { version: 0 }).expect(403);
  }
  assert.equal(await OwnerSetting.countDocuments(), 0);
});

async function offerOf(driver, price) {
  const customer = await account('customer');
  const order = await Order.create({
    customerId: customer.id, type: 'product', description: 'Bread', phone: '0590000011',
    location: 'Main street', area: AREA, governorate: GOVERNORATE, status: 'pending', sentToDriversAt: new Date(),
  });
  return driver.as(request(app).post('/api/offers')).send({ orderId: String(order._id), price, estimatedTime: 15 });
}

test('the lowest delivery price: 9 until the owner sets another; the server refuses less and says it', async () => {
  const driver = await account('provider');
  assert.deepEqual((await driver.as(request(app).get('/api/money-settings/offer-pricing')).expect(200)).body, { minPrice: 9, quickPrices: [9, 12, 15, 20] });
  const low = await offerOf(driver, 8);
  assert.equal(low.status, 400);
  assert.equal(low.body.error, 'أقل سعر مسموح لعرض التوصيل هو 9 ₪.');
  assert.equal(low.body.minPrice, 9);

  const saved = await save('offer-pricing', { minPrice: '10', quickPrices: ['10', '14'], version: 0 }).expect(200);
  assert.match(saved.body.message, /أقل سعر توصيل من «9 ₪» إلى «10 ₪»/);
  assert.deepEqual((await driver.as(request(app).get('/api/money-settings/offer-pricing')).expect(200)).body, { minPrice: 10, quickPrices: [10, 14] });
  // What an app from before still sends.
  const nine = await offerOf(driver, 9);
  assert.equal(nine.status, 400);
  assert.equal(nine.body.code, 'OFFER_PRICE_TOO_LOW');
  assert.equal(nine.body.error, 'أقل سعر مسموح لعرض التوصيل هو 10 ₪.');
  assert.equal(nine.body.minPrice, 10);
  assert.equal((await offerOf(driver, 10)).status, 201);

  // Lower than before works too, and the driver may change his price to it.
  await save('offer-pricing', { minPrice: 5, quickPrices: [5], version: 1 }).expect(200);
  const other = await account('provider');
  assert.equal((await offerOf(other, 6)).status, 201);
  const open = await Offer.findOne({ providerId: other.id }).lean();
  const price = (value) => other.as(request(app).put(`/api/offers/${open._id}/price`)).send({ price: value });
  const refused = await price(4);
  assert.equal(refused.status, 400);
  assert.equal(refused.body.minPrice, 5);
  assert.equal((await price(5)).status, 200);
});

test('the lowest delivery price: whole shekels, up to 4 ascending buttons not under it', async () => {
  for (const [body, message] of [
    [{ minPrice: 0, quickPrices: [9] }, /رقم صحيح/],
    [{ minPrice: 9.5, quickPrices: [10] }, /رقم صحيح/],
    [{ minPrice: 9, quickPrices: [] }, /من زر واحد إلى 4/],
    [{ minPrice: 9, quickPrices: [9, 10, 11, 12, 13] }, /من زر واحد إلى 4/],
    [{ minPrice: 9, quickPrices: [8, 12] }, /9 ₪ أو أكثر/],
    [{ minPrice: 9, quickPrices: [12, 10] }, /من الأقل للأكثر/],
    [{ minPrice: 9, quickPrices: [12, 12] }, /بدون تكرار/],
  ]) assert.match((await save('offer-pricing', { ...body, version: 0 }).expect(400)).body.message, message);
});

async function approvedDriver(email, phone) {
  await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق جديد', email, password: PASSWORD, role: 'provider', phone, area: AREA, governorate: GOVERNORATE,
    serviceTypes: ['product'], privacyPolicy: true,
  }).expect(201);
  const pending = await PendingProvider.findOne({ email }).lean();
  await request(app).post(`/admin/drivers/pending/${pending._id}/approve`).expect(200);
  return User.findOne({ email }).lean();
}
const near = (date, days) => assert.ok(Math.abs(new Date(date) - (Date.now() + days * DAY)) < 60 * 1000, String(date));

test('the free days: 30 by default; the owner\'s number at approval, for new accounts only', async () => {
  const first = await approvedDriver('free1@example.test', '0599800091');
  near(first.freeUntil, 30);

  const saved = await save('free-days', { drivers: 10, stores: 0, version: 0 }).expect(200);
  assert.match(saved.body.message, /السائق الجديد من «30 يوم» إلى «10 يوم».*المتجر الجديد من «30 يوم» إلى «بدون أيام مجانية»/);
  const second = await approvedDriver('free2@example.test', '0599800092');
  near(second.freeUntil, 10);
  assert.ok(second.commissionBilling.enabled);
  assert.ok(second.commissionBilling.cycleEndsAt >= second.freeUntil, 'collected only after the free days');
  assert.equal(String((await User.findById(first._id).lean()).freeUntil), String(first.freeUntil), 'accepted before: not touched');

  // None for a store: its month starts now.
  const section = await StoreSection.create({ name: 'قسم' });
  const added = await request(app).post('/admin/stores').send({
    storeName: 'متجر جديد', ownerName: 'صاحب المتجر', email: 'free.store@example.test', phone: '0599800093',
    password: PASSWORD, passwordConfirm: PASSWORD, governorate: GOVERNORATE, area: AREA, sectionId: String(section._id), location: '31.9038, 35.2034',
  });
  assert.equal(added.body.success, true, JSON.stringify(added.body));
  const store = await Store.findOne({ name: 'متجر جديد' }).lean();
  assert.equal(store.freeUntil, null);
  assert.ok(store.billing.cycleEndsAt > new Date());
  assert.ok(store.billing.cycleEndsAt - Date.now() < 32 * DAY);

  // Zero for drivers too.
  await save('free-days', { drivers: 0, stores: 0, version: 1 }).expect(200);
  assert.equal((await approvedDriver('free3@example.test', '0599800094')).freeUntil, null);
  for (const drivers of [-1, 366, 1.5, '', 'x']) {
    await save('free-days', { drivers, stores: 5, version: 2 }).expect(400);
  }
});

async function leavesOrder(customer) {
  const storeOrder = await StoreOrder.collection.insertOne({ customerId: customer.id, storeId: customer.storeId, description: 'خبز ولبن', status: 'ready' });
  const order = await Order.create({
    customerId: customer.id, type: 'product', description: 'خبز', phone: '0590000011', location: 'الشارع',
    area: AREA, governorate: GOVERNORATE, status: 'cancelled',
  });
  await DeliveryReturn.collection.insertOne({ orderId: order._id, stage: 'after_start', reason: 'customer_refused', createdAt: new Date() });
  const result = await recordStoreRefusal({ order, storeOrder: { _id: storeOrder.insertedId, description: 'خبز ولبن' } });
  // The count starts over by the clock: the next one is later.
  await new Promise((resolve) => setTimeout(resolve, 5));
  return result;
}
async function refuser() {
  const customer = await account('customer');
  const store = await Store.collection.insertOne({ name: 'مخبز التجربة', userId: new mongoose.Types.ObjectId() });
  return { ...customer, storeId: store.insertedId };
}
const statusOf = async (customer) => (await User.findById(customer.id).lean()).status;
const lastNotice = (customer) => Notification.findOne({ userId: customer.id }).sort({ _id: -1 }).lean();

test('refusals: 2 by default; the file lists them, and the count starts from zero with nothing deleted', async () => {
  const customer = await refuser();
  assert.deepEqual(await leavesOrder(customer), { count: 1, frozen: false });
  assert.match((await lastNotice(customer)).body, /هذا تحذير أول: إن تكرر ذلك سيُجمَّد حسابك\.$/);

  const url = `/admin/users/${customer.id}/store-refusals`;
  const file = (await request(app).get(url).expect(200)).body;
  assert.equal(file.count, 1);
  assert.equal(file.freezeAt, 2);
  assert.equal(file.refusals[0].storeName, 'مخبز التجربة');
  assert.equal(file.refusals[0].reason, 'رفض الاستلام');
  assert.ok(file.refusals[0].orderNumber);

  // A staff member who may only look cannot start it over.
  admin = STAFF;
  await request(app).get(url).expect(200);
  await request(app).post(`${url}/restart`).expect(403);
  admin = { ...STAFF, permissions: ['users.view', 'users.status'] };
  assert.match((await request(app).post(`${url}/restart`).expect(200)).body.message, /كان 1/);
  await request(app).post(`${url}/restart`).expect(409);
  const after1 = (await request(app).get(url).expect(200)).body;
  assert.deepEqual([after1.count, after1.total, after1.refusals[0].counted], [0, 1, false]);

  assert.deepEqual(await leavesOrder(customer), { count: 1, frozen: false }, 'counted from now on');
  assert.deepEqual(await leavesOrder(customer), { count: 2, frozen: true });
  assert.equal(await statusOf(customer), 'blocked');
  assert.equal((await User.findById(customer.id).lean()).freezeReason, 'رفض استلام طلبيات المتاجر بعد تجهيزها أكثر من مرة');
  await request(app).get(`/admin/users/${new mongoose.Types.ObjectId()}/store-refusals`).expect(404);
});

test('refusals: activating may start the count over; without it the next one freezes at once', async () => {
  const customer = await refuser();
  await leavesOrder(customer);
  await leavesOrder(customer);
  assert.equal(await statusOf(customer), 'blocked');
  const activate = (body) => request(app).put(`/admin/users/${customer.id}/status`).send({ status: 'active', ...body }).expect(200);

  await activate({});
  assert.equal((await leavesOrder(customer)).frozen, true, 'as before the option');
  await activate({ restartRefusals: true });
  assert.deepEqual(await leavesOrder(customer), { count: 1, frozen: false });
  const searched = (await request(app).get(`/admin/users/search?id=${customer.id}`).expect(200)).body.user;
  assert.deepEqual([searched.refusalCount, searched.refusalsTotal, searched.refusalFreezeAt], [1, 4, 2]);
});

test('refusals: the owner\'s number, with a warning on each one before it; frozen accounts do not move', async () => {
  const frozen = await refuser();
  await leavesOrder(frozen);
  await leavesOrder(frozen);
  await save('refusal-limit', { freezeAt: '4', version: 0 }).expect(200);
  assert.equal(await statusOf(frozen), 'blocked');

  const customer = await refuser();
  for (const count of [1, 2, 3]) {
    assert.deepEqual(await leavesOrder(customer), { count, frozen: false });
    assert.match((await lastNotice(customer)).body, new RegExp(`التحذير رقم ${count}: عند المرة رقم 4`));
  }
  assert.deepEqual(await leavesOrder(customer), { count: 4, frozen: true });

  await save('refusal-limit', { freezeAt: 1, version: 1 }).expect(200);
  const once = await refuser();
  assert.deepEqual(await leavesOrder(once), { count: 1, frozen: true });
  assert.equal((await User.findById(once.id).lean()).freezeReason, 'رفض استلام طلبية متجر بعد تجهيزها');
  for (const freezeAt of [0, 11, 2.5, '']) await save('refusal-limit', { freezeAt, version: 2 }).expect(400);
});
