// App update notices: the dashboard announces a new version, the push goes
// only to devices on an older one, and the app asks on start whether it
// must (or may) update. Real (in-memory) MongoDB, production routers.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const appUpdateRoutes = require('../src/routes/appUpdate');
const adminAppUpdateRoutes = require('../src/routes/adminAppUpdate');
const AppUpdateNotice = require('../src/models/AppUpdateNotice');
const PushToken = require('../src/models/PushToken');
const Store = require('../src/models/Store');
const User = require('../src/models/User');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');
const { ANDROID_STORE_URL, parseAppBuild } = require('../src/services/appUpdates');

let mongoServer;
let app;
let sent;
let staff = null;

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: {
      version: '8.2.6',
      downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries'),
    },
  });
  await mongoose.connect(mongoServer.getUri('swifora_app_update_integration'));
  app = express();
  app.use(express.json());
  app.use('/api/app', appUpdateRoutes);
  // The dashboard's session and permission checks are tested elsewhere
  // (admin-permissions.test.js); here a signed-in staff member is assumed.
  app.use('/admin/app-update', (req, _res, next) => {
    req.adminUser = staff || { fullName: 'موظف التجربة', isOwner: true };
    next();
  }, adminAppUpdateRoutes);
});

after(async () => {
  setMessagingClientForTesting(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    AppUpdateNotice.deleteMany({}),
    PushToken.deleteMany({}),
    User.deleteMany({}),
    Store.deleteMany({}),
  ]);
  sent = [];
  staff = null;
  setMessagingClientForTesting({
    async sendEachForMulticast(message) {
      sent.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
});

let accountSeq = 0;
async function account(role, extra = {}) {
  accountSeq += 1;
  return User.create({
    fullName: `حساب ${accountSeq}`,
    email: `account${accountSeq}@example.com`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    ...extra,
  });
}

async function device(user, token, appBuild, platform = 'android') {
  return PushToken.create({ userId: user._id, token, platform, appBuild });
}

const sentTokens = () => sent.flatMap((message) => message.tokens).sort();

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('build numbers: whole positive numbers only', () => {
  assert.equal(parseAppBuild('3012'), 3012);
  assert.equal(parseAppBuild(3012), 3012);
  for (const bad of [undefined, null, '', '0', '-1', '3.5', 'abc', '99999999999', '2100000001']) {
    assert.equal(parseAppBuild(bad), null, String(bad));
  }
});

test('no notice: the app is not asked to update', async () => {
  const res = await request(app).get('/api/app/update?platform=android&build=3012').expect(200);
  assert.deepEqual(res.body, { update: false });
});

test('the check needs a platform and a build number', async () => {
  await request(app).get('/api/app/update?platform=android').expect(400);
  await request(app).get('/api/app/update?build=3012').expect(400);
  await request(app).get('/api/app/update?platform=android&build=abc').expect(400);
});

test('a notice reaches only older Android devices of active accounts', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const frozen = await account('customer', { status: 'inactive' });
  const removed = await account('provider', { deleted: true });
  await device(customer, 'old-customer', 3010);
  await device(customer, 'before-reporting', null);
  await device(driver, 'old-driver', 3012);
  await device(driver, 'current-driver', 3013);
  await device(driver, 'newer-driver', 3014);
  await device(customer, 'iphone', 5, 'ios');
  await device(frozen, 'frozen', 3000);
  await device(removed, 'removed', 3000);

  const res = await request(app)
    .post('/admin/app-update')
    .send({ versionCode: 3013, title: 'تحديث جديد', body: 'حدّث التطبيق', mandatory: false })
    .expect(200);
  await settle();

  assert.equal(res.body.success, true);
  assert.equal(res.body.count, 3);
  assert.deepEqual(sentTokens(), ['before-reporting', 'old-customer', 'old-driver']);
  assert.equal(sent[0].notification.title, 'تحديث جديد');
  assert.equal(sent[0].data.type, 'app_update');
  assert.equal(sent[0].data.versionCode, '3013');
  assert.equal(sent[0].data.mandatory, '0');

  const notice = await AppUpdateNotice.findOne().lean();
  assert.equal(notice.versionCode, 3013);
  assert.equal(notice.recipientCount, 3);
  assert.equal(notice.sentBy, 'موظف التجربة');
});

test('the app at an older build is offered the update; the new build is not', async () => {
  await request(app)
    .post('/admin/app-update')
    .send({ versionCode: 3013, title: 'تحديث جديد', body: 'حدّث التطبيق' })
    .expect(200);

  const older = await request(app).get('/api/app/update?platform=android&build=3012').expect(200);
  assert.deepEqual(older.body, {
    update: true,
    mandatory: false,
    versionCode: 3013,
    title: 'تحديث جديد',
    body: 'حدّث التطبيق',
    storeUrl: ANDROID_STORE_URL,
  });
  const current = await request(app).get('/api/app/update?platform=android&build=3013').expect(200);
  assert.deepEqual(current.body, { update: false });
  // No iPhone notices yet.
  const iphone = await request(app).get('/api/app/update?platform=ios&build=3012').expect(200);
  assert.deepEqual(iphone.body, { update: false });
});

test('a mandatory notice binds every older build, even after a later optional one', async () => {
  await request(app).post('/admin/app-update')
    .send({ versionCode: 3013, title: 'إجباري', body: 'لازم', mandatory: true }).expect(200);
  await request(app).post('/admin/app-update')
    .send({ versionCode: 3015, title: 'اختياري', body: 'إن شئت', mandatory: false }).expect(200);

  const belowMandatory = await request(app).get('/api/app/update?platform=android&build=3012').expect(200);
  assert.equal(belowMandatory.body.mandatory, true);
  // The newest version is the one offered.
  assert.equal(belowMandatory.body.versionCode, 3015);
  assert.equal(belowMandatory.body.title, 'اختياري');

  const pastMandatory = await request(app).get('/api/app/update?platform=android&build=3014').expect(200);
  assert.equal(pastMandatory.body.update, true);
  assert.equal(pastMandatory.body.mandatory, false);
});

test('a withdrawn notice no longer counts', async () => {
  const res = await request(app).post('/admin/app-update')
    .send({ versionCode: 3013, title: 'إجباري', body: 'لازم', mandatory: true }).expect(200);
  const id = res.body.notice._id;

  await request(app).post(`/admin/app-update/${id}/withdraw`).expect(200);
  const check = await request(app).get('/api/app/update?platform=android&build=3012').expect(200);
  assert.deepEqual(check.body, { update: false });

  // Twice, or an unknown id: refused.
  await request(app).post(`/admin/app-update/${id}/withdraw`).expect(404);
  await request(app).post('/admin/app-update/not-an-id/withdraw').expect(400);

  const list = await request(app).get('/admin/app-update').expect(200);
  assert.equal(list.body.notices[0].withdrawnBy, 'موظف التجربة');
  assert.ok(list.body.notices[0].withdrawnAt);
});

test('the dashboard refuses bad notices and older versions than one announced', async () => {
  for (const body of [
    { versionCode: 'abc', title: 'ع', body: 'ن' },
    { versionCode: 0, title: 'ع', body: 'ن' },
    { versionCode: 3013, title: '', body: 'ن' },
    { versionCode: 3013, title: 'ع', body: '   ' },
    { versionCode: 3013, title: 'ع'.repeat(151), body: 'ن' },
  ]) {
    const res = await request(app).post('/admin/app-update').send(body).expect(400);
    assert.equal(res.body.success, false);
  }
  await request(app).post('/admin/app-update')
    .send({ versionCode: 3013, title: 'ع', body: 'ن' }).expect(200);
  const older = await request(app).post('/admin/app-update')
    .send({ versionCode: 3012, title: 'ع', body: 'ن' }).expect(400);
  assert.match(older.body.message, /3013/);
  // The same version again (say, made mandatory) is allowed.
  await request(app).post('/admin/app-update')
    .send({ versionCode: 3013, title: 'ع', body: 'ن', mandatory: true }).expect(200);
});

test('the dashboard list shows the newest version a device reported', async () => {
  const customer = await account('customer');
  await device(customer, 'a', 3009);
  await device(customer, 'b', 3012);
  await device(customer, 'c', null);
  const res = await request(app).get('/admin/app-update').expect(200);
  assert.equal(res.body.newestDeviceBuild, 3012);
  assert.deepEqual(res.body.notices, []);
});

// iPhone (2026-12-18): its own notices, with the App Store link.
test('iPhone notices: only for iPhones, with the App Store link; none when the link is switched off', async () => {
  const customer = await account('customer');
  await device(customer, 'old-android', 3000);
  await device(customer, 'old-iphone', 3000, 'ios');
  const saved = process.env.IOS_APP_STORE_URL;
  try {
    process.env.IOS_APP_STORE_URL = '';
    const refused = await request(app).post('/admin/app-update')
      .send({ platform: 'ios', versionCode: 3013, title: 'تحديث', body: 'حدّث' }).expect(400);
    assert.match(refused.body.message, /App Store/);
    await request(app).post('/admin/app-update')
      .send({ platform: 'windows', versionCode: 3013, title: 'تحديث', body: 'حدّث' }).expect(400);

    delete process.env.IOS_APP_STORE_URL;
    const res = await request(app).post('/admin/app-update')
      .send({ platform: 'ios', versionCode: 3013, title: 'تحديث آيفون', body: 'حدّث', mandatory: true }).expect(200);
    await settle();
    assert.equal(res.body.count, 1);
    assert.deepEqual(sentTokens(), ['old-iphone']);

    const iphone = await request(app).get('/api/app/update?platform=ios&build=3006').expect(200);
    assert.equal(iphone.body.update, true);
    assert.equal(iphone.body.mandatory, true);
    assert.equal(iphone.body.storeUrl, 'https://apps.apple.com/app/id6843652933');
    // Android is not touched by an iPhone notice.
    const android = await request(app).get('/api/app/update?platform=android&build=3006').expect(200);
    assert.deepEqual(android.body, { update: false });
    const list = await request(app).get('/admin/app-update').expect(200);
    assert.equal(list.body.notices[0].platform, 'ios');
    assert.equal(list.body.iosReady, true);
  } finally {
    if (saved === undefined) delete process.env.IOS_APP_STORE_URL; else process.env.IOS_APP_STORE_URL = saved;
  }
});

test('a store on an old app hears about the update too', async () => {
  const store = await account('store');
  const customer = await account('customer');
  await device(store, 'store-old', 3100);
  await device(customer, 'customer-new', 3300);
  await request(app).post('/admin/app-update').send({ versionCode: 3300, platform: 'android', title: 'تحديث', body: 'نسخة جديدة' }).expect(200);
  await settle();
  await settle();
  assert.deepEqual(sentTokens(), ['store-old']);
  assert.equal(sent[0].data.type, 'app_update');
});

// ---- «مين على نسخة قديمة» ----

const oldApps = (query = {}) => request(app).get('/admin/app-update/old-apps').query(query);
/** A phone last used [daysAgo] days ago. */
async function usedPhone(user, token, appBuild, platform, daysAgo) {
  await device(user, token, appBuild, platform);
  await PushToken.updateOne({ token }, { $set: { updatedAt: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000) } }, { timestamps: false });
}

