// «عدّل الطلب» (the owner, 2026-12-20): after sending, the customer changes
// what the order asks for until someone answers it: a drivers' order until
// its first price offer, a store order until the store confirms, prices or
// refuses. The address never changes. Real HTTP, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-order-edit';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-order-edit';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-order-edit';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const RejectedOrder = require('../src/models/RejectedOrder');
const AccountActivity = require('../src/models/AccountActivity');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreCategory = require('../src/models/StoreCategory');
const StoreItem = require('../src/models/StoreItem');
const StoreOrder = require('../src/models/StoreOrder');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');

const PASSWORD = 'Cedar!River2026#OrderEdit';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const MODELS = [User, Order, Offer, Notification, RejectedOrder, AccountActivity, Store, StoreSection,
  StoreCategory, StoreItem, StoreOrder, AppFeature];
let replSet;
let app;
const emitted = [];
let ip = 0;
const from = () => { ip += 1; return `198.51.107.${ip % 250}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_order_edit'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.set('trust proxy', 'loopback');
  const room = (name) => {
    const target = {
      except: () => target,
      emit: (event, payload) => emitted.push({ room: name, event, payload }),
      disconnectSockets: () => {},
    };
    return target;
  };
  app.set('io', { to: room, in: room, sockets: { adapter: { rooms: new Map() } } });
  app.use(express.json());
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/stores', require('../src/routes/storeCatalog'));
});

afterEach(async () => {
  emitted.length = 0;
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@edit.example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(67000 + n),
    phoneNumbers: [{ number: `05996000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const call = (method) => (url, body) => {
    const req = request(app)[method](url).set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
    return body === undefined ? req : req.send(body);
  };
  return { id: user._id, user, get: call('get'), post: call('post'), put: call('put') };
}

function openOrder(customer, extra = {}) {
  return Order.create({
    customerId: customer.id, type: 'product', description: 'خبز\nمن محل: أبو علي', details: 'خبز',
    shopName: 'أبو علي', phone: '0590000011', location: 'شارع القدس', area: AREA, governorate: GOVERNORATE,
    status: 'pending', sentToDriversAt: new Date(), ...extra,
  });
}

test('a drivers\' order: its words change until the first offer, the address never', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const order = await openOrder(customer);

  const edited = await customer.put(`/api/orders/${order._id}/content`, {
    description: 'خبز وحليب\nمن محل: السعادة',
    details: 'خبز وحليب',
    shopName: 'السعادة',
    location: 'مكان ثاني',
    area: 'Ramallah',
  }).expect(200);
  assert.equal(edited.body.description, 'خبز وحليب\nمن محل: السعادة');
  assert.equal(edited.body.details, 'خبز وحليب');
  assert.equal(edited.body.shopName, 'السعادة');
  assert.equal(edited.body.location, 'شارع القدس', 'the address stays');
  assert.equal(edited.body.area, AREA);
  assert.ok(edited.body.contentEditedAt);
  assert.equal(edited.body.clientRequestId, undefined);
  // The drivers who see it read it again: a live event, marked edited.
  const live = emitted.filter((entry) => entry.event === 'new_order');
  assert.ok(live.length > 0);
  assert.ok(live.every((entry) => entry.payload.edited === true && entry.payload.details === 'خبز وحليب'));
  assert.equal(live.some((entry) => entry.payload.phone), false, 'never the full phone');

  // Empty words are refused.
  const empty = await customer.put(`/api/orders/${order._id}/content`, { description: '  ' }).expect(400);
  assert.equal(empty.body.code, 'DESCRIPTION_REQUIRED');

  // Another customer cannot touch it.
  const stranger = await account('customer');
  await stranger.put(`/api/orders/${order._id}/content`, { description: 'غيره' }).expect(404);

  // A driver offers: no more editing, cancel stays.
  await driver.post('/api/offers', { orderId: String(order._id), price: 20, estimatedTime: 15 }).expect(201);
  const late = await customer.put(`/api/orders/${order._id}/content`, { description: 'شي ثاني' }).expect(409);
  assert.equal(late.body.code, 'ORDER_NOT_EDITABLE');
  assert.equal((await Order.findById(order._id).lean()).description, 'خبز وحليب\nمن محل: السعادة');
});

test('a ride: how many ride changes, from where does not; checked as on ordering', async () => {
  const customer = await account('customer');
  const order = await openOrder(customer, {
    type: 'people', description: 'من: الدوار\nإلى: شارع القدس\nعدد الركاب: 1', details: '',
    pickup: 'الدوار', passengers: 1, shopName: '',
  });
  const bad = await customer.put(`/api/orders/${order._id}/content`, {
    description: 'x', details: '', passengers: 9,
  }).expect(400);
  assert.equal(bad.body.code, 'PASSENGERS_REQUIRED');
  // The kind of car is required too (the owner, 2026-12-21).
  const noCar = await customer.put(`/api/orders/${order._id}/content`, {
    description: 'x', details: '', passengers: 3,
  }).expect(400);
  assert.equal(noCar.body.code, 'VEHICLE_KIND_REQUIRED');
  const edited = await customer.put(`/api/orders/${order._id}/content`, {
    description: 'من: الدوار\nإلى: شارع القدس\nعدد الركاب: 3', details: 'معنا شنطة', passengers: 3, pickup: 'غيره',
    vehicleKind: 'private',
  }).expect(200);
  assert.equal(edited.body.passengers, 3);
  assert.equal(edited.body.vehicleKind, 'private');
  assert.equal(edited.body.details, 'معنا شنطة');
  assert.equal(edited.body.pickup, 'الدوار', 'from where stays');
});

