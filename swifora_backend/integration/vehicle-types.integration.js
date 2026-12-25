// نوع مركبة السائق ونوع المركبة اللي بدّه ياها الزبون (the owner, 2026-12-21):
// a product order reaches every driver; a ride must say public, private or
// both, and reaches only licensed cars of that kind — never bikes or a
// delivery car. Goods go to every car, and to no bike (the owner, 2026-12-25).
// A driver whose vehicle is not set keeps the old feed.
// Real HTTP, real lifecycle, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-vehicle-types';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-vehicle-types';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-vehicle-types';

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
const emptyBody = require('../src/middleware/emptyBody');
const { announceOrderToDrivers } = require('../src/services/orderAnnouncement');

const PASSWORD = 'Cedar!River2026#Vehicles';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const MODELS = [User, Order, Offer, Notification, RejectedOrder, AccountActivity];
let replSet;
let app;
const emitted = [];
let ip = 0;
const from = () => { ip += 1; return `198.51.109.${ip % 250}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_vehicle_types'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.set('trust proxy', 'loopback');
  const room = (name) => {
    const target = {
      except: (rooms) => ({ ...target, emit: (event, payload) => emitted.push({ room: name, except: [].concat(rooms), event, payload }) }),
      emit: (event, payload) => emitted.push({ room: name, except: [], event, payload }),
      disconnectSockets: () => {},
    };
    return target;
  };
  app.set('io', { to: room, in: room, sockets: { adapter: { rooms: new Map() } } });
  app.use(express.json());
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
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
async function account(role, vehicleType) {
  n += 1;
  const email = `${role}${n}@vehicle.example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(69000 + n),
    phoneNumbers: [{ number: `05997000${String(n).padStart(2, '0')}`, primary: true }],
    lastSeenAt: new Date(),
    ...(role === 'provider' ? { isAvailable: true, ...(vehicleType === undefined ? {} : { vehicleType }) } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const call = (method) => (url, body) => {
    const req = request(app)[method](url).set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
    return body === undefined ? req : req.send(body);
  };
  return { id: user._id, login: login.body, get: call('get'), post: call('post') };
}

const ride = (vehicleKind) => ({
  type: 'people',
  description: 'من: الدوار\nإلى: شارع القدس\nعدد الركاب: 2',
  details: '',
  pickup: 'الدوار',
  passengers: 2,
  ...(vehicleKind === undefined ? {} : { vehicleKind }),
  phone: '0599123456',
  location: 'شارع القدس',
  area: AREA,
  governorate: GOVERNORATE,
});

function openOrder(customer, extra = {}) {
  return Order.create({
    customerId: customer.id, type: 'product', description: 'خبز', phone: '0590000011',
    location: 'شارع القدس', area: AREA, governorate: GOVERNORATE, status: 'pending',
    sentToDriversAt: new Date(), ...extra,
  });
}

const feedOf = async (driver) => (await driver.get('/api/provider/pending-orders').expect(200)).body.map((o) => String(o._id));

test('a ride must say the kind of car; it is kept on the order', async () => {
  const customer = await account('customer');
  const missing = await customer.post('/api/orders', ride()).expect(400);
  assert.equal(missing.body.code, 'VEHICLE_KIND_REQUIRED');
  const wrong = await customer.post('/api/orders', ride('taxi')).expect(400);
  assert.equal(wrong.body.code, 'VEHICLE_KIND_REQUIRED');
  const created = await customer.post('/api/orders', ride('public')).expect(201);
  assert.equal(created.body.vehicleKind, 'public');
  assert.equal((await Order.findById(created.body._id).lean()).vehicleKind, 'public');
});

test('each driver sees only what their vehicle may take; an unset driver sees all', async () => {
  const customer = await account('customer');
  const drivers = {
    ebike: await account('provider', 'ebike'),
    motorcycle: await account('provider', 'motorcycle'),
    delivery: await account('provider', 'delivery'),
    private_car: await account('provider', 'private_car'),
    public_car: await account('provider', 'public_car'),
    unset: await account('provider'),
  };
  const product = String((await openOrder(customer))._id);
  const goods = String((await openOrder(customer, { type: 'goods' }))._id);
  const publicRide = String((await openOrder(customer, { type: 'people', vehicleKind: 'public' }))._id);
  const privateRide = String((await openOrder(customer, { type: 'people', vehicleKind: 'private' }))._id);
  const eitherRide = String((await openOrder(customer, { type: 'people', vehicleKind: 'any' }))._id);
  const oldRide = String((await openOrder(customer, { type: 'people' }))._id);

  const expected = {
    ebike: [product],
    motorcycle: [product],
    delivery: [product, goods],
    private_car: [product, goods, privateRide, eitherRide, oldRide],
    public_car: [product, goods, publicRide, eitherRide, oldRide],
    unset: [product, goods, publicRide, privateRide, eitherRide, oldRide],
  };
  for (const [name, driver] of Object.entries(drivers)) {
    assert.deepEqual((await feedOf(driver)).sort(), [...expected[name]].sort(), name);
  }

  // An offer outside the vehicle is refused, inside it goes through.
  const refused = await drivers.motorcycle.post('/api/offers', { orderId: eitherRide, price: 20, estimatedTime: 15 });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'ORDER_NOT_AVAILABLE');
  await drivers.public_car.post('/api/offers', { orderId: privateRide, price: 20, estimatedTime: 15 }).expect(409);
  await drivers.private_car.post('/api/offers', { orderId: privateRide, price: 20, estimatedTime: 15 }).expect(201);
  await drivers.motorcycle.post('/api/offers', { orderId: product, price: 20, estimatedTime: 15 }).expect(201);

  // Its page too.
  await drivers.ebike.get(`/api/orders/${publicRide}`).expect(403);
});

