// The day a driver's licence runs out: written by the team, told to him and to
// the team in time, and what stops when it has passed. Real sign-ins and
// routes, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const Offer = require('../src/models/Offer');
const Order = require('../src/models/Order');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');
const { isoDay } = require('../src/services/displayTime');
const { runLicenceReminders } = require('../src/services/driverLicence');
const lifecycle = require('../src/services/orderLifecycle');
const { announceOrderToDrivers } = require('../src/services/orderAnnouncement');

const DAY = 24 * 60 * 60 * 1000;
const dayFromNow = (days) => isoDay(new Date(Date.now() + days * DAY));

before(() => h.start('swifora_driver_licence'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const setDay = (driver, licenseExpiresOn) => User.updateOne({ _id: driver.id }, { $set: { licenseExpiresOn } });
const pendingOf = async (driver) => (await driver.get('/api/provider/pending-orders').expect(200)).body.map((o) => String(o._id));

test('a driver without a day, and one whose day is today, work as before', async () => {
  const [customer, none, today] = [
    await h.account('customer'), await h.account('provider'), await h.account('provider', { licenseExpiresOn: dayFromNow(0) }),
  ];
  const { _id } = await h.order(customer);
  assert.deepEqual(await pendingOf(none), [String(_id)]);
  assert.deepEqual(await pendingOf(today), [String(_id)]);
  await today.post('/api/offers', { orderId: String(_id), price: 20, estimatedTime: 15 }).expect(201);
  assert.equal(await runLicenceReminders({ now: new Date() }), 1, 'only the one with a day is told');
  assert.equal((await h.notesTo(none)).length, 0);
});

test('a day that passed: no lists, no rooms, no offers, no old offer accepted; what is with him goes on', async () => {
  const [customer, driver, other] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const mine = await h.order(customer);
  await h.accept(mine._id, customer, driver);
  await User.updateOne({ _id: driver.id }, { $set: { blockedUntil: null } });
  const waiting = await h.order(await h.account('customer'));
  const { offer } = await lifecycle.submitOffer({ orderId: waiting._id, providerId: driver.id, price: 20, estimatedTime: 15 });
  await setDay(driver, dayFromNow(-1));

  assert.deepEqual(await pendingOf(driver), []);
  assert.equal((await driver.get('/api/provider/stats').expect(200)).body.pendingOrdersCount, 0);
  const fresh = await h.order(await h.account('customer'));
  const refused = await driver.post('/api/offers', { orderId: String(fresh._id), price: 20, estimatedTime: 15 });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error || refused.body.message, /رخصتك خلصت يوم/);
  await assert.rejects(
    lifecycle.acceptOffer({ offerId: offer._id, customerId: waiting.customerId, commissionConfig: h.COMMISSION, insuranceFee: 0 }),
    // The customer reads only that he is not available: why is his own business.
    (error) => error.code === 'PROVIDER_UNAVAILABLE',
  );
  assert.equal((await Order.findById(waiting._id).lean()).providerId ?? null, null);

  h.world.emitted.length = 0;
  await announceOrderToDrivers(h.world.app.get('io'), fresh);
  await h.settle();
  const live = h.world.emitted.filter((item) => item.event === 'new_order');
  assert.ok(live.length > 0);
  assert.ok(live.every((item) => item.except.includes(`user:${driver.id}`)));
  assert.ok(live.every((item) => !item.except.includes(`user:${other.id}`)));
  assert.deepEqual(await h.notesTo(driver).then((notes) => notes.filter((note) => /طلب جديد/.test(note.title))), []);

  // The switch goes off, but not on; and his own order goes to its end.
  const on = await driver.put('/api/provider/availability', { available: true });
  assert.equal(on.status, 403);
  assert.match(on.body.message || on.body.error, /رخصتك خلصت/);
  await driver.put(`/api/orders/${mine._id}/fulfilling`).expect(200);
  assert.equal((await User.findById(driver.id).lean()).status, 'active', 'it is not a freeze');
});

test('the team cannot give him an order, and a new day brings him back', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider', { licenseExpiresOn: dayFromNow(-3) })];
  const { _id } = await h.order(customer);
  const admin = await h.dashboard();
  const give = () => admin.post(`/admin/orders/${_id}/driver/assign`, {
    driverId: String(driver.id), price: 25, estimatedTime: 20, currentDriverId: '', force: true,
  });
  const refused = await give();
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /رخص/);

  const day = dayFromNow(200);
  const saved = await admin.put(`/admin/drivers/${driver.id}/licence`, { day, seen: dayFromNow(-3) }).expect(200);
  assert.deepEqual([saved.body.licence.day, saved.body.licence.state], [day, 'ok']);
  assert.ok((await h.notesTo(driver)).some((note) => /رجعت تستقبل/.test(note.title)));
  assert.deepEqual(await pendingOf(driver), [String(_id)]);
  assert.equal((await give()).status, 200);
});

