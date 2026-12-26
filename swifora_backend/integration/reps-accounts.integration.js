// The accounts of a rep over their life (services/repLinks.js): free days
// given later, an account that comes back or was deleted, two people at once,
// what staff of another governorate are told, and an invoice of days that had
// one before. Real HTTP, in-memory MongoDB replica set.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./repsHarness');
const { purgeDeletedAccount } = require('../src/services/deletedAccounts');
const { cutAllFreeMonths, extendAllFreeMonths } = require('../src/services/freeMonth');
const { monthsAfter } = require('../src/services/billingMonth');
const { formatDate, isoDay } = require('../src/services/displayTime');
const { linesWrittenForTesting, presentActivity } = require('../src/services/staffActivity');

const { DAY, HUWARA, JENIN, NABLUS, at } = h;
const DeletedAccount = h.model('DeletedAccount');
const RepLink = h.model('RepLink');
const StaffActivity = h.model('StaffActivity');
const Store = h.model('Store');
const User = h.model('User');
const REASON = 'انتقل على بيت جديد';

let owner;
before(() => h.start('swifora_reps_accounts'));
beforeEach(async () => { await h.clean(); owner = await h.owner(); });
after(() => h.stop());

const inDays = (days) => new Date(Date.now() + days * DAY);
const give = (rep, side, account, status = 200) => owner.post(`/admin/reps/${rep.id}/accounts`, { side, accountId: String(account._id) }).expect(status);
const move = (side, account, place) => owner.put(`/admin/${side}s/${account._id}/governorate`, { ...place, governorateReason: REASON, leaveRep: true });
const accountsOf = async (rep) => (await h.details(owner, rep.id)).accounts;
const until = (from, months) => monthsAfter(from, months).getTime();
const dayBefore = (moment) => isoDay(new Date(moment).getTime() - 1);

for (const side of ['driver', 'store']) {
  test(`free days given later to a ${side} that had none take nothing from what was earned`, async () => {
    const account = side === 'store' ? await h.store() : await h.driver();
    const rep = await h.rep(owner);
    await h.repSince(rep.id, '2026-08-01');
    await give(rep, side, account);
    await h.linkedOn(account._id, '2026-09-01');
    if (side === 'store') {
      await h.storeLine(account, { kind: 'commission', amount: 100, vat: 0, vatPercent: 0, at: at('2026-10-10') });
      await h.storeLine(account, { kind: 'payment', amount: -100, at: at('2026-10-11'), method: 'manual_admin' });
    } else {
      await h.order(account, '2026-10-10', 100);
      await h.paid(account, '2026-10-11', 100);
    }
    const earned = async () => (await h.row(owner, rep.id)).earned;
    const share = side === 'store' ? 20 : 30;
    assert.equal(await earned(), share);
    await owner.put(`/admin/${side}s/${account._id}/free-month`, { mode: 'extend', days: 5 }).expect(200);
    assert.equal(await earned(), share);
    await extendAllFreeMonths(`${side}s`, 5);
    assert.equal(await earned(), share);
    // Its months end ten days later, and started where they did.
    const [row] = await accountsOf(rep);
    assert.deepEqual([row.state, new Date(row.monthsFrom).getTime()], ['free', at('2026-09-01', 0).getTime()]);
    const end = until(at('2026-09-01', 0), 6);
    assert.ok(Math.abs(new Date(row.monthsUntil).getTime() - end - 10 * DAY) < 60000, String(row.monthsUntil));
    // Ended for all at once: the rep's months go on from now, and end where they did.
    assert.deepEqual(await cutAllFreeMonths(`${side}s`, 'end', 0), { count: 1, ended: 1, failed: 0 });
    const [after_] = await accountsOf(rep);
    assert.deepEqual([after_.state, await earned()], ['on', share]);
    assert.ok(Math.abs(new Date(after_.monthsUntil).getTime() - end) < 60000, String(after_.monthsUntil));
  });
}

