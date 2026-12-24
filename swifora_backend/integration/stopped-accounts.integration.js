// «المجمّدين والمحظورين»: everybody stopped from something, in one list, and
// only what each staff member may see. And what a payment's notice says when
// something else still stops the one who paid. Real sign-ins and routes,
// in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const h = require('./orderWindowHarness');
const AccountBan = require('../src/models/AccountBan');
const CommissionSetting = require('../src/models/CommissionSetting');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const User = require('../src/models/User');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { dayStart } = require('../src/services/displayTime');
const { stoppedAccountsPage } = require('../src/services/stoppedAccounts');

const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * DAY);
const PAGE = '/admin/stopped-accounts';

before(async () => {
  await h.start('swifora_stopped_accounts');
  await AccountBan.createIndexes();
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  h.world.app.use(PAGE, ...gate, require('../src/routes/adminStoppedAccounts'));
  h.world.app.use('/admin/commissions', ...gate, require('../src/routes/adminCommissions'));
});
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const set = (person, fields) => User.updateOne({ _id: person.id }, { $set: fields });
const list = async (admin, query = '') => (await admin.get(`${PAGE}?${query}`).expect(200)).body;
const kinds = (body) => body.rows.map((row) => row.kind);
const newAccount = (extra) => User.create({
  fullName: 'x', email: `${new mongoose.Types.ObjectId()}@example.test`, password: 'x', role: 'customer', status: 'active', publicId: String(new mongoose.Types.ObjectId()), ...extra,
});

/** One of each kind of stop, the newest first: licence, partial, dues, store dues, timed, open. */
async function everyKind(admin) {
  const people = {
    open: await h.account('customer'), timed: await h.account('provider'), dues: await h.account('provider'),
    partial: await h.account('customer'), licence: await h.account('provider'), shop: await h.store(), free: await h.account('customer'),
  };
  await admin.put(`/admin/users/${people.open.id}/status`, { status: 'blocked', reason: 'كثرة البلاغات', blockPhone: true }).expect(200);
  await admin.put(`/admin/drivers/${people.timed.id}/status`, { status: 'blocked', reason: 'نشاط مشبوه', days: 5 }).expect(200);
  await admin.put(`/admin/users/${people.partial.id}/stops/chat`, { stopped: true, reason: 'كلام غير لائق', days: 7, seen: '' }).expect(200);
  await set(people.dues, { 'commissionBilling.frozenAt': ago(3) });
  await Store.updateOne({ _id: people.shop.storeId }, { $set: { 'billing.frozenAt': ago(4) } });
  await set(people.licence, { licenseExpiresOn: '2020-01-01' });
  return people;
}

test('each kind once, with why, by whom, since and until when; the newest first; a free account never', async () => {
  const admin = await h.dashboard();
  assert.deepEqual((await list(admin)).rows, []);
  const people = await everyKind(admin);
  const body = await list(admin);
  assert.deepEqual(body.roles.sort(), ['customer', 'provider', 'store']);
  assert.deepEqual(kinds(body).slice().sort(), ['blocked', 'dues', 'dues', 'licence', 'open', 'partial', 'timed']);
  assert.deepEqual(kinds(body).slice(-3), ['dues', 'dues', 'licence']);
  assert.deepEqual(body.counts, { all: 7, open: 1, timed: 1, dues: 2, partial: 1, licence: 1, blocked: 1 });
  const of = (kind, person) => body.rows.find((row) => row.kind === kind && row.fileId === String(person.storeId || person.id));
  const open = of('open', people.open);
  assert.deepEqual([open.role, open.why, open.by, open.name, open.publicId], ['customer', 'كثرة البلاغات', 'صاحب المنصة', people.open.name, people.open.publicId]);
  assert.equal(open.since, (await User.findById(people.open.id).lean()).frozenByStaffAt.toISOString());
  assert.ok(of('timed', people.timed).until);
  assert.deepEqual([of('partial', people.partial).what, of('partial', people.partial).by], ['المحادثة', 'صاحب المنصة']);
  assert.equal(of('dues', people.shop).name, people.shop.storeName);
  assert.equal(of('licence', people.licence).since, dayStart('2020-01-02').toISOString());
  assert.deepEqual(of('blocked', people.open).blocks.map((block) => block.kind), ['phone']);
  assert.ok(!body.rows.some((row) => row.fileId === String(people.free.id)));

  assert.deepEqual(kinds(await list(admin, 'kind=partial')), ['partial']);
  const stores = await list(admin, 'role=store');
  assert.deepEqual([kinds(stores), stores.counts.all], [['dues'], 1]);
  const both = await list(admin, 'role=provider&kind=open');
  assert.deepEqual([both.rows, both.total, both.counts.all], [[], 0, 3], 'the numbers on the chips are the role\'s');
  for (const bad of ['kind=nothing', 'kind=held']) assert.equal((await admin.get(`${PAGE}?${bad}`)).status, 400);
  assert.equal((await admin.get(`${PAGE}?role=admin`)).status, 403);
});

