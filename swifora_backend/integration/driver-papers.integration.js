// «وثائقي»: a driver sends his papers from the app and they are in his file
// at once; the owner's day for those he misses, the stop after it and its end
// by itself (services/driverPapers.js, papersDue.js, driverStops.js).
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.PROVIDER_DOCUMENTS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-driver-papers-'));

const request = require('supertest');

const h = require('./orderWindowHarness');
const AccountActivity = require('../src/models/AccountActivity');
const ChatMessage = require('../src/models/ChatMessage');
const Notification = require('../src/models/Notification');
const Offer = require('../src/models/Offer');
const Order = require('../src/models/Order');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { isoDay } = require('../src/services/displayTime');
const { stoppedDriverIds } = require('../src/services/driverStops');
const lifecycle = require('../src/services/orderLifecycle');
const { runPapersRound, settleDue } = require('../src/services/papersDue');
const { driversWaitingAtStore } = require('../src/services/storeBatch');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (days) => new Date(Date.now() + days * DAY_MS);
const PAGE = '/admin/driver-papers';

before(async () => {
  await h.start('driver_papers');
  h.world.app.use(PAGE, requireAdminSession, adminCsrfProtection, requireAdminPermission, require('../src/routes/adminDriverPapers'));
});
beforeEach(() => h.reset());
after(async () => {
  await h.settle();
  await h.stop();
  fs.rmSync(process.env.PROVIDER_DOCUMENTS_DIR, { recursive: true, force: true });
});

const files = () => fs.readdirSync(process.env.PROVIDER_DOCUMENTS_DIR).length;
const send = (driver, kind, file = JPEG, name = 'p.jpg', more = {}) => driver.form('/api/users/papers', { kind, ...more }, file, { field: 'file', name });
const teamSends = (dashboard, driver, kind, more = {}) => dashboard.form(`/admin/drivers/documents/${driver.id}`, { kind, ...more }, JPEG, { field: 'file', name: 't.jpg' });
const stateOf = (body, kind) => body.papers.find((paper) => paper.kind === kind);

let papers = 0;
const inFile = (kind) => {
  papers += 1;
  return { kind, storageKey: `team-${papers}`, contentType: 'image/jpeg', size: 1, sha256: 'a'.repeat(64) };
};
/** A driver whose vehicle's licence alone is missing (services/vehiclePapers.js). */
const missesOne = () => h.account('provider', { vehicleType: 'motorcycle', providerDocuments: [inFile('identity_document')] });

/** The owner, and a driver who misses his vehicle's licence. */
async function askedFor() {
  return { owner: await h.dashboard(), driver: await missesOne() };
}

/** The round the server started has told everybody it took (each is taken first, then told). */
async function allTold() {
  await runPapersRound({});
  for (let i = 0; i < 50; i += 1) {
    const taken = await User.countDocuments({ 'papersDue.toldAt': { $ne: null } });
    if ((await Notification.distinct('userId', { title: 'ناقصك وثائق' })).length >= taken) return;
    await h.settle();
  }
}

/** The owner's day [days] from now for everybody who misses something. */
async function setDay(owner, days = 5, extra = {}) {
  const day = isoDay(inDays(days));
  const preview = await owner.get(`${PAGE}/due/preview?day=${day}${extra.driver ? `&driver=${extra.driver}` : ''}`);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const done = await owner.post(`${PAGE}/due`, { day, seen: preview.body.missing, ...extra });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await allTold();
  return { day, preview: preview.body };
}