test('old apps: every account by the phone it used last, counted by role', async () => {
  const [both, oldDriver, newDriver, oldStore, web] = [
    await account('customer', { publicId: '50001' }), await account('provider'), await account('provider'), await account('store'), await account('customer'),
  ];
  await account('customer'); // no phone at all
  const frozen = await account('customer', { status: 'blocked' });
  const { insertedId: storeId } = await Store.collection.insertOne({ userId: oldStore._id, name: 'مخبز الأمل' });
  await usedPhone(both, 'both-old', 3100, 'android', 1);
  await usedPhone(both, 'both-new', 3300, 'android', 9);
  // Opened in a browser since: still judged by the phone.
  await usedPhone(both, 'both-web', null, 'web', 0);
  await usedPhone(oldDriver, 'driver-ios', 11, 'ios', 3);
  await usedPhone(newDriver, 'driver-ios-new', 16, 'ios', 2);
  await usedPhone(oldStore, 'store-none', null, 'android', 5);
  await usedPhone(web, 'web', null, 'web', 1);
  await usedPhone(frozen, 'frozen', 3000, 'android', 1);

  const { body } = await oldApps().expect(200);
  assert.deepEqual(body.newest, { android: 3300, ios: 16 });
  assert.deepEqual(body.counts, {
    customer: { new: 0, old: 1, unknown: 2 },
    provider: { new: 1, old: 1, unknown: 0 },
    store: { new: 0, old: 1, unknown: 0 },
  });
  assert.deepEqual(body.rows.map((row) => [row.id, row.role, row.platform, row.build]), [
    [both.id, 'customer', 'android', 3100],
    [oldDriver.id, 'provider', 'ios', 11],
    [oldStore.id, 'store', 'android', null],
  ]);
  assert.equal(body.rows[0].publicId, '50001');
  assert.equal(body.rows[2].name, 'مخبز الأمل');
  // A store's file opens by the store's id, not by its owner's account.
  assert.deepEqual(body.rows.map((row) => row.fileId), [both.id, oldDriver.id, String(storeId)]);
  assert.equal(body.total, 3);

  const stores = (await oldApps({ role: 'store' }).expect(200)).body;
  assert.deepEqual(stores.rows.map((row) => row.id), [oldStore.id]);
  // The build that is in the store is older than the newest phone.
  const compared = (await oldApps({ android: '3100' }).expect(200)).body;
  assert.equal(compared.counts.customer.old, 0);
  await oldApps({ role: 'admin' }).expect(400);
  await oldApps({ android: 'abc' }).expect(400);
});

test('old apps: names only of the kinds the staff member may view', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  await usedPhone(customer, 'c', null, 'android', 1);
  await usedPhone(driver, 'd', 3100, 'android', 1);
  await usedPhone(await account('customer'), 'n', 3300, 'android', 1);
  staff = { fullName: 'موظف', isOwner: false, permissions: ['appUpdate.view', 'drivers.view'] };
  const { body } = await oldApps().expect(200);
  assert.deepEqual(body.namesOf, ['provider']);
  assert.deepEqual(body.rows.map((row) => row.id), [driver.id]);
  assert.equal(body.counts.customer.old, 1);
  assert.deepEqual((await oldApps({ role: 'customer' }).expect(200)).body.rows, []);
});

test('nothing known about any phone: everyone is unknown, nobody is called old', async () => {
  await account('customer');
  const { body } = await oldApps().expect(200);
  assert.deepEqual(body.newest, { android: null, ios: null });
  assert.deepEqual(body.counts.customer, { new: 0, old: 0, unknown: 1 });
  assert.deepEqual(body.rows, []);
});
