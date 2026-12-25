// The driver chooses his vehicle and sends its papers himself, the team
// accepts or refuses them, and a new driver sends them with his sign-up
// (the owner, 2026-12-25; services/vehiclePapers.js, paperReviews.js,
// signupPapers.js, looseFiles.js). Real HTTP on an in-memory MongoDB.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.PROVIDER_DOCUMENTS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-driver-submissions-'));

const request = require('supertest');

const h = require('./orderWindowHarness');
const AccountActivity = require('../src/models/AccountActivity');
const Admin = require('../src/models/Admin');
const DeletedAccount = require('../src/models/DeletedAccount');
const LooseFile = require('../src/models/LooseFile');
const Notification = require('../src/models/Notification');
const PendingProvider = require('../src/models/PendingProvider');
const PushToken = require('../src/models/PushToken');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { deleteAccount } = require('../src/services/accountDeletion');
const { purgeExpiredDeletedAccounts, restoreDeletedAccount } = require('../src/services/deletedAccounts');
const { isoDay } = require('../src/services/displayTime');
const { stoppedDriverIds } = require('../src/services/driverStops');
const lifecycle = require('../src/services/orderLifecycle');
const { sweepLooseFiles } = require('../src/services/looseFiles');
const { runPapersRound, settleDue } = require('../src/services/papersDue');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (days) => new Date(Date.now() + days * DAY_MS);
const DAY = isoDay(inDays(400));
const PAGE = '/admin/driver-papers';
const REVIEWS = `${PAGE}/reviews`;
const LICENCE = ['licenceFront', 'licenceBack'];
const IDENTITY = ['identityFront', 'identityBack'];

before(async () => {
  await h.start('driver_submissions');
  await Promise.all([PendingProvider, LooseFile].map((model) => model.createIndexes()));
  h.world.app.use(PAGE, requireAdminSession, adminCsrfProtection, requireAdminPermission, require('../src/routes/adminDriverPapers'));
});
beforeEach(async () => {
  await h.settle();
  await h.reset();
  for (const file of names()) fs.rmSync(path.join(process.env.PROVIDER_DOCUMENTS_DIR, file));
});
after(async () => {
  await h.settle();
  await h.stop();
  fs.rmSync(process.env.PROVIDER_DOCUMENTS_DIR, { recursive: true, force: true });
});

const names = () => fs.readdirSync(process.env.PROVIDER_DOCUMENTS_DIR);
const attach = (req, parts) => (Array.isArray(parts) ? parts : Object.keys(parts)).reduce(
  (sending, part) => sending.attach(part, parts[part] || JPEG, 'p.jpg'), req,
);
const submit = (driver, fields, parts) => attach(driver.form('/api/users/papers/submission', fields), parts);
/** His licence, for [vehicleType]. */
const sendLicence = (driver, vehicleType = 'public_car', extra = {}, parts = LICENCE) => submit(driver, { vehicleType, way: 'licence', licenceDay: DAY, ...extra }, parts);
const fileOf = (driver) => User.findById(driver.id).select('+providerDocuments +papersSent').lean();
const waitingId = async (driver) => (await fileOf(driver)).papersSent.id;
const accept = (dashboard, driver, submission) => dashboard.post(`${REVIEWS}/${driver.id}/accept`, { submission });
const refuse = (dashboard, driver, submission, reason = 'الصورة مش واضحة') => dashboard.post(`${REVIEWS}/${driver.id}/refuse`, { submission, reason });
/** The owner's day, as it was set [ago] days ago for the day before [left]. */
const givenDay = (driver, left, extra = {}) => User.updateOne({ _id: driver.id }, {
  $set: { papersDue: { day: isoDay(inDays(left)), kinds: ['vehicle_type'], byVehicle: true, setAt: inDays(-10), toldAt: inDays(-10), soonAt: inDays(-1), frozenAt: null, ...extra } },
});
const feedOf = async (driver) => (await driver.get('/api/provider/pending-orders')).body.map((order) => order.type).sort();