test('no day: the page lists the kinds, and orders come as always to who misses everything', async () => {
  const driver = await h.account('provider');
  const { status, body } = await driver.get('/api/users/papers');
  assert.equal(status, 200);
  assert.deepEqual(body.papers.map((paper) => [paper.kind, paper.required, paper.state]), [
    ['identity_document', false, 'missing'], ['driver_license', false, 'missing'], ['vehicle_license', false, 'missing'],
    ['personal_photo', false, 'missing'], ['other', false, 'missing'],
  ]);
  assert.equal(body.due, null);
  await runPapersRound({ now: inDays(400) });
  assert.deepEqual(await stoppedDriverIds(), []);
  const owner = await h.dashboard();
  assert.deepEqual((await owner.get(PAGE)).body.counts, { missing: 1, new: 0, due: 0, frozen: 0 });
  await User.updateOne({ _id: driver.id }, { $set: { vehicleType: 'public_car', providerDocuments: [inFile('driver_license')] } });
  assert.deepEqual((await owner.get(PAGE)).body.counts, { missing: 0, new: 0, due: 0, frozen: 0 });
  assert.equal((await owner.get(`${PAGE}/due/preview?day=${isoDay(inDays(5))}`)).status, 409);
});

test('a picture is in his file at once, marked his; sending the kind again takes its place', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  const sent = await send(driver, 'driver_license');
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const { mine, state } = stateOf(sent.body, 'driver_license');
  assert.deepEqual([state, mine.length], ['arrived', 1]);
  const file = (await owner.get(`/admin/drivers/documents/${driver.id}`)).body;
  assert.deepEqual(file.documents.map((entry) => [entry.id, entry.kind, entry.byDriver]), [[mine[0].id, 'driver_license', true]]);
  assert.equal((await owner.get('/admin/drivers/waiting')).body.papers, 1);
  assert.deepEqual((await owner.get(`${PAGE}?list=new`)).body.rows.map((row) => row.id), [String(driver.id)]);
  assert.equal(await AccountActivity.countDocuments({ providerId: driver.id, type: 'paper_sent' }), 1);
  await owner.post(`${PAGE}/${driver.id}/seen`);
  assert.equal((await owner.get('/admin/drivers/waiting')).body.papers, 0);

  const before = files();
  const again = await send(driver, 'driver_license', PNG, 'p.png');
  assert.equal(stateOf(again.body, 'driver_license').mine.length, 1);
  assert.notEqual(stateOf(again.body, 'driver_license').mine[0].id, mine[0].id);
  assert.equal(files(), before);
  // Two at once: one of them stays, and no picture is left behind.
  await Promise.all([send(driver, 'driver_license'), send(driver, 'driver_license')]);
  assert.equal((await User.findById(driver.id).select('+providerDocuments').lean()).providerDocuments.length, 1);
  assert.equal(files(), before);
});

test('only his own: not another driver\'s, not the team\'s, nothing to delete, nobody else on the page', async () => {
  const owner = await h.dashboard();
  const [driver, other, customer] = [await h.account('provider'), await h.account('provider'), await h.account('customer')];
  const paper = stateOf((await send(driver, 'identity_document')).body, 'identity_document').mine[0];
  const file = await driver.get(`/api/users/papers/${paper.id}/file`);
  assert.deepEqual([file.status, file.headers['content-type'], file.headers['x-content-type-options']], [200, 'image/jpeg', 'nosniff']);
  assert.match(file.headers['cache-control'], /private, no-store/);
  assert.equal((await other.get(`/api/users/papers/${paper.id}/file`)).status, 404);
  assert.equal((await request(h.world.app).get(`/api/users/papers/${paper.id}/file`)).status, 401);
  assert.equal((await customer.get('/api/users/papers')).status, 403);
  assert.equal((await send(customer, 'identity_document')).status, 403);
  // The team's paper: its state only, and his own never takes its place.
  const page = await teamSends(owner, driver, 'vehicle_license', { description: 'ملاحظة للفريق' });
  assert.equal(page.status, 201, JSON.stringify(page.body));
  const listed = (await driver.get('/api/users/papers')).body;
  assert.deepEqual([stateOf(listed, 'vehicle_license').state, stateOf(listed, 'vehicle_license').mine], ['arrived', []]);
  assert.doesNotMatch(JSON.stringify(listed), /ملاحظة/);
  const { documents } = (await owner.get(`/admin/drivers/documents/${driver.id}`)).body;
  const team = documents.find((entry) => entry.kind === 'vehicle_license');
  assert.equal((await driver.get(`/api/users/papers/${team.id}/file`)).status, 404);
  await send(driver, 'vehicle_license');
  assert.equal((await owner.get(`/admin/drivers/documents/${driver.id}`)).body.documents.length, 3);
});

