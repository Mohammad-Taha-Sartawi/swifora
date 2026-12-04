// Cleanup 2026-12-04 (16): the "registered phone" of an account was worked
// out in ten places, each its own copy. Three of them (the customer and
// driver lists, and the commission report) forgot accounts made before
// phoneNumbers existed, whose number is only in the old `phone` field, and
// showed them with no number. One helper, primaryPhoneOf, now serves all.
// Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-legacy-phone';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-legacy-phone';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-legacy-phone';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const { commissionReport } = require('../src/services/commissionReport');

const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
let replSet;
let app;

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_legacy_phone'));
  await Promise.all([User.createIndexes(), Order.createIndexes()]);
  app = express();
  app.set('io', { to: () => ({ emit: () => {} }), in: () => ({ disconnectSockets: () => {} }) });
  app.use(express.json());
  // The admin session, CSRF and permission checks have their own tests.
  app.use('/admin/users', require('../src/routes/adminUsers'));
  app.use('/admin/drivers', require('../src/routes/adminDrivers'));
});

afterEach(async () => {
  await Promise.all([User.collection.deleteMany({}), Order.collection.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

// Written straight to the collection: the schema no longer knows `phone`,
// but accounts from before phoneNumbers still carry it.
async function account(role, fields) {
  const { insertedId } = await User.collection.insertOne({
    fullName: `${role} ${fields.publicId}`,
    email: `${role}${fields.publicId}@example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    deleted: false,
    createdAt: new Date(),
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...fields,
  });
  return insertedId;
}

test('an account with only the old phone field shows its number in the dashboard lists', async () => {
  await account('customer', { publicId: '81001', phone: '0599111001' });
  await account('customer', {
    publicId: '81002',
    phone: '0599111999',
    phoneNumbers: [
      { number: '0599111002', primary: false },
      { number: '0599111003', primary: true },
    ],
  });
  await account('provider', { publicId: '82001', phone: '0599222001' });
  await account('provider', { publicId: '82002', phoneNumbers: [] });

  const users = (await request(app).get('/admin/users').expect(200)).body.users;
  const userPhone = (id) => users.find((user) => user.publicId === id).phone;
  assert.equal(userPhone('81001'), '0599111001', 'the old field is used when there is no list');
  assert.equal(userPhone('81002'), '0599111003', 'the primary number wins over the old field');

  const drivers = (await request(app).get('/admin/drivers').expect(200)).body.drivers;
  const driverPhone = (id) => drivers.find((driver) => driver.publicId === id).phone;
  assert.equal(driverPhone('82001'), '0599222001');
  assert.equal(driverPhone('82002'), '', 'no number at all stays empty');
});

test('the commission report shows the old phone field of a driver', async () => {
  const driverId = await account('provider', { publicId: '83001', phone: '0599333001' });
  const customerId = await account('customer', { publicId: '83002', phone: '0599333002' });
  const now = new Date();
  await Order.collection.insertOne({
    customerId,
    providerId: driverId,
    status: 'completed',
    serviceType: 'product',
    area: AREA,
    governorate: GOVERNORATE,
    description: 'legacy phone',
    platformCommission: 5,
    price: 20,
    providerEarning: 15,
    acceptedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  const report = await commissionReport('month', now);
  const row = report.drivers.find((driver) => driver.publicId === '83001');
  assert.ok(row, `the driver is in the report: ${JSON.stringify(report)}`);
  assert.equal(row.phone, '0599333001');
});