test('over, given back, activated, deleted and demo accounts are not there; a deleted one\'s block is', async () => {
  const admin = await h.dashboard();
  const people = await everyKind(admin);
  await set(people.timed, { frozenUntil: ago(1) });
  await set(people.partial, { 'partialStops.chat.until': ago(1) });
  await set(people.dues, { demoKitId: new mongoose.Types.ObjectId() });
  await set(people.licence, { licenseExpiresOn: '2099-01-01' });
  await User.updateOne({ _id: people.shop.id }, { $set: { deleted: true } });
  await User.deleteOne({ _id: people.open.id });
  const body = await list(admin);
  assert.deepEqual(kinds(body), ['blocked']);
  assert.deepEqual([body.rows[0].name, body.rows[0].fileId, body.rows[0].role], ['', '', 'customer']);
  assert.equal(body.rows[0].blocks.length, 1);
  assert.doesNotMatch(JSON.stringify(body), new RegExp(people.open.name));
});

test('frozen by the platform itself, or before names were kept: the statement says when and who', async () => {
  const [admin, one, old] = [await h.dashboard(), await h.account('customer'), await h.account('provider')];
  const AccountActivity = require('../src/models/AccountActivity');
  await set(one, { status: 'blocked', freezeReason: 'رفض طلبيات' });
  await set(old, { status: 'blocked' });
  await AccountActivity.create([
    { type: 'account_status_changed', customerId: one.id, by: 'system', at: ago(6) },
    { type: 'account_status_changed', customerId: one.id, by: 'system', at: ago(2) },
  ]);
  const { rows } = await list(admin);
  const [auto, bare] = [one, old].map((person) => rows.find((row) => row.fileId === String(person.id)));
  assert.equal(auto.by, 'تلقائي');
  assert.ok(Math.abs(new Date(auto.since) - ago(2)) < 60000);
  assert.deepEqual([bare.since, bare.by, rows.at(-1).fileId], [null, '', String(old.id)], 'not known: said so, and last');
});

test('only the accounts a staff member may see; money in other words without its permission', async () => {
  const admin = await h.dashboard();
  const people = await everyKind(admin);
  const drivers = await h.dashboard(['drivers.view']);
  const body = await list(drivers);
  assert.deepEqual(body.roles, ['provider']);
  assert.ok(body.rows.every((row) => row.role === 'provider'));
  assert.deepEqual(kinds(body).sort(), ['held', 'licence', 'timed']);
  const text = JSON.stringify(body);
  assert.doesNotMatch(text, /مستحق|دفع|dues/);
  assert.doesNotMatch(text, new RegExp(people.open.name));
  assert.equal((await drivers.get(`${PAGE}?role=customer`)).status, 403);
  assert.equal((await drivers.get(`${PAGE}?kind=dues`)).status, 400);
  const accountant = await h.dashboard(['drivers.view', 'dashboard.money']);
  assert.ok(kinds(await list(accountant)).includes('dues'));
  // The team's own reason may be about money (one of the freeze window's is).
  await set(people.timed, { freezeReason: 'عدم دفع عمولة المنصة' });
  const why = async (admin2) => (await list(admin2, 'kind=timed')).rows[0].why;
  assert.equal(await why(drivers), 'السبب مالي: اسأل المدير');
  assert.equal(await why(accountant), 'عدم دفع عمولة المنصة');
  const none = await (await h.dashboard(['orders.view'])).get(PAGE);
  assert.equal(none.status, 403);
});

test('search and pages: by name, ID, store name and blocked number, counted right', async () => {
  const admin = await h.dashboard();
  const people = await everyKind(admin);
  const names = async (search, more = '') => (await list(admin, `search=${encodeURIComponent(search)}${more}`)).rows.map((row) => row.kind).sort();
  assert.deepEqual(await names(people.timed.publicId), ['timed']);
  assert.deepEqual(await names(people.shop.storeName), ['dues']);
  const [ban] = await AccountBan.find({ active: true }).lean();
  assert.deepEqual(await names(ban.key), ['blocked', 'open']);
  assert.deepEqual(await names('ما في حدا هيك'), []);
  const arabic = ban.key.replace(/\d/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[digit]);
  assert.deepEqual(await names(arabic), ['blocked', 'open'], 'a number typed with Arabic digits');
  // An ID is that account alone, not a blocked number with the same digits in it.
  await set(people.timed, { publicId: ban.key.slice(-5) });
  assert.deepEqual(await names(ban.key.slice(-5)), ['timed']);
  await User.deleteOne({ _id: people.open.id });
  assert.deepEqual(await names(ban.key), ['blocked'], 'the number of an account that is gone');

  await Promise.all(Array.from({ length: 45 }, (_, i) => newAccount({ fullName: `كثير ${i}`, status: 'blocked', frozenByStaffAt: ago(i + 10), frozenByName: 'سعاد' })));
  const seen = new Set();
  const first = await list(admin, 'kind=open&pageSize=20');
  for (let page = 1; page <= first.pages; page += 1) (await list(admin, `kind=open&pageSize=20&page=${page}`)).rows.forEach((row) => seen.add(row.fileId));
  assert.deepEqual([first.total, seen.size, first.counts.open], [45, 45, 45]);
  assert.ok(first.pages > 1);
});

