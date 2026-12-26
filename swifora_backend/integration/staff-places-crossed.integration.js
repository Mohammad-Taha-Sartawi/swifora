// A staff member of some governorates, on records that touch two of them
// (placesWorld.js cross): what is his is whole, what is not is not named,
// and somebody of all the governorates reads everything as before.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.UPLOAD_ROOT ||= fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-places-'));

const h = require('./staffHarness');
const { FAR, ago, cross, populate, put } = require('./placesWorld');
const AccountBan = require('../src/models/AccountBan');
const CustomerRefund = require('../src/models/CustomerRefund');
const DeletedAccount = require('../src/models/DeletedAccount');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const Order = require('../src/models/Order');
const PendingProvider = require('../src/models/PendingProvider');
const Report = require('../src/models/Report');
const StaffRequest = require('../src/models/StaffRequest');
const Store = require('../src/models/Store');
const User = require('../src/models/User');
const { ALL_PERMISSIONS } = require('../src/services/adminPermissions');
const { isoDay } = require('../src/services/displayTime');
const { PERMISSIONS_VERSION } = require('../src/services/permissionVersions');

before(() => h.start('swifora_staff_places_crossed'));
after(h.stop);
beforeEach(h.clean);

const NABLUS = { mark: 'نابلسيمميز', digit: '71', governorate: 'نابلس', area: 'Nablus' };
const HEBRON = { mark: 'خليليمميز', digit: '92', governorate: 'الخليل', area: 'Hebron' };
const every = [...ALL_PERMISSIONS];
const without = (...names) => every.filter((name) => !names.includes(name));

/** { here, there, x, boss, his, all }: the two governorates tied, the owner, a member of Nablus only, and one of all. */
async function crossed() {
  const boss = await h.owner();
  const section = await put('StoreSection', { name: 'قسم مشترك' });
  const here = await populate({ ...NABLUS, sectionId: section._id });
  const there = await populate({ ...HEBRON, sectionId: section._id });
  const x = await cross(here, there);
  return {
    here, there, x, boss, his: await h.browserOf(await h.staffAccount(every, { governorates: ['نابلس'] })), all: await h.browserOf(await h.staffAccount(every)),
  };
}
const numberOf = (id) => id.slice(-8);
/** [res] says nothing of an order of Hebron, nor of anybody there. */
function quiet(res, there, but = []) {
  for (const sign of [FAR, ...there.signs].filter((one) => !but.includes(one))) assert.ok(!res.text.includes(sign), `says ${sign}`);
}

test('a block made for an account of another governorate is seen without its reason, and he does not lift it', async () => {
  const { here, there, x, his, all } = await crossed();
  const devices = async (page) => (await page.get(`/admin/drivers/${here.ids.driver}/devices`).expect(200));
  const mine = await devices(his);
  quiet(mine, there);
  const shared = mine.body.blocks.find((block) => block.id === x.ban);
  assert.equal(shared.source.name, 'حساب من محافظة ثانية');
  assert.deepEqual([shared.source.status, shared.reason, shared.locked], ['', '', true]);
  assert.equal(mine.body.devices.some((device) => JSON.stringify(device).includes('محذوف')), false, 'nobody is said to be deleted');
  // Of all the governorates: with the name and the reason, and nothing says it is not theirs.
  const whole = (await devices(all)).body.blocks.find((block) => block.id === x.ban);
  assert.ok(whole.source.name.includes(HEBRON.mark) && whole.reason.includes(FAR) && !('locked' in whole));

  await his.del(`/admin/drivers/${here.ids.driver}/blocks/${x.ban}`).expect(404);
  assert.equal((await AccountBan.findById(x.ban).lean()).active, true);
  await all.del(`/admin/drivers/${here.ids.driver}/blocks/${x.ban}`).expect(200);
  assert.equal((await AccountBan.findById(x.ban).lean()).active, false);
});

