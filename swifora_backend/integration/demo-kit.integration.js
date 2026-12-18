// «حساب عرض» (the owner, 2026-12-18): one username opens a customer, a
// driver and a store, closed on themselves. Its orders reach only its
// driver; its store only its customer; real accounts see none of it. The
// team stops it and every session ends.
// Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-demo-kit';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-demo-kit';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-demo-kit';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const DemoKit = require('../src/models/DemoKit');
const demoKits = require('../src/services/demoKits');
const { announceOrderToDrivers } = require('../src/services/orderAnnouncement');

const PASSWORD = 'Cedar!River2026#Strong';
const DEMO_PASSWORD = 'Show!Swifora2026#Demo';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.103.${ip}`; };
const emitted = [];
const disconnected = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_demo_kit'));
  await Promise.all([
    User.createIndexes(), Order.createIndexes(), Offer.createIndexes(), Store.createIndexes(),
    StoreOrder.createIndexes(), DemoKit.createIndexes(),
  ]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }), except: () => ({ emit: (event, data) => emitted.push({ room, event, data }) }) }),
    in: (room) => ({ disconnectSockets: () => disconnected.push(room) }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/stores', require('../src/routes/storeCatalog'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
});

afterEach(async () => {
  emitted.length = 0;
  disconnected.length = 0;
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), Store.deleteMany({}),
    StoreSection.deleteMany({}), StoreOrder.deleteMany({}), DemoKit.deleteMany({}),
  ]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function realAccount(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    verified: true,
    publicId: String(63000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true, lastSeenAt: new Date() } : {}),
  });
  return { id: user._id, ...(await signIn(email, PASSWORD, role)) };
}

async function signIn(email, password, role) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password, role });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return session(res.body.token, res.body.user);
}

function session(token, user) {
  return { token, user, as: (req) => req.set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from()) };
}

async function makeKit() {
  const section = await StoreSection.create({ name: 'مطاعم', active: true });
  const kit = await demoKits.createKit({
    name: 'أحمد',
    login: 'ahmad',
    password: DEMO_PASSWORD,
    storeName: 'متجر العرض',
    sectionId: String(section._id),
    governorate: GOVERNORATE,
    area: AREA,
    location: '31.90, 35.21',
    phone: '0599111222',
    days: 3,
  });
  return { kit, section };
}

const newOrder = (customer, description = 'Bread') => customer.as(request(app).post('/api/orders'))
  .send({ type: 'product', description, phone: '0599123456', location: 'Main street' });
const pendingIds = async (driver) => (await driver.as(request(app).get('/api/provider/pending-orders')).expect(200))
  .body.map((o) => String(o._id));

test('one username opens each of the three accounts, and the bar switches between them', async () => {
  const { kit } = await makeKit();
  const customer = await signIn('ahmad@demo.swifora.com', DEMO_PASSWORD, 'customer');
  assert.equal(customer.user.role, 'customer');
  assert.equal(customer.user.demo, true);
  assert.equal(String(customer.user.id), String(kit.customerId));
  const store = await signIn('Ahmad@demo.swifora.com', DEMO_PASSWORD, 'store');
  assert.equal(String(store.user.id), String(kit.storeUserId));

  const switched = await customer.as(request(app).post('/api/auth/demo-switch')).send({ role: 'provider' }).expect(200);
  assert.equal(switched.body.user.role, 'provider');
  assert.equal(String(switched.body.user.id), String(kit.providerId));
  const driver = session(switched.body.token, switched.body.user);
  const back = await driver.as(request(app).post('/api/auth/demo-switch')).send({ role: 'store' }).expect(200);
  assert.equal(String(back.body.user.id), String(kit.storeUserId));

  // A wrong password, and a real account asking to switch: refused.
  const wrong = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: 'ahmad@demo.swifora.com', password: 'Wrong!Password2026#', role: 'customer' });
  assert.notEqual(wrong.status, 200);
  const real = await realAccount('customer');
  await real.as(request(app).post('/api/auth/demo-switch')).send({ role: 'provider' }).expect(403);
});

test('a demo order reaches only the demo driver; a real order never the demo driver', async () => {
  const { kit } = await makeKit();
  const demoCustomer = await signIn('ahmad@demo.swifora.com', DEMO_PASSWORD, 'customer');
  const demoDriver = await signIn('ahmad@demo.swifora.com', DEMO_PASSWORD, 'provider');
  const realCustomer = await realAccount('customer');
  const realDriver = await realAccount('provider');

  const demoOrder = await newOrder(demoCustomer, 'Demo bread').expect(201);
  const stored = await Order.findById(demoOrder.body._id).lean();
  assert.equal(String(stored.demoKitId), String(kit._id));
  const realOrder = await newOrder(realCustomer, 'Real bread').expect(201);

  assert.deepEqual(await pendingIds(demoDriver), [String(demoOrder.body._id)]);
  assert.deepEqual(await pendingIds(realDriver), [String(realOrder.body._id)]);

  // The live event: the demo driver's own room only, never the area's.
  emitted.length = 0;
  await announceOrderToDrivers(app.get('io'), stored);
  const rooms = emitted.filter((e) => e.event === 'new_order').map((e) => e.room);
  assert.deepEqual(rooms, [`user:${kit.providerId}`]);

  // Offering on the other side's order is refused.
  const cross = await realDriver.as(request(app).post('/api/offers'))
    .send({ orderId: demoOrder.body._id, price: 20, estimatedTime: 15 });
  assert.notEqual(cross.status, 201);
  const cross2 = await demoDriver.as(request(app).post('/api/offers'))
    .send({ orderId: realOrder.body._id, price: 20, estimatedTime: 15 });
  assert.notEqual(cross2.status, 201);
  await demoDriver.as(request(app).post('/api/offers'))
    .send({ orderId: demoOrder.body._id, price: 20, estimatedTime: 15 }).expect(201);

  // "Drivers near you": the real customer does not count the demo driver.
  await User.updateOne({ _id: kit.providerId }, { $set: { lastSeenAt: new Date(), isAvailable: true } });
  const near = await realCustomer.as(request(app).get('/api/users/available-providers')).expect(200);
  assert.equal(near.body.count, 1);
});

test('the demo store is seen and ordered from only by the demo customer', async () => {
  const { kit, section } = await makeKit();
  const realStoreUser = await User.create({
    fullName: 'Real store', email: 'realstore@example.test', password: await bcrypt.hash(PASSWORD, 4),
    role: 'store', status: 'active', area: AREA, governorate: GOVERNORATE, publicId: '63999',
  });
  const realStore = await Store.create({
    userId: realStoreUser._id, name: 'Real store', sectionId: section._id, phone: '0599000999',
    governorate: GOVERNORATE, area: AREA, location: { lat: 31.9, lng: 35.2 }, open: true,
  });
  const demoCustomer = await signIn('ahmad@demo.swifora.com', DEMO_PASSWORD, 'customer');
  const realCustomer = await realAccount('customer');
  const list = async (customer) => {
    const res = await customer.as(request(app).get(`/api/stores/list?sectionId=${section._id}&governorate=${encodeURIComponent(GOVERNORATE)}`)).expect(200);
    return (res.body.stores || res.body.rows || []).map((s) => String(s.id || s._id));
  };
  assert.deepEqual(await list(realCustomer), [String(realStore._id)]);
  assert.deepEqual(await list(demoCustomer), [String(kit.storeId)]);

  await realCustomer.as(request(app).get(`/api/stores/${kit.storeId}`)).expect(404);
  await realCustomer.as(request(app).get(`/api/stores/${kit.storeId}/catalog`)).expect(404);
  await demoCustomer.as(request(app).get(`/api/stores/${realStore._id}`)).expect(404);

  const refused = await realCustomer.as(request(app).post('/api/store-orders'))
    .send({ storeId: String(kit.storeId), description: 'Two shawarma', phone: '0599123456', location: 'Main street' });
  assert.equal(refused.status, 404);
  const placed = await demoCustomer.as(request(app).post('/api/store-orders'))
    .send({ storeId: String(kit.storeId), description: 'Two shawarma', phone: '0599123456', location: 'Main street' });
  assert.equal(placed.status, 201, JSON.stringify(placed.body));

  // It pays the platform nothing: never billed, frozen or closed for it.
  const demoStore = await Store.findById(kit.storeId).lean();
  assert.equal(demoStore.billing.plan, 'none');
  assert.equal(demoStore.billing.enabled, false);
});

test('stopped: every session ends, sign-in and switching are refused; started again it works', async () => {
  const { kit } = await makeKit();
  const customer = await signIn('ahmad@demo.swifora.com', DEMO_PASSWORD, 'customer');
  await demoKits.stopKit(kit._id, { io: app.get('io') });
  assert.ok(disconnected.includes(`user:${kit.customerId}`));
  const after = await customer.as(request(app).get('/api/auth/me'));
  assert.notEqual(after.status, 200);
  const again = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: 'ahmad@demo.swifora.com', password: DEMO_PASSWORD, role: 'customer' });
  assert.ok(!again.body.token, 'no session while stopped');

  await demoKits.startKit(kit._id, { days: 1 });
  const back = await signIn('ahmad@demo.swifora.com', DEMO_PASSWORD, 'provider');
  assert.equal(back.user.role, 'provider');

  // Its time up: the sweep stops it.
  await DemoKit.updateOne({ _id: kit._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal(await demoKits.expireKits(app.get('io')), 1);
  await back.as(request(app).post('/api/auth/demo-switch')).send({ role: 'customer' }).expect(401);
});

test('nobody can sign up with the demo domain', async () => {
  const { newAccountEmailProblem } = require('../src/services/emailCheck');
  const problem = await newAccountEmailProblem('someone@demo.swifora.com');
  assert.ok(problem);
});

test('a wrong box is named; the long link and 31 days work', async () => {
  const section = await StoreSection.create({ name: 'تجميل', active: true });
  const good = {
    name: 'ياسمين',
    login: 'yasmeen',
    password: DEMO_PASSWORD,
    storeName: 'ياسمين كوزمتكس',
    sectionId: String(section._id),
    governorate: 'سلفيت',
    area: 'Sarta',
    location: 'https://www.google.com/maps/place/x/@32.1093632,35.07768425,17z/data=!4m2',
    phone: '0569000000',
    days: 31,
  };
  const fieldOf = async (body) => {
    try {
      await demoKits.createKit(body);
      return 'created';
    } catch (err) {
      assert.ok(err instanceof demoKits.DemoKitError, err.message);
      return err.field;
    }
  };
  assert.equal(await fieldOf({ ...good, password: 'short' }), 'password');
  assert.equal(await fieldOf({ ...good, login: 'yasmeen@demo.swifora.com' }), 'login');
  assert.equal(await fieldOf({ ...good, name: 'ي' }), 'name');
  assert.equal(await fieldOf({ ...good, governorate: '' }), 'governorate');
  assert.equal(await fieldOf({ ...good, area: 'Nowhere' }), 'area');
  assert.equal(await fieldOf({ ...good, phone: '12' }), 'phone');
  assert.equal(await fieldOf({ ...good, days: 91 }), 'days');
  // A short link from a phone carries no place: the location box.
  assert.equal(await fieldOf({ ...good, location: 'https://maps.app.goo.gl/NZPM2RjRKeYB3fFj9?g_st=aw' }), 'location');
  assert.equal(await fieldOf({ ...good, location: 'somewhere' }), 'location');

  // The long link (32.109, 35.078: Sarta): made, for 31 days.
  assert.equal(await fieldOf(good), 'created');
  const kit = await DemoKit.findOne({ login: 'yasmeen' }).lean();
  const days = Math.round((kit.expiresAt - kit.createdAt) / 86400000);
  assert.equal(days, 31);
  // Taken now: the username box.
  assert.equal(await fieldOf(good), 'login');
});