test('sent: it waits, nothing changes in his work, the team sees it; accepted: type, papers and day at once', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  const customer = await h.account('customer');
  await h.order(customer);
  await h.order(customer, { type: 'goods' });
  const page = (await driver.get('/api/users/papers?form=1')).body;
  assert.deepEqual([page.state, page.missing, page.submission, page.vehicle.type], ['missing', ['vehicle_type', 'driver_license'], null, '']);
  assert.equal(page.choices.length, 4);

  const sent = await sendLicence(driver, 'motorcycle');
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.deepEqual([sent.body.state, sent.body.submission.status, sent.body.submission.pictures.map((picture) => picture.part)], ['waiting', 'waiting', LICENCE]);
  assert.equal((await driver.get('/api/provider/stats?papersPage=2')).body.papersState, 'waiting');
  assert.equal((await fileOf(driver)).vehicleType, '');
  assert.deepEqual(await feedOf(driver), ['goods', 'product']);

  const list = (await owner.get(REVIEWS)).body;
  assert.deepEqual([list.rows.length, list.total, list.rows[0].id, list.rows[0].submission.vehicleType], [1, 1, String(driver.id), 'motorcycle']);
  const { body: one } = await owner.get(`${REVIEWS}/${driver.id}`);
  assert.deepEqual([one.waiting, one.submission.licenceDay, one.submission.wayLabel, one.inFile], [1, DAY, 'رخصته الشخصية', []]);
  const shown = await owner.get(`${REVIEWS}/${driver.id}/files/${one.submission.pictures[0].id}`);
  assert.deepEqual([shown.status, shown.headers['content-type'], shown.headers['x-content-type-options']], [200, 'image/jpeg', 'nosniff']);
  assert.match(shown.headers['cache-control'], /private, no-store/);
  assert.match((await owner.get('/admin/drivers/waiting')).body.reviews.toString(), /^1$/);
  const attention = (await owner.get('/admin/api/attention')).body;
  assert.equal(attention.groups.find((group) => group.key === 'driver-paper-reviews').count, 1);

  const done = await accept(owner, driver, one.submission.id);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const file = await fileOf(driver);
  assert.deepEqual([file.vehicleType, file.licenseExpiresOn, file.papersSent.status, file.papersSent.documents], ['motorcycle', DAY, 'accepted', []]);
  assert.deepEqual(file.providerDocuments.map((paper) => [paper.kind, paper.side, paper.byDriver, paper.shown]),
    [['driver_license', 'front', true, false], ['driver_license', 'back', true, false]]);
  assert.equal(names().length, 2);
  assert.equal(await LooseFile.countDocuments(), 0);
  assert.deepEqual(await feedOf(driver), ['product']);
  assert.ok(h.eventsTo(driver).some((event) => event.event === 'provider_profile_updated'));
  assert.equal((await h.notesTo(driver)).at(-1).body, 'انقبلت وثائقك، وملفك صار كامل. الطلبات بتوصلك حسب مركبتك.');
  assert.deepEqual((await driver.get('/api/users/papers')).body.state, 'complete');
  assert.equal((await owner.get(REVIEWS)).body.total, 0);
  await h.settle();
  const line = await StaffActivity.findOne({ path: { $regex: '/accept$' } }).lean();
  assert.equal(line.target.id, String(driver.id));
  assert.match(JSON.stringify(line.changes), /دراجة نارية/);
  assert.doesNotMatch(JSON.stringify(line), /storageKey|\.jpg/);
  // Opening somebody's ID is written down too, as elsewhere.
  assert.equal(await StaffActivity.countDocuments({ path: `${REVIEWS}/${driver.id}` }), 1);
});

test('the other way, and the electric bike: his ID; an old licence\'s day in his file does not stop him', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider', { licenseExpiresOn: '2020-01-01' });
  const sent = await submit(driver, { vehicleType: 'private_car', way: 'identity' }, [...IDENTITY, 'vehicleLicence']);
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  await accept(owner, driver, await waitingId(driver)).expect(200);
  let file = await fileOf(driver);
  assert.deepEqual([file.vehicleType, file.licenseExpiresOn || '', file.providerDocuments.length], ['private_car', '', 3]);
  assert.deepEqual(await stoppedDriverIds(), []);
  // Later he is on an electric bike: his ID takes the place of the one before.
  await submit(driver, { vehicleType: 'ebike' }, IDENTITY).expect(201);
  await accept(owner, driver, await waitingId(driver)).expect(200);
  file = await fileOf(driver);
  assert.deepEqual([file.vehicleType, file.providerDocuments.map((paper) => paper.kind).sort()], ['ebike', ['identity_document', 'identity_document', 'vehicle_license']]);
  assert.equal(names().length, 3);
});

test('half of it, no picture, too large, another\'s account: refused in words, and nothing is kept', async () => {
  const [driver, customer, other] = [await h.account('provider'), await h.account('customer'), await h.account('provider')];
  const cases = [
    [sendLicence(driver, 'public_car', {}, ['licenceFront']), 400, 'PAPER_MISSING', 'licenceBack'],
    [sendLicence(driver, 'delivery'), 400, 'VEHICLE_TYPE_REQUIRED', undefined],
    [sendLicence(driver, 'public_car', { licenceDay: '2020-01-01' }), 400, 'LICENCE_OVER', undefined],
    [sendLicence(driver, 'public_car', {}, { licenceFront: Buffer.from('<html></html>'), licenceBack: JPEG }), 415, 'PAPER_NOT_PICTURE', 'licenceFront'],
    [sendLicence(driver, 'public_car', {}, { licenceFront: JPEG, licenceBack: Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]) }), 413, 'PAPER_TOO_LARGE', 'licenceBack'],
    [submit(driver, { vehicleType: 'public_car', way: 'licence', licenceDay: DAY }, { passport: JPEG }), 400, 'PAPERS_UNREADABLE', undefined],
    [driver.post('/api/users/papers/submission', { vehicleType: 'public_car' }), 400, 'PAPERS_WAY_REQUIRED', undefined],
    [sendLicence(customer), 403, 'PROVIDER_ONLY', undefined],
  ];
  for (const [sending, status, code, part] of cases) {
    const { body, status: got } = await sending;
    assert.deepEqual([got, body.code, body.part], [status, code, part], JSON.stringify(body));
    assert.match(body.error, /[؀-ۿ]/);
  }
  assert.equal((await fileOf(driver)).papersSent, undefined);
  assert.deepEqual([names().length, await LooseFile.countDocuments()], [0, 0]);
  assert.equal((await request(h.world.app).post('/api/users/papers/submission')).status, 401);
  // His own picture opens for him while it waits, and for no other driver.
  const { body } = await sendLicence(driver).expect(201);
  const url = `/api/users/papers/${body.submission.pictures[0].id}/file`;
  assert.deepEqual([(await driver.get(url)).status, (await other.get(url)).status], [200, 404]);
});