test('a sign-up held for a blocked account of another governorate does not say which', async () => {
  const { there, his, all } = await crossed();
  for (const address of ['/admin/drivers/pending', '/admin/stores/requests']) {
    // eslint-disable-next-line no-await-in-loop
    const [mine, whole] = [await his.get(address).expect(200), await all.get(address).expect(200)];
    assert.ok(mine.text.includes('"device":true') && !mine.text.includes(there.ids.blocked), address);
    assert.ok(whole.text.includes(there.ids.blocked), address);
  }
});

test('a report about his driver: who complained by name only, and their order without its words', async () => {
  const { there, x, his, all } = await crossed();
  const [mine, whole] = [await his.get('/admin/reports/detail/RPT-X1').expect(200), await all.get('/admin/reports/detail/RPT-X1').expect(200)];
  quiet(mine, there, [there.signs[0], there.publicId.user]);
  assert.ok(!mine.text.includes('0597920999'), 'nor the phone of the order');
  const person = (res, publicId) => res.body.people.find((one) => one.publicId === publicId);
  const [far, near] = [person(mine, there.publicId.user), mine.body.people.find((one) => one.publicId !== there.publicId.user)];
  assert.ok(far.name.includes(HEBRON.mark));
  assert.deepEqual([far.phones, far.email, far.elsewhere], [[], '', true]);
  assert.ok(near.phones.length > 0 && !near.elsewhere, 'his driver whole');
  assert.deepEqual([mine.body.order._id, mine.body.order.elsewhere, mine.body.order.price], ['', true, 0]);
  assert.equal(mine.body.order.number, numberOf(x.byHisDriver).toUpperCase());
  // The other complaint about the same order is of Hebron.
  assert.ok(!mine.text.includes('الابلاغ عن زبون'));

  const told = person(whole, there.publicId.user);
  assert.ok(told.phones.length > 0 && told.email && !('elsewhere' in told));
  assert.equal(whole.body.order._id, x.byHisDriver);
  assert.ok(whole.body.order.description.includes(FAR));
  assert.ok(whole.text.includes('الابلاغ عن زبون'));
});

test('statements and invoices add up, without the people and the words of another governorate', async () => {
  const { here, there, x, his, all } = await crossed();
  const page = async (who, address) => (await who.get(address).expect(200));
  for (const [kind, id, order] of [['driver', here.ids.driver, x.byHisDriver], ['user', here.ids.user, x.ofHisCustomer]]) {
    for (const file of ['', '/export.csv']) {
      const address = `/admin/account-reports/${kind}/${id}${file}`;
      // eslint-disable-next-line no-await-in-loop
      const [mine, whole] = [await page(his, address), await page(all, address)];
      quiet(mine, there);
      assert.ok(mine.text.includes('طلب مش من محافظاتك') && mine.text.includes(numberOf(order)), address);
      assert.deepEqual([whole.text.includes(HEBRON.mark), whole.text.includes(FAR)], [true, true], address);
      // The same lines with the same money.
      const amounts = (res) => res.text.match(/\d+\.\d\d/g);
      assert.deepEqual(amounts(mine), amounts(whole), address);
      if (file) assert.equal(mine.text.split('\n').filter((line) => line.includes(numberOf(order))).length, whole.text.split('\n').filter((line) => line.includes(numberOf(order))).length);
    }
  }
  const invoice = `/admin/account-reports/invoices/${x.invoice}`;
  const [mine, whole] = [await page(his, invoice), await page(all, invoice)];
  quiet(mine, there);
  assert.ok(mine.text.includes(numberOf(x.byHisDriver)) && mine.text.includes('31.00'));
  assert.ok(whole.text.includes(HEBRON.mark));
});

test('an account that left his rep for another governorate: its money, not whose it is nor where it went', async () => {
  const { here, there, x, his, all } = await crossed();
  const rep = `/admin/reps/${here.ids.rep}`;
  for (const address of [rep, `${rep}/statement`, `${rep}/statement/print`, `${rep}/invoices/${x.repInvoice}`, `${rep}/invoices/${x.repInvoice}/print`]) {
    // eslint-disable-next-line no-await-in-loop
    const [mine, whole] = [await his.get(address).expect(200), await all.get(address).expect(200)];
    quiet(mine, there);
    for (const sign of [there.governorate, there.ids.driver, there.ids.store]) assert.ok(!mine.text.includes(sign), `${address} says ${sign}`);
    assert.ok(mine.text.includes('حساب من محافظة ثانية'), address);
    assert.ok(whole.text.includes(HEBRON.mark) && !whole.text.includes('حساب من محافظة ثانية'), address);
    // The same lines with the same money.
    const amounts = (res) => res.text.match(/\d+\.\d\d/g);
    assert.deepEqual(amounts(mine), amounts(whole), address);
  }
});

