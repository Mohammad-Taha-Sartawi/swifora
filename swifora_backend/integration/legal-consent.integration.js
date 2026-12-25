// Asking people again to accept the terms (the owner, 2026-12-24): the
// versions, who is stopped and who never is, the notice, what is recorded and
// what goes with the account. The real routes on a real MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const harness = require('./orderWindowHarness');
const Admin = require('../src/models/Admin');
const DemoKit = require('../src/models/DemoKit');
const LegalAcceptance = require('../src/models/LegalAcceptance');
const LegalAppSeen = require('../src/models/LegalAppSeen');
const LegalDocument = require('../src/models/LegalDocument');
const LegalVersion = require('../src/models/LegalVersion');
const Notification = require('../src/models/Notification');
const PendingProvider = require('../src/models/PendingProvider');
const PushToken = require('../src/models/PushToken');
const User = require('../src/models/User');
const { resetLegalConsent, storesWaiting } = require('../src/services/legalConsent');
const { sendLegalNotices } = require('../src/services/legalNotices');

const { AREA, GOVERNORATE } = harness;
let owner;
before(async () => {
  await harness.start('swifora_legal_consent');
  await Promise.all([LegalVersion, LegalAcceptance, LegalAppSeen, LegalDocument].map((Model) => Model.createIndexes()));
  const { app } = harness.world;
  app.use('/api/legal/consent', require('../src/routes/legalConsent'));
  app.use('/api/legal', require('../src/routes/legal'));
  const gate = [
    require('../src/middleware/requireAdminSession'),
    require('../src/security/adminCsrf').adminCsrfProtection,
    require('../src/middleware/requireAdminPermission'),
  ];
  app.use('/admin/legal-versions', ...gate, require('../src/routes/adminLegalVersions'));
  app.use('/admin/api', ...gate, require('../src/routes/adminApi'));
});
after(harness.stop);
beforeEach(async () => {
  await harness.reset();
  resetLegalConsent();
  owner = await harness.dashboard();
});

const texts = async () => Object.fromEntries((await owner.get('/admin/legal-versions').expect(200)).body.texts.map((text) => [text.key, text]));
const save = (content, by = owner) => by.put('/admin/api/legal/terms', { content }).expect(200);
const ask = (roles, number = 2) => owner.post('/admin/legal-versions/terms/ask', { number, roles });
/** The new app: it says it can show the window. */
const fresh = (req) => req.set('X-Legal-Window', '1');
const pending = async (person) => (await fresh(person.get('/api/legal/consent')).expect(200)).body.pending.map(({ key, number }) => [key, number]);
const agree = (person, number = 2) => fresh(person.post('/api/legal/consent', { accepted: [{ key: 'terms', number }] }));
const newOrder = (person) => person.post('/api/orders', {
  type: 'product', description: 'خبز', phone: '0590000011', location: 'الشارع الرئيسي', area: AREA, governorate: GOVERNORATE,
});
const fromStore = (person, shop) => person.post('/api/store-orders', {
  storeId: String(shop.storeId), description: '2 شاورما', phone: '0590000011', location: 'الشارع', area: AREA, governorate: GOVERNORATE,
});

test('today’s text is the first version, each changed text a new one with its date and who, and a save asks nobody', async () => {
  const first = await texts();
  assert.deepEqual([first.terms.current, first.terms.versions[0].savedAt], [1, null]);
  const staff = await harness.dashboard(['settings.view', 'settings.legal']);
  await save('الشروط الجديدة', staff);
  await save('الشروط الجديدة', staff);
  const { terms } = await texts();
  assert.deepEqual(terms.versions.map(({ number, asks }) => [number, asks]), [[2, []], [1, []]]);
  assert.match(terms.versions[0].savedBy, /^موظف/);
  const old = await owner.get('/admin/legal-versions/terms/1').expect(200);
  assert.match(old.body.content, /^شروط وأحكام الاستخدام/);
  assert.equal((await request(harness.world.app).get('/api/legal/terms')).body.content, 'الشروط الجديدة');
  assert.deepEqual(await pending(await harness.account('customer')), []);
  for (const url of ['', '/terms/1', '/terms/people?role=customer&state=waiting']) await staff.get(`/admin/legal-versions${url}`).expect(403);
  await staff.post('/admin/legal-versions/terms/ask', { number: 2, roles: ['customer'] }).expect(403);
});