test('its queries read what is stopped only, through indexes, among many accounts', async () => {
  const many = 4000;
  await User.collection.insertMany(Array.from({ length: many }, (_, i) => ({
    fullName: `زبون ${i}`, email: `many${i}@example.test`, password: 'x', role: ['customer', 'provider', 'store'][i % 3], status: 'active', publicId: `9${i}`,
    demoKitId: null, licenseExpiresOn: '', commissionBilling: { frozenAt: null },
  })));
  const admin = await h.dashboard();
  await everyKind(admin);
  const asked = [];
  mongoose.set('debug', (collection, method, filter) => { if (method === 'find') asked.push([collection, filter]); });
  try {
    await stoppedAccountsPage({ roles: ['provider', 'customer', 'store'], seesMoney: true, paging: { page: 1, pageSize: 20, skip: 0 } });
  } finally {
    mongoose.set('debug', false);
  }
  assert.ok(asked.filter(([collection]) => collection === 'users').length >= 6);
  for (const [collection, filter] of asked) {
    const { executionStats, queryPlanner } = await mongoose.connection.db.collection(collection).find(filter).explain('executionStats');
    const what = `${collection} ${JSON.stringify(filter)}`;
    assert.doesNotMatch(JSON.stringify(queryPlanner.winningPlan), /COLLSCAN/, what);
    assert.ok(executionStats.totalDocsExamined <= 20, `${what} read ${executionStats.totalDocsExamined}`);
  }
});

// ------------------------------------------------------------------
// The notice after a payment
// ------------------------------------------------------------------
const billing = (extra = {}) => ({ enabled: true, cycleDays: 30, cycleStartedAt: ago(40), cycleEndsAt: ago(10), frozenAt: ago(1), ...extra });

test('a driver who paid, whole or a part: «إعادة تفعيل حسابك» only when nothing else stops him', async () => {
  const payments = require('../src/services/commissionBilling');
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 0, subscriptionAmount: 310 });
  const admin = await h.dashboard();
  const paid = async (fields, amount) => {
    const driver = await h.account('provider');
    await set(driver, { commissionBilling: billing(), ...fields });
    await Order.create({
      customerId: new mongoose.Types.ObjectId(), providerId: driver.id, type: 'product', description: 'خبز', phone: '0590000001', location: 'الشارع',
      status: 'completed', price: 50, platformCommission: 10, acceptedAt: ago(12), commissionBookedAt: ago(12), completedAt: ago(12), createdAt: ago(12),
    });
    if (amount < 10) {
      const res = await admin.put(`/admin/commissions/pay/${driver.id}`, { kind: 'partial', amount, due: 10, graceDays: 5 });
      assert.equal(res.status, 200, res.text);
    } else {
      const { code } = await payments.generatePaymentCode(driver.id, { amount });
      const done = await payments.confirmPaymentCode({ driverId: String(driver.id), code });
      assert.deepEqual([done.ok, done.unfrozen], [true, Object.keys(fields).length === 0]);
    }
    assert.equal((await User.findById(driver.id).lean()).commissionBilling.frozenAt, null);
    const notes = (await h.notesTo(driver)).filter((note) => note.type === 'commission_confirmed');
    assert.equal(notes.length, 1);
    return notes[0].body;
  };
  for (const amount of [10, 6]) {
    assert.match(await paid({}, amount), /وإعادة تفعيل حسابك/);
    const licence = await paid({ licenseExpiresOn: '2020-01-01' }, amount);
    assert.doesNotMatch(licence, /إعادة تفعيل/);
    assert.match(licence, /رخصتك خلصت/);
    const frozen = await paid({ status: 'blocked' }, amount);
    assert.doesNotMatch(frozen, /إعادة تفعيل/);
    assert.match(frozen, /حسابك لسا مجمّد/);
  }
});

test('a store that paid while the team froze it: the notice says so', async () => {
  const stores = require('../src/services/storeBilling');
  const paid = async (status) => {
    const shop = await h.store();
    await Store.updateOne({ _id: shop.storeId }, { $set: { billing: { plan: 'commission', commissionType: 'fixed', commissionValue: 1, ...billing() } } });
    await StoreBillingEntry.create({ storeId: shop.storeId, kind: 'adjustment', amount: 10, at: ago(12), note: 'اختبار' });
    await User.updateOne({ _id: shop.id }, { $set: { status } });
    const result = await stores.recordStorePayment({ storeId: shop.storeId, amount: 10 });
    const note = (await h.notesTo(shop)).find((item) => item.type === 'store_billing_confirmed');
    return [result.unfrozen, note.body];
  };
  const [free, freeText] = await paid('active');
  assert.equal(free, true);
  assert.match(freeText, /شكراً لك\.$/);
  const [held, heldText] = await paid('blocked');
  assert.equal(held, false);
  assert.match(heldText, /شكراً لك\. .+/);
});
