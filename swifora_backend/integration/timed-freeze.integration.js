// A freeze for some days, beside the open one: who sees until when, how it
// ends by itself, and what it never lifts. Real sign-ins and routes, in-memory
// MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const AccountBan = require('../src/models/AccountBan');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const User = require('../src/models/User');
const { formatDateTime } = require('../src/services/displayTime');
const { reportTimeZone } = require('../src/services/commissionReport');
const { endTimedFreezes, keepFrozen } = require('../src/services/timedFreeze');
const { runWorkHoursSweep } = require('../src/services/workHours');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

before(() => h.start('swifora_timed_freeze'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const read = (person) => User.findById(person.id).lean();
const freeze = (admin, person, body) => admin.put(`/admin/drivers/${person.id}/status`, { status: 'blocked', ...body });
/** Moves the end of the freeze to a moment ago. */
const runOut = (person) => User.updateOne({ _id: person.id }, { $set: { frozenUntil: new Date(Date.now() - 1000) } });
const me = (person) => person.get('/api/users/me');

test('without days the freeze is the open one of today, word for word', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  await freeze(admin, driver, { reason: 'كثرة البلاغات' }).expect(200);
  const user = await read(driver);
  assert.deepEqual([user.status, user.frozenUntil, user.freezeReason], ['blocked', null, 'كثرة البلاغات']);
  const refused = await me(driver);
  assert.equal(refused.status, 403);
  assert.match(JSON.stringify(refused.body), /تم تجميد حسابك\. السبب: كثرة البلاغات\. /);
  assert.equal(await endTimedFreezes({ now: new Date(Date.now() + 900 * DAY) }), 0);
  assert.equal((await read(driver)).status, 'blocked');
});

test('wrong days are refused, and nothing is frozen', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  for (const days of [0, 366, -3, 1.5, '3.5', 'كثير', [], { $gt: 1 }, true]) {
    const res = await freeze(admin, driver, { days });
    assert.equal(res.status, 400, JSON.stringify(days));
    assert.match(res.body.message, /من 1 إلى 365/);
  }
  assert.equal((await read(driver)).status, 'active');
});

test('frozen for 3 days: he reads until when, and comes back at his next request', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  await freeze(admin, driver, { reason: 'كثرة البلاغات', days: 3 }).expect(200);
  const until = (await read(driver)).frozenUntil;
  assert.ok(Math.abs(until - Date.now() - 3 * DAY) < 60000);
  const words = `لحد ${formatDateTime(until)}`;
  const refused = await me(driver);
  assert.equal(refused.status, 403);
  assert.ok(JSON.stringify(refused.body).includes(words), refused.text);
  assert.ok((await h.notesTo(driver)).some((note) => note.body.includes(words)));

  const file = (await admin.get(`/admin/drivers/search?id=${driver.publicId}`)).body.driver;
  assert.deepEqual([new Date(file.freeze.until).getTime(), file.freeze.by], [until.getTime(), 'صاحب المنصة']);
  assert.equal((await freeze(admin, driver, { days: 5 })).status, 409, 'frozen already: its end is changed, not frozen again');

  await runOut(driver);
  const back = await me(driver);
  assert.notEqual(back.body.code, 'ACCOUNT_INACTIVE', back.text);
  const user = await read(driver);
  assert.deepEqual([user.status, user.freezeReason], ['active', '']);
});

test('the round brings the rest back once, lifts the freeze\'s blocks and tells them', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  await freeze(admin, driver, { days: 1, blockPhone: true, blockDevices: true }).expect(200);
  const active = () => AccountBan.countDocuments({ sourceUserId: driver.id, active: true });
  assert.ok(await active() > 0);
  await runOut(driver);
  const rounds = await Promise.all([1, 2, 3].map(() => endTimedFreezes({ io: h.world.app.get('io') })));
  assert.equal(rounds.reduce((sum, back) => sum + back, 0), 1);
  const user = await read(driver);
  assert.deepEqual([user.status, user.frozenUntil], ['active', null]);
  assert.equal(await active(), 0);
  assert.equal((await h.notesTo(driver)).filter((note) => /تفعيل/.test(note.title + note.body)).length, 1);
});