test('two of the team at once: one decision counts, he is told once, and the other hears whose', async () => {
  const owner = await h.dashboard();
  const staff = await h.dashboard(['drivers.view', 'drivers.documents', 'drivers.documentsManage']);
  const driver = await h.account('provider');
  await sendLicence(driver).expect(201);
  const id = await waitingId(driver);
  const both = await Promise.all([accept(owner, driver, id), refuse(staff, driver, id)]);
  assert.deepEqual(both.map((answer) => answer.status).sort(), [200, 409]);
  const lost = both.find((answer) => answer.status === 409).body;
  assert.equal(lost.code, 'ALREADY_DECIDED');
  assert.match(lost.message, /^زميلك/);
  assert.equal(await AccountActivity.countDocuments({ providerId: driver.id, type: { $in: ['papers_accepted', 'papers_refused'] } }), 1);
  assert.equal((await h.notesTo(driver)).length, 1);
  const file = await fileOf(driver);
  assert.equal(names().length, file.papersSent.status === 'accepted' ? 2 : 0);
  // Twice by one.
  assert.equal((await accept(owner, driver, id)).status, 409);
});

test('he sends another while the team looks: the old one is not decided any more, and leaves the disk', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  await sendLicence(driver, 'public_car').expect(201);
  const { submission: old } = (await owner.get(`${REVIEWS}/${driver.id}`)).body;
  await sendLicence(driver, 'motorcycle').expect(201);
  for (const answer of [await accept(owner, driver, old.id), await refuse(owner, driver, old.id)]) {
    assert.deepEqual([answer.status, answer.body.code], [409, 'SUBMISSION_REPLACED']);
  }
  assert.equal((await owner.get(`${REVIEWS}/${driver.id}/files/${old.pictures[0].id}`)).status, 404);
  assert.equal(names().length, 2);
  assert.equal((await fileOf(driver)).vehicleType, '');
  for (const submission of [undefined, '', { $ne: '' }]) assert.equal((await accept(owner, driver, submission)).status, 400);
  // Two presses of «ابعت» in the same moment: one of them waits, whole.
  await Promise.all([sendLicence(driver, 'public_car'), sendLicence(driver, 'private_car')]);
  const file = await fileOf(driver);
  assert.deepEqual([file.papersSent.status, file.papersSent.documents.length, names().length], ['waiting', 2, 2]);
  assert.ok(file.papersSent.documents.every((paper) => names().includes(paper.storageKey)));
  await accept(owner, driver, file.papersSent.id).expect(200);
});

test('refused: he reads why, the pictures are gone, his work goes on; the vehicle\'s licence asked for too', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider', { vehicleType: 'public_car' });
  await sendLicence(driver, 'motorcycle').expect(201);
  assert.deepEqual([(await refuse(owner, driver, await waitingId(driver), ' ')).body.code, names().length], ['REASON_REQUIRED', 2]);
  await refuse(owner, driver, await waitingId(driver), 'ابعت رخصة المركبة كمان').expect(200);
  assert.equal(names().length, 0);
  const { body } = await driver.get('/api/users/papers');
  assert.deepEqual([body.state, body.submission.status, body.submission.reason, body.submission.vehicleLicenceToo, body.vehicle.type],
    ['refused', 'refused', 'ابعت رخصة المركبة كمان', true, 'public_car']);
  assert.ok(body.choices[0].ways[0].parts.includes('vehicleLicence'));
  const [note] = (await h.notesTo(driver)).slice(-1);
  assert.match(note.body, /^السبب: ابعت رخصة المركبة كمان\. ابعتها من جديد/);
  assert.equal(note.pinned, true);
  assert.deepEqual(await stoppedDriverIds(), []);
  // Without it, it is said; with it, it waits again, and the notice is over.
  assert.equal((await sendLicence(driver, 'motorcycle')).body.part, 'vehicleLicence');
  await sendLicence(driver, 'motorcycle', {}, [...LICENCE, 'vehicleLicence']).expect(201);
  assert.ok((await h.notesTo(driver)).every((one) => one.pinned !== true));
  await accept(owner, driver, await waitingId(driver)).expect(200);
  assert.equal((await fileOf(driver)).providerDocuments.length, 3);
  // The next time nobody asks for it any more.
  assert.ok(!(await driver.get('/api/users/papers')).body.choices[0].ways[0].parts.includes('vehicleLicence'));
});

test('the owner\'s day: what waits counts as sent; refused after it, he is stopped till he sends again', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  await givenDay(driver, 3);
  await sendLicence(driver).expect(201);
  // The day passes while the team has it: nobody is told or stopped, nor in the lists.
  await runPapersRound({ now: inDays(10) });
  assert.deepEqual(await stoppedDriverIds(), []);
  const lists = (await owner.get(PAGE)).body;
  assert.deepEqual([lists.counts.missing, lists.counts.due, lists.waiting], [0, 1, 1]);
  assert.equal((await owner.get(`${PAGE}/due/preview?day=${isoDay(inDays(5))}`)).status, 409);
  // Refused before the day: nothing stops, and the day is said.
  await refuse(owner, driver, await waitingId(driver)).expect(200);
  assert.deepEqual(await stoppedDriverIds(), []);
  assert.match((await h.notesTo(driver)).at(-1).body, /آخر يوم/);
  // Refused after it: stopped at once.
  await sendLicence(driver).expect(201);
  await givenDay(driver, -1);
  const late = await refuse(owner, driver, await waitingId(driver));
  assert.equal(late.body.stopped, true, JSON.stringify(late.body));
  assert.deepEqual(await stoppedDriverIds(), [String(driver.id)]);
  assert.match((await h.notesTo(driver)).at(-1).body, /وقفت عنك الطلبات الجديدة لحد ما تبعت من جديد/);
  // Sent again: works at once. Accepted: the day is over.
  await sendLicence(driver).expect(201);
  assert.deepEqual(await stoppedDriverIds(), []);
  await runPapersRound({});
  assert.deepEqual(await stoppedDriverIds(), []);
  await accept(owner, driver, await waitingId(driver)).expect(200);
  assert.equal((await fileOf(driver)).papersDue, undefined);
  assert.equal(await AccountActivity.countDocuments({ providerId: driver.id, type: 'papers_stop_ended' }), 1);
});

