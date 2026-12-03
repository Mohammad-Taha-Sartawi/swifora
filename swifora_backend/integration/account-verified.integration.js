// The blue "verified account" badge: an admin grants or removes it for a
// customer or a driver, and the apps get it with the user's own account
// (sign-in, /auth/me) and next to the other person's name (the driver's
// open orders, the customer's offers). The driver's own account also carries
// the services they deliver. Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-11-verified';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-11-verified';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-11-verified';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const lifecycle = require('../src/services/orderLifecycle');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_account_verified'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/provider', require('../src/routes/provider'));
  app.use('/api/offers', require('../src/routes/offers'));
  // The admin session and CSRF checks have their own tests.
  app.use('/admin/users', require('../src/routes/adminUsers'));
  app.use('/admin/drivers', require('../src/routes/adminDrivers'));
});

afterEach(async () => {
  await Promise.all([User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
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
    publicId: String(80000 + n),
    phoneNumbers: [{ number: `05992000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people'], isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as, login: login.body };
}

const setVerified = (kind, id, verified) =>
  request(app).put(`/admin/${kind}/${id}/account-verified`).send({ verified });

async function me(who) {
  return (await who.as(request(app).get('/api/auth/me')).expect(200)).body.user;
}

test('an admin verifies a driver; the driver\'s app gets the badge and the services', async () => {
  const driver = await account('provider');
  assert.equal(driver.login.user.accountVerified, false);
  assert.deepEqual(driver.login.user.serviceTypes, ['product', 'people']);
  assert.equal((await me(driver)).accountVerified, false);

  const granted = await setVerified('drivers', driver.id, true).expect(200);
  assert.equal(granted.body.success, true);
  assert.equal(granted.body.accountVerified, true);
  assert.ok(granted.body.accountVerifiedAt);

  const account1 = await me(driver);
  assert.equal(account1.accountVerified, true);
  assert.deepEqual(account1.serviceTypes, ['product', 'people']);
  // The dashboard list and search show it too.
  const list = (await request(app).get('/admin/drivers').expect(200)).body.drivers;
  assert.equal(list.find((d) => d._id === String(driver.id)).accountVerified, true);
  const found = (await request(app).get('/admin/drivers/search').query({ id: '80001' }).expect(200)).body;
  assert.equal(found.driver.accountVerified, true);

  const removed = await setVerified('drivers', driver.id, false).expect(200);
  assert.equal(removed.body.accountVerified, false);
  assert.equal(removed.body.accountVerifiedAt, null);
  assert.equal((await me(driver)).accountVerified, false);
});

test('a verified customer: the badge reaches the customer and the driver', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await setVerified('users', customer.id, true).expect(200);

  const own = await me(customer);
  assert.equal(own.accountVerified, true);
  assert.deepEqual(own.serviceTypes, [], 'customers have no service types');
  assert.equal(
    (await request(app).get('/admin/users').expect(200)).body.users
      .find((u) => u._id === String(customer.id)).accountVerified,
    true,
  );

  const order = await Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'Bread',
    phone: '0590000011',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
  });
  const pending = (await driver.as(request(app).get('/api/provider/pending-orders')).expect(200)).body;
  const seen = pending.find((o) => String(o._id) === String(order._id));
  assert.equal(seen.customerId.accountVerified, true);
});

test('the customer sees the badge next to a verified driver\'s offer', async () => {
  const customer = await account('customer');
  const verifiedDriver = await account('provider');
  const otherDriver = await account('provider');
  await setVerified('drivers', verifiedDriver.id, true).expect(200);

  const order = await Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'Bread',
    phone: '0590000011',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
  });
  for (const d of [verifiedDriver, otherDriver]) {
    await lifecycle.submitOffer({ orderId: order._id, providerId: d.id, price: 15, estimatedTime: 20 });
  }

  const offers = (await customer.as(request(app).get(`/api/offers/order/${order._id}`)).expect(200)).body;
  const byDriver = new Map(offers.map((o) => [String(o.providerId._id), o.providerId.accountVerified]));
  assert.equal(byDriver.get(String(verifiedDriver.id)), true);
  assert.equal(byDriver.get(String(otherDriver.id)), false);
});

test('only an admin route of the right role, and only true or false', async () => {
  const customer = await account('customer');
  const driver = await account('provider');

  // A driver is not found among the customers, and the other way round.
  await setVerified('users', driver.id, true).expect(404);
  await setVerified('drivers', customer.id, true).expect(404);
  for (const verified of ['true', 1, null, undefined]) {
    await setVerified('drivers', driver.id, verified).expect(400);
  }
  assert.equal((await User.findById(driver.id).lean()).accountVerified, false);
  assert.equal((await User.findById(customer.id).lean()).accountVerified, false);
});