test('a phone or an email that is taken in another governorate: taken, not by whom', async () => {
  const { here, there, his, all } = await crossed();
  const customer = await User.findById(here.ids.user).lean();
  const [theirs, waiting] = [await User.findById(there.ids.driver).lean(), await PendingProvider.findById(there.ids.pendingProvider).lean()];
  const add = (who, fields) => who.post('/admin/users', { fullName: 'زبون جديد', governorate: 'نابلس', area: 'Nablus', phone: '0599123456', password: 'Olive!Hill2026#x', passwordConfirm: 'Olive!Hill2026#x', ...fields });
  const total = await User.countDocuments();
  for (const fields of [{ phone: there.phone.driver }, { phone: waiting.phone }]) {
    // eslint-disable-next-line no-await-in-loop
    const res = await add(his, fields);
    assert.equal(res.status, 409, res.text);
    assert.match(res.body.message, /مستخدم في حساب ثاني/);
    quiet(res, there, there.signs.slice(2, 3));
    assert.equal('existing' in res.body, false);
    // eslint-disable-next-line no-await-in-loop
    const told = await add(all, fields);
    assert.equal(told.status, 409);
    assert.match(told.body.message, /سائق/);
    assert.ok(told.body.existing);
  }
  // Of his own governorate he is told.
  const near = await add(his, { phone: here.phone.driver });
  assert.ok(near.body.message.includes(here.publicId.driver) && near.body.existing);
  // The same in a change of a file.
  const edit = (fields) => his.put(`/admin/users/${here.ids.user}/profile`, { fullName: customer.fullName, email: customer.email, phone: here.phone.user, governorate: 'نابلس', area: 'Nablus', ...fields });
  for (const fields of [{ phone: there.phone.driver }, { email: theirs.email }]) {
    // eslint-disable-next-line no-await-in-loop
    const res = await edit(fields);
    assert.equal(res.body.success, false, res.text);
    assert.match(res.body.message, /حساب ثاني/);
    assert.doesNotMatch(res.body.message, new RegExp(`سائق|${there.publicId.driver}`));
  }
  assert.equal(await User.countDocuments(), total);
});

test('the ratings of his driver: all of them, without who and which order elsewhere', async () => {
  const { here, there, x, his, all } = await crossed();
  const read = async (who) => (await who.get(`/admin/drivers/${here.ids.driver}/ratings`).expect(200));
  const [mine, whole] = [await read(his), await read(all)];
  quiet(mine, there);
  assert.ok(!mine.text.includes(x.byHisDriver));
  assert.deepEqual([mine.body.count, mine.body.average], [whole.body.count, whole.body.average]);
  const far = mine.body.ratings.find((row) => !row.orderNumber);
  assert.deepEqual([far.customer.name, far.comment], ['حساب من محافظة ثانية', 'تقييم متقاطع']);
  assert.ok(mine.body.ratings.some((row) => row.orderId === here.ids.order && row.customer.name.includes(NABLUS.mark)));
  assert.ok(whole.text.includes(HEBRON.mark) && whole.text.includes(x.byHisDriver));
});