test('a text saved before this began is the first version with its own date and who saved it', async () => {
  const at = new Date('2026-12-10T10:00:00Z');
  const { _id: updatedBy, fullName } = await Admin.findOne({ isOwner: true }).lean();
  await LegalDocument.create({ key: 'terms', content: 'نص قديم', updatedAt: at, updatedBy });
  const { terms } = await texts();
  assert.deepEqual([terms.current, terms.versions[0].savedAt, terms.versions[0].savedBy], [1, at.toISOString(), fullName]);
  await Promise.all(['أ', 'ب', 'ج'].map((content) => save(content)));
  const numbers = (await LegalVersion.find({ key: 'terms' }).sort({ number: 1 }).lean()).map((version) => version.number);
  assert.deepEqual(numbers, [1, 2, 3, 4]);
  const last = await LegalVersion.findOne({ key: 'terms', number: 4 }).lean();
  assert.equal((await LegalDocument.findOne({ key: 'terms' }).lean()).content, last.content);
});

test('a customer: no new order before accepting, the running one goes on, and an older app is never stopped', async () => {
  const [customer, driver, shop] = [await harness.account('customer'), await harness.account('provider'), await harness.store()];
  const running = await harness.order(customer);
  await save('جديد');
  await ask(['customer'], 1).expect(409);
  await ask([]).expect(400);
  await ask(['customer']).expect(200);
  await ask(['customer']).expect(409);
  assert.deepEqual(await pending(customer), [['terms', 2]]);
  for (const send of [newOrder, (person) => fromStore(person, shop)]) {
    const refused = await fresh(send(customer)).expect(409);
    assert.deepEqual([refused.body.code, refused.body.error], ['LEGAL_CONSENT_NEEDED', refused.body.message]);
  }
  await newOrder(customer).expect(201);
  await harness.accept(running._id, customer, driver);
  // Drivers and stores were not asked.
  assert.deepEqual([await pending(driver), await pending(shop)], [[], []]);
  await fresh(customer.post('/api/legal/consent', { accepted: [{ key: 'terms', number: 99 }] })).expect(400);
  assert.deepEqual((await agree(customer, 1).expect(200)).body.pending.length, 1);
  assert.deepEqual((await agree(customer).expect(200)).body.pending, []);
  await agree(customer).expect(200);
  assert.equal(await LegalAcceptance.countDocuments({ userId: customer.id, number: 2 }), 1);
  await fresh(fromStore(customer, shop)).expect(201);
  // A newer text that nobody was asked for changes nothing.
  await save('أجدد');
  assert.deepEqual(await pending(customer), []);
});

test('a driver offers on nothing new, and does after the owner takes it back', async () => {
  const [customer, driver] = [await harness.account('customer'), await harness.account('provider')];
  const order = await harness.order(customer);
  await save('جديد');
  await ask(['provider']).expect(200);
  const offer = () => driver.post('/api/offers', { orderId: String(order._id), price: 20, estimatedTime: 15 });
  assert.equal((await fresh(offer()).expect(409)).body.code, 'LEGAL_CONSENT_NEEDED');
  await owner.post('/admin/legal-versions/terms/stop-asking', { role: 'provider' }).expect(200);
  await owner.post('/admin/legal-versions/terms/stop-asking', { role: 'provider' }).expect(409);
  await fresh(offer()).expect(201);
});

test('a store receives nothing new and looks closed, judged by the phone it used last', async () => {
  const [customer, shop, onOld] = [await harness.account('customer'), await harness.store(), await harness.store()];
  await PushToken.create({ userId: onOld.id, token: 'old-phone', platform: 'android', updatedAt: new Date(Date.now() - 60000) });
  await save('جديد');
  await ask(['store']).expect(200);
  // Neither opened the new app yet: both work.
  await fromStore(customer, shop).expect(201);
  await pending(shop);
  await pending(onOld);
  // Then the second one went back to its old phone.
  await PushToken.updateOne({ token: 'old-phone' }, { $set: { updatedAt: new Date(Date.now() + 1000) } });
  resetLegalConsent();
  assert.deepEqual([...await storesWaiting()], [String(shop.id)]);
  const other = await harness.account('customer');
  assert.equal((await fromStore(other, shop).expect(409)).body.code, 'STORE_CLOSED');
  await fromStore(other, onOld).expect(201);
  const page = async (id) => (await other.get(`/api/stores/${id}`).expect(200)).body.store;
  assert.deepEqual([(await page(shop.storeId)).open, (await page(shop.storeId)).nextOpening, (await page(onOld.storeId)).open], [false, null, true]);
  // It orders no driver itself from the new app either.
  assert.equal((await fresh(newOrder(shop)).expect(409)).body.code, 'LEGAL_CONSENT_NEEDED');
  await agree(shop).expect(200);
  assert.equal((await page(shop.storeId)).open, true);
  await fromStore(other, shop).expect(201);
});