test('a day for everybody is also of who waits: he hears of it when he is refused, and it stops him like the others', async () => {
  const owner = await h.dashboard();
  const [early, late, whole, asked] = [await h.account('provider'), await h.account('provider'), await h.account('provider', {
    vehicleType: 'public_car', providerDocuments: [{ kind: 'driver_license', storageKey: 'team', contentType: 'image/jpeg', size: 1, sha256: 'a'.repeat(64) }],
  }), await h.account('provider')];
  for (const driver of [early, late, whole]) await sendLicence(driver, 'motorcycle').expect(201);
  const day = isoDay(inDays(5));
  const { missing, waiting } = (await owner.get(`${PAGE}/due/preview?day=${day}`)).body;
  assert.deepEqual([missing, waiting], [1, 3]);
  const set = await owner.post(`${PAGE}/due`, { day, seen: missing });
  assert.match(set.body.message, / 1 سائق/, JSON.stringify(set.body));
  await runPapersRound({});
  // On both who owe if they are refused; not on one whose file is whole already.
  const dueOf = async (driver) => (await fileOf(driver)).papersDue;
  assert.deepEqual([(await dueOf(early)).day, (await dueOf(early)).toldAt, (await dueOf(late)).day, await dueOf(whole)], [day, null, day, undefined]);
  for (const driver of [early, late, whole]) assert.deepEqual(await h.notesTo(driver), [], 'nothing is asked while the team looks');

  await refuse(owner, early, await waitingId(early)).expect(200);
  assert.match((await h.notesTo(early)).at(-1).body, /آخر يوم .*بعده بتوقف عنك الطلبات الجديدة/);
  await runPapersRound({});
  assert.deepEqual((await h.notesTo(early)).map((note) => note.title), ['لازم تبعت وثائقك من جديد'], 'told the day once');
  await runPapersRound({ now: inDays(7) });
  assert.deepEqual((await stoppedDriverIds()).sort(), [String(early.id), String(asked.id)].sort());
  // Refused after the day: he owes from that moment.
  await User.updateOne({ _id: late.id }, { $set: { 'papersDue.day': isoDay(inDays(-1)) } });
  assert.equal((await refuse(owner, late, await waitingId(late))).body.stopped, true);
  assert.ok((await stoppedDriverIds()).includes(String(late.id)));
});

test('a day taken off who never heard of it says nothing to him', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  await sendLicence(driver).expect(201);
  await givenDay(driver, 5, { toldAt: null, soonAt: null });
  await owner.post(`${PAGE}/due/cancel`, {}).expect(200);
  assert.deepEqual([(await fileOf(driver)).papersDue, await h.notesTo(driver)], [undefined, []]);
});

test('the team completes a refused driver\'s file by hand: «ابعت من جديد» is over', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  await sendLicence(driver).expect(201);
  await refuse(owner, driver, await waitingId(driver)).expect(200);
  // Half of it: he still owes, and it stays.
  await User.updateOne({ _id: driver.id }, { $set: { vehicleType: 'public_car' } });
  await settleDue({ id: driver.id });
  assert.equal((await h.notesTo(driver)).at(-1).pinned, true);
  await User.updateOne({ _id: driver.id }, { $push: { providerDocuments: { kind: 'driver_license', storageKey: 'team', contentType: 'image/jpeg', size: 1, sha256: 'a'.repeat(64) } } });
  await settleDue({ id: driver.id });
  const [note] = (await h.notesTo(driver)).slice(-1);
  assert.deepEqual([note.pinned, note.read, (await driver.get('/api/users/papers')).body.state], [false, true, 'complete']);
});

test('a refused change of a whole file asks him for nothing: it says his file stays, and is not pinned', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider', {
    vehicleType: 'private_car', providerDocuments: [{ kind: 'driver_license', storageKey: 'team', contentType: 'image/jpeg', size: 1, sha256: 'a'.repeat(64) }],
  });
  await submit(driver, { vehicleType: 'ebike' }, IDENTITY).expect(201);
  const answer = await refuse(owner, driver, await waitingId(driver), 'الاسم مش نفسه.').expect(200);
  assert.match(answer.body.message, /وملفه ضلّ زي ما كان/);
  assert.doesNotMatch(answer.body.message, /يبعت من جديد/);
  let note = (await h.notesTo(driver)).at(-1);
  assert.deepEqual([note.title, note.pinned, note.read], ['ما انقبل تغيير وثائقك', false, false]);
  assert.match(note.body, /^السبب: الاسم مش نفسه\. ملفك ضلّ زي ما كان.*الطلبات بتضل توصلك مثل قبل/);
  // Something else stops him: no word of orders that go on.
  await User.updateOne({ _id: driver.id }, { $set: { licenseExpiresOn: isoDay(inDays(-2)), 'providerDocuments.$[].uploadedAt': new Date() } });
  await submit(driver, { vehicleType: 'ebike' }, IDENTITY).expect(201);
  await refuse(owner, driver, await waitingId(driver)).expect(200);
  note = (await h.notesTo(driver)).at(-1);
  assert.equal(note.title, 'ما انقبل تغيير وثائقك');
  assert.doesNotMatch(note.body, /بتضل توصلك/);
  assert.match(note.body, /رخصتك خلصت/);
});