test('days added twice after a charged month are the same as once, linked before it or during it', async () => {
  const charged = async () => {
    const one = await h.driver({ commissionPlan: 'subscription' });
    await h.model('DriverSubscriptionCharge').create({ driverId: one._id, amount: 50, periodFrom: inDays(-10), periodTo: inDays(20) });
    return one;
  };
  const extend = (one, days) => owner.put(`/admin/drivers/${one._id}/free-month`, { mode: 'extend', days }).expect(200);
  const rep = await h.rep(owner);
  const [twice, once, during] = [await charged(), await charged(), await charged()];
  await give(rep, 'driver', twice); await give(rep, 'driver', once);
  await extend(twice, 5); await extend(twice, 5); await extend(once, 10);
  await extend(during, 10); await give(rep, 'driver', during);
  const rows = await accountsOf(rep);
  const end = until(new Date(), 6) + 10 * DAY;
  for (const row of rows) {
    // His from the day it was given: the month charged for is no free one.
    assert.equal(row.state, 'on', row.name);
    assert.ok(Math.abs(new Date(row.monthsUntil).getTime() - end) < 60000, row.name);
  }
  assert.equal(rows.length, 3);
});

test('days still ahead made fewer, or taken back, after a charged month: the months end by what is left of them', async () => {
  const one = await h.driver({ commissionPlan: 'subscription' });
  await h.model('DriverSubscriptionCharge').create({ driverId: one._id, amount: 50, periodFrom: inDays(-10), periodTo: inDays(20) });
  const rep = await h.rep(owner);
  await give(rep, 'driver', one);
  const change = (body) => owner.put(`/admin/drivers/${one._id}/free-month`, body).expect(200);
  const endsWith = async (days) => {
    const [row] = await accountsOf(rep);
    assert.equal(row.state, 'on');
    assert.ok(Math.abs(new Date(row.monthsUntil).getTime() - until(new Date(), 6) - days * DAY) < 60000, `${days}: ${row.monthsUntil}`);
  };
  await change({ mode: 'extend', days: 10 });
  await endsWith(10);
  await change({ mode: 'shorten', days: 4 });
  await endsWith(6);
  await change({ mode: 'end' });
  await endsWith(0);
});

test('an account that comes back goes on in the same months, and counts once', async () => {
  const one = await h.driver({ freeUntil: inDays(10) });
  const rep = await h.rep(owner);
  const first = await give(rep, 'driver', one);
  const end = until(one.freeUntil, 6);
  assert.equal(first.body.monthsUntil, dayBefore(end));
  assert.ok(first.body.message.includes(`بياخد منه لحد ${formatDate(at(dayBefore(end)))}.`), first.body.message);

  await move('driver', one, JENIN).expect(200);
  // While it is not his, its free days grow all the same.
  await owner.put(`/admin/drivers/${one._id}/free-month`, { mode: 'extend', days: 4 }).expect(200);
  await move('driver', one, NABLUS).expect(200);
  const later = until(new Date(one.freeUntil).getTime() + 4 * DAY, 6);
  const [offered] = (await owner.get(`/admin/reps/${rep.id}/candidates?side=driver`).expect(200)).body.accounts;
  assert.deepEqual([offered.wasHis, offered.monthsUntil, offered.monthsOver], [true, dayBefore(later), false]);
  const again = await give(rep, 'driver', one);
  assert.match(again.body.message, /كان تابع إله من قبل، فبتكمّل نفس شهوره/);
  const [row] = (await accountsOf(rep)).filter((account) => account.state !== 'left');
  assert.equal(new Date(row.monthsUntil).getTime(), later);
  assert.deepEqual((await h.row(owner, rep.id)).drivers, { joined: 1, now: 1 });
  assert.equal((await owner.get('/admin/reps').expect(200)).body.totals.joined, 1);
  assert.match((await h.request().get(new URL(rep.link).pathname).set('X-Forwarded-For', h.from()).expect(200)).text, /سائقين سجّلوا<\/span><strong>1</);
});