test('one notice to each who did not accept, never twice, also after a stopped server', async () => {
  const people = [];
  for (let i = 0; i < 3; i += 1) people.push(await harness.account('customer'));
  const driver = await harness.account('provider');
  await save('جديد');
  await LegalAcceptance.create({ userId: people[0].id, key: 'terms', number: 2, at: new Date(), via: 'app' });
  await ask(['customer']).expect(200);
  // The route answers first and sends after; a second round meanwhile sends nothing.
  await sendLegalNotices(null);
  const done = async () => (await LegalVersion.findOne({ key: 'terms', number: 2 }).lean()).asks[0].noticeDoneAt;
  for (let i = 0; i < 50 && !await done(); i += 1) await harness.settle();
  const told = async () => (await Notification.find({ type: 'legal_update' }).lean()).map((note) => String(note.userId)).sort();
  assert.deepEqual(await told(), [people[1], people[2]].map((person) => String(person.id)).sort());
  assert.ok(!(await told()).includes(String(driver.id)));
  assert.ok(await done());
  // A server that stopped after the first: another goes on after the second.
  await LegalVersion.updateOne({ key: 'terms', number: 2 }, {
    $set: { 'asks.0.noticeDoneAt': null, 'asks.0.noticeClaimedAt': new Date(Date.now() - 600000), 'asks.0.noticeAfter': people[1].id },
  });
  await sendLegalNotices(null);
  assert.equal((await told()).length, 3);
  assert.ok(harness.world.emitted.some(({ room, event }) => room.includes?.('role:customer') && event === 'legal_changed'));
});

test('the owner\'s own words for that notice', async () => {
  const customer = await harness.account('customer');
  await owner.put('/admin/texts/notices/legal_changed', { title: 'نص جديد', body: 'اقرأ {النص} ووافق', version: 0 }).expect(200);
  await save('جديد');
  await ask(['customer']).expect(200);
  await sendLegalNotices(null);
  const told = () => Notification.findOne({ userId: customer.id, type: 'legal_update' }).lean();
  for (let i = 0; i < 50 && !await told(); i += 1) await harness.settle();
  const note = await told();
  assert.deepEqual([note.title, note.body], ['نص جديد', 'اقرأ شروط الاستخدام ووافق']);
});

test('a newer version is asked for before the notice of the older one went out: one notice, not two', async () => {
  const customer = await harness.account('customer');
  await save('جديد');
  await save('أجدد');
  const asked = (number) => LegalVersion.updateOne({ key: 'terms', number }, { $push: { asks: { role: 'customer', at: new Date() } } });
  await asked(2);
  await asked(3);
  await sendLegalNotices(null);
  assert.equal(await Notification.countDocuments({ type: 'legal_update', userId: customer.id }), 1);
  assert.equal(await LegalVersion.countDocuments({ asks: { $elemMatch: { noticeDoneAt: null } } }), 0);
});

test('who accepted and who did not, by state, with their file', async () => {
  const [yes, no, old] = [await harness.account('customer'), await harness.account('customer'), await harness.account('customer')];
  const kit = await DemoKit.collection.insertOne({ name: 'عرض' });
  const demo = await harness.account('customer', { demoKitId: kit.insertedId });
  await User.updateOne({ _id: (await harness.account('customer')).id }, { $set: { status: 'blocked' } });
  await save('جديد');
  await owner.get('/admin/legal-versions/terms/people?role=customer&state=waiting').expect(404);
  await ask(['customer']).expect(200);
  for (const person of [yes, no, demo]) await pending(person);
  assert.deepEqual(await pending(demo), []);
  await agree(yes).expect(200);
  const people = async (state) => (await owner.get(`/admin/legal-versions/terms/people?role=customer&state=${state}`).expect(200)).body;
  const names = async (state) => (await people(state)).rows.map((row) => row.fileId);
  assert.deepEqual((await people('waiting')).counts, { accepted: 1, waiting: 1, old: 1 });
  assert.deepEqual([await names('accepted'), await names('waiting'), await names('old')], [[String(yes.id)], [String(no.id)], [String(old.id)]]);
  const { legal } = (await owner.get(`/admin/users/${yes.id}/access`).expect(200)).body;
  assert.deepEqual([legal[0].accepted.number, legal[0].owes, legal[1].accepted], [2, null, null]);
  assert.equal((await owner.get(`/admin/users/${no.id}/access`).expect(200)).body.legal[0].owes, 2);
});