test('what is not a paper is refused in Arabic and leaves nothing: kind, type, size, too many', async () => {
  const driver = await h.account('provider');
  const before = files();
  for (const [kind, file, name, status] of [
    ['passport', JPEG, 'p.jpg', 400], ['driver_license', Buffer.from('<html></html>'), 'p.jpg', 415],
    ['driver_license', PNG, 'p.jpg', 415], ['driver_license', Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]), 'p.jpg', 413],
  ]) {
    const refused = await send(driver, kind, file, name);
    assert.equal(refused.status, status, `${kind} ${JSON.stringify(refused.body)}`);
    assert.match(refused.body.error, /[؀-ۿ]/);
    assert.equal(refused.body.message, refused.body.error);
  }
  for (let i = 0; i < 5; i += 1) assert.equal((await send(driver, 'other')).status, 201);
  assert.equal((await send(driver, 'other')).status, 409);
  assert.equal(files(), before + 5);
  // Words that look like a field are words.
  await send(driver, 'identity_document', JPEG, 'p.jpg', { description: '$email' });
  const { providerDocuments } = await User.findById(driver.id).select('+providerDocuments').lean();
  assert.equal(providerDocuments.at(-1).description, '$email');
});

test('his personal photo reaches a customer only after the team says so', async () => {
  const owner = await h.dashboard();
  const viewer = await h.dashboard(['drivers.view', 'drivers.documents']);
  const [driver, customer] = [await h.account('provider'), await h.account('customer')];
  const paper = stateOf((await send(driver, 'personal_photo')).body, 'personal_photo').mine[0];
  const order = await h.order(customer);
  await h.accept(order._id, customer, driver);
  const seen = async () => (await customer.get(`/api/offers/order/${order._id}`)).body.find((offer) => offer.status === 'accepted').providerId.hasPhoto;
  assert.equal(await seen(), false);
  const show = `/admin/drivers/documents/${driver.id}/files/${paper.id}/show`;
  assert.equal((await viewer.post(show)).status, 403);
  assert.equal((await owner.post(show)).status, 200);
  assert.equal(await seen(), true);
  assert.equal((await owner.post(show)).status, 409);
  // A new one waits for the team, and the one they accepted stays till then.
  await send(driver, 'personal_photo');
  assert.equal(await seen(), true);
  assert.equal((await User.findById(driver.id).select('+providerDocuments').lean()).providerDocuments.length, 2);
});

test('the day is the owner\'s alone, checked, and written in words; the kinds are the vehicle\'s', async () => {
  const { owner, driver } = await askedFor();
  const staff = await h.dashboard(['drivers.view', 'drivers.documents', 'drivers.restrict']);
  const day = isoDay(inDays(5));
  assert.equal((await staff.get(PAGE)).status, 200);
  for (const refused of [
    await staff.put(`${PAGE}/required`, { kinds: [], version: 1 }), await staff.get(`${PAGE}/due/preview?day=${day}`),
    await staff.post(`${PAGE}/due`, { day, seen: 1 }), await staff.post(`${PAGE}/due/cancel`, {}),
  ]) assert.equal(refused.status, 403);
  // A page open since before the vehicle said which papers.
  const gone = await owner.put(`${PAGE}/required`, { kinds: ['driver_license'], version: 0 });
  assert.deepEqual([gone.status, gone.body.code], [410, 'REQUIRED_BY_VEHICLE']);
  const rule = (await staff.get(`${PAGE}/required`)).body;
  assert.deepEqual([rule.version, rule.kinds, rule.rule.length], [0, [], 3]);
  assert.equal((await owner.post(`${PAGE}/due`, { day: isoDay(inDays(1)), seen: 1 })).status, 400);
  assert.equal((await owner.post(`${PAGE}/due`, { day, seen: 7 })).status, 409);
  assert.equal((await owner.post(`${PAGE}/due`, { day, seen: 1, driver: { $ne: '' } })).status, 400);
  assert.equal((await owner.post(`${PAGE}/due/cancel`, {})).status, 409);
  assert.equal((await User.findById(driver.id).lean()).papersDue, undefined);
});

