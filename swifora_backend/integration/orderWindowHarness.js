// The dashboard and the app routes on one server, for the tests of the order
// window (order-*.integration.js): signed-in staff, customers, drivers and
// stores on a real MongoDB (in-memory replica set).
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-order-window';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-order-window';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-order-window';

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
const Offer = require('../src/models/Offer');
const RejectedOrder = require('../src/models/RejectedOrder');
const OrderEvent = require('../src/models/OrderEvent');
const OrderPriceChange = require('../src/models/OrderPriceChange');
const AccountActivity = require('../src/models/AccountActivity');
const Notification = require('../src/models/Notification');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const StaffActivity = require('../src/models/StaffActivity');
const AccountChange = require('../src/models/AccountChange');
const DriverNameRequest = require('../src/models/DriverNameRequest');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { forgetRecentForTesting, linesWrittenForTesting } = require('../src/services/staffActivity');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const { resetOrderTimesForTesting } = require('../src/services/orderTimes');
const { resetTypeStopsForTesting } = require('../src/services/typeStops');
const lifecycle = require('../src/services/orderLifecycle');
const { newHandoverCode } = require('../src/services/storeHandover');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const OTHER_AREA = 'Beitunia';
const GOVERNORATE = 'رام الله والبيرة';
const PLACE = { lat: 31.9038, lng: 35.2034 };
const COMMISSION = { mode: 'fixed', value: 2 };

const world = { emitted: [], app: null };
let replSet;
let ip = 0;
let n = 0;
const from = () => { ip += 1; return `198.51.${100 + Math.floor(ip / 250)}.${(ip % 250) + 1}`; };

/** Remembers each event with its rooms, and those left out of it. */
function fakeIo() {
  const target = (rooms, except = []) => ({
    to: (room) => target([...rooms, room], except),
    except: (more) => target(rooms, [...except, ...[].concat(more)]),
    emit: (event, data) => rooms.forEach((room) => world.emitted.push({ room, except, event, data })),
  });
  return {
    to: (room) => target([room]),
    in: () => ({ disconnectSockets: () => {}, socketsJoin: () => {}, socketsLeave: () => {}, fetchSockets: async () => [] }),
    sockets: { adapter: { rooms: new Map() } },
  };
}

async function start(name) {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri(name));
  await Promise.all([
    Admin, User, Order, Offer, RejectedOrder, OrderEvent, OrderPriceChange, AccountActivity,
    Notification, Store, StoreSection, StoreOrder, StaffActivity,
    AccountChange, DriverNameRequest,
  ].map((Model) => Model.createIndexes()));

  const app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', fakeIo());
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.locals.assetVersion = 'test';
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/notifications', require('../src/routes/notifications'));
  app.use('/api/reports', require('../src/routes/reports'));
  app.use('/api/feedback', require('../src/routes/feedback'));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: new session.MemoryStore(), sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  app.use('/admin/orders', ...gate, require('../src/routes/adminOrders'));
  app.use('/admin/stores', ...gate, require('../src/routes/adminStores'));
  app.use('/admin/money-settings', ...gate, require('../src/routes/adminMoneySettings'));
  app.use('/admin/drivers', ...gate, require('../src/routes/adminDrivers'));
  app.use('/admin/users', ...gate, require('../src/routes/adminUsers'));
  app.use('/admin/maintenance', ...gate, require('../src/routes/adminMaintenance'));
  app.use('/admin/reports', ...gate, require('../src/routes/adminReports'));
  app.use('/admin/ratings', ...gate, require('../src/routes/adminRatings'));
  app.use('/admin/texts', ...gate, require('../src/routes/adminTexts'));
  app.use('/admin/ready-texts', ...gate, require('../src/routes/adminReadyTexts'));
  app.use('/admin/broadcast', ...gate, require('../src/routes/adminBroadcast'));
  app.use('/admin/feedback', ...gate, require('../src/routes/adminFeedback'));
  app.use('/admin/staff', ...gate, require('../src/routes/adminStaff'));
  app.use('/admin/staff-requests', ...gate, require('../src/routes/adminStaffRequests'));
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
  app.get('/admin', ...gate, (req, res) => {
    res.render('index', {
      page: 'dashboard',
      adminTimeFormat: '12h',
      adminAccount: {
        fullName: req.adminUser.fullName,
        isOwner: req.adminUser.isOwner === true,
        permissions: req.adminUser.permissions,
        mustChangePassword: false,
      },
    });
  });
  world.app = app;
}

async function stop() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
}

/** An empty database with the owner's account in it. */
async function reset() {
  world.emitted.length = 0;
  forgetRecentForTesting();
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
  resetOwnerSettingsCacheForTesting();
  resetOrderTimesForTesting();
  resetTypeStopsForTesting();
  await Admin.create({ fullName: 'صاحب المنصة', email: 'owner@example.test', password: await bcrypt.hash(PASSWORD, 4) });
  await ensureAdminOwner({ env: {} });
}