test('one given long after its free month has what is left of the months, or none', async () => {
  const rep = await h.rep(owner);
  const [near, far] = [await h.driver({ freeUntil: inDays(-60) }), await h.store({ freeUntil: inDays(-300) })];
  await give(rep, 'driver', near);
  const told = await give(rep, 'store', far);
  assert.match(told.body.message, /انتبه: شهوره عليه خلصت يوم/);
  assert.equal(told.body.monthsOver, true);
  const rows = Object.fromEntries((await accountsOf(rep)).map((row) => [row.side, row]));
  assert.equal(new Date(rows.driver.monthsUntil).getTime(), until(near.freeUntil, 6));
  assert.deepEqual([rows.driver.state, rows.store.state], ['on', 'over']);
  // One that never had a free month: from the day it is his.
  const none = await h.driver();
  const { body } = await give(rep, 'driver', none);
  assert.equal(body.monthsUntil, dayBefore(until(new Date(), 6)));
});

test('one given to him by mistake and taken back was not brought by him', async () => {
  const one = await h.driver();
  const rep = await h.rep(owner);
  const { linkId } = (await give(rep, 'driver', one)).body;
  assert.deepEqual((await h.row(owner, rep.id)).drivers, { joined: 1, now: 1 });
  await owner.post(`/admin/reps/${rep.id}/accounts/${linkId}/remove`, { reason: 'انضاف بالغلط' }).expect(200);
  assert.deepEqual((await h.row(owner, rep.id)).drivers, { joined: 0, now: 0 });
});

test('given to a rep while it moves, or while he does: never his in another governorate', async () => {
  const problems = [];
  for (let turn = 0; turn < 12; turn += 1) {
    /* eslint-disable no-await-in-loop */
    const side = turn % 2 ? 'driver' : 'store';
    const account = side === 'store' ? await h.store() : await h.driver();
    const rep = await h.rep(owner);
    const form = { ...rep, governorate: 'جنين' };
    const [added, other] = await Promise.all([
      owner.post(`/admin/reps/${rep.id}/accounts`, { side, accountId: String(account._id) }),
      turn % 3 === 0 ? owner.put(`/admin/reps/${rep.id}`, form)
        : owner.put(`/admin/${side}s/${account._id}/governorate`, { ...JENIN, governorateReason: REASON }),
    ]);
    const link = await RepLink.findOne({ accountId: account._id, open: true }).lean();
    const place = (await (side === 'store' ? Store : User).findById(account._id).lean()).governorate;
    const his = (await h.model('FieldRep').findById(rep.id).lean()).governorate;
    if (added.status >= 500 || other.status >= 500) problems.push(`${added.text} ${other.text}`);
    if (link && place !== his) problems.push(`turn ${turn}: ${place} with a rep of ${his}`);
    if (Boolean(link) !== (added.status === 200)) problems.push(`turn ${turn}: ${added.status}`);
    /* eslint-enable no-await-in-loop */
  }
  assert.deepEqual(problems, []);
});