test('the preview: how many, how many without the page, how many have a day; blocked and demo ones are not in it', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider', { vehicleType: 'public_car' });
  const second = await missesOne();
  const nothing = await h.account('provider');
  const blocked = await h.account('provider');
  const demo = await h.account('provider');
  await User.updateOne({ _id: blocked.id }, { $set: { status: 'blocked' } });
  await User.updateOne({ _id: demo.id }, { $set: { demoKitId: demo.id } });
  await second.get('/api/users/papers');
  // His app has the page from before: it cannot send a vehicle.
  await nothing.get('/api/users/papers');
  await setDay(owner, 6, { driver: String(second.id) });
  const { preview } = await setDay(owner, 5);
  assert.deepEqual([preview.missing, preview.withoutPage, preview.already, preview.waiting], [3, 2, 1, 0]);
  assert.deepEqual(preview.kinds.map(({ count }) => count), [1, 2, 1]);
  assert.match(preview.kinds.map(({ label }) => label).join('|'), /^نوع المركبة\|رخصة القيادة.*\|رخصة المركبة$/);
  assert.equal(preview.stopsFrom, isoDay(inDays(6)));
  assert.equal(await User.countDocuments({ 'papersDue.day': preview.day }), 3);
  assert.deepEqual((await driver.get('/api/users/papers')).body.due.missing, ['driver_license']);
  const his = (await nothing.get('/api/users/papers')).body;
  // The old page knows papers only; the new one reads `missing`.
  assert.deepEqual([his.due.missing, his.missing], [['driver_license'], ['vehicle_type', 'driver_license']]);
});

test('told once, reminded once, stopped once, also with two rounds at a time', async () => {
  const { owner, driver } = await askedFor();
  const { day } = await setDay(owner, 5);
  const rounds = (now) => Promise.all([runPapersRound({ now }), runPapersRound({ now })]);
  const titles = async () => (await h.notesTo(driver)).map((note) => note.title);
  await rounds(new Date());
  assert.deepEqual(await titles(), ['ناقصك وثائق']);
  const lines = () => ChatMessage.countDocuments({ userId: driver.id });
  for (let i = 0; i < 50 && await lines() === 0; i += 1) await h.settle();
  assert.equal(await lines(), 1);
  await rounds(inDays(4));
  await rounds(inDays(5));
  assert.equal((await titles()).length, 2);
  assert.deepEqual(await stoppedDriverIds(), []);
  await rounds(inDays(6));
  assert.equal((await titles()).length, 3);
  assert.equal(await lines(), 1);
  assert.deepEqual(await stoppedDriverIds(), [String(driver.id)]);
  assert.equal(await AccountActivity.countDocuments({ providerId: driver.id, type: 'papers_stopped' }), 1);
  assert.deepEqual((await owner.get(`${PAGE}?list=frozen`)).body.rows.map((row) => row.due.day), [day]);
});

