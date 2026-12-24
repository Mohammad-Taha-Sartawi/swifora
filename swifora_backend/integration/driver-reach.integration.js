// «مش عم توصله طلبات»: the reasons in words, and the filters the real sending
// uses, must never disagree: a driver the sending leaves out has a reason, and
// one it reaches has none (services/driverReach.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const AccountActivity = require('../src/models/AccountActivity');
const PushToken = require('../src/models/PushToken');
const User = require('../src/models/User');
const { isoDay } = require('../src/services/displayTime');
const { reachableDriversFilter, reasonsOf } = require('../src/services/driverReach');
const { seedLocationCatalog } = require('../src/services/locationCatalog');
const { announceOrderToDrivers } = require('../src/services/orderAnnouncement');

const { driversForOrder } = require('../src/services/orderDrivers');
const { fixPlace, loadPlaceChanges } = require('../src/services/placeChanges');

const HOUR = 60 * 60 * 1000;
const hoursAgo = (hours) => new Date(Date.now() - hours * HOUR);

before(() => h.start('swifora_driver_reach'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const phone = (driver, extra = {}) => PushToken.create({
  userId: driver.id, token: `token-${driver.id}`, platform: 'android', role: 'provider', appBuild: 9999, ...extra,
});

/** Every rule that leaves a driver out, one driver each. */
const CASES = {
  well: [{}, null],
  frozen: [{ status: 'blocked' }, /حسابه مجمّد/],
  owes: [{ commissionBilling: { enabled: true, frozenAt: hoursAgo(1) } }, /ما دفع/],
  licence: [{ licenseExpiresOn: isoDay(hoursAgo(48)) }, /رخصته خلصت يوم/],
  off: [{ isAvailable: false }, /مسكّر استقبال/],
  away: [{ lastSeenAt: hoursAgo(80) }, /ما فتح التطبيق من 3 أيام/],
  busy: [{ blockedUntil: new Date(Date.now() + HOUR) }, /معه طلب/],
};

test('a driver the sending skips has a reason, and one it reaches has none', async () => {
  const drivers = {};
  for (const [key, [extra]] of Object.entries(CASES)) {
    const driver = await h.account('provider');
    await phone(driver);
    await User.updateOne({ _id: driver.id }, { $set: extra });
    drivers[key] = driver;
  }
  const reached = new Set((await User.find(reachableDriversFilter()).select('_id').lean()).map((user) => String(user._id)));
  const reasons = await reasonsOf(await User.find({ role: 'provider' }).lean());
  for (const [key, [, words]] of Object.entries(CASES)) {
    const id = String(drivers[key].id);
    const said = reasons.get(id).map((reason) => reason.text).join(' | ');
    assert.equal(reached.has(id), words === null, key);
    if (words) assert.match(said, words, key);
    else assert.equal(said, '', key);
  }
  // The real sending says the same.
  const order = await h.order(await h.account('customer'));
  await announceOrderToDrivers(h.world.app.get('io'), order);
  await h.settle();
  for (const [key, driver] of Object.entries(drivers)) {
    const told = await AccountActivity.countDocuments({ type: 'order_received', orderId: order._id, providerId: driver.id });
    assert.equal(told, key === 'well' ? 1 : 0, key);
  }
});

test('what else is said: no notifications, an old app, and no place in his file', async () => {
  const [silent, nowhere] = [await h.account('provider'), await h.account('provider')];
  await phone(nowhere);
  await User.updateOne({ _id: nowhere.id }, { $set: { area: '' } });
  const reasons = await reasonsOf(await User.find({ role: 'provider' }).lean());
  assert.match(reasons.get(String(silent.id))[0].text, /ما بيستقبل إشعارات/);
  assert.deepEqual(reasons.get(String(nowhere.id)).map((reason) => reason.code), ['NO_AREA']);
});

test('«من نابلس نفسها» after the main city\'s Arabic name was fixed: no reason, sent to, and offered to the team', async () => {
  const NABLUS = 'نابلس';
  await seedLocationCatalog();
  const driver = await h.account('provider', { governorate: NABLUS, area: NABLUS });
  await phone(driver);
  await fixPlace({ governorate: NABLUS, key: 'Nablus', seenName: 'نابلس', name: 'مدينة نابلس' });
  try {
    const reasons = await reasonsOf(await User.find({ role: 'provider' }).lean());
    assert.deepEqual(reasons.get(String(driver.id)), []);
    const order = await h.order(await h.account('customer'), { governorate: NABLUS, area: NABLUS });
    await announceOrderToDrivers(h.world.app.get('io'), order);
    await h.settle();
    assert.equal(await AccountActivity.countDocuments({ type: 'order_received', orderId: order._id, providerId: driver.id }), 1);
    const { drivers } = await driversForOrder({ orderId: order._id });
    assert.deepEqual(drivers.map((row) => [row.id, row.area, row.warnings]), [[String(driver.id), NABLUS, []]]);
  } finally {
    await h.reset();
    await loadPlaceChanges();
  }
});

test('the list and the file show it, and the list asks once for the page', async () => {
  const well = await h.account('provider');
  const off = await h.account('provider', { isAvailable: false });
  await Promise.all([phone(well), phone(off)]);
  const admin = await h.dashboard();
  let asked = 0;
  const { find } = PushToken;
  PushToken.find = function counted(...args) { asked += 1; return find.apply(this, args); };
  let rows;
  try {
    rows = (await admin.get('/admin/drivers').expect(200)).body.drivers;
  } finally {
    PushToken.find = find;
  }
  assert.equal(asked, 1);
  const row = (driver) => rows.find((item) => item._id === String(driver.id));
  assert.deepEqual(row(well).stopped, []);
  assert.deepEqual(row(off).stopped, ['مسكّر استقبال الطلبات']);
  assert.ok(row(well).lastSeenAt);
  const file = (await admin.get(`/admin/drivers/search?id=${off.publicId}`).expect(200)).body.driver;
  assert.deepEqual(file.stopped, ['مسكّر استقبال الطلبات']);
  assert.ok(file.lastSeenAt);
  assert.equal(file.licence, null);
  assert.equal(file.nameRequest, null);
});