test('a form opened before the account was moved does not put it back', async () => {
  const section = await h.model('StoreSection').create({ name: 'مخابز' });
  const one = await h.driver();
  const shop = await h.store({ sectionId: section._id });
  const merchant = await User.findById(shop.userId).lean();
  const me = await h.phoneOf(one);
  const driverForm = { fullName: 'اسم معدّل', email: one.email, phone: one.phoneNumbers[0].number, ...NABLUS, publicId: one.publicId, isAvailable: true, status: 'active' };
  const storeForm = { name: 'اسم معدّل', ownerName: merchant.fullName, phone: '0599123456', email: merchant.email, description: '', sectionId: String(section._id), ...NABLUS };
  // The move lands between what the form's save reads and what it writes.
  const between = async (Model, method, id, form) => {
    const real = Model[method];
    let moved = false;
    Model[method] = function once(...args) {
      if (moved || args[1]?.$set?.governorate === 'جنين') return real.apply(this, args);
      moved = true;
      Model[method] = real;
      const query = real.apply(this, args);
      const { exec } = query;
      query.exec = async function late(...rest) {
        await Model.collection.updateOne({ _id: id }, { $set: JENIN });
        return exec.apply(this, rest);
      };
      return query;
    };
    try { return await form(); } finally { Model[method] = real; }
  };
  const saves = [
    [User, 'findOneAndUpdate', one, () => owner.put(`/admin/drivers/${one._id}/profile`, driverForm)],
    [Store, 'updateOne', shop, () => owner.put(`/admin/stores/${shop._id}/profile`, storeForm)],
    [User, 'findOneAndUpdate', one, () => me('put', '/api/users/area', HUWARA)],
  ];
  for (const [Model, method, account, form] of saves) {
    await Model.collection.updateOne({ _id: account._id }, { $set: NABLUS }); // eslint-disable-line no-await-in-loop
    const res = await between(Model, method, account._id, form); // eslint-disable-line no-await-in-loop
    assert.equal(res.status, 409, res.text);
    const kept = await Model.findById(account._id).lean(); // eslint-disable-line no-await-in-loop
    assert.deepEqual([kept.governorate, kept.area], ['جنين', 'Jenin']);
  }
  // Nothing else of the refused form was saved either.
  assert.notEqual((await Store.findById(shop._id).lean()).name, 'اسم معدّل');
  assert.equal((await User.findById(merchant._id).lean()).governorate, 'نابلس');
  // The driver's order scope is his to change, wherever he is.
  await User.collection.updateOne({ _id: one._id }, { $set: { governorate: '', area: 'Huwara' } });
  await me('put', '/api/users/governorate-level', { enabled: true }).expect(200);
  const scoped = await User.findById(one._id).lean();
  assert.deepEqual([scoped.governorateLevel, scoped.governorate], [true, 'نابلس']);
});

test('a deleted account is no longer among his, and says so; deleted for good, its link ends and its name is nowhere', async () => {
  const NAME = 'همام الزعتري';
  const one = await h.driver({ fullName: NAME });
  const shop = await h.store();
  const rep = await h.rep(owner);
  await h.repSince(rep.id, '2026-08-01');
  // Added by mistake, taken back with a reason that names him, and given again.
  const { linkId } = (await give(rep, 'driver', one)).body;
  await owner.post(`/admin/reps/${rep.id}/accounts/${linkId}/remove`, { reason: `${NAME} مش إله` }).expect(200);
  await give(rep, 'driver', one); await give(rep, 'store', shop);
  await h.linkedOn(one._id, '2026-09-01');
  await h.order(one, '2026-10-10', 100); await h.paid(one, '2026-10-11', 100);
  assert.deepEqual((await h.row(owner, rep.id)).drivers, { joined: 1, now: 1 });

  await User.updateOne({ _id: one._id }, { $set: { commissionPaid: true, commissionPaidAt: at('2026-10-11', 12) } });
  await owner.del(`/admin/drivers/${one._id}`).expect(200);
  const seen = async () => (await accountsOf(rep)).find((row) => row.side === 'driver' && row.state !== 'left');
  assert.deepEqual([(await h.row(owner, rep.id)).drivers, (await seen()).stateText, (await seen()).deletedDay], [{ joined: 1, now: 0 }, 'محذوف', isoDay(new Date())]);
  // Back again as it was.
  const archive = await DeletedAccount.findOne().lean();
  await owner.post(`/admin/deleted-accounts/${archive._id}/restore`).expect(200);
  assert.deepEqual([(await h.row(owner, rep.id)).drivers, (await seen()).state], [{ joined: 1, now: 1 }, 'on']);

  await owner.del(`/admin/drivers/${one._id}`).expect(200);
  await linesWrittenForTesting();
  await purgeDeletedAccount(await DeletedAccount.findOne().lean());
  const link = await RepLink.findOne({ accountId: one._id }).sort({ _id: -1 }).lean();
  assert.deepEqual([link.open, link.ended.why], [false, 'deleted']);
  assert.deepEqual([(await h.row(owner, rep.id)).drivers, (await h.row(owner, rep.id)).earned, (await seen()).stateText], [{ joined: 1, now: 0 }, 30, 'محذوف']);
  const lines = await StaffActivity.find({}).lean();
  assert.deepEqual(lines.filter((line) => JSON.stringify(line).includes(NAME)).map((line) => line.action), []);
  // What was done to the rep is still there.
  assert.ok(lines.some((line) => line.path?.includes(`/admin/reps/${rep.id}/accounts`) || JSON.stringify(line).includes(rep.id)));
});