test('the owner\'s own words for them: in the app and the support chat, and a paper that arrives still settles the old ones', async () => {
  const { owner, driver } = await askedFor();
  const words = (key, body, version) => owner.put(`/admin/texts/notices/${key}`, { ...body, version });
  assert.equal((await words('papers_asked', { title: 'ابعت ورقك', body: 'بدنا {الوثائق} قبل {اليوم}', off: true }, 0)).status, 400, 'its ring stays on');
  assert.equal((await words('papers_asked', { title: 'ابعت ورقك', body: 'قبل {اليوم}' }, 0)).status, 400, 'and which papers');
  assert.equal((await words('papers_asked', { title: 'ابعت ورقك', body: 'بدنا {الوثائق} قبل {اليوم}' }, 0)).status, 200);
  assert.equal((await words('papers_stopped', { title: 'وقفنا الطلبات', body: 'ناقصك {الوثائق} من {اليوم}' }, 1)).status, 200);
  const day = isoDay(inDays(5));
  const { missing } = (await owner.get(`${PAGE}/due/preview?day=${day}`)).body;
  assert.equal((await owner.post(`${PAGE}/due`, { day, seen: missing })).status, 200);
  await runPapersRound({});
  const notes = () => Notification.find({ userId: driver.id }).select('+noticeKey').sort({ _id: 1 }).lean();
  for (let i = 0; i < 50 && await ChatMessage.countDocuments({ userId: driver.id }) === 0; i += 1) await h.settle();
  const [asked] = await notes();
  assert.deepEqual([asked.title, asked.noticeKey, asked.pinned], ['ابعت ورقك', 'papers_asked', true]);
  assert.match(asked.body, /^بدنا رخصة.* قبل /);
  assert.equal((await ChatMessage.findOne({ userId: driver.id }).lean()).text, asked.body);
  await runPapersRound({ now: inDays(6) });
  await h.settle();
  assert.deepEqual((await notes()).map((note) => note.title), ['ابعت ورقك', 'وقفنا الطلبات']);

  assert.equal((await send(driver, 'vehicle_license')).status, 201);
  for (let i = 0; i < 50 && (await notes()).length < 3; i += 1) await h.settle();
  assert.deepEqual((await notes()).map((note) => [note.noticeKey, note.pinned === true]), [['papers_asked', false], ['papers_stopped', false], ['papers_back', false]]);
});

test('stopped: no new orders and no offers, the running one is finished, the page opens; the last paper ends it', async () => {
  const { owner, driver } = await askedFor();
  const customer = await h.account('customer');
  const running = await h.order(customer);
  await h.accept(running._id, customer, driver);
  await setDay(owner, 5);
  await runPapersRound({ now: inDays(6) });
  const fresh = await h.order(customer);
  const offer = await driver.post('/api/offers', { orderId: String(fresh._id), price: 20, estimatedTime: 15 });
  assert.equal(offer.body.code, 'PAPERS_MISSING', JSON.stringify(offer.body));
  // An offer's refusals are in `message` (orderLifecycle.js, conflictResponse).
  assert.match(offer.body.message, /وثائقي/);
  assert.equal(await Offer.countDocuments({ orderId: fresh._id }), 0);
  assert.equal((await User.findById(driver.id).lean()).status, 'active');
  assert.equal((await driver.put(`/api/orders/${running._id}/fulfilling`)).status, 200);
  assert.equal((await driver.get('/api/users/papers')).body.due.frozen, true);
  assert.equal((await driver.get('/api/provider/stats')).body.papersDue.frozen, true);
  // The licence's stop is another one: it stays when this one ends.
  await User.updateOne({ _id: driver.id }, { $set: { licenseExpiresOn: '2020-01-01' } });
  assert.equal((await send(driver, 'vehicle_license')).status, 201);
  const after = await User.findById(driver.id).lean();
  assert.equal(after.papersDue, undefined);
  const [last] = (await h.notesTo(driver)).slice(-1);
  assert.match(last.body, /رخصتك/);
  assert.doesNotMatch(last.body, /رجعت توصلك/);
  await User.updateOne({ _id: driver.id }, { $unset: { licenseExpiresOn: 1 } });
  // Only the order he still has keeps him from another now.
  const next = () => driver.post('/api/offers', { orderId: String(fresh._id), price: 20, estimatedTime: 15 });
  assert.equal((await next()).body.code, 'PROVIDER_BUSY');
  await Order.updateOne({ _id: running._id }, { $set: { status: 'completed' } });
  await User.updateOne({ _id: driver.id }, { $unset: { blockedUntil: 1 } });
  const free = await next();
  assert.equal(free.status, 201, JSON.stringify(free.body));
});

