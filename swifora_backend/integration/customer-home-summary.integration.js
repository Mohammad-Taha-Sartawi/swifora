// What the customer's home needs (the owner, 2026-12-23): GET /api/orders
// says how many prices wait on an order and who took it; and a finished
// order can still be reported by both sides. Real HTTP and routes, in-memory
// MongoDB replica set.
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-customerhome';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-customerhome';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-customerhome';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Report = require('../src/models/Report');

const PASSWORD = 'Cedar!River2026#Strong';
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_customer_home'));
  await Promise.all([User.init(), Order.init(), Offer.init(), Report.init()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/orders', require('../src/routes/orders'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/reports', require('../src/routes/reports'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`, email, password: await bcrypt.hash(PASSWORD, 4), role, status: 'active',
    area: 'Al-Bireh', governorate: 'رام الله والبيرة', publicId: String(90000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product', 'people', 'goods'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, name: user.fullName, as };
}

test('the prices waiting, the driver, then a report from each side after it is finished', async () => {
  const customer = await account('customer');
  const first = await account('provider');
  const second = await account('provider');
  const mine = async () => (await customer.as(request(app).get('/api/orders')).expect(200)).body[0];

  const { _id: orderId } = (await customer.as(request(app).post('/api/orders')).send({
    type: 'product', description: 'Bread', phone: '0599123456', location: 'Main street',
  }).expect(201)).body;
  assert.equal((await mine()).offersCount, undefined);

  const price = (driver, amount) => driver.as(request(app).post('/api/offers'))
    .send({ orderId, price: amount, estimatedTime: 15 }).expect(201);
  const chosen = await price(first, 20);
  await price(second, 25);
  assert.equal((await mine()).offersCount, 2);
  // A driver who switched off since is not counted, as on the offers screen.
  await User.updateOne({ _id: second.id }, { $set: { isAvailable: false } });
  assert.equal((await mine()).offersCount, 1);

  await customer.as(request(app).post(`/api/offers/${chosen.body._id}/accept`)).expect(200);
  const taken = await mine();
  assert.equal(taken.providerName, first.name);
  assert.equal(taken.offersCount, undefined);

  await Order.updateOne({ _id: orderId }, { $set: { status: 'completed', completedAt: new Date() } });
  assert.equal((await mine()).providerName, undefined);

  const report = (who, reportType) => who.as(request(app).post('/api/reports'))
    .send({ reportedPublicId: '', reportType, content: 'صوته عالي', orderId });
  assert.equal((await report(customer, 'driver').expect(201)).body.report.reportedUserId, String(first.id));
  assert.equal((await report(first, 'user').expect(201)).body.report.reportedUserId, String(customer.id));
  // Not their order.
  await report(second, 'user').expect(403);
});
