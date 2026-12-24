// «الأجهزة المفتوحة هلأ»: where an account is signed in, and signing one
// browser out, or all, at once with the password as it was.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./staffHarness');
const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const { deviceHashOf, noteSession, sessionKey, signOutEverywhere, wasSignedOut } = require('../src/services/adminDevices');

before(() => h.start('swifora_staff_devices'));
after(h.stop);
beforeEach(h.clean);

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile';
const devicesOf = async (boss, id) => (await boss.get(`/admin/staff-access/${id}/devices`).expect(200)).body.devices;
const out = (answer) => answer.status === 302 && answer.headers.location === '/admin/login';
const cookieOf = (browser, name) => browser.agent.jar.getCookie(name, { path: '/admin', domain: '127.0.0.1', secure: false, script: false })?.value;
const alertsOn = (adminId, browser, name) => AdminPushSubscription.create({
  adminId, endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: 'k', auth: 'a' }, device: deviceHashOf({ cookies: { 'swifora_admin.device': cookieOf(browser, 'swifora_admin.device') } }),
});

test('each browser with its kind, and one signed out: session, connection, alerts, known device; the rest stays', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view']);
  const phone = await h.browserOf(account, { ua: IPHONE, remember: true });
  const desk = await h.browserOf(account);
  await alertsOn(account.id, phone, 'phone');
  await alertsOn(account.id, desk, 'desk');
  const devices = await devicesOf(boss, account.id);
  assert.deepEqual(devices.map((d) => [d.name, d.remembered, d.alerts, d.here]).sort(), [
    ['Chrome على Windows', false, true, false], ['Safari على iPhone', true, true, false],
  ]);
  assert.deepEqual(Object.keys(devices[0]).sort(), ['alerts', 'here', 'id', 'lastUseAt', 'name', 'remembered', 'since'], 'no address, no place');
  const password = (await Admin.findById(account.id).select('+password').lean()).password;

  const target = devices.find((d) => d.remembered);
  h.world.disconnected.length = 0;
  const done = await boss.del(`/admin/staff-access/${account.id}/devices/${target.id}`).expect(200);
  assert.match(done.body.message, /Safari على iPhone/);
  assert.deepEqual(h.world.disconnected, [`admin-session:${target.id}`]);
  assert.ok(out(await phone.get('/admin/orders')), 'the phone is out');
  await desk.get('/admin/orders').expect(200);
  assert.deepEqual((await AdminPushSubscription.find().lean()).map((s) => s.endpoint), ['https://fcm.googleapis.com/desk']);
  const kept = await Admin.findById(account.id).select('+password +knownDevices').lean();
  assert.equal(kept.password, password);
  assert.equal(kept.knownDevices.length, 1);
  // Pressed twice: nothing more to do.
  assert.equal((await boss.del(`/admin/staff-access/${account.id}/devices/${target.id}`)).status, 409);
  // The password still signs it in, as a new device.
  await h.browserOf(account, { ua: IPHONE });
  assert.equal((await devicesOf(boss, account.id)).length, 2);
});

test('all at once, sessions from before the list too; the owner keeps the browser he is on', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view']);
  const [one, two] = [await h.browserOf(account), await h.browserOf(account, { ua: ANDROID })];
  // As a session from the day before the list: on nobody's list.
  await Admin.updateOne({ _id: account.id }, { $set: { signedIn: [] } });
  const stored = await new Promise((resolve) => { h.world.sessions.all((_e, all) => resolve(all)); });
  for (const [id, data] of Object.entries(stored)) {
    if (data.admin?.id === account.id) { delete data.admin.listed; h.world.sessions.set(id, data); }
  }
  // It joins at its next request, once however many come together.
  await Promise.all([one.get('/admin/orders'), one.get('/admin/orders'), one.get('/admin/orders')]);
  assert.equal((await devicesOf(boss, account.id)).length, 1);

  assert.match((await boss.del(`/admin/staff-access/${account.id}/devices`).expect(200)).body.message, /من كل الأجهزة/);
  assert.ok(out(await one.get('/admin/orders')));
  assert.ok(out(await two.get('/admin/orders')), 'the one that never joined is out as well');
  assert.deepEqual(await devicesOf(boss, account.id), []);
  await (await h.browserOf(account)).get('/admin/orders').expect(200);

  const other = await h.owner({ ua: IPHONE });
  const me = (await Admin.findOne({ isOwner: true }).lean())._id;
  const mine = await devicesOf(boss, me);
  assert.deepEqual(mine.map((d) => [d.name, d.here]).sort(), [['Chrome على Windows', true], ['Safari على iPhone', false]]);
  const self = await boss.del(`/admin/staff-access/${me}/devices/${mine.find((d) => d.here).id}`);
  assert.equal(self.status, 409, 'not the one he is on');
  await boss.del(`/admin/staff-access/${me}/devices`).expect(200);
  assert.ok(out(await other.get('/admin/staff')));
  await boss.get('/admin/staff').expect(200);
  assert.equal((await devicesOf(boss, me)).length, 1);
});