test('coming back lifts this freeze alone', async () => {
  const [admin, driver, customer] = [await h.dashboard(), await h.account('provider'), await h.account('customer')];
  const frozenAt = new Date();
  await User.updateOne({ _id: driver.id }, { $set: { 'commissionBilling.frozenAt': frozenAt, licenseExpiresOn: '2020-01-01' } });
  await freeze(admin, driver, { days: 1 }).expect(200);
  await runOut(driver);
  await endTimedFreezes({});
  const user = await read(driver);
  assert.equal(user.status, 'active');
  assert.equal(user.commissionBilling.frozenAt.getTime(), frozenAt.getTime(), 'what he owes still stops him');
  assert.equal(user.licenseExpiresOn, '2020-01-01');

  // Another reason came meanwhile: it stays, with no end.
  await admin.put(`/admin/users/${customer.id}/status`, { status: 'blocked', days: 2 }).expect(200);
  assert.equal(await keepFrozen(customer.id, { freezeReason: 'رفض طلبيات' }), true);
  await endTimedFreezes({ now: new Date(Date.now() + 90 * DAY) });
  const held = await read(customer);
  assert.deepEqual([held.status, held.freezeReason, held.frozenUntil], ['blocked', 'رفض طلبيات', null]);
});

test('its end is changed: longer, open, and never from an old screen', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  const url = `/admin/drivers/${driver.id}/freeze-end`;
  assert.equal((await admin.put(url, { days: 3, seen: '' })).status, 409, 'he is not frozen');
  await freeze(admin, driver, { days: 2 }).expect(200);
  const first = (await read(driver)).frozenUntil.toISOString();
  assert.equal((await admin.put(url, { days: 400, seen: first })).status, 400);
  const longer = await admin.put(url, { days: 9, seen: first }).expect(200);
  assert.match(longer.body.message, /لحد/);
  assert.equal((await admin.put(url, { days: 1, seen: first })).status, 409);
  const second = (await read(driver)).frozenUntil.toISOString();
  await admin.put(url, { days: '', seen: second }).expect(200);
  assert.deepEqual([(await read(driver)).status, (await read(driver)).frozenUntil], ['blocked', null]);
  await admin.put(url, { days: 4, seen: '' }).expect(200);
  // Ending it now is today's «تفعيل».
  await admin.put(`/admin/drivers/${driver.id}/status`, { status: 'active' }).expect(200);
  assert.deepEqual([(await read(driver)).status, (await read(driver)).frozenUntil], ['active', null]);

  const viewer = await h.dashboard(['drivers.view']);
  assert.equal((await viewer.put(url, { days: 3, seen: '' })).status, 403);
  await h.settle();
  const staff = await h.dashboard(['drivers.view', 'drivers.status']);
  await freeze(staff, driver, { days: 2, reason: 'نشاط مشبوه' }).expect(200);
  await h.settle();
  const entry = await StaffActivity.findOne({ action: 'تجميد أو تفعيل سائق', actorIsOwner: false }).lean();
  assert.ok(entry.changes.some((change) => change.label === 'التجميد لحد'));
});

test('a store frozen for days closes, and comes back closed until its owner opens it', async () => {
  const [admin, shop] = [await h.dashboard(), await h.store()];
  await admin.put(`/admin/stores/${shop.storeId}/status`, { status: 'blocked', days: 2 }).expect(200);
  const file = (await admin.get(`/admin/stores/${shop.storeId}`).expect(200)).body.store;
  assert.ok(file.freeze.until);
  await admin.put(`/admin/stores/${shop.storeId}/freeze-end`, { days: 5, seen: file.freeze.until }).expect(200);
  assert.equal((await Store.findById(shop.storeId).lean()).open, false);
  await runOut(shop);
  assert.equal(await endTimedFreezes({}), 1);
  assert.equal((await read(shop)).status, 'active');
  assert.equal((await Store.findById(shop.storeId).lean()).open, false);
});