test('an account that moved away: staff of the rep\'s governorate see its money, not whose it is', async () => {
  const [stays, moves] = [await h.driver({ fullName: 'رامي الباقي' }), await h.driver({ fullName: 'كرم الراحل' })];
  const shop = await h.store({ name: 'متجر الراحل' });
  const rep = await h.rep(owner);
  await h.repSince(rep.id, '2026-08-01');
  for (const [side, account] of [['driver', stays], ['driver', moves], ['store', shop]]) await give(rep, side, account); // eslint-disable-line no-await-in-loop
  for (const one of [stays, moves]) {
    /* eslint-disable no-await-in-loop */
    await h.linkedOn(one._id, '2026-09-01');
    await h.order(one, '2026-10-10', 100); await h.paid(one, '2026-10-11', 100);
    /* eslint-enable no-await-in-loop */
  }
  const url = `/admin/reps/${rep.id}`;
  await move('driver', moves, JENIN).expect(200); await move('store', shop, JENIN).expect(200);
  await owner.post(`${url}/invoices`, { from: '2026-09-01', to: isoDay(new Date()) }).expect(200);
  const [{ id: invoice }] = (await owner.get(`${url}/invoices`).expect(200)).body.invoices;

  const limited = await h.browserOf(await h.staffAccount(['reps.view'], { governorates: ['نابلس'] }));
  const query = `from=2026-09-01&to=${isoDay(new Date())}`;
  for (const path of ['', `/statement?${query}`, `/statement/print?${query}`, `/invoices/${invoice}`, `/invoices/${invoice}/print`]) {
    /* eslint-disable no-await-in-loop */
    const [his, all] = [await limited.get(url + path).expect(200), await owner.get(url + path).expect(200)];
    /* eslint-enable no-await-in-loop */
    for (const sign of ['كرم الراحل', 'متجر الراحل', moves.publicId, String(moves._id), String(shop._id), REASON, 'جنين']) assert.ok(!his.text.includes(sign), `${path}: ${sign}`);
    assert.ok(his.text.includes('رامي الباقي') && his.text.includes('حساب من محافظة ثانية'), path);
    assert.ok(all.text.includes('كرم الراحل') && all.text.includes('متجر الراحل'), path);
  }
  const [mine, whole] = [(await limited.get(url).expect(200)).body, (await owner.get(url).expect(200)).body];
  assert.deepEqual(mine.accounts.map((row) => [row.received, row.share, row.state]), whole.accounts.map((row) => [row.received, row.share, row.state]));
  assert.equal(mine.rep.earned, 60);
});

