// SMS to sign-ups from the owner's phone (the owner, 2026-12-16;
// services/signupSms.js, routes/adminSms.js): accepting or refusing a
// driver or a store sends the SMS only when switched on and set up; the
// dashboard switches it and sends a test. Real routes, in-memory MongoDB
// replica set; the gateway is a fake fetch.
const { after, afterEach, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-signup-sms';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-signup-sms';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-signup-sms';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const AppFeature = require('../src/models/AppFeature');
const PendingProvider = require('../src/models/PendingProvider');
const PendingStore = require('../src/models/PendingStore');
const RejectedSignup = require('../src/models/RejectedSignup');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const User = require('../src/models/User');
const { setApprovalMailerForTests } = require('../src/services/signupRejections');
const sms = require('../src/services/signupSms');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.102.${ip % 250}`; };
let sent = [];
const adminId = new mongoose.Types.ObjectId().toString();

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_signup_sms'));
  await Promise.all([User, PendingProvider, PendingStore, Store, AppFeature].map((model) => model.createIndexes()));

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
  admin.use('/sms', require('../src/routes/adminSms'));
  app.use('/admin', admin);

  // Mail is not what is checked here.
  setApprovalMailerForTests({ sendSignupApproved: async () => {}, sendSignupRejected: async () => {} });
});

beforeEach(() => {
  sent = [];
  process.env.SMS_GATEWAY_USER = 'phone-user';
  process.env.SMS_GATEWAY_PASSWORD = 'phone-pass';
  delete process.env.SMS_GATEWAY_PASSPHRASE;
  sms.setSmsFetchForTests(async (url, options) => {
    sent.push(JSON.parse(options.body));
    return { ok: true, status: 202 };
  });
});

afterEach(async () => {
  await Promise.all([User, PendingProvider, PendingStore, RejectedSignup, Store, StoreSection, AppFeature]
    .map((model) => model.deleteMany({})));
});

after(async () => {
  sms.setSmsFetchForTests(null);
  setApprovalMailerForTests(null);
  delete process.env.SMS_GATEWAY_USER;
  delete process.env.SMS_GATEWAY_PASSWORD;
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

async function waitForSms(count) {
  for (let i = 0; i < 100 && sent.length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await new Promise((resolve) => setTimeout(resolve, 60));
  return sent;
}

async function driverSignUp(email, phone) {
  const res = await request(app).post('/api/auth/register').set('X-Forwarded-For', from()).send({
    fullName: 'سائق جديد', email, password: PASSWORD, role: 'provider',
    phone, area: AREA, governorate: GOVERNORATE, serviceTypes: ['product'], privacyPolicy: true,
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

test('off by default: accepting a driver sends no SMS', async () => {
  const state = await request(app).get('/admin/sms').expect(200);
  assert.deepEqual({ enabled: state.body.enabled, configured: state.body.configured }, { enabled: false, configured: true });
  const pending = await driverSignUp('quiet.driver@example.test', '0599700001');
  await request(app).post(`/admin/drivers/pending/${pending._id}/approve`).expect(200);
  assert.equal((await waitForSms(1)).length, 0);
});

test('switched on: accepting and refusing drivers and stores each send their SMS', async () => {
  const on = await request(app).put('/admin/sms').send({ enabled: true }).expect(200);
  assert.equal(on.body.enabled, true);

  const driver = await driverSignUp('ok.driver@example.test', '0599700002');
  await request(app).post(`/admin/drivers/pending/${driver._id}/approve`).expect(200);
  const refusedDriver = await driverSignUp('no.driver@example.test', '0521234567');
  await request(app).delete(`/admin/drivers/pending/${refusedDriver._id}/reject`)
    .send({ reason: 'صورة الرخصة غير واضحة' }).expect(200);
  const store = await storeRequest('ok.store@example.test', '0569700003');
  await request(app).post(`/admin/stores/requests/${store._id}/approve`).expect(200);
  const refusedStore = await storeRequest('no.store@example.test', '0599700004');
  await request(app).delete(`/admin/stores/requests/${refusedStore._id}/reject`)
    .send({ reason: 'الموقع غير صحيح' }).expect(200);

  const messages = await waitForSms(4);
  assert.equal(messages.length, 4);
  const byNumber = new Map(messages.map((m) => [m.phoneNumbers[0], m.textMessage.text]));
  assert.match(byNumber.get('+970599700002'), /تمت الموافقة على تسجيلك كسائق/);
  assert.match(byNumber.get('+972521234567'), /لم تتم الموافقة على طلب تسجيلك\. السبب: صورة الرخصة غير واضحة\./);
  assert.match(byNumber.get('+970569700003'), /تمت الموافقة على متجرك/);
  assert.match(byNumber.get('+970599700004'), /لم تتم الموافقة على طلب متجرك\. السبب: الموقع غير صحيح\./);
});

test('on, but the phone is not set up on the server: nothing goes out, the dashboard says so', async () => {
  await request(app).put('/admin/sms').send({ enabled: true }).expect(200);
  delete process.env.SMS_GATEWAY_USER;
  const state = await request(app).get('/admin/sms').expect(200);
  assert.equal(state.body.configured, false);
  const pending = await driverSignUp('unset.driver@example.test', '0599700005');
  await request(app).post(`/admin/drivers/pending/${pending._id}/approve`).expect(200);
  assert.equal((await waitForSms(1)).length, 0);
  const test = await request(app).post('/admin/sms/test').send({ phone: '0599700005' }).expect(409);
  assert.match(test.body.message, /مش مربوط/);
});

test('the test message goes to the number typed; a wrong number or a failing phone is said', async () => {
  await request(app).put('/admin/sms').send({ enabled: 'yes' }).expect(400);
  const ok = await request(app).post('/admin/sms/test').send({ phone: '0599700006' }).expect(200);
  assert.equal(ok.body.success, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].phoneNumbers[0], '+970599700006');
  assert.match(sent[0].textMessage.text, /رسالة تجربة/);

  await request(app).post('/admin/sms/test').send({ phone: '12345' }).expect(400);
  sms.setSmsFetchForTests(async () => ({ ok: false, status: 401 }));
  const failed = await request(app).post('/admin/sms/test').send({ phone: '0599700006' }).expect(502);
  assert.match(failed.body.message, /SMS Gateway/);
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
