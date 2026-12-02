// Suggestions and feedback: a customer or driver sends one from the app, the
// admins get an alert, and the dashboard lists it (newest first) until an
// admin marks it read. Real HTTP, in-memory MongoDB.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-11-feedback';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-11-feedback';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-11-feedback';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const Feedback = require('../src/models/Feedback');
const alerts = require('../src/services/adminAlerts');
const { planLiveEffects } = require('../src/services/liveUpdates');

const PASSWORD = 'Cedar!River2026#Strong';
let mongoServer;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };
const pushes = [];

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_feedback'));
  await Promise.all([User.init(), Feedback.init()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/feedback', require('../src/routes/feedback'));
  // The admin session and CSRF checks have their own tests.
  app.use('/admin/feedback', require('../src/routes/adminFeedback'));
  alerts.setSenderForTesting(async (subscription, payload) => {
    pushes.push(JSON.parse(payload));
  });
});

afterEach(async () => {
  pushes.length = 0;
  alerts.resetForTesting();
  alerts.setSenderForTesting(async (subscription, payload) => {
    pushes.push(JSON.parse(payload));
  });
  await Promise.all([
    User.deleteMany({}), Feedback.deleteMany({}), Admin.deleteMany({}), AdminPushSubscription.deleteMany({}),
  ]);
});