test('the server went off between the paper and the end of the stop: the next round ends it', async () => {
  const { owner, driver } = await askedFor();
  await setDay(owner, 5);
  await runPapersRound({ now: inDays(6) });
  await User.updateOne({ _id: driver.id }, { $push: { providerDocuments: { kind: 'vehicle_license', storageKey: 'x', contentType: 'image/jpeg', size: 1, sha256: 'a'.repeat(64) } } });
  await runPapersRound({ now: inDays(6) });
  assert.deepEqual(await stoppedDriverIds(), []);
});

test('the paper from the team ends it too; the owner moves the day or cancels it for one or all', async () => {
  const { owner, driver } = await askedFor();
  const second = await missesOne();
  await setDay(owner, 5);
  await runPapersRound({ now: inDays(6) });
  assert.equal((await stoppedDriverIds()).length, 2);
  const listed = (await owner.get(`/admin/drivers/${driver.id}/parts`)).body.papers;
  assert.ok(listed.due.frozenAt);
  const sent = await teamSends(owner, driver, 'vehicle_license');
  assert.equal(sent.status, 201);
  assert.deepEqual(await stoppedDriverIds(), [String(second.id)]);
  // Moved to a new day: he works till it.
  await setDay(owner, 10, { driver: String(second.id) });
  assert.deepEqual(await stoppedDriverIds(), []);
  await runPapersRound({ now: inDays(11) });
  assert.equal((await stoppedDriverIds()).length, 1);
  const cancelled = await owner.post(`${PAGE}/due/cancel`, {});
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await stoppedDriverIds(), []);
  assert.match((await h.notesTo(second)).at(-1).body, /رجعت توصلك الطلبات/);
  // Another vehicle by the team, and what he has is all it takes.
  await setDay(owner, 5);
  await runPapersRound({ now: inDays(6) });
  assert.equal((await stoppedDriverIds()).length, 1);
  const { fullName, email, area, governorate, phoneNumbers } = await User.findById(second.id).lean();
  const saved = await owner.put(`/admin/drivers/${second.id}/profile`, { fullName, email, phone: phoneNumbers[0].number, area, governorate, vehicleType: 'ebike' });
  assert.equal(saved.body.success, true, JSON.stringify(saved.body));
  assert.deepEqual(await stoppedDriverIds(), []);
  const logged = await StaffActivity.find({}).lean();
  assert.doesNotMatch(JSON.stringify(logged.map((row) => row.changes)), /papersDue\./);
});

test('the same day sent twice (two presses, two windows) tells nobody again', async () => {
  const { owner, driver } = await askedFor();
  const { day } = await setDay(owner, 5);
  const first = (await User.findById(driver.id).lean()).papersDue;
  const again = await owner.post(`${PAGE}/due`, { day, seen: 1 });
  assert.equal(again.status, 409);
  assert.match(again.body.message, /محطوط/);
  await allTold();
  assert.deepEqual((await User.findById(driver.id).lean()).papersDue, first);
  assert.equal((await h.notesTo(driver)).length, 1);
  // Another who misses one by now gets the same day; the first is left as he is.
  const late = await missesOne();
  assert.equal((await owner.post(`${PAGE}/due`, { day, seen: 2 })).status, 200);
  await allTold();
  assert.deepEqual([(await h.notesTo(driver)).length, (await h.notesTo(late)).length], [1, 1]);
});