test('the wallet of his customer: the whole balance, the cases of his orders only', async () => {
  const { here, there, x, his, all } = await crossed();
  const read = async (who) => (await who.get(`/admin/insurance/accounts/${here.ids.user}`).expect(200));
  const [mine, whole] = [await read(his), await read(all)];
  quiet(mine, there);
  assert.ok(!mine.text.includes(x.ofHisCustomer));
  assert.deepEqual(mine.body.cases.map((one) => one.orderId), [here.ids.underway]);
  assert.equal(whole.body.cases.length, 2);
  assert.deepEqual(mine.body.summary, whole.body.summary);
  assert.deepEqual(mine.body.entries.map((entry) => entry.amount), whole.body.entries.map((entry) => entry.amount));
  assert.ok(whole.text.includes(FAR));

  // Nor may he write one on an order, a driver or a store of another governorate.
  const entries = await InsuranceEntry.countDocuments();
  const body = { amount: 1, reason: 'سبب واضح كفاية', payVia: 'cash' };
  const credit = (fields) => his.post(`/admin/insurance/customers/${here.ids.user}/credit`, { ...body, ...fields });
  await credit({ fromAccountId: here.ids.driver, orderId: x.byHisDriver }).expect(404);
  await credit({ fromAccountId: there.ids.driver }).expect(400);
  await credit({ fromPublicId: there.publicId.driver }).expect(400);
  await his.post(`/admin/insurance/accounts/${here.ids.driver}/compensate`, { ...body, orderId: x.byHisDriver }).expect(404);
  assert.equal(await InsuranceEntry.countDocuments(), entries);
  const done = await credit({ fromAccountId: here.ids.driver, orderId: here.ids.order }).expect(200);
  quiet(done, there);
});

test('goods refused and money given back on an order elsewhere are counted, not told', async () => {
  const { here, there, x, his, all } = await crossed();
  const refusals = async (who) => (await who.get(`/admin/users/${here.ids.user}/store-refusals`).expect(200));
  const [mine, whole] = [await refusals(his), await refusals(all)];
  quiet(mine, there);
  assert.ok(!mine.text.includes(x.ofHisCustomer));
  assert.equal(mine.body.count, 1);
  assert.equal(whole.body.count, 1);
  assert.ok(whole.text.includes(HEBRON.mark) && whole.text.includes(x.ofHisCustomer));

  const refunds = async (who) => (await who.get(`/admin/customer-refunds/${here.ids.user}`).expect(200));
  const [some, every_] = [await refunds(his), await refunds(all)];
  quiet(some, there);
  assert.deepEqual([some.body.refunds.length, some.body.total], [every_.body.refunds.length, every_.body.total]);
  assert.deepEqual(some.body.refunds.map((row) => row.orderNumber).filter(Boolean), [numberOf(here.ids.order).toUpperCase()]);
  assert.ok(every_.text.includes(FAR));
  const count = await CustomerRefund.countDocuments();
  const wrong = await his.post(`/admin/customer-refunds/${here.ids.user}`, { orderId: x.ofHisCustomer, orderKind: 'order', orderNumber: numberOf(x.ofHisCustomer), amount: 3, reason: 'سبب واضح', payVia: 'cash' });
  assert.ok(wrong.status >= 400 && wrong.status < 500, wrong.text);
  assert.equal(await CustomerRefund.countDocuments(), count);
});

test('the numbers of the whole platform beside an ad and an update notice are not his', async () => {
  const { his, all } = await crossed();
  await put('AppUpdateNotice', { platform: 'android', versionCode: 3300, title: 'تحديث', body: 'نص', recipientCount: 4321, sentAt: ago(1) });
  const ad = await put('Ad', { title: 'إعلان', body: 'نص', isActive: true, governorates: ['نابلس'], startsAt: ago(3) });
  await put('AdStat', { adId: ad._id, day: isoDay(new Date()), hour: 1, impressions: 987, taps: 654, views: 987 });
  const [notices, ads] = [await his.get('/admin/app-update').expect(200), await his.get('/admin/ads').expect(200)];
  assert.ok(notices.text.includes('تحديث') && !notices.text.includes('4321'));
  assert.ok(ads.text.includes('إعلان') && ads.text.includes('"stats":null'));
  assert.ok((await all.get('/admin/app-update')).text.includes('4321'));
  assert.ok(!(await all.get('/admin/ads')).text.includes('"stats":null'));
});