test('a new password ends the others on the list too; signing out leaves it; staff may not look', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view']);
  const [one, two] = [await h.browserOf(account), await h.browserOf(account, { ua: ANDROID })];
  await one.post('/admin/reset-password', { currentPassword: h.STAFF_PASSWORD, newPassword: 'Olive!Harbor2027#New', confirmPassword: 'Olive!Harbor2027#New' }).expect(200);
  assert.deepEqual((await devicesOf(boss, account.id)).map((d) => d.name), ['Chrome على Windows']);
  assert.ok(out(await two.get('/admin/orders')));
  assert.equal((await one.get(`/admin/staff-access/${account.id}/devices`)).status, 403);
  assert.equal((await one.del(`/admin/staff-access/${account.id}/devices`)).status, 403);
  await one.post('/admin/logout');
  for (let i = 0; i < 40 && (await devicesOf(boss, account.id)).length; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  assert.deepEqual(await devicesOf(boss, account.id), []);
  assert.equal((await boss.del('/admin/staff-access/507f1f77bcf86cd799439011/devices')).status, 404);
});

test('without its alerts, the end of a day keeps the phone ringing in the next one', async () => {
  const account = await h.staffAccount(['orders.view']);
  const phone = await h.browserOf(account, { ua: IPHONE });
  await alertsOn(account.id, phone, 'phone');
  await signOutEverywhere(null, account.id, { forget: false });
  assert.ok(out(await phone.get('/admin/orders')));
  assert.equal(await AdminPushSubscription.countDocuments({ adminId: account.id }), 1);
  // A request that carries no session is never on the list.
  assert.equal(sessionKey(undefined), '');
  assert.equal(wasSignedOut({ signedIn: [] }, { listed: true }, undefined), false);
  assert.equal(await noteSession({ session: { admin: { id: account.id } } }, { _id: account.id }), undefined);
});


test('the same browser signed in again is one line, and an older line of it never takes the owner out', async () => {
  const boss = await h.owner();
  const me = (await Admin.findOne({ isOwner: true }).lean())._id;
  // Closed and opened: the browser keeps its own cookie, not the session's.
  const again = (session) => {
    session.agent.jar.setCookie('swifora_admin.sid=gone; path=/admin; expires=Thu, 01 Jan 1970 00:00:00 GMT', '127.0.0.1', '/admin');
    return h.owner({ agent: session.agent });
  };
  const now = await again(boss);
  const [only, ...more] = await devicesOf(now, me);
  assert.deepEqual([only.here, more.length], [true, 0], 'the session he left is not another device');

  // One that was on the list from before (a session of the same browser).
  const kept = await Admin.findById(me).select('signedIn').lean();
  await Admin.updateOne({ _id: me }, { $push: { signedIn: { ...kept.signedIn[0], id: 'f'.repeat(32) } } });
  await alertsOn(me, now, 'mine');
  await now.del(`/admin/staff-access/${me}/devices/${'f'.repeat(32)}`).expect(200);
  await now.get('/admin/staff').expect(200);
  assert.deepEqual((await devicesOf(now, me)).map((d) => d.here), [true]);
  assert.equal(await AdminPushSubscription.countDocuments(), 1, 'this browser still rings');
  assert.equal((await Admin.findById(me).select('+knownDevices').lean()).knownDevices.length, 1);
});

test('a browser whose alerts were turned on before the list stops ringing with it', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view']);
  await h.browserOf(account);
  await AdminPushSubscription.collection.insertOne({ adminId: (await Admin.findById(account.id))._id, endpoint: 'https://fcm.googleapis.com/old', keys: { p256dh: 'k', auth: 'a' }, sessionVersion: 0 });
  const [device] = await devicesOf(boss, account.id);
  await boss.del(`/admin/staff-access/${account.id}/devices/${device.id}`).expect(200);
  assert.equal(await AdminPushSubscription.countDocuments(), 0);
});

test('a request already on its way when he was signed out does not bring the session back', async () => {
  const account = await h.staffAccount(['orders.view']);
  await h.browserOf(account);
  const req = { sessionID: 'an-old-session', cookies: {}, get: () => 'x', session: { admin: { id: account.id, loginAt: Date.now() - 60000, lastActiveAt: Date.now() } } };
  const readBefore = await Admin.findById(account.id).select('signedIn signedOutBefore').lean();
  await signOutEverywhere(null, account.id);
  await noteSession(req, readBefore);
  assert.equal(wasSignedOut(await Admin.findById(account.id).select('signedIn signedOutBefore').lean(), req.session.admin, req.sessionID), true);

  // Two requests of a session from before the list: whichever is saved last,
  // the session knows it is on the list.
  const joined = { sessionID: 'another', cookies: {}, get: () => 'x', session: { admin: { id: account.id, loginAt: Date.now() + 1000, lastActiveAt: Date.now() } } };
  await noteSession(joined, await Admin.findById(account.id).select('signedIn').lean());
  delete joined.session.admin.listed;
  await noteSession(joined, await Admin.findById(account.id).select('signedIn').lean());
  assert.equal(joined.session.admin.listed, true);
});