test('the notice says which one it is, on the socket, on the phone and in the list, whatever the owner calls it', async () => {
  const pushes = [];
  setMessagingClientForTesting({ sendEachForMulticast: async (message) => { pushes.push(message); return { responses: message.tokens.map(() => ({ success: true })) }; } });
  try {
    const owner = await h.dashboard();
    const driver = await h.account('provider');
    await PushToken.create({ userId: driver.id, token: 'phone-of-a-driver', platform: 'android' });
    await owner.put('/admin/texts/notices/papers_refused', { title: 'ابعت الصور مرة ثانية', body: 'السبب: {السبب}. {تكملة}', version: 0 }).expect(200);
    await sendLicence(driver).expect(201);
    await refuse(owner, driver, await waitingId(driver)).expect(200);
    await h.settle();
    const live = h.eventsTo(driver).filter((event) => event.event === 'notification_new').at(-1).data;
    assert.deepEqual([live.title, live.type, live.notice], ['ابعت الصور مرة ثانية', 'account_status', 'papers_refused']);
    assert.equal(pushes.at(-1).data.notice, 'papers_refused', JSON.stringify(pushes));
    const [listed] = (await driver.get('/api/notifications')).body;
    assert.deepEqual([listed.notice, listed.noticeKey], ['papers_refused', undefined]);
  } finally {
    setMessagingClientForTesting(null);
    await PushToken.deleteMany({});
    await Notification.deleteMany({});
  }
});

test('no day: a refusal stops nobody; one whose file is whole owes nothing by it', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider', {
    vehicleType: 'public_car', providerDocuments: [{ kind: 'driver_license', storageKey: 'team', contentType: 'image/jpeg', size: 1, sha256: 'a'.repeat(64) }],
  });
  // The team put his papers in: he is asked for nothing.
  assert.equal((await driver.get('/api/users/papers')).body.state, 'complete');
  assert.equal((await owner.get(PAGE)).body.counts.missing, 0);
  await sendLicence(driver, 'motorcycle').expect(201);
  await refuse(owner, driver, await waitingId(driver)).expect(200);
  const { body } = await driver.get('/api/users/papers');
  assert.deepEqual([body.state, body.submission.status], ['complete', 'refused']);
  await runPapersRound({ now: inDays(400) });
  assert.deepEqual(await stoppedDriverIds(), []);
  // Accepted, his own go in beside the team's.
  await sendLicence(driver, 'motorcycle').expect(201);
  await accept(owner, driver, await waitingId(driver)).expect(200);
  assert.deepEqual((await fileOf(driver)).providerDocuments.map((paper) => paper.byDriver === true), [false, true, true]);
});

test('a licence that ran out: he sends the new one, and the stop ends when it is accepted', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider', { vehicleType: 'public_car' });
  await sendLicence(driver).expect(201);
  await accept(owner, driver, await waitingId(driver)).expect(200);
  const over = isoDay(inDays(-2));
  await User.updateOne({ _id: driver.id }, { $set: { licenseExpiresOn: over, 'providerDocuments.$[].uploadedAt': inDays(-100) } });
  assert.deepEqual([await stoppedDriverIds(), (await driver.get('/api/users/papers')).body.state], [[String(driver.id)], 'missing']);
  // The app is told of this stop, before he sends and while it waits.
  const said = async () => [(await driver.get('/api/users/papers?form=1')).body.vehicle.licenceOver, (await driver.get('/api/provider/stats?papersPage=2')).body.licenceOver];
  assert.deepEqual(await said(), [true, over]);
  await sendLicence(driver).expect(201);
  assert.deepEqual(await said(), [true, over]);
  // Another stop is not this one's to lift.
  assert.deepEqual(await stoppedDriverIds(), [String(driver.id)]);
  await accept(owner, driver, await waitingId(driver)).expect(200);
  const file = await fileOf(driver);
  assert.deepEqual([await stoppedDriverIds(), file.licenseExpiresOn, file.providerDocuments.length, names().length], [[], DAY, 2, 2]);
  assert.deepEqual(await said(), [false, undefined]);
  // Its day passed while it waited: it is not accepted.
  await sendLicence(driver).expect(201);
  await User.updateOne({ _id: driver.id }, { $set: { 'papersSent.licenceDay': over } });
  const late = await accept(owner, driver, await waitingId(driver));
  assert.deepEqual([late.status, late.body.code], [409, 'LICENCE_OVER']);
});

test('who may: seeing and deciding are two permissions, only for his governorates; demo accounts ask nobody', async () => {
  const driver = await h.account('provider');
  await sendLicence(driver).expect(201);
  const id = await waitingId(driver);
  const viewer = await h.dashboard(['drivers.view', 'drivers.documents']);
  const blind = await h.dashboard(['drivers.view', 'drivers.documentsManage']);
  const neither = await h.dashboard(['drivers.view']);
  assert.equal((await viewer.get(`${REVIEWS}/${driver.id}`)).status, 200);
  assert.equal((await accept(viewer, driver, id)).status, 403);
  assert.equal((await blind.get(`${REVIEWS}/${driver.id}`)).status, 403);
  assert.equal((await accept(blind, driver, id)).status, 403);
  assert.equal((await neither.get(REVIEWS)).status, 403);
  assert.deepEqual([(await neither.get('/admin/drivers/waiting')).body.papers, (await neither.get('/admin/drivers/waiting')).body.reviews], [0, 0]);
  assert.equal((await fileOf(driver)).papersSent.status, 'waiting');

  const all = ['drivers.view', 'drivers.documents', 'drivers.documentsManage'];
  const near = await h.dashboard(all);
  await Admin.updateOne({ _id: (await Admin.findOne().sort({ _id: -1 }))._id }, { $set: { governorates: [h.GOVERNORATE] } });
  const far = await h.dashboard(all);
  await Admin.updateOne({ _id: (await Admin.findOne().sort({ _id: -1 }))._id }, { $set: { governorates: ['نابلس'] } });
  assert.deepEqual([(await far.get(REVIEWS)).body.total, (await near.get(REVIEWS)).body.total], [0, 1]);
  const picture = (await near.get(`${REVIEWS}/${driver.id}`)).body.submission.pictures[0].id;
  for (const url of [`${REVIEWS}/${driver.id}`, `${REVIEWS}/${driver.id}/files/${picture}`]) assert.ok([403, 404].includes((await far.get(url)).status), url);
  assert.ok([403, 404].includes((await accept(far, driver, id)).status));
  assert.equal((await fileOf(driver)).papersSent.status, 'waiting');

  const demo = await h.account('provider');
  await User.updateOne({ _id: demo.id }, { $set: { demoKitId: demo.id } });
  await sendLicence(demo).expect(201);
  assert.equal((await near.get(REVIEWS)).body.total, 1);
  assert.equal((await accept(near, driver, id)).status, 200);
});