test('who waited for the review waits again; a stopped «حساب عرض» is not told it is open', async () => {
  const admin = await h.dashboard();
  const [atRequest, atRound, demo] = [await h.account('customer'), await h.account('customer'), await h.account('customer')];
  const hold = { status: 'pending', reviewHold: { at: new Date(), device: true, phone: false, sourceUserIds: [] } };
  await User.updateMany({ _id: { $in: [atRequest.id, atRound.id] } }, { $set: hold });
  for (const person of [atRequest, atRound, demo]) {
    await admin.put(`/admin/users/${person.id}/status`, { status: 'blocked', days: 1 }).expect(200);
    await runOut(person);
  }
  await User.updateOne({ _id: demo.id }, { $set: { status: 'inactive' } });
  const refused = await me(atRequest);
  assert.equal(refused.status, 403);
  assert.match(JSON.stringify(refused.body), /قيد المراجعة/);
  assert.equal(await endTimedFreezes({}), 3);
  for (const [person, status] of [[atRequest, 'pending'], [atRound, 'pending'], [demo, 'inactive']]) {
    const user = await read(person);
    assert.deepEqual([user.status, user.frozenUntil], [status, null], person.name);
    assert.ok((await h.notesTo(person)).every((note) => note.title !== 'تم تفعيل حسابك'), person.name);
  }
  assert.ok((await read(atRound)).reviewHold);
});

test('a freeze whose time is over never opens one made after it', async () => {
  const [admin, customer] = [await h.dashboard(), await h.account('customer')];
  const url = `/admin/users/${customer.id}/status`;
  await admin.put(url, { status: 'blocked', days: 1 }).expect(200);
  await runOut(customer);
  await me(customer);
  // Open since his request, not swept yet, and frozen again with no end.
  await admin.put(url, { status: 'blocked', reason: 'سبب ثاني' }).expect(200);
  assert.equal(await endTimedFreezes({}), 0);
  const user = await read(customer);
  assert.deepEqual([user.status, user.freezeReason, user.frozenUntil], ['blocked', 'سبب ثاني', null]);
});

test('«مفتوح» on an account frozen for days makes it open, with the new reason and blocks that stay', async () => {
  const [admin, driver, customer, shop] = [await h.dashboard(), await h.account('provider'), await h.account('customer'), await h.store()];
  for (const [person, url] of [
    [driver, `/admin/drivers/${driver.id}/status`],
    [customer, `/admin/users/${customer.id}/status`],
    [shop, `/admin/stores/${shop.storeId}/status`],
  ]) {
    await admin.put(url, { status: 'blocked', days: 2, reason: 'خفيف' }).expect(200);
    await admin.put(url, { status: 'blocked', reason: 'احتيال', blockPhone: true }).expect(200);
    const held = await read(person);
    assert.deepEqual([held.status, held.freezeReason, held.frozenUntil, held.frozenByName], ['blocked', 'احتيال', null, 'صاحب المنصة'], url);
    const notes = (await h.notesTo(person)).filter((note) => note.title === 'تم تجميد حسابك');
    assert.equal(notes.length, 2, url);
    assert.match(notes.at(-1).body, /^تم تجميد حسابك\. السبب: احتيال/);
    assert.equal(notes[0].read, true, 'the old one is over');
    assert.equal(await endTimedFreezes({ now: new Date(Date.now() + 90 * DAY) }), 0);
    assert.equal((await read(person)).status, 'blocked');
    assert.equal(await AccountBan.countDocuments({ sourceUserId: person.id, active: true }), 1, url);
    // Open already: a second press changes nothing, as before.
    await admin.put(url, { status: 'blocked', reason: 'ثالث' }).expect(200);
    assert.equal((await read(person)).freezeReason, 'احتيال');
  }
});