test('an order from a store\'s hand-over is not edited by the customer', async () => {
  const customer = await account('customer');
  const order = await openOrder(customer, { storeOrderId: new mongoose.Types.ObjectId() });
  const refused = await customer.put(`/api/orders/${order._id}/content`, { description: 'غيره' }).expect(409);
  assert.equal(refused.body.code, 'ORDER_NOT_EDITABLE');
});

async function storeWithList() {
  const section = await StoreSection.create({ name: 'مطاعم' });
  const owner = await account('store');
  const store = await Store.create({
    userId: owner.id, name: 'مطعم الزيتون', sectionId: section._id, phone: '0599123456',
    governorate: GOVERNORATE, area: AREA, location: { lat: 31.9038, lng: 35.2034 }, open: true,
    billing: { plan: 'commission', commissionType: 'percent', commissionValue: 10 },
  });
  const category = (await owner.post('/api/stores/me/catalog/categories', { name: 'وجبات' }).expect(201)).body.category;
  const add = async (body) => (await owner.post('/api/stores/me/catalog/items', { categoryId: category.id, ...body }).expect(201)).body.item;
  const shawarma = await add({ name: 'شاورما دجاج', price: 20 });
  const drink = await add({ name: 'كولا', price: 4, unit: 'علبة' });
  return { owner, store, shawarma, drink };
}

const storeOrder = (storeId, extra) => ({ storeId: String(storeId), phone: '0599000111', location: 'البيرة', ...extra });

test('a store list order: the customer changes the lines until the store answers; the store is told', async () => {
  const { owner, store, shawarma, drink } = await storeWithList();
  const customer = await account('customer');
  const placed = (await customer.post('/api/store-orders', storeOrder(store._id, {
    items: [{ itemId: shawarma.id, quantity: 1 }, { itemId: drink.id, quantity: 2 }], note: 'بدون بصل',
  })).expect(201)).body.order;
  assert.equal(placed.listTotal, 28);

  // Stale page: refused.
  const stale = await customer.put(`/api/store-orders/${placed.id}/content`, { keep: [{ index: 0, quantity: 2 }], seenTotal: 30 }).expect(409);
  assert.equal(stale.body.code, 'CART_CHANGED');

  // 2 shawarma, no cola, plus 1 cola again from the list: 44.
  const edited = (await customer.put(`/api/store-orders/${placed.id}/content`, {
    keep: [{ index: 0, quantity: 2 }],
    add: [{ itemId: drink.id, quantity: 1 }],
    note: 'مع بصل',
    seenTotal: 28,
  }).expect(200)).body.order;
  assert.equal(edited.listTotal, 44);
  assert.equal(edited.customerTotal, 44, 'the customer\'s own total is the new one');
  assert.equal(edited.cartNote, 'مع بصل');
  assert.ok(edited.customerEditedAt);
  assert.match(edited.description, /2 × شاورما دجاج/);
  const told = await Notification.findOne({ type: 'store_order_customer_edited', userId: owner.id }).lean();
  assert.ok(told, 'the store is told');
  assert.match(told.title, /الزبون عدّل طلبه/);
  assert.equal(await Notification.countDocuments({ type: 'store_order_edited' }), 0, 'the customer is not told of their own edit');

  // Not empty; not another customer's.
  assert.equal((await customer.put(`/api/store-orders/${placed.id}/content`, { keep: [] }).expect(400)).body.code, 'CART_EMPTY');
  const stranger = await account('customer');
  await stranger.put(`/api/store-orders/${placed.id}/content`, { keep: [{ index: 0, quantity: 1 }] }).expect(404);

  // The store confirms: the customer's 44 needs no second yes.
  const confirmed = (await owner.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: 44, seenTotal: 44 }).expect(200)).body.order;
  assert.equal(confirmed.status, 'preparing');
  const late = await customer.put(`/api/store-orders/${placed.id}/content`, { keep: [{ index: 0, quantity: 1 }] }).expect(409);
  assert.equal(late.body.code, 'ORDER_NOT_EDITABLE');
});

test('a written store order: its words change until the store prices it', async () => {
  const { owner, store } = await storeWithList();
  const customer = await account('customer');
  const placed = (await customer.post('/api/store-orders', storeOrder(store._id, { description: 'كولا' })).expect(201)).body.order;
  const edited = (await customer.put(`/api/store-orders/${placed.id}/content`, { description: 'كولا وشيبس', location: 'غيره' }).expect(200)).body.order;
  assert.equal(edited.description, 'كولا وشيبس');
  assert.equal(edited.location, 'البيرة');
  assert.ok(await Notification.findOne({ type: 'store_order_customer_edited', userId: owner.id }).lean());
  assert.equal((await customer.put(`/api/store-orders/${placed.id}/content`, { description: ' ' }).expect(400)).body.code, 'DESCRIPTION_REQUIRED');
  // A store account cannot use the customer's edit.
  await owner.put(`/api/store-orders/${placed.id}/content`, { description: 'x' }).expect(403);

  await owner.put(`/api/store-orders/store/${placed.id}/price`, { goodsPrice: 9 }).expect(200);
  await customer.put(`/api/store-orders/${placed.id}/content`, { description: 'غيره' }).expect(409);
});