test('the account is made, only its acceptance could not be written: he is signed up, not refused', async (t) => {
  t.mock.method(LegalAcceptance, 'updateOne', async () => { throw new Error('down'); });
  const made = await request(harness.world.app).post('/api/auth/register').set('X-Forwarded-For', '203.0.113.41').send({
    fullName: 'سعاد علي', name: 'سعاد علي', email: 'no-record@gmail.com', phone: '0590000041', password: 'Cedar!River2026#Strong',
    role: 'customer', area: AREA, governorate: GOVERNORATE, privacyPolicy: true,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
});

test('a sign-up is an acceptance: a customer at once, a driver when approved; it goes with the account for good', async () => {
  await save('جديد');
  await ask(['customer', 'provider']).expect(200);
  const signUp = (role, email, phone, extra = {}) => request(harness.world.app).post('/api/auth/register')
    .set('X-Forwarded-For', `203.0.113.${phone.slice(-2)}`)
    .send({ fullName: 'سعاد علي', name: 'سعاد علي', email, phone, password: 'Cedar!River2026#Strong', role, area: AREA, governorate: GOVERNORATE, privacyPolicy: true, ...extra });
  const made = await signUp('customer', 'new-customer@gmail.com', '0590000031');
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const customer = await User.findOne({ email: 'new-customer@gmail.com' }).lean();
  const rows = (userId) => LegalAcceptance.find({ userId }).sort({ key: 1 }).lean();
  assert.deepEqual((await rows(customer._id)).map(({ key, number, via }) => [key, number, via]), [['privacy', 1, 'signup'], ['terms', 2, 'signup']]);
  const sent = await signUp('provider', 'new-driver@gmail.com', '0590000032');
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const request1 = await PendingProvider.findOne({ email: 'new-driver@gmail.com' }).lean();
  // A newer text between: he accepted the one he read.
  await save('أجدد');
  await owner.post(`/admin/drivers/pending/${request1._id}/approve`).expect(200);
  const driver = await User.findOne({ email: 'new-driver@gmail.com' }).lean();
  assert.deepEqual((await rows(driver._id)).map(({ key, number }) => [key, number]), [['privacy', 1], ['terms', 2]]);

  const { purgeDeletedAccount } = require('../src/services/deletedAccounts');
  const DeletedAccount = require('../src/models/DeletedAccount');
  const archive = await DeletedAccount.collection.insertOne({ userId: customer._id, role: 'customer', publicId: customer.publicId, deletedAt: new Date(0) });
  await purgeDeletedAccount(await DeletedAccount.findById(archive.insertedId));
  assert.deepEqual(await rows(customer._id), []);
  assert.equal(await LegalAppSeen.countDocuments({ userId: customer._id }), 0);
});

test('a sign-up that was refused and put back keeps what he accepted, a driver and a store', async () => {
  const PendingStore = require('../src/models/PendingStore');
  const RejectedSignup = require('../src/models/RejectedSignup');
  const StoreSection = require('../src/models/StoreSection');
  const { returnRefusedSignup } = require('../src/services/refusedSignups');
  const legalAccepted = { terms: 1, privacy: 1, at: new Date('2026-12-01T10:00:00Z') };
  const place = { area: AREA, governorate: GOVERNORATE };
  const driver = await PendingProvider.create({ fullName: 'سامي', email: 'back-driver@gmail.com', password: 'x', phone: '0590000041', emailVerified: true, legalAccepted, ...place });
  const section = await StoreSection.create({ name: 'مخابز للفحص', icon: 'store' });
  const store = await PendingStore.create({
    ownerName: 'ريم', email: 'back-store@gmail.com', password: 'x', storeName: 'مخبز ريم', sectionId: section._id, phone: '0590000042', location: harness.PLACE, emailVerified: true, legalAccepted, ...place,
  });
  for (const [role, address, id, email] of [
    ['provider', '/admin/drivers/pending', driver._id, driver.email], ['store', '/admin/stores/requests', store._id, store.email],
  ]) {
    await owner.del(`${address}/${id}/reject`).send({ reason: 'الصورة غير واضحة' }).expect(200);
    const { _id } = await RejectedSignup.findOne({ email }).lean();
    await returnRefusedSignup({ id: String(_id), role, admin: { fullName: 'المدير' } });
    await owner.post(`${address}/${id}/approve`).expect(200);
    const { _id: userId } = await User.findOne({ email }).lean();
    const kept = await LegalAcceptance.find({ userId }).sort({ key: 1 }).lean();
    assert.deepEqual(kept.map(({ key, number, at }) => [key, number, at.toISOString()]), [['privacy', 1, legalAccepted.at.toISOString()], ['terms', 1, legalAccepted.at.toISOString()]], role);
  }
});