/** Every day, from two hours before now to two hours after it. */
function hoursAroundNow() {
  const clock = (at) => new Intl.DateTimeFormat('en-GB', { timeZone: reportTimeZone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  return Array.from({ length: 7 }, () => [{ from: clock(Date.now() - 2 * HOUR), to: clock(Date.now() + 2 * HOUR) }]);
}

test('a freeze over in the middle of the automatic hours: the next round switches them on', async () => {
  const hours = hoursAroundNow();
  const [admin, driver, shop, byHand] = [
    await h.dashboard(), await h.account('provider', { workHours: { hours, auto: true, lastAuto: true } }), await h.store(), await h.store(),
  ];
  await Store.updateOne({ _id: shop.storeId }, { $set: { hours, autoOpen: { enabled: true, lastAuto: true } } });
  await freeze(admin, driver, { days: 1 }).expect(200);
  for (const one of [shop, byHand]) await admin.put(`/admin/stores/${one.storeId}/status`, { status: 'blocked', days: 1 }).expect(200);
  const at = (hoursLater) => new Date(Date.now() + hoursLater * HOUR);
  const on = async () => [(await read(driver)).isAvailable, (await Store.findById(shop.storeId).lean()).open];
  await runWorkHoursSweep({ now: at(3) });
  await runWorkHoursSweep({ now: at(23) });
  assert.deepEqual(await on(), [false, false], 'frozen: the start does not switch them on');
  assert.equal(await endTimedFreezes({ now: at(24.1) }), 3);
  await runWorkHoursSweep({ now: at(24.2) });
  assert.deepEqual(await on(), [true, true]);
  // Without automatic hours nothing opens it, and its owner is told so.
  assert.equal((await Store.findById(byHand.storeId).lean()).open, false);
  assert.match((await h.notesTo(byHand)).at(-1).body, /متجرك لسا مسكّر: افتحه من التطبيق/);
  assert.doesNotMatch((await h.notesTo(shop)).at(-1).body, /مسكّر/);
});

test('activated by hand: a start missed while frozen counts again; who had stopped early stays off', async () => {
  const workHours = { hours: hoursAroundNow(), auto: true, lastAuto: true };
  const [admin, missed, stopped] = [
    await h.dashboard(), await h.account('provider', { workHours, isAvailable: false }), await h.account('provider', { workHours, isAvailable: false }),
  ];
  for (const person of [missed, stopped]) await freeze(admin, person, {}).expect(200);
  await User.updateOne({ _id: missed.id }, { $set: { frozenByStaffAt: new Date(Date.now() - 5 * HOUR) } });
  for (const person of [missed, stopped]) await admin.put(`/admin/drivers/${person.id}/status`, { status: 'active' }).expect(200);
  await runWorkHoursSweep({});
  assert.deepEqual([(await read(missed)).isAvailable, (await read(stopped)).isAvailable], [true, false]);
});

test('made open after some days: since when stays the first day, so a start missed before that counts too', async () => {
  const workHours = { hours: hoursAroundNow(), auto: true, lastAuto: true };
  const [admin, driver] = [await h.dashboard(), await h.account('provider', { workHours, isAvailable: false })];
  await freeze(admin, driver, { days: 2, reason: 'خفيف' }).expect(200);
  const since = new Date(Date.now() - 5 * HOUR);
  await User.updateOne({ _id: driver.id }, { $set: { frozenByStaffAt: since } });
  await freeze(admin, driver, { reason: 'احتيال' }).expect(200);
  const held = await read(driver);
  assert.deepEqual([held.freezeReason, held.frozenUntil, held.frozenByStaffAt.getTime()], ['احتيال', null, since.getTime()]);
  await admin.put(`/admin/drivers/${driver.id}/status`, { status: 'active' }).expect(200);
  await runWorkHoursSweep({});
  assert.equal((await read(driver)).isAvailable, true);
});

test('a store that is open again when its days are over is not told that it is closed', async () => {
  const [admin, shop] = [await h.dashboard(), await h.store()];
  await admin.put(`/admin/stores/${shop.storeId}/status`, { status: 'blocked', days: 1 }).expect(200);
  // As «أجّل التجميد» of its dues does for one that was open before them.
  await Store.updateOne({ _id: shop.storeId }, { $set: { open: true } });
  await endTimedFreezes({ now: new Date(Date.now() + 2 * DAY) });
  assert.doesNotMatch((await h.notesTo(shop)).at(-1).body, /مسكّر/);
});

test('the edit form around a freeze that ends by itself: no new freeze, and he is not switched off', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  const user = await read(driver);
  const save = (body) => admin.put(`/admin/drivers/${driver.id}/profile`, {
    publicId: user.publicId, fullName: user.fullName, email: user.email, phone: user.phoneNumbers[0].number,
    governorate: h.GOVERNORATE, area: h.AREA, isAvailable: true, ...body,
  });
  await freeze(admin, driver, { days: 1 }).expect(200);
  const frozen = { status: 'blocked', seenStatus: 'blocked' };
  assert.equal((await save({ ...frozen, vehiclePlate: '11-111' }).expect(200)).body.success, true);
  const saved = await read(driver);
  assert.deepEqual([saved.vehiclePlate, saved.status, saved.isAvailable], ['11-111', 'blocked', true]);
  assert.ok(saved.frozenUntil, 'still for his days');

  await runOut(driver);
  await endTimedFreezes({});
  const late = await save({ ...frozen, vehiclePlate: '22-222' });
  assert.equal(late.status, 409);
  assert.match(late.body.message, /حدّث الصفحة/);
  const back = await read(driver);
  assert.deepEqual([back.status, back.isAvailable, back.vehiclePlate], ['active', true, '11-111']);
  // Frozen on purpose from the form, and a page that does not say what it saw: as before.
  await save({ status: 'blocked', seenStatus: 'active' }).expect(200);
  assert.equal((await read(driver)).status, 'blocked');
  await save({ status: 'active' }).expect(200);
  assert.equal((await read(driver)).status, 'active');
});

test('open again while something else still stops him: the notice says what', async () => {
  const [admin, driver, shop] = [await h.dashboard(), await h.account('provider'), await h.store()];
  await User.updateOne({ _id: driver.id }, { $set: { 'commissionBilling.frozenAt': new Date(), licenseExpiresOn: '2020-01-01' } });
  await Store.updateOne({ _id: shop.storeId }, { $set: { 'billing.frozenAt': new Date() } });
  await freeze(admin, driver, { days: 1 }).expect(200);
  await admin.put(`/admin/stores/${shop.storeId}/status`, { status: 'blocked', days: 1 }).expect(200);
  await endTimedFreezes({ now: new Date(Date.now() + 2 * DAY) });
  for (const person of [driver, shop]) {
    const note = (await h.notesTo(person)).at(-1);
    assert.equal(note.title, 'تم تفعيل حسابك');
    assert.match(note.body, /مستحقات للمنصة/);
    assert.doesNotMatch(note.body, /بشكل طبيعي/);
  }
  assert.match((await h.notesTo(driver)).at(-1).body, /رخصتك خلصت يوم 01\/01\/2020/);
});

test('an account stopped the old way is not frozen for days, and its file does not offer to change the end', async () => {
  const [admin, driver, customer, shop] = [await h.dashboard(), await h.account('provider'), await h.account('customer'), await h.store()];
  await freeze(admin, driver, { days: 2 }).expect(200);
  const fileOf = async () => (await admin.get(`/admin/drivers/search?id=${driver.publicId}`)).body.driver;
  assert.equal((await fileOf()).freeze.canChange, true);
  await User.updateMany({ _id: { $in: [driver.id, customer.id, shop.id] } }, { $set: { status: 'inactive', frozenUntil: null } });
  assert.equal((await fileOf()).freeze.canChange, false);
  for (const [person, url] of [
    [driver, `/admin/drivers/${driver.id}/status`],
    [customer, `/admin/users/${customer.id}/status`],
    [shop, `/admin/stores/${shop.storeId}/status`],
  ]) {
    const refused = await admin.put(url, { status: 'blocked', days: 1 });
    assert.equal(refused.status, 409, url);
    assert.match(refused.body.message, /موقوف أصلاً/);
    assert.deepEqual([(await read(person)).status, (await read(person)).frozenUntil], ['inactive', null]);
  }
  await freeze(admin, driver, {}).expect(200);
  assert.equal((await read(driver)).status, 'blocked');
});