test('an invoice for days that had one before says so, and a month cut short says until when', async () => {
  const one = await h.driver();
  const rep = await h.rep(owner);
  await h.repSince(rep.id, '2026-08-01');
  await give(rep, 'driver', one);
  const url = `/admin/reps/${rep.id}/invoices`;
  const post = (body, status) => owner.post(url, body).expect(status).then((res) => res.body);
  // The month before it was over, as it was issued then.
  const early = (await post({ month: '2026-11' }, 200)).invoice;
  await h.model('RepInvoice').updateOne({ _id: early.id }, { $set: { toDay: '2026-11-26' } });
  const refused = await post({ month: '2026-11' }, 409);
  assert.deepEqual([refused.code, refused.invoiceId, refused.number], ['INVOICE_EXISTS', early.id, early.number]);
  assert.match(refused.message, /عن شهر 11\/2026 لحد 26\/11\/2026/);
  assert.equal((await post({ from: '2026-11-20', to: '2026-11-27' }, 409)).code, 'INVOICE_EXISTS');
  await post({ from: '2026-10-01', to: '2026-10-31' }, 200);
  const whole = (await post({ month: '2026-11', again: true }, 200)).invoice;
  // The same days exactly are the ones named.
  assert.equal((await post({ month: '2026-11' }, 409)).invoiceId, whole.id);
  assert.match((await owner.get(`${url}/${early.id}/print`).expect(200)).text, /عن شهر 11\/2026 لحد 26\/11\/2026/);
  assert.doesNotMatch((await owner.get(`${url}/${whole.id}/print`).expect(200)).text, /لحد 30\/11/);
});

test('he took more than his: said as «أخد زيادة», without a minus, on paper and in every answer', async () => {
  const one = await h.driver();
  const rep = await h.rep(owner);
  await h.repSince(rep.id, '2026-08-01');
  await give(rep, 'driver', one);
  const pay = (body) => owner.post(`/admin/reps/${rep.id}/payments`, { day: '2026-11-05', ...body });
  assert.match((await pay({ amount: 30, left: 0, confirmMore: true }).expect(200)).body.message, /أخد زيادة 30\.00/);
  const more = (await pay({ amount: 5, left: -30 }).expect(409)).body.message;
  assert.match(more, /أخد زيادة 30\.00 ₪ من قبل/);
  assert.doesNotMatch(more, /-30|−30/);
  for (const month of ['2026-11', '2026-12']) {
    const { text } = await owner.get(`/admin/reps/${rep.id}/statement/print?month=${month}`).expect(200); // eslint-disable-line no-await-in-loop
    assert.match(text, /أخد زيادة<\/dt><dd><bdi dir="ltr">30\.00/);
    assert.doesNotMatch(text, /-30\.00/);
  }
  assert.match((await owner.get(`/admin/reps/${rep.id}/statement/print?month=2026-12`)).text, /أخد زيادة من قبل/);
});

test('the staff log keeps why an account moved and the rep it left, from the forms too', async () => {
  const one = await h.driver();
  const rep = await h.rep(owner, { name: 'سامر عودة' });
  await give(rep, 'driver', one);
  const form = { fullName: 'اسم معدّل', email: one.email, phone: one.phoneNumbers[0].number, ...JENIN, publicId: one.publicId, isAvailable: true, status: 'active' };
  await owner.put(`/admin/drivers/${one._id}/profile`, { ...form, governorateReason: REASON, leaveRep: true }).expect(200);
  const line = await h.logged({ action: /تعديل.*سائق/, success: true });
  const shown = JSON.stringify(presentActivity(line));
  assert.ok(shown.includes(REASON) && shown.includes('سامر عودة'), shown);
});

test('the private page says «شوي شوي» as a page, not as code', async () => {
  const rep = await h.rep(owner);
  const path = new URL(rep.link).pathname;
  const ip = h.from();
  let res;
  for (let turn = 0; turn < 121; turn += 1) res = await h.request().get(path).set('X-Forwarded-For', ip); // eslint-disable-line no-await-in-loop
  assert.equal(res.status, 429);
  assert.match(res.headers['content-type'], /html/);
  assert.match(res.text, /جرّب كمان شوي/);
});