test('goods never reach a bike: not in a push, live, or by an offer; one it sent before stays', async () => {
  const customer = await account('customer');
  const bike = await account('provider', 'motorcycle');
  const car = await account('provider', 'private_car');
  const goods = await openOrder(customer, { type: 'goods' });
  await announceOrderToDrivers(app.get('io'), goods);
  const received = (await AccountActivity.find({ type: 'order_received', orderId: goods._id }).lean()).map((row) => String(row.providerId));
  assert.deepEqual(received, [String(car.id)]);
  const live = emitted.filter((event) => event.event === 'new_order');
  assert.ok(live.length > 0);
  for (const event of live) {
    assert.ok(event.except.includes(`user:${bike.id}`));
    assert.ok(!event.except.includes(`user:${car.id}`));
  }
  const refused = await bike.post('/api/offers', { orderId: String(goods._id), price: 20, estimatedTime: 15 });
  assert.equal(refused.body.code, 'ORDER_NOT_AVAILABLE');
  await bike.get(`/api/orders/${goods._id}`).expect(403);

  // He offered with a car's type, then became a bike: his offer stands, he
  // opens the order, and the customer may still take him.
  const { body } = await car.post('/api/offers', { orderId: String(goods._id), price: 20, estimatedTime: 15 }).expect(201);
  await User.updateOne({ _id: car.id }, { $set: { vehicleType: 'motorcycle' } });
  await car.get(`/api/orders/${goods._id}`).expect(200);
  const offers = await customer.get(`/api/offers/order/${goods._id}`).expect(200);
  assert.equal(offers.body.length, 1);
  await customer.post(`/api/offers/${body._id || body.offer?._id}/accept`).expect(200);
  await car.get(`/api/orders/${goods._id}`).expect(200);
});

test('the push and the live event leave out the cars the customer did not ask for', async () => {
  const customer = await account('customer');
  const bike = await account('provider', 'motorcycle');
  const privateCar = await account('provider', 'private_car');
  const publicCar = await account('provider', 'public_car');
  const unset = await account('provider');
  const order = await openOrder(customer, { type: 'people', vehicleKind: 'public' });

  await announceOrderToDrivers(app.get('io'), order);
  const received = (await AccountActivity.find({ type: 'order_received', orderId: order._id }).lean())
    .map((row) => String(row.providerId)).sort();
  assert.deepEqual(received, [String(publicCar.id), String(unset.id)].sort());

  const live = emitted.filter((event) => event.event === 'new_order');
  assert.ok(live.length > 0);
  for (const event of live) {
    assert.ok(event.except.includes(`user:${bike.id}`), 'the bike never hears of it');
    assert.ok(event.except.includes(`user:${privateCar.id}`), 'nor the private car');
    assert.ok(!event.except.includes(`user:${publicCar.id}`));
    assert.equal(event.payload.vehicleKind, 'public');
  }
});

test('the driver app gets its own vehicle', async () => {
  const driver = await account('provider', 'private_car');
  assert.equal(driver.login.user.vehicleType, 'private_car');
  const me = await driver.get('/api/auth/me').expect(200);
  assert.equal((me.body.user || me.body).vehicleType, 'private_car');
});