test('a deleted account of his: its orders of his governorates, in its file as in its list', async () => {
  const { here, there, his, all } = await crossed();
  const archive = await DeletedAccount.findById(here.ids.deletedAccount).lean();
  const mine = await put('Order', { customerId: archive.userId, type: 'product', description: 'طلب هون', phone: '0597710000', governorate: 'نابلس', area: 'Nablus', status: 'completed', price: 20, createdAt: ago(5) });
  const far = await put('Order', { customerId: archive.userId, type: 'product', description: `طلب ${FAR}`, phone: '0597920999', governorate: 'الخليل', area: 'Hebron', status: 'completed', price: 31, createdAt: ago(5) });
  for (const part of ['', '/orders']) {
    const address = `/admin/deleted-accounts/${here.ids.deletedAccount}${part}`;
    // eslint-disable-next-line no-await-in-loop
    const [some, whole] = [await his.get(address).expect(200), await all.get(address).expect(200)];
    quiet(some, there);
    assert.ok(some.text.includes(String(mine._id)) && !some.text.includes(String(far._id)), address);
    assert.ok(whole.text.includes(String(far._id)), address);
  }
});

test('a deletion request of his says what stops it, wherever the orders are', async () => {
  const { here, there, his, all } = await crossed();
  await put('AccountDeletionRequest', { userId: here.ids.driver, role: 'provider', fullName: 'سائق', email: 'd@example.test', publicId: here.publicId.driver, reason: 'other', status: 'pending' });
  // Only the one of Hebron is with him, and only its commission is owed.
  await Order.deleteMany({ providerId: here.ids.driver, governorate: 'نابلس' });
  const read = async (who) => (await who.get('/admin/deletion-requests?status=pending').expect(200));
  const [mine, whole] = [await read(his), await read(all)];
  quiet(mine, there);
  const row = (res) => res.body.requests.find((one) => one.publicId === here.publicId.driver);
  assert.deepEqual([row(mine).inProgressOrders, row(mine).hasUnpaidCommission], [1, true]);
  assert.deepEqual(row(mine), row(whole));
});

test('he is told what became of his request, after the record it was about is gone', async () => {
  const { here, boss } = await crossed();
  const account = await h.staffAccount(every.filter((name) => !/^(registrations\.approve|reports\.delete|broadcast\.)/.test(name)), { governorates: ['نابلس'] });
  const his = await h.browserOf(account);
  const reason = h.askOwner('لازم');
  const asked = {
    signup: await his.post(`/admin/drivers/pending/${here.ids.pendingProvider}/approve`, {}, reason),
    report: await his.del(`/admin/reports/${here.ids.report}`, reason),
    message: await his.post('/admin/broadcast/drivers', { title: 'تنبيه لنابلس', body: 'نص الرسالة هون.', governorate: 'نابلس' }, reason),
  };
  const ids = Object.fromEntries(Object.entries(asked).map(([name, res]) => {
    assert.equal(res.status, 202, `${name}: ${res.text}`);
    return [name, res.body.request.id];
  }));
  h.world.emitted.length = 0;
  for (const [name, id] of Object.entries(ids)) {
    // eslint-disable-next-line no-await-in-loop
    const done = await boss.post(`/admin/staff-requests/${id}/approve`).expect(200);
    assert.equal(done.body.request.status, 'used', `${name}: ${done.text}`);
  }
  assert.equal(await PendingProvider.exists({ _id: here.ids.pendingProvider }), null);
  assert.equal(await Report.exists({ reportId: here.ids.report }), null);
  const listed = async () => (await his.get('/admin/staff-requests/mine').expect(200)).text;
  const told = JSON.stringify(h.world.emitted.filter(([room]) => room === `admin:${account.id}`));
  const list = await listed();
  for (const [name, id] of Object.entries(ids)) assert.ok(list.includes(id) && told.includes(id), name);

  // Moved to Hebron: none of them is his work any more, nor is their name.
  await boss.put(`/admin/staff/${account.id}`, { governorates: ['الخليل'] }).expect(200);
  const after_ = await listed();
  for (const [name, id] of Object.entries(ids)) assert.ok(!after_.includes(id), name);
  assert.ok(!after_.includes(NABLUS.mark));
});