after(async () => {
  alerts.resetForTesting();
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(70100 + n),
    phoneNumbers: [{ number: `05994000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

const send = (who, body) => who.as(request(app).post('/api/feedback')).send(body);

async function waitForPush(kind) {
  for (let i = 0; i < 50; i += 1) {
    const push = pushes.find((p) => p.kind === kind);
    if (push) return push;
    await new Promise((r) => { setTimeout(r, 20); });
  }
  return null;
}

test('a customer and a driver send feedback; the admins are alerted', async () => {
  const admin = await Admin.create({ fullName: 'Admin', email: 'admin@example.test', password: 'x', permissions: ['feedback.view'] });
  await AdminPushSubscription.create({
    adminId: admin._id,
    endpoint: 'https://fcm.googleapis.com/fcm/send/admin-device',
    keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
  });
  const customer = await account('customer');
  const driver = await account('provider');

  const sent = await send(customer, { category: 'suggestion', message: '  Please add card payments  ' }).expect(201);
  assert.equal(sent.body.success, true);
  const push = await waitForPush('feedback');
  assert.ok(push, 'the admins got an alert');
  assert.equal(push.page, 'feedback');
  assert.ok(!JSON.stringify(push).includes('card payments'), 'no content in the alert');

  await send(driver, { category: 'improvement', message: 'Bigger map on the order page' }).expect(201);

  const stored = await Feedback.find().sort({ createdAt: 1 }).lean();
  assert.equal(stored.length, 2);
  assert.equal(stored[0].role, 'customer');
  assert.equal(stored[0].message, 'Please add card payments');
  const customerAccount = await User.findById(customer.id).lean();
  assert.equal(stored[0].fullName, customerAccount.fullName);
  assert.equal(stored[0].publicId, customerAccount.publicId);
  assert.equal(stored[1].role, 'provider');
  assert.equal(stored[1].status, 'new');

  // The dashboard tells the badge to refresh.
  assert.deepEqual(
    planLiveEffects({ ns: { coll: 'feedbacks' }, operationType: 'insert', documentKey: { _id: stored[0]._id } }).adminTopics,
    ['dashboard', 'feedback'],
  );
});

test('only a real category and a real message', async () => {
  const customer = await account('customer');
  assert.equal((await send(customer, { category: 'spam', message: 'Hello there' }).expect(400)).body.code, 'INVALID_CATEGORY');
  assert.equal((await send(customer, { category: 'feedback', message: ' hi ' }).expect(400)).body.code, 'MESSAGE_REQUIRED');
  assert.equal(
    (await send(customer, { category: 'feedback', message: 'x'.repeat(2001) }).expect(400)).body.code,
    'MESSAGE_TOO_LONG',
  );
  await request(app).post('/api/feedback').send({ category: 'feedback', message: 'No login' }).expect(401);
  assert.equal(await Feedback.countDocuments(), 0);
});

test('the dashboard lists, filters and marks feedback read', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await send(customer, { category: 'suggestion', message: 'First message' }).expect(201);
  await send(driver, { category: 'feedback', message: 'Second message' }).expect(201);

  const list = (await request(app).get('/admin/feedback').expect(200)).body;
  assert.equal(list.newCount, 2);
  assert.deepEqual(list.items.map((i) => i.message), ['Second message', 'First message']);
  const drivers = (await request(app).get('/admin/feedback?role=provider').expect(200)).body;
  assert.deepEqual(drivers.items.map((i) => i.role), ['provider']);

  const first = list.items[1];
  const read = (await request(app).put(`/admin/feedback/${first.id}/read`).expect(200)).body;
  assert.equal(read.item.status, 'read');
  assert.ok(read.item.readAt);
  assert.equal((await request(app).get('/admin/feedback').expect(200)).body.newCount, 1);
  assert.equal((await request(app).get('/admin/feedback?status=new').expect(200)).body.items.length, 1);

  await request(app).put(`/admin/feedback/${new mongoose.Types.ObjectId()}/read`).expect(404);
  const all = (await request(app).post('/admin/feedback/read-all').expect(200)).body;
  assert.equal(all.updated, 1);
  assert.equal((await request(app).get('/admin/feedback').expect(200)).body.newCount, 0);
});

test('the "carried out" tick: on, off, and as a filter', async () => {
  const customer = await account('customer');
  await send(customer, { category: 'suggestion', message: 'Add card payments' }).expect(201);
  await send(customer, { category: 'improvement', message: 'Bigger buttons' }).expect(201);
  const [second, first] = (await request(app).get('/admin/feedback').expect(200)).body.items;
  assert.equal(first.implemented, false);

  const done = (await request(app).put(`/admin/feedback/${first.id}/implemented`).send({ implemented: true }).expect(200)).body.item;
  assert.equal(done.implemented, true);
  assert.ok(done.implementedAt);
  // Carried out means read.
  assert.equal(done.status, 'read');
  assert.ok(done.readAt);

  const onlyDone = (await request(app).get('/admin/feedback?implemented=true').expect(200)).body.items;
  assert.deepEqual(onlyDone.map((i) => i.id), [first.id]);
  const notDone = (await request(app).get('/admin/feedback?implemented=false').expect(200)).body.items;
  assert.deepEqual(notDone.map((i) => i.id), [second.id]);

  const undone = (await request(app).put(`/admin/feedback/${first.id}/implemented`).send({ implemented: false }).expect(200)).body.item;
  assert.equal(undone.implemented, false);
  assert.equal(undone.implementedAt, null);
  assert.equal(undone.status, 'read', 'stays read');

  await request(app).put(`/admin/feedback/${first.id}/implemented`).send({ implemented: 'yes' }).expect(400);
  await request(app).put(`/admin/feedback/${new mongoose.Types.ObjectId()}/implemented`).send({ implemented: true }).expect(404);
});

test('the dashboard shows the sender\'s current ID; the saved one once deleted', async () => {
  const driver = await account('provider');
  await send(driver, { category: 'feedback', message: 'Works well, thanks' }).expect(201);
  const savedId = (await Feedback.findOne().lean()).publicId;

  // An admin gives the driver another ID afterwards.
  await User.updateOne({ _id: driver.id }, { $set: { publicId: '81001', fullName: 'Renamed Driver' } });
  const [item] = (await request(app).get('/admin/feedback').expect(200)).body.items;
  assert.equal(item.publicId, '81001');
  assert.equal(item.fullName, 'Renamed Driver');
  // The details window gets the same after a tick or a read.
  const ticked = (await request(app).put(`/admin/feedback/${item.id}/implemented`).send({ implemented: true }).expect(200)).body.item;
  assert.equal(ticked.publicId, '81001');
  const read = (await request(app).put(`/admin/feedback/${item.id}/read`).expect(200)).body.item;
  assert.equal(read.publicId, '81001');

  // The account is gone: the copy saved when it was sent.
  await User.updateOne({ _id: driver.id }, { $set: { deleted: true } });
  const [gone] = (await request(app).get('/admin/feedback').expect(200)).body.items;
  assert.equal(gone.publicId, savedId);
});
