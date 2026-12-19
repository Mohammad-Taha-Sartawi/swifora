// After the team accepts or refuses a driver's or a store's sign-up (the
// owner, 2026-12-16): the answer carries who to message, for the message
// the owner sends from their own phone (services/signupContact.js,
// public/js/signup-message.js), and the device that sent the sign-up is
// told in the app (services/signupPush.js). Real routes, in-memory MongoDB
// replica set; Firebase is a fake client.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-signup-push';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-signup-push';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-signup-push';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const PendingProvider = require('../src/models/PendingProvider');
const PendingStore = require('../src/models/PendingStore');
const RejectedSignup = require('../src/models/RejectedSignup');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const User = require('../src/models/User');
const { setApprovalMailerForTests } = require('../src/services/signupRejections');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.102.${ip % 250}`; };
const adminId = new mongoose.Types.ObjectId().toString();

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_signup_push'));
  await Promise.all([User, PendingProvider, PendingStore, Store].map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  const admin = express.Router();
  admin.use((req, res, next) => {
    req.session = { admin: { id: adminId, role: 'admin' } };
    req.adminUser = { id: adminId, isOwner: true, permissions: [] };
    next();
  });
  admin.use('/drivers', require('../src/routes/adminDrivers'));
  admin.use('/stores', require('../src/routes/adminStores'));
  app.use('/admin', admin);

  // Mail is not what is checked here.
  setApprovalMailerForTests({ sendSignupApproved: async () => {}, sendSignupRejected: async () => {} });
});

afterEach(async () => {
  await Promise.all([User, PendingProvider, PendingStore, RejectedSignup, Store, StoreSection]
    .map((model) => model.deleteMany({})));
});

after(async () => {
  setApprovalMailerForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

async function driverSignUp(email, phone, extra = {}) {
  const res = await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق جديد', email, password: PASSWORD, role: 'provider',
    phone, area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'], privacyPolicy: true, ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return PendingProvider.findOne({ email }).lean();
}

async function storeRequest(email, phone) {
  const section = await StoreSection.create({ name: `مطاعم ${email}` });
  return PendingStore.create({
    ownerName: 'صاحب متجر', email, password: await bcrypt.hash(PASSWORD, 4),
    storeName: 'مخبز التجربة', sectionId: section._id, phone,
    governorate: GOVERNORATE, area: AREA, location: { lat: 31.9, lng: 35.2 },
  });
}

test('accepting or refusing answers with who to message, for the owner\'s own phone', async () => {
  const driver = await driverSignUp('ok.driver@example.test', '0599700002');
  const accepted = await request(app).post(`/admin/drivers/pending/${driver._id}/approve`).expect(200);
  // Its email not confirmed yet: the link to send by message too (2026-12-16).
  const { confirmLink, ...contact } = accepted.body.contact;
  assert.match(confirmLink, /\/verify-email\?token=[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(contact, {
    name: 'سائق جديد', phone: '0599700002', international: '+970599700002', role: 'provider', outcome: 'approved',
  });

  const refusedDriver = await driverSignUp('no.driver@example.test', '0521234567');
  const refused = await request(app).delete(`/admin/drivers/pending/${refusedDriver._id}/reject`)
    .send({ reason: 'صورة الرخصة غير واضحة' }).expect(200);
  assert.deepEqual(refused.body.contact, {
    name: 'سائق جديد', phone: '0521234567', international: '+972521234567',
    role: 'provider', outcome: 'rejected', reason: 'صورة الرخصة غير واضحة',
  });

  const store = await storeRequest('ok.store@example.test', '0569700003');
  const storeOk = await request(app).post(`/admin/stores/requests/${store._id}/approve`).expect(200);
  assert.deepEqual(storeOk.body.contact, {
    name: 'صاحب متجر', phone: '0569700003', international: '+970569700003', role: 'store', outcome: 'approved',
  });

  const refusedStore = await storeRequest('no.store@example.test', '0599700004');
  const storeNo = await request(app).delete(`/admin/stores/requests/${refusedStore._id}/reject`)
    .send({ reason: 'الموقع غير صحيح' }).expect(200);
  assert.equal(storeNo.body.contact.outcome, 'rejected');
  assert.equal(storeNo.body.contact.reason, 'الموقع غير صحيح');
  assert.equal(storeNo.body.contact.international, '+970599700004');
});

// ---- The app's notification (services/signupPush.js) ----------------------

const PushToken = require('../src/models/PushToken');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');

function fakeMessaging() {
  const pushes = [];
  setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      pushes.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
  return pushes;
}

async function waitFor(list, count) {
  for (let i = 0; i < 100 && list.length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await new Promise((resolve) => setTimeout(resolve, 60));
  return list;
}

test('a sign-up sends its device: accepted, the device becomes the account\'s and is told', async () => {
  const pushes = fakeMessaging();
  try {
    const res = await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
      fullName: 'سائق بإشعار', email: 'push.driver@example.test', password: PASSWORD, role: 'provider',
      phone: '0599700010', area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'], privacyPolicy: true,
      pushToken: 'device-token-driver', pushPlatform: 'android', appBuild: 3007,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const pending = await PendingProvider.findOne({ email: 'push.driver@example.test' }).lean();
    // Never shown: the dashboard's lists do not carry it.
    assert.equal(pending.signupPush, undefined);
    const kept = await PendingProvider.findById(pending._id).select('+signupPush').lean();
    assert.deepEqual(kept.signupPush, { token: 'device-token-driver', platform: 'android', appBuild: 3007 });

    await request(app).post(`/admin/drivers/pending/${pending._id}/approve`).expect(200);
    const sent = await waitFor(pushes, 1);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].tokens, ['device-token-driver']);
    assert.equal(sent[0].notification.title, 'تمت الموافقة على حسابك ✅');
    assert.match(sent[0].notification.body, /استقبال الطلبات/);
    assert.equal(sent[0].data.type, 'signup_approved');
    const driver = await User.findOne({ email: 'push.driver@example.test' }).lean();
    const token = await PushToken.findOne({ token: 'device-token-driver' }).lean();
    assert.equal(String(token.userId), String(driver._id));
    assert.equal(token.platform, 'android');
    assert.equal(token.appBuild, 3007);
  } finally {
    setMessagingClientForTesting(null);
    await PushToken.deleteMany({});
  }
});

test('a refused store\'s device is told to sign in for the reason; an old app sends nothing', async () => {
  const pushes = fakeMessaging();
  try {
    const store = await storeRequest('push.store@example.test', '0599700011');
    await PendingStore.updateOne(
      { _id: store._id },
      { $set: { signupPush: { token: 'device-token-store', platform: 'ios', appBuild: null } } },
    );
    await request(app).delete(`/admin/stores/requests/${store._id}/reject`).send({ reason: 'الموقع غير صحيح' }).expect(200);
    const sent = await waitFor(pushes, 1);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].tokens, ['device-token-store']);
    assert.equal(sent[0].data.type, 'signup_rejected');
    assert.match(sent[0].notification.body, /سجّل الدخول لتعرف السبب/);

    // A sign-up from an app before this: no token, no notification.
    const old = await driverSignUp('old.app@example.test', '0599700012');
    await request(app).post(`/admin/drivers/pending/${old._id}/approve`).expect(200);
    assert.equal((await waitFor(pushes, 2)).length, 1);
  } finally {
    setMessagingClientForTesting(null);
    await PushToken.deleteMany({});
  }
});