test('a request he withdraws after he was limited does not name whom it was about', async () => {
  const { there, boss } = await crossed();
  const account = await h.staffAccount(without('commissions.reset'));
  const his = await h.browserOf(account);
  const { id } = (await his.post('/admin/staff-requests', { kind: 'commissionReset', targetId: there.ids.driver, reason: 'لازم نصفّر حسابه' }).expect(200)).body.request;
  await boss.put(`/admin/staff/${account.id}`, { governorates: ['نابلس'] }).expect(200);
  const res = await his.post(`/admin/staff-requests/${id}/cancel`).expect(200);
  quiet(res, there);
  assert.equal((await StaffRequest.findById(id).lean()).status, 'cancelled');
});

test('the insurance case of an order the store delivered itself is of its store’s place, and reading it changes nothing', async () => {
  const { here, there, his, all } = await crossed();
  /** «الزبون ما استلم» on an own delivery of [at]'s store, for the customer of Nablus. */
  const missed = async (at, words) => {
    const shop = await Store.findById(at.ids.store).lean();
    const order = await put('StoreOrder', {
      storeId: shop._id, storeUserId: shop.userId, customerId: here.ids.user, description: words, phone: '0597000999', location: 'عنوان',
      status: 'cancelled', cancelledBy: 'store', fulfillment: 'store', storeDeliveryFee: 10, goodsPrice: 40, insuranceFee: 1,
      agreedAt: ago(0.02), readyAt: ago(0.02), noShowAt: ago(0.01), createdAt: ago(0.03),
    });
    const fee = await put('InsuranceEntry', {
      accountId: here.ids.user, role: 'customer', kind: 'fee', source: 'store', amount: 1, state: 'pending', storeOrderId: order._id, acceptedAt: ago(0.02), at: ago(0.02),
    });
    const row = await put('InsuranceCase', {
      customerId: here.ids.user, orderId: order._id, storeOrderId: order._id, storeId: shop._id, storeUserId: shop.userId, reason: 'customer_refused',
      status: 'open', reportedAt: ago(0.01), order: { description: words },
    });
    return { id: String(row._id), orderId: String(order._id), fee: fee._id };
  };
  const [near, far] = [await missed(here, 'وصّلها محلنا'), await missed(there, `وصّلها محلهم ${FAR}`)];
  const ids = (res) => res.body.cases.map((one) => one.id);
  const list = await his.get('/admin/insurance/cases?status=all').expect(200);
  quiet(list, there);
  assert.ok(ids(list).includes(near.id) && !ids(list).includes(far.id));
  // The card on الرئيسية opens the store's order: there is no delivery.
  const waiting = (await his.get('/admin/api/attention').expect(200)).body.groups.find((group) => group.key === 'insurance-cases');
  assert.equal(waiting.items.find((item) => item.id === near.id)?.storeOrderId, near.orderId);
  assert.ok(waiting.items.every((item) => item.id !== far.id && (item.id === near.id || !item.storeOrderId)));
  const wallet = await his.get(`/admin/insurance/accounts/${here.ids.user}`).expect(200);
  assert.ok(ids(wallet).includes(near.id) && !ids(wallet).includes(far.id));
  const states = async () => (await InsuranceEntry.find({ _id: { $in: [near.fee, far.fee] } }).lean()).map((entry) => entry.state);
  assert.deepEqual(await states(), ['pending', 'pending'], 'both cases are open, whoever reads');
  assert.equal(wallet.body.summary.pending, (await all.get(`/admin/insurance/accounts/${here.ids.user}`).expect(200)).body.summary.pending);

  await his.post(`/admin/insurance/cases/${far.id}/decide`, { decision: 'waive' }).expect(404);
  await his.post(`/admin/insurance/cases/${near.id}/decide`, { decision: 'debt', storeAmount: 5, reason: 'ما استلم' }).expect(200);
  // The line of that debt has its words: the order is of his place.
  const after = (await his.get(`/admin/insurance/accounts/${here.ids.user}`).expect(200)).body;
  assert.equal(after.entries.find((entry) => entry.kind === 'debt' && entry.orderId === near.orderId)?.note, 'ما استلم');
});