test('the team changes the type by hand while his waits; saving an old window does not undo what was accepted', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  await sendLicence(driver, 'motorcycle').expect(201);
  const { fullName, email, area, governorate, phoneNumbers } = await fileOf(driver);
  const save = (extra) => owner.put(`/admin/drivers/${driver.id}/profile`, { fullName, email, area, governorate, phone: phoneNumbers[0].number, ...extra });
  const saved = await save({ vehicleType: 'private_car', seenVehicleType: '' });
  assert.equal(saved.body.success, true, JSON.stringify(saved.body));
  const { body } = await owner.get(`${REVIEWS}/${driver.id}`);
  assert.deepEqual([body.driver.vehicleType, body.submission.vehicleType, body.submission.status], ['private_car', 'motorcycle', 'waiting']);
  await accept(owner, driver, body.submission.id).expect(200);
  // The window was opened when he was «خصوصي».
  const stale = await save({ vehicleType: 'private_car', seenVehicleType: 'private_car' });
  assert.deepEqual([stale.status, stale.body.code], [409, 'DRIVER_CHANGED']);
  assert.equal((await fileOf(driver)).vehicleType, 'motorcycle');
});

test('a motorcycle now, with goods in his hands or an open offer on goods: he loses neither', async () => {
  const owner = await h.dashboard();
  const [working, offering] = [await h.account('provider'), await h.account('provider')];
  const [customer, second] = [await h.account('customer'), await h.account('customer')];
  const running = await h.order(customer, { type: 'goods' });
  await h.accept(running._id, customer, working);
  const offered = await h.order(second, { type: 'goods' });
  const { offer } = await lifecycle.submitOffer({ orderId: offered._id, providerId: offering.id, price: 20, estimatedTime: 15 });
  for (const driver of [working, offering]) {
    await sendLicence(driver, 'motorcycle').expect(201);
    await accept(owner, driver, await waitingId(driver)).expect(200);
  }
  assert.equal((await working.put(`/api/orders/${running._id}/fulfilling`)).status, 200);
  assert.equal((await offering.get(`/api/orders/${offered._id}`)).status, 200);
  const fresh = await h.order(customer, { type: 'goods' });
  assert.equal((await offering.get(`/api/orders/${fresh._id}`)).status, 403);
  await assert.rejects(lifecycle.submitOffer({ orderId: fresh._id, providerId: offering.id, price: 20, estimatedTime: 15 }));
  // The customer may still take him.
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: second.id, commissionConfig: h.COMMISSION, insuranceFee: 0 });
  assert.equal((await offering.put(`/api/orders/${offered._id}/fulfilling`)).status, 200);
});

test('deleted while it waits: kept with the account, back with it, and gone for good with it', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  await sendLicence(driver).expect(201);
  const id = await waitingId(driver);
  await deleteAccount(await User.findById(driver.id));
  assert.equal((await owner.get(REVIEWS)).body.total, 0);
  assert.equal((await accept(owner, driver, id)).status, 404);
  await LooseFile.create(names().map((storageKey) => ({ storageKey, at: inDays(-1) })));
  assert.deepEqual([await sweepLooseFiles(), names().length], [0, 2]);
  const archive = await DeletedAccount.findOne({ userId: driver.id });
  await restoreDeletedAccount(archive._id);
  assert.equal((await owner.get(REVIEWS)).body.total, 1);
  assert.equal((await owner.get(`${REVIEWS}/${driver.id}/files/${(await owner.get(`${REVIEWS}/${driver.id}`)).body.submission.pictures[1].id}`)).status, 200);
  // Frozen meanwhile: it can still be decided, and he hears what is left.
  await User.updateOne({ _id: driver.id }, { $set: { status: 'blocked' } });
  await accept(owner, driver, id).expect(200);
  assert.match((await h.notesTo(driver)).at(-1).body, /لسا مجمّد/);

  await User.updateOne({ _id: driver.id }, { $set: { status: 'active' } });
  await sendLicence(await h.account('provider')).expect(201);
  const gone = await User.findOne({ 'papersSent.status': 'waiting' });
  await deleteAccount(gone);
  assert.equal(names().length, 4);
  await DeletedAccount.updateOne({ userId: gone._id }, { $set: { purgeAt: inDays(-1) } });
  await purgeExpiredDeletedAccounts();
  assert.equal(names().length, 2);
});

