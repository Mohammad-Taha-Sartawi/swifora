// Made-up places a driver's phone sends: refused as always, counted once a
// minute without the place, shown in his file and in a list, and one quiet
// alert a day for the team.
const { test, before, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const adminAlerts = require('../src/services/adminAlerts');
const { noteFakePlace } = require('../src/services/fakePlace');

const FAKE = { ...{ latitude: h.PLACE.lat, longitude: h.PLACE.lng }, accuracy: 10, isMocked: true };
const NOW = new Date('2027-03-01T10:00:00Z');
const later = (ms) => new Date(NOW.getTime() + ms);
let alerts;

before(() => h.start('fake_place'));
beforeEach(async () => {
  await h.reset();
  alerts = [];
  adminAlerts.resetForTesting();
  adminAlerts.setSenderForTesting(async (_, payload) => { alerts.push(JSON.parse(payload)); });
  const owner = await Admin.findOne({ isOwner: true }).lean();
  await AdminPushSubscription.create({
    adminId: owner._id, sessionVersion: owner.sessionVersion || 0, endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'a', auth: 'b' },
  });
});
afterEach(() => { process.env.NODE_ENV = 'test'; adminAlerts.resetForTesting(); });
after(async () => { await h.settle(); await h.stop(); });

test('the route: refused, counted without the place; a real one is not', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  assert.equal((await owner.get(`/admin/drivers/${driver.id}/parts`)).body.fake, null);
  process.env.NODE_ENV = 'production';
  const refused = await driver.put('/api/users/location', FAKE);
  assert.deepEqual([refused.status, refused.body.code], [400, 'MOCK_LOCATION']);
  // A made-up place abroad is refused for being abroad, and is made up all the same.
  await User.updateOne({ _id: driver.id }, { $set: { 'fakePlace.last': new Date(Date.now() - 61 * 1000) } });
  assert.equal((await driver.put('/api/users/location', { ...FAKE, latitude: 23.8, longitude: 90.4 })).body.code, 'OUTSIDE_SERVICE_AREA');
  await driver.put('/api/users/location', { ...FAKE, latitude: 23.8, longitude: 90.4, isMocked: false });
  process.env.NODE_ENV = 'test';
  const { fake } = (await owner.get(`/admin/drivers/${driver.id}/parts`)).body;
  assert.equal(fake.count, 2);
  assert.deepEqual(Object.keys(fake).sort(), ['count', 'first', 'last']);
  const stored = await User.findById(driver.id).lean();
  assert.equal(stored.lastLatitude, undefined);
  assert.equal(stored.status, 'active');
});

test('many in one minute are one time, also at once; a new day alerts again, the same day does not', async () => {
  const { id } = await h.account('provider');
  const driver = await User.findById(id);
  await Promise.all(Array.from({ length: 8 }, () => noteFakePlace(driver, NOW)));
  await noteFakePlace(driver, later(59 * 1000));
  assert.equal((await User.findById(id).lean()).fakePlace.count, 1);
  await noteFakePlace(driver, later(60 * 1000));
  adminAlerts.resetForTesting();
  adminAlerts.setSenderForTesting(async (_, payload) => { alerts.push(JSON.parse(payload)); });
  await noteFakePlace(driver, later(3 * 60 * 60 * 1000));
  await h.settle();
  const { fakePlace } = await User.findById(id).lean();
  assert.deepEqual([fakePlace.count, fakePlace.first, fakePlace.last], [3, NOW, later(3 * 60 * 60 * 1000)]);
  assert.equal(alerts.length, 1);
  assert.deepEqual([alerts[0].kind, alerts[0].page, alerts[0].quiet], ['fake-place', 'fake-places', true]);
  await noteFakePlace(driver, later(24 * 60 * 60 * 1000));
  await h.settle();
  assert.equal(alerts.length, 2);
});

test('a customer or a demo driver is not counted; the list is sorted, searched and guarded', async () => {
  const customer = await h.account('customer');
  await noteFakePlace(await User.findById(customer.id), NOW);
  assert.equal((await User.findById(customer.id).lean()).fakePlace?.count, undefined);
  const [first, second, demo] = [await h.account('provider'), await h.account('provider'), await h.account('provider')];
  await noteFakePlace(await User.findById(first.id), NOW);
  await noteFakePlace(await User.findById(second.id), later(60 * 1000));
  await noteFakePlace({ _id: demo.id, role: 'provider', demoKitId: demo.id }, NOW);
  const viewer = await h.dashboard(['drivers.view']);
  const { rows, total } = (await viewer.get('/admin/drivers/fake-places')).body;
  assert.deepEqual([rows.map((row) => row.id), total], [[String(second.id), String(first.id)], 2]);
  assert.equal((await viewer.get(`/admin/drivers/fake-places?search=${first.publicId}`)).body.rows[0].id, String(first.id));
  assert.equal((await (await h.dashboard(['users.view'])).get('/admin/drivers/fake-places')).status, 403);
});