/** A signed-in dashboard browser; [permissions]: a staff member, else the owner. */
async function dashboard(permissions = null) {
  let email = 'owner@example.test';
  if (permissions) {
    n += 1;
    email = `staff${n}@example.test`;
    await Admin.create({ fullName: `موظف ${n}`, email, password: await bcrypt.hash(PASSWORD, 4), permissions, isOwner: false });
  }
  const agent = request.agent(world.app);
  const login = await agent.get('/admin/login').expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  await agent.post('/admin/login').set('X-Forwarded-For', from()).type('form')
    .send({ identifier: email, password: PASSWORD, _csrf: csrf }).expect(302);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body) => {
    const req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    return body === undefined ? req : req.send(body);
  };
  return {
    get: (url) => call('get', url),
    post: (url, body = {}) => call('post', url, body),
    put: (url, body = {}) => call('put', url, body),
    del: (url) => call('delete', url),
    form: (url, fields, picture, as) => multipart(call('post', url), fields, picture, as),
    putForm: (url, fields, picture, as) => multipart(call('put', url), fields, picture, as),
  };
}

/** A request sent as a form: [fields], and [picture] as its `image`, or as [as] says: a field's name, or { field, name }. */
function multipart(req, fields, picture, as = {}) {
  const { field = 'image', name: file = 'picture.jpg' } = typeof as === 'string' ? { field: as } : as;
  for (const [name, value] of Object.entries(fields)) [].concat(value).forEach((item) => req.field(name, item));
  return picture ? req.attach(field, picture, file) : req;
}

/** An account of the app, signed in. */
async function account(role, extra = {}) {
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
    publicId: String(60000 + n),
    phoneNumbers: [{ number: `0590${String(100000 + n)}`, primary: true }],
    ...(role === 'provider'
      ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true, lastSeenAt: new Date() }
      : {}),
    ...extra,
  });
  const login = await request(world.app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return {
    id: user._id,
    name: user.fullName,
    publicId: user.publicId,
    get: (url) => as(request(world.app).get(url)),
    post: (url, body = {}) => as(request(world.app).post(url)).send(body),
    put: (url, body = {}) => as(request(world.app).put(url)).send(body),
    form: (url, fields, picture, sentAs) => multipart(as(request(world.app).post(url)), fields, picture, sentAs),
  };
}

function order(customer, extra = {}) {
  return Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'خبز',
    phone: '0590000011',
    location: 'الشارع الرئيسي',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
    ...extra,
  });
}

/** [driver] offers [price] on the order and the customer accepts it. */
async function accept(orderId, customer, driver, price = 20) {
  const { offer } = await lifecycle.submitOffer({ orderId, providerId: driver.id, price, estimatedTime: 15 });
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: COMMISSION, insuranceFee: 0 });
}

/** A store with its account, and an order a customer made from it. */
async function store() {
  const owner = await account('store');
  const section = await StoreSection.create({ name: `قسم ${n}`, icon: 'store' });
  const doc = await Store.create({
    userId: owner.id, name: `متجر ${n}`, sectionId: section._id, phone: '0590000022',
    governorate: GOVERNORATE, area: AREA, location: PLACE, open: true,
  });
  return { ...owner, storeId: doc._id, storeName: doc.name };
}

/** A store order that is ready, with its delivery order. */
async function readyStoreOrder(customer, shop, extra = {}) {
  const storeOrder = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id,
    description: '2 شاورما', phone: '0590000011', location: 'الشارع الرئيسي',
    status: 'ready', goodsPrice: 40, pricedAt: new Date(), agreedAt: new Date(), readyAt: new Date(),
    handoverCode: newHandoverCode(), ...extra,
  });
  const delivery = await order(customer, {
    description: `طلبية من متجر «${shop.storeName}»:\n${storeOrder.description}\nثمن البضاعة 40 ₪`,
    storeItems: storeOrder.description,
    storeOrderId: storeOrder._id,
    storeName: shop.storeName,
    goodsPrice: 40,
  });
  await StoreOrder.updateOne({ _id: storeOrder._id }, { $set: { orderId: delivery._id } });
  return { storeOrderId: storeOrder._id, orderId: delivery._id };
}

const eventsTo = (person) => world.emitted.filter((item) => item.room === `user:${person.id}`);
const notesTo = (person) => Notification.find({ userId: person.id }).sort({ createdAt: 1 }).lean();
/**
 * Lets work done after the answer finish: a moment for the announcements, and
 * the staff log for as long as its lines take. Each line waits for the disk,
 * one after the other: on a busy machine the fourth was written after 170 ms
 * and more, so a fixed time counted three (2026-12-25).
 */
const settle = async () => {
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  await linesWrittenForTesting();
};

module.exports = {
  AREA, COMMISSION, GOVERNORATE, OTHER_AREA, PLACE,
  accept, account, dashboard, eventsTo, notesTo, order, readyStoreOrder, reset, settle, start, stop, store, world,
};