test('a picture that comes while the account is being deleted is in the archive or off the disk', async () => {
  const driver = await h.account('provider');
  await sendLicence(driver).expect(201);
  const { create } = DeletedAccount;
  // The copy is made; before the account goes he sends another, whole, and one paper from the page before.
  DeletedAccount.create = async (...args) => {
    const archive = await create.apply(DeletedAccount, args);
    await sendLicence(driver, 'motorcycle').expect(201);
    await driver.form('/api/users/papers', { kind: 'personal_photo' }).attach('file', JPEG, 'p.jpg').expect(201);
    return archive;
  };
  try {
    await deleteAccount(await User.findById(driver.id));
  } finally {
    DeletedAccount.create = create;
  }
  assert.equal(await User.exists({ _id: driver.id }), null);
  const kept = (await DeletedAccount.findOne({ userId: driver.id }).lean()).documents.map((document) => document.storageKey);
  assert.deepEqual(names().filter((name) => !kept.includes(name)), []);
  assert.equal(await LooseFile.countDocuments(), 0);
});

test('the server stops between the disk and the database: nothing stays on the disk, nothing held is lost', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  const { findOneAndUpdate } = User;
  User.findOneAndUpdate = () => ({ select: () => ({ lean: async () => { throw new Error('stopped'); } }) });
  try {
    assert.equal((await sendLicence(driver)).status, 500);
  } finally {
    User.findOneAndUpdate = findOneAndUpdate;
  }
  assert.deepEqual([names().length, await LooseFile.countDocuments()], [2, 2]);
  // Not at once: the change may still be on its way.
  assert.deepEqual([await sweepLooseFiles(), names().length], [0, 2]);
  assert.deepEqual([await sweepLooseFiles({ now: inDays(1) }), names().length, await LooseFile.countDocuments()], [2, 0, 0]);
  // Stopped after the change: what an account holds stays.
  await sendLicence(driver).expect(201);
  await LooseFile.create(names().map((storageKey) => ({ storageKey, at: inDays(-1) })));
  assert.deepEqual([await sweepLooseFiles(), names().length, await LooseFile.countDocuments()], [0, 2, 0]);
  await accept(owner, driver, await waitingId(driver)).expect(200);
  await LooseFile.create(names().map((storageKey) => ({ storageKey, at: inDays(-1) })));
  assert.deepEqual([await sweepLooseFiles(), names().length], [0, 2]);
});

// ---- The sign-up ------------------------------------------------------------

let person = 0;
const newDriver = () => {
  person += 1;
  return {
    fullName: `سائق جديد ${person}`, email: `new-driver-${person}@example.test`, password: 'Cedar!River2026#Strong', role: 'provider',
    phone: `0591${String(200000 + person)}`, area: h.AREA, governorate: 'Ramallah', privacyPolicy: true,
  };
};
const at = (address) => request(h.world.app).post('/api/auth/register').set('X-Forwarded-For', address || `198.51.90.${(person % 250) + 1}`);
const signUp = (words, fields = {}, parts = LICENCE, address) => {
  const sending = at(address).field('signup', typeof words === 'string' ? words : JSON.stringify(words));
  Object.entries({ vehicleType: 'public_car', way: 'licence', licenceDay: DAY, ...fields }).forEach(([key, value]) => sending.field(key, value));
  return attach(sending, parts);
};

test('a new driver sends them with his sign-up; accepting it accepts them, and he owes nothing', async () => {
  const owner = await h.dashboard();
  const words = newDriver();
  const sent = await signUp(words, { vehicleType: 'motorcycle' });
  assert.deepEqual([sent.status, sent.body.pending, sent.body.papersReceived], [201, true, true], JSON.stringify(sent.body));
  const { body } = await owner.get('/admin/drivers/pending');
  const [row] = body.pending || body.data || body.rows || body;
  assert.deepEqual([row.papers.state, row.papers.vehicleType, row.papers.licenceDay, row.papers.wayLabel], ['sent', 'motorcycle', DAY, 'رخصته الشخصية']);
  assert.doesNotMatch(JSON.stringify(body), /storageKey/);
  const { documents, papers, applicant } = (await owner.get(`/admin/drivers/pending/${row._id}/documents`)).body;
  // Who he says he is, beside the pictures; and on the home page his vehicle.
  assert.deepEqual([applicant.name, applicant.governorate], [row.fullName, row.governorate]);
  const waits = (await owner.get('/admin/api/attention')).body.groups.find((group) => group.key === 'registrations').items[0];
  assert.equal(waits.papers, true);
  assert.match(waits.detail, /دراجة نارية/);
  assert.deepEqual([papers.state, documents.map((paper) => paper.side)], ['sent', ['front', 'back']]);
  const urls = documents.map((paper) => `/admin/drivers/pending/${row._id}/documents/files/${paper.id}`);
  for (const url of urls) {
    const shown = await owner.get(url);
    assert.deepEqual([shown.status, shown.headers['content-type']], [200, 'image/jpeg']);
    assert.match(shown.headers['cache-control'], /private, no-store/);
  }
  assert.equal((await (await h.dashboard(['drivers.view', 'registrations.review'])).get(urls[0])).status, 403);
  const approved = await owner.post(`/admin/drivers/pending/${row._id}/approve`);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const user = await User.findOne({ email: words.email }).select('+providerDocuments').lean();
  assert.deepEqual([user.vehicleType, user.licenseExpiresOn, user.providerDocuments.length, names().length], ['motorcycle', DAY, 2, 2]);
  assert.equal((await owner.get(PAGE)).body.counts.missing, 0);
});

test('an app from before signs up as it always did, and the request says so', async () => {
  const owner = await h.dashboard();
  const done = await at().send(newDriver());
  assert.equal(done.status, 201, JSON.stringify(done.body));
  assert.equal(done.body.papersReceived, undefined);
  const { body } = await owner.get('/admin/drivers/pending');
  const [row] = body.pending || body.data || body.rows || body;
  assert.deepEqual(row.papers, { state: 'none' });
  await owner.post(`/admin/drivers/pending/${row._id}/approve`).expect(200);
  assert.equal((await User.findOne({ role: 'provider' }).lean()).vehicleType, '');
});