test('a new day set while the old one was being ended stays', async () => {
  const { owner, driver } = await askedFor();
  await setDay(owner, 5);
  await User.updateOne({ _id: driver.id }, { $push: { providerDocuments: { kind: 'vehicle_license', storageKey: 'x', contentType: 'image/jpeg', size: 1, sha256: 'a'.repeat(64) } } });
  const newer = { day: isoDay(inDays(20)), kinds: ['driver_license'], setAt: new Date(), toldAt: null, soonAt: null, frozenAt: null };
  // The owner's change lands right after the old day was read.
  const { findOneAndUpdate } = User;
  User.findOneAndUpdate = (...args) => ({
    select: (fields) => ({
      lean: async () => {
        await User.collection.updateOne({ _id: driver.id }, { $set: { papersDue: newer } });
        return findOneAndUpdate.apply(User, args).select(fields).lean();
      },
    }),
  });
  try { await settleDue({ id: driver.id }); } finally { User.findOneAndUpdate = findOneAndUpdate; }
  assert.equal((await User.findById(driver.id).lean()).papersDue?.day, newer.day);
});

test('an app that has the page says so on its home, before he opens the page', async () => {
  const { owner, driver } = await askedFor();
  const old = await missesOne();
  await old.get('/api/provider/stats');
  await driver.get('/api/provider/stats?papersPage=1');
  const { body } = await owner.get(`${PAGE}/due/preview?day=${isoDay(inDays(5))}`);
  assert.deepEqual([body.missing, body.withoutPage], [2, 1]);
});

test('a day from before the vehicle was asked for: over with the papers it asked for, and stops nobody for more', async () => {
  const { driver } = await askedFor();
  // As it was kept then: no vehicle known, the licence asked for, and there.
  const day = { day: '2027-01-01', kinds: ['driver_license'], setAt: new Date(0), toldAt: new Date(0), soonAt: new Date(0), frozenAt: null };
  await User.updateOne({ _id: driver.id }, { $set: { vehicleType: '', providerDocuments: [], papersDue: { ...day, frozenAt: new Date() } } });
  await runPapersRound({});
  assert.deepEqual(await stoppedDriverIds(), [String(driver.id)]);
  await User.updateOne({ _id: driver.id }, { $set: { providerDocuments: [inFile('driver_license')] } });
  await runPapersRound({});
  assert.deepEqual(await stoppedDriverIds(), []);
  assert.equal((await User.findById(driver.id).lean()).papersDue, undefined);
});

test('waiting at the store with its order, stopped for papers: not told about its next ones', async () => {
  const [shop, customer, driver] = [await h.store(), await h.account('customer'), await h.account('provider')];
  const { orderId } = await h.readyStoreOrder(customer, shop);
  const { offer } = await lifecycle.submitOffer({ orderId, providerId: driver.id, price: 20, estimatedTime: 15, multiOrder: true });
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: h.COMMISSION, insuranceFee: 0 });
  assert.deepEqual(await driversWaitingAtStore(shop.storeId), [String(driver.id)]);
  await User.updateOne({ _id: driver.id }, { $set: { papersDue: { day: '2027-01-01', kinds: ['vehicle_license'], setAt: new Date(), frozenAt: new Date() } } });
  assert.deepEqual(await driversWaitingAtStore(shop.storeId), []);
});

test('the staff log knows which driver a day was for, so his name goes with his account', async () => {
  const { owner, driver } = await askedFor();
  await setDay(owner, 5, { driver: String(driver.id) });
  await owner.post(`${PAGE}/due/cancel`, { driver: String(driver.id) });
  await h.settle();
  const lines = await StaffActivity.find({ path: { $in: [`${PAGE}/due`, `${PAGE}/due/cancel`] } }).lean();
  assert.deepEqual(lines.map((line) => line.target.id), [String(driver.id), String(driver.id)]);
});