test('writing the day: who may, wrong days, an old screen, and what the log says', async () => {
  const driver = await h.account('provider');
  const url = `/admin/drivers/${driver.id}/licence`;
  const [owner, viewer] = [await h.dashboard(), await h.dashboard(['drivers.view'])];
  assert.equal((await viewer.put(url, { day: dayFromNow(5) })).status, 403);
  for (const day of ['2027-02-30', '31/01/2027', 'غلط', 20270131, { $gt: '' }, '1899-01-01', '2199-01-01', undefined]) {
    const res = await owner.put(url, { day });
    assert.equal(res.status, 400, `${JSON.stringify(day)} ${res.text}`);
  }
  assert.equal((await owner.put(url, { day: dayFromNow(5), seen: '' })).status, 200);
  assert.equal((await owner.put(url, { day: dayFromNow(9), seen: '' })).status, 409, 'somebody wrote one meanwhile');
  assert.equal((await owner.put(url, { day: dayFromNow(9), seen: { $ne: '' } })).status, 400);
  assert.equal((await owner.put('/admin/drivers/60a000000000000000000000/licence', { day: '' })).status, 404);
  const customer = await h.account('customer');
  assert.equal((await owner.put(`/admin/drivers/${customer.id}/licence`, { day: '' })).status, 404);
  await owner.put(url, { day: '', seen: dayFromNow(5) }).expect(200);
  assert.equal((await User.findById(driver.id).lean()).licenseExpiresOn, '');
  await h.settle();
  const staff = await h.dashboard(['drivers.edit', 'drivers.view']);
  await staff.put(url, { day: dayFromNow(40), seen: '' }).expect(200);
  await h.settle();
  const entry = await StaffActivity.findOne({ action: 'تغيير تاريخ انتهاء رخصة سائق', actorIsOwner: false, success: true }).lean();
  assert.ok(entry.changes.some((change) => change.label === 'تاريخ انتهاء الرخصة'));
});

test('the notices: a month, a week, the day and after it, once each; the page and its number', async () => {
  const driver = await h.account('provider', { licenseExpiresOn: '2027-06-30' });
  const demo = await h.account('provider', { licenseExpiresOn: '2027-06-30', demoKitId: '60a000000000000000000001' });
  const at = (day) => new Date(`${day}T10:00:00Z`);
  for (const [day, told] of [
    ['2027-05-20', 0], ['2027-06-01', 1], ['2027-06-01', 0], ['2027-06-23', 1], ['2027-06-24', 0],
    ['2027-06-30', 1], ['2027-07-01', 1], ['2027-07-09', 0],
  ]) assert.equal(await runLicenceReminders({ now: at(day) }), told, day);
  assert.deepEqual((await h.notesTo(driver)).map((note) => note.title),
    ['رخصتك بتخلص خلال شهر', 'رخصتك قرّبت تخلص', 'رخصتك بتخلص اليوم', 'رخصتك خلصت']);
  assert.equal((await h.notesTo(demo)).length, 0);

  // Several rounds at once tell him once.
  const twin = await h.account('provider', { licenseExpiresOn: dayFromNow(3) });
  const rounds = await Promise.all([1, 2, 3].map(() => runLicenceReminders({})));
  assert.equal(rounds.reduce((sum, count) => sum + count, 0), 1);
  assert.deepEqual((await h.notesTo(twin)).map((note) => note.title), ['رخصتك قرّبت تخلص']);
  await h.account('provider', { licenseExpiresOn: dayFromNow(-10) });

  const admin = await h.dashboard();
  const list = (await admin.get('/admin/drivers/licences').expect(200)).body;
  assert.deepEqual([list.expired.length, list.soon.length], [1, 1]);
  assert.deepEqual([list.soon[0].name, list.soon[0].daysLeft, list.soon[0].isNew], [twin.name, 3, true]);
  assert.equal((await admin.get('/admin/drivers/waiting').expect(200)).body.licences, 2);
  for (const drivers of [undefined, 'x', ['x'], [{ $ne: null }], { $ne: null }]) {
    assert.equal((await admin.post('/admin/drivers/licences/seen', { drivers })).status, 400);
  }
  // One told after the list was read is not on it: it still rings.
  const late = await h.account('provider', { licenseExpiresOn: dayFromNow(1), licenseNoticeOpen: true });
  await admin.post('/admin/drivers/licences/seen', {
    // The first driver was told on days still far from now: not on the list today.
    drivers: [String(driver.id), ...[...list.expired, ...list.soon].filter((row) => row.isNew).map((row) => row.id)],
  }).expect(200);
  assert.equal((await admin.get('/admin/drivers/waiting').expect(200)).body.licences, 1);
  await admin.post('/admin/drivers/licences/seen', { drivers: [String(late.id)] }).expect(200);
  assert.equal((await admin.get('/admin/drivers/waiting').expect(200)).body.licences, 0);
  await User.deleteOne({ _id: late.id });
  assert.equal((await admin.get('/admin/drivers/licences')).body.soon.length, 1, 'still in the list');
  const stranger = await h.dashboard(['orders.view']);
  assert.equal((await stranger.get('/admin/drivers/licences')).status, 403);
  assert.equal(await Offer.countDocuments(), 0);
});