test('a join request whose licence ended while it waited is not accepted: he would be stopped from his first minute', async () => {
  const owner = await h.dashboard();
  await signUp(newDriver()).expect(201);
  const { _id: id } = await PendingProvider.findOne().lean();
  await PendingProvider.updateOne({ _id: id }, { $set: { 'papers.licenceDay': isoDay(inDays(-2)) } });
  const late = await owner.post(`/admin/drivers/pending/${id}/approve`);
  assert.deepEqual([late.status, late.body.code, late.body.success], [409, 'LICENCE_OVER', false]);
  assert.match(late.body.message, /خلصت يوم .*ارفض/);
  assert.deepEqual([await PendingProvider.countDocuments(), await User.countDocuments({ role: 'provider' }), names().length], [1, 0, 2]);
  // Its last day still counts.
  await PendingProvider.updateOne({ _id: id }, { $set: { 'papers.licenceDay': isoDay(new Date()) } });
  await owner.post(`/admin/drivers/pending/${id}/approve`).expect(200);
});

test('refused: its pictures are gone, and put back it says they were lost', async () => {
  const owner = await h.dashboard();
  const words = newDriver();
  await signUp(words).expect(201);
  assert.equal(names().length, 2);
  const { _id: id } = await PendingProvider.findOne().lean();
  const refused = await owner.del(`/admin/drivers/pending/${id}/reject`).send({ reason: 'الصور مش واضحة' });
  assert.equal(refused.status, 200, JSON.stringify(refused.body));
  assert.deepEqual([names().length, await LooseFile.countDocuments(), await PendingProvider.countDocuments()], [0, 0, 0]);
  // He signs up again with new ones.
  await signUp(words).expect(201);
  assert.equal(names().length, 2);
});

test('sent twice, half of it, a wrong form or a customer\'s: one request at the most, and nothing left on the disk', async () => {
  const words = newDriver();
  const both = await Promise.all([signUp(words), signUp(words)]);
  assert.equal(both.filter((answer) => answer.status === 201).length, 1, JSON.stringify(both.map((answer) => answer.body)));
  assert.deepEqual([await PendingProvider.countDocuments(), names().length], [1, 2]);
  assert.notEqual((await signUp(words)).status, 201);

  assert.deepEqual([(await signUp(newDriver(), {}, ['licenceFront'])).body.part, names().length], ['licenceBack', 2]);
  assert.equal((await signUp(newDriver(), { vehicleType: 'delivery' })).body.code, 'VEHICLE_TYPE_REQUIRED');
  for (const wrong of ['', '[1]', '{"a"', 'null']) assert.equal((await signUp(wrong)).body.code, 'SIGNUP_UNREADABLE', wrong);
  // Refused for another reason, before anything of it is saved.
  assert.equal((await signUp({ ...newDriver(), phone: '12' })).status, 400);
  const customer = await signUp({ ...newDriver(), role: 'customer' });
  assert.equal(await User.countDocuments({ role: 'customer' }), customer.status === 201 ? 1 : 0);
  assert.deepEqual([await PendingProvider.countDocuments(), names().length], [1, 2]);
});

test('sign-ups cannot fill the disk, and a full one closes the door to nobody: the request comes without its pictures', async () => {
  const owner = await h.dashboard();
  process.env.SIGNUP_PAPERS_MAX_MB = '2';
  try {
    assert.equal((await signUp(newDriver()).expect(201)).body.papersReceived, true);
    await PendingProvider.updateMany({}, { $set: { 'providerDocuments.$[].size': 512 * 1024 } });
    // The half that requests with no confirmed email may take of it is full.
    const words = newDriver();
    const full = await signUp(words, { vehicleType: 'motorcycle' });
    assert.deepEqual([full.status, full.body.pending, full.body.papersReceived, names().length], [201, true, false, 2], JSON.stringify(full.body));
    assert.match(full.body.message, /صور.*ما انحفظت.*«وثائقي»/);
    const row = (await owner.get('/admin/drivers/pending')).body.find((one) => one.email === words.email);
    assert.deepEqual(row.papers, { state: 'full' });
    // Accepted, he chose nothing the team saw: he is asked in the app.
    await owner.post(`/admin/drivers/pending/${row._id}/approve`).expect(200);
    const user = await User.findOne({ email: words.email }).lean();
    assert.deepEqual([user.vehicleType, user.licenseExpiresOn || ''], ['', '']);
    // Who proved his email has the other half.
    await PendingProvider.updateMany({}, { $set: { emailVerified: true } });
    assert.equal((await signUp(newDriver())).body.papersReceived, true);
    await PendingProvider.updateMany({}, { $set: { 'providerDocuments.$[].size': 512 * 1024 } });
    assert.equal((await signUp(newDriver())).body.papersReceived, false);
  } finally {
    delete process.env.SIGNUP_PAPERS_MAX_MB;
  }
  let last;
  for (let i = 0; i < 45; i += 1) last = await signUp({ ...newDriver(), phone: '12' }, {}, ['licenceFront'], '198.51.91.7');
  assert.equal(last.status, 429);
});

test('the pictures of a sign-up whose request was never written leave the disk', async () => {
  const { create } = PendingProvider;
  PendingProvider.create = async () => { throw new Error('stopped'); };
  try {
    assert.equal((await signUp(newDriver())).status, 500);
  } finally {
    PendingProvider.create = create;
  }
  assert.equal(names().length, 2);
  assert.deepEqual([await sweepLooseFiles({ now: inDays(1) }), names().length], [2, 0]);

});