test('the live rooms leave him out however his old account wrote its place', async () => {
  const expired = { licenseExpiresOn: dayFromNow(-1), governorateLevel: true };
  const spellings = [
    await h.account('provider', { ...expired, governorate: 'Ramallah', area: h.OTHER_AREA }),
    await h.account('provider', { ...expired, governorate: '', area: 'رام الله' }),
  ];
  const order = await h.order(await h.account('customer'));
  await announceOrderToDrivers(h.world.app.get('io'), order);
  await h.settle();
  const live = h.world.emitted.filter((item) => item.event === 'new_order');
  assert.ok(live.length > 0);
  for (const driver of spellings) assert.ok(live.every((item) => item.except.includes(`user:${driver.id}`)), driver.name);
});

test('another day ends the old notices, his open app reads its orders again, and the words say what was done', async () => {
  const driver = await h.account('provider', { licenseExpiresOn: dayFromNow(-1) });
  const admin = await h.dashboard();
  const url = `/admin/drivers/${driver.id}/licence`;
  const pinned = async () => (await h.notesTo(driver)).filter((note) => note.pinned).map((note) => note.title);
  h.world.emitted.length = 0;
  await runLicenceReminders({ io: h.world.app.get('io') });
  assert.deepEqual(await pinned(), ['رخصتك خلصت']);
  const heard = () => h.eventsTo(driver).filter((item) => item.event === 'provider_profile_updated').length;
  assert.equal(heard(), 1, 'the open orders on his screen go');

  await admin.put(url, { day: dayFromNow(20), seen: dayFromNow(-1) }).expect(200);
  assert.deepEqual(await pinned(), [], 'nothing on top says it ran out');
  assert.equal(heard(), 2);
  await runLicenceReminders({});
  assert.deepEqual(await pinned(), ['رخصتك بتخلص خلال شهر']);
  await admin.put(url, { day: dayFromNow(-2), seen: dayFromNow(20) }).expect(200);
  assert.equal(heard(), 3);

  await admin.put(url, { day: '', seen: dayFromNow(-2) }).expect(200);
  const last = (await h.notesTo(driver)).at(-1);
  assert.equal(last.title, 'رجعت تستقبل الطلبات');
  assert.doesNotMatch(last.body, /رخصتك الجديدة/, 'no new licence was written');
});

test('a new day does not promise orders while something else still stops him', async () => {
  const admin = await h.dashboard();
  const renew = async (fields, day = dayFromNow(200)) => {
    const driver = await h.account('provider');
    await User.updateOne({ _id: driver.id }, { $set: { licenseExpiresOn: dayFromNow(-3), ...fields } });
    await admin.put(`/admin/drivers/${driver.id}/licence`, { day, seen: dayFromNow(-3) }).expect(200);
    const note = (await h.notesTo(driver)).at(-1);
    return `${note.title} | ${note.body}`;
  };
  assert.match(await renew({}), /^رجعت تستقبل الطلبات \| .*ورجعت توصلك الطلبات\.$/);
  for (const [fields, left] of [
    [{ 'commissionBilling.frozenAt': new Date() }, /مستحقات للمنصة/],
    [{ status: 'blocked' }, /حسابك لسا مجمّد/],
  ]) {
    for (const day of [dayFromNow(200), '']) {
      const text = await renew(fields, day);
      assert.match(text, left);
      assert.doesNotMatch(text, /رجعت/);
    }
  }
});
