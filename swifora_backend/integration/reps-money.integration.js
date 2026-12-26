// What a rep has coming, what he took, his private page and his invoices
// (services/reps.js, repPayments.js, repInvoices.js), from orders and
// payments as the server keeps them. The sums are worked out by hand beside
// each figure. Real HTTP, in-memory MongoDB replica set.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./repsHarness');
const { unzip } = require('./xlsxReader');

const { DAY, at } = h;
const RepLink = h.model('RepLink');
const RepPayment = h.model('RepPayment');
const MoneyEntry = h.model('MoneyEntry');
const User = h.model('User');

let owner;
before(() => h.start('swifora_reps_money'));
beforeEach(async () => { await h.clean(); owner = await h.owner(); });
after(() => h.stop());

/** A rep since 01/08 with [accounts] linked: [[account, side, from, free until]]. */
async function repWith(accounts, extra = {}) {
  const rep = await h.rep(owner, extra);
  await h.repSince(rep.id, '2026-08-01');
  for (const [account, side, from, free] of accounts) {
    /* eslint-disable no-await-in-loop */
    await owner.post(`/admin/reps/${rep.id}/accounts`, { side, accountId: String(account._id) }).expect(200);
    await h.linkedOn(account._id, from, { free: [{ at: at(from, 0), from: null, until: free ? at(free, 0) : null }] });
    /* eslint-enable no-await-in-loop */
  }
  return h.row(owner, rep.id);
}
const pay = (rep, body) => owner.post(`/admin/reps/${rep.id}/payments`, { day: '2026-12-01', ...body });
const money = async (query = 'range=all') => (await owner.get(`/admin/money-account?${query}`).expect(200)).body;

/** The drawing's five accounts, with one more amount from October. */
async function drawing() {
  const [ahmad, khaled, omar, laith] = [await h.driver({ fullName: 'أحمد سالم' }), await h.driver({ fullName: 'خالد يوسف' }), await h.driver({ fullName: 'عمر ناجي' }), await h.driver({ fullName: 'ليث منصور' })];
  const rihan = await h.store({ name: 'ماركت الريحان' });
  const rep = await repWith([
    [ahmad, 'driver', '2026-09-10', '2026-10-10'], [khaled, 'driver', '2026-09-22', '2026-10-22'], [rihan, 'store', '2026-10-03', '2026-11-02'],
    [omar, 'driver', '2026-09-15', '2026-10-15'], [laith, 'driver', '2026-11-20', '2026-12-20'],
  ], { name: 'سامر عودة' });
  await h.order(ahmad, '2026-10-12', 106.67); await h.paid(ahmad, '2026-10-20', 106.67);
  await h.order(ahmad, '2026-11-02', 120); await h.paid(ahmad, '2026-11-05', 120);
  await h.order(khaled, '2026-11-03', 100, 16); await h.paid(khaled, '2026-11-06', 116);
  await h.storeLine(rihan, { kind: 'commission', amount: 116, vat: 16, vatPercent: 16, at: at('2026-11-07') });
  await h.storeLine(rihan, { kind: 'payment', amount: -116, at: at('2026-11-08'), method: 'manual_admin' });
  await h.order(omar, '2026-11-10', 40); await h.order(omar, '2026-11-20', 25); await h.paid(omar, '2026-11-25', 65);
  await RepLink.updateOne({ accountId: omar._id }, { $set: { open: false, until: at('2026-11-14'), ended: { why: 'governorate', to: 'جنين', reason: 'انتقل', byName: 'المدير' } } });
  return { rep, ahmad, khaled, omar, laith, rihan };
}

test('the drawing: the page, the link, the invoice and the money page say the same', async () => {
  const { rep, omar } = await drawing();
  const before = await money();
  assert.deepEqual(before.reps, { count: 1, left: 130, paid: 0 });
  await pay(rep, { amount: 70, day: '2026-11-30', left: 130, payVia: 'cash', note: 'كاش', requestId: 'press-0001' }).expect(200);

  const shown = await h.details(owner, rep.id);
  // 106.67 + 120 + 100 + 100 + 40; shares 32 + 36 + 30 + 20 + 12 = 130.
  assert.deepEqual([shown.rep.received, shown.rep.earned, shown.rep.paid, shown.rep.left, shown.rep.due, shown.rep.thisMonth], [466.67, 130, 70, 60, 60, 0]);
  assert.deepEqual([shown.rep.drivers, shown.rep.stores], [{ joined: 4, now: 3 }, { joined: 1, now: 1 }]);
  const left = shown.accounts.find((row) => row.accountId === String(omar._id));
  assert.deepEqual([left.stateText, left.leftTo, left.leftDay, left.share], ['بطل تابع له', 'جنين', '2026-11-14', 12]);
  const list = (await owner.get('/admin/reps').expect(200)).body;
  assert.deepEqual(list.totals, { joined: 5, due: 60, thisMonth: 0, paid: 70 });

  const bill = (await owner.get(`/admin/reps/${rep.id}/statement?month=2026-11`).expect(200)).body;
  assert.deepEqual(bill.totals, { received: 360, earned: 98, before: 32, taken: 70, left: 60 });
  assert.deepEqual(bill.rows.map((row) => [row.name, row.received, row.percents[0].percent, row.share, row.stateText]).sort((a, b) => b[1] - a[1] || a[3] - b[3]), [
    ['أحمد سالم', 120, 30, 36, 'تابع له'], ['ماركت الريحان', 100, 20, 20, 'تابع له'], ['خالد يوسف', 100, 30, 30, 'تابع له'],
    ['عمر ناجي', 40, 30, 12, 'بطل تابع له'], ['ليث منصور', 0, 30, 0, 'بالشهر المجاني'],
  ]);

  const page = await h.request().get(new URL(shown.rep.link).pathname).expect(200);
  assert.match(page.text, /شهر 11\/2026[\s\S]*98\.00[\s\S]*شهر 10\/2026[\s\S]*32\.00/);

  // The expense, once, on its day, before the partners' split.
  const after = await money();
  assert.deepEqual(after.reps, { count: 1, left: 60, paid: 70 });
  assert.equal(after.report.net.total, Math.round((before.report.net.total - 70) * 100) / 100);
  const [entry] = after.entries;
  assert.deepEqual([entry.amount, entry.day, entry.title, entry.rep, entry.note], [70, '2026-11-30', 'المندوبين', true, 'سامر عودة · كاش']);
  assert.equal(await MoneyEntry.countDocuments(), 1);

  // Issued: it stays as it is, whatever happens later.
  const url = `/admin/reps/${rep.id}/invoices`;
  const issued = (await owner.post(url, { month: '2026-11' }).expect(200)).body.invoice;
  assert.deepEqual([issued.number, issued.totals, issued.rows.length, issued.period.month], [1, bill.totals, 5, '2026-11']);
  assert.equal((await owner.get(`${url}/${issued.id}`).expect(200)).body.totalsNow, null);
  const again = await owner.post(url, { month: '2026-11' }).expect(409);
  assert.deepEqual([again.body.code, again.body.number, again.body.invoiceId], ['INVOICE_EXISTS', 1, issued.id]);
  await User.updateOne({ _id: omar._id }, { $set: { fullName: 'اسم ثاني' } });
  await owner.post(`/admin/reps/${rep.id}/payments/${shown.payments[0].id}/undo`).expect(200);
  const open = (await owner.get(`${url}/${issued.id}`).expect(200)).body;
  assert.deepEqual(open.invoice.totals, bill.totals);
  assert.ok(open.invoice.rows.some((row) => row.name === 'عمر ناجي'));
  assert.deepEqual([open.totalsNow.taken, open.totalsNow.left], [0, 130]);
  assert.equal((await owner.post(url, { month: '2026-11', again: true }).expect(200)).body.invoice.number, 2);
  assert.deepEqual((await owner.get(url).expect(200)).body.invoices.map((one) => one.number), [2, 1]);

  // On paper and in Excel.
  const print = await owner.get(`${url}/${issued.id}/print`).expect(200);
  for (const text of ['فاتورة المندوب سامر عودة', 'فاتورة رقم 1', 'محافظة نابلس', 'عن شهر 11/2026', 'غيّر محافظته لجنين يوم 14/11/2026، محسوب لحد هاليوم بس', '98.00', '60.00']) assert.ok(print.text.includes(text), text);
  assert.doesNotMatch(print.text, /059\d/);
  const file = await owner.get(`${url}/${issued.id}/export.xlsx`).buffer(true).parse((res, done) => { const parts = []; res.on('data', (part) => parts.push(part)); res.on('end', () => done(null, Buffer.concat(parts))); }).expect(200);
  assert.match(file.headers['content-disposition'], /swifora-rep-invoice-1\.xlsx/);
  assert.match(JSON.stringify(unzip(file.body)), /ماركت الريحان/);
  await owner.get(`/admin/reps/${rep.id}/statement/print?month=2026-11`).expect(200);
  await owner.get(`/admin/reps/${rep.id}/statement.xlsx?from=2026-11-01&to=2026-11-10`).expect(200);
});

test('two reps of one governorate: each has his own percentage, share, payments and invoice', async () => {
  const [ahmad, omar] = [await h.driver({ fullName: 'أحمد سالم' }), await h.driver({ fullName: 'عمر ناجي' })];
  const one = await repWith([[ahmad, 'driver', '2026-09-10', '2026-10-10']], { name: 'سامر عودة', driverPercent: 30 });
  const two = await repWith([[omar, 'driver', '2026-09-10', '2026-10-10']], { name: 'رامي حسن', driverPercent: 10 });
  assert.equal(one.governorate, two.governorate);
  await h.order(ahmad, '2026-11-02', 100); await h.paid(ahmad, '2026-11-05', 100);
  await h.order(omar, '2026-11-03', 200); await h.paid(omar, '2026-11-06', 200);
  await pay(one, { amount: 12, day: '2026-11-30', left: 30, payVia: 'cash', requestId: 'press-two-1' }).expect(200);
  // 100 at 30% less the 12 he took; 200 at 10%.
  const figures = async (rep) => { const { received, earned, paid, left } = await h.row(owner, rep.id); return [received, earned, paid, left]; };
  assert.deepEqual([await figures(one), await figures(two)], [[100, 30, 12, 18], [200, 20, 0, 20]]);
  assert.deepEqual((await owner.get('/admin/reps').expect(200)).body.totals, { joined: 2, due: 38, thisMonth: 0, paid: 12 });
  assert.deepEqual((await money()).reps, { count: 2, left: 38, paid: 12 });
  const names = async (rep) => (await owner.get(`/admin/reps/${rep.id}/statement?month=2026-11`).expect(200)).body.rows.map((row) => row.name);
  assert.deepEqual([await names(one), await names(two)], [['أحمد سالم'], ['عمر ناجي']]);
  const page = (await h.request().get(new URL(two.link).pathname).expect(200)).text;
  assert.match(page, /رامي/);
  assert.ok(page.includes(two.code) && !page.includes(one.code) && !page.includes('سامر'));
});

test('periods: any days, never ahead, and nonsense is refused', async () => {
  const { rep } = await drawing();
  const read = (query, status = 200) => owner.get(`/admin/reps/${rep.id}/statement?${query}`).expect(status).then((res) => res.body);
  const [first, second, all] = [await read('from=2026-09-01&to=2026-11-06'), await read('from=2026-11-07&to=2026-12-20'), await read('from=2026-01-01&to=2026-12-20')];
  assert.equal(first.totals.left, second.totals.before);
  assert.equal(Math.round((first.totals.earned + second.totals.earned) * 100), 13000);
  assert.equal(all.totals.earned, 130);
  // Nothing said: this month so far.
  const { period } = await read('');
  assert.deepEqual([period.fromDay, period.month], [`${period.toDay.slice(0, 7)}-01`, period.toDay.slice(0, 7)]);
  for (const query of ['month=2099-01', 'month=x', 'from=2026-11-07', 'from=2026-11-07&to=2026-11-01', 'from=2026-11-07&to=2099-12-03', 'from[$gt]=1&to=2026-11-01', 'from=2020-01-01&to=2026-11-01']) {
    assert.match((await read(query, 400)).code, /^INVALID_(DAY|MONTH)$/, query); // eslint-disable-line no-await-in-loop
  }
});

test('«دفعتله»: never more than is left, and never twice', async () => {
  const one = await h.driver();
  const rep = await repWith([[one, 'driver', '2026-09-01', '']]);
  await h.order(one, '2026-09-10', 200); await h.paid(one, '2026-09-20', 200);

  const send = (body) => pay(rep, { day: '2026-10-01', ...body });
  assert.equal((await send({ amount: 10 }).expect(400)).body.code, 'LEFT_REQUIRED');
  for (const amount of [0, -5, 'x', 1.234]) assert.equal((await send({ amount, left: 60 })).status, 400, String(amount)); // eslint-disable-line no-await-in-loop
  assert.equal((await send({ amount: 10, left: 60, day: '2099-01-01' })).status, 400);

  // Two of them at once: the second finds less left than it was shown.
  const both = await Promise.all([send({ amount: 60, left: 60, requestId: 'press-aaaa' }), send({ amount: 60, left: 60, requestId: 'press-bbbb' })]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  const refused = both.find((res) => res.status === 409).body;
  assert.deepEqual([refused.code, refused.left], ['LEFT_CHANGED', 0]);
  assert.equal(await RepPayment.countDocuments(), 1);
  assert.equal(await MoneyEntry.countDocuments(), 1);

  // The same press sent again after its answer was lost.
  const kept = await RepPayment.findOne().lean();
  assert.equal((await send({ amount: 60, left: 60, requestId: kept.requestId }).expect(409)).body.code, 'ALREADY_RECORDED');
  assert.equal((await send({ amount: 5, left: 60, requestId: kept.requestId }).expect(409)).body.code, 'RECORDED_DIFFERENT');

  // More than is left: refused, whoever insists. One of the days before that
  // rule is taken from what comes.
  for (const more of [{}, { confirmMore: true }]) {
    const over = await send({ amount: 25, left: 0, ...more }).expect(409); // eslint-disable-line no-await-in-loop
    assert.deepEqual([over.body.code, over.body.left], ['MORE_THAN_DUE', 0]);
  }
  assert.equal(await RepPayment.countDocuments(), 1);
  await h.takenBefore(rep, '2026-10-01', 25);
  assert.equal((await h.row(owner, rep.id)).left, -25);
  assert.equal((await owner.get('/admin/reps').expect(200)).body.totals.due, 0);
  assert.equal((await money()).reps.left, 0);
  await h.order(one, '2026-10-10', 100); await h.paid(one, '2026-10-11', 100);
  assert.equal((await h.row(owner, rep.id)).left, 5);

  // Undone: once, and its expense with it.
  const { payments } = await h.details(owner, rep.id);
  const undo = (id) => owner.post(`/admin/reps/${rep.id}/payments/${id}/undo`);
  const extra = payments.find((row) => row.amount === 25);
  const undone = await Promise.all([undo(extra.id), undo(extra.id)]);
  assert.deepEqual(undone.map((res) => res.status).sort(), [200, 409]);
  assert.equal((await h.row(owner, rep.id)).left, 30);
  assert.equal(await MoneyEntry.countDocuments({ cancelledAt: null }), 1);
  assert.ok((await h.details(owner, rep.id)).payments.find((row) => row.id === extra.id).undoneAt);
  const other = await h.rep(owner);
  await owner.post(`/admin/reps/${other.id}/payments/${kept._id}/undo`).expect(404);

});

test('the expense of a payment is changed from the reps page only, and a closed month holds', async () => {
  const one = await h.driver();
  const rep = await repWith([[one, 'driver', '2026-09-01', '']]);
  await h.order(one, '2026-09-10', 200); await h.paid(one, '2026-09-20', 200);
  await pay(rep, { amount: 20, left: 60, day: '2026-10-05' }).expect(200);
  const [entry] = (await money()).entries;
  const base = `/admin/money-account/entries/${entry.id}`;
  assert.equal((await owner.put(base, { kind: 'expense', amount: 1, purpose: 'other', purposeText: 'x', day: '2026-10-05', version: entry.version }).expect(409)).body.code, 'REP_PAYMENT');
  assert.equal((await owner.post(`${base}/cancel`, { version: entry.version }).expect(409)).body.code, 'REP_PAYMENT');
  // It is no purpose to pick by hand.
  await owner.post('/admin/money-account/entries', { kind: 'expense', amount: 5, purpose: 'reps', day: '2026-10-05' }).expect(400);

  for (const month of ['2026-09', '2026-10']) {
    const { report } = await money(`month=${month}`); // eslint-disable-line no-await-in-loop
    await owner.post(`/admin/money-account/months/${month}/close`, { check: report.month.check }).expect(200); // eslint-disable-line no-await-in-loop
  }
  const closed = await pay(rep, { amount: 5, left: 40, day: '2026-10-06' });
  assert.deepEqual([closed.status, closed.body.code], [409, 'MONTH_CLOSED'], closed.text);
  const { payments } = await h.details(owner, rep.id);
  assert.equal((await owner.post(`/admin/reps/${rep.id}/payments/${payments[0].id}/undo`).expect(409)).body.code, 'MONTH_CLOSED');
  await pay(rep, { amount: 5, left: 40, day: '2026-12-02' }).expect(200);
});

test('exempt, refunded and undone money is not his, and comes out by itself', async () => {
  const one = await h.driver();
  const rep = await repWith([[one, 'driver', '2026-09-01', '']]);
  await h.order(one, '2026-09-10', 100);
  await h.order(one, '2026-09-11', 0); // exempt: nothing charged
  assert.equal((await h.row(owner, rep.id)).received, 0);
  const payment = await h.paid(one, '2026-09-20', 100);
  assert.deepEqual([(await h.row(owner, rep.id)).received, (await h.row(owner, rep.id)).earned], [100, 30]);
  // The payment is undone.
  await h.model('CommissionPayment').deleteOne({ _id: payment._id });
  assert.equal((await h.row(owner, rep.id)).earned, 0);
});

test('a free month made longer by the owner moves the rep\'s months; the earned stays', async () => {
  const one = await h.driver({ freeUntil: new Date(Date.now() + 10 * DAY) });
  const shop = await h.store({ freeUntil: new Date(Date.now() + 10 * DAY) });
  const rep = await h.rep(owner);
  for (const [side, account] of [['driver', one], ['store', shop]]) await owner.post(`/admin/reps/${rep.id}/accounts`, { side, accountId: String(account._id) }).expect(200); // eslint-disable-line no-await-in-loop
  const startOf = async (side) => new Date((await h.details(owner, rep.id)).accounts.find((row) => row.side === side).monthsFrom).getTime();
  assert.equal(await startOf('driver'), new Date(one.freeUntil).getTime());
  await owner.put(`/admin/drivers/${one._id}/free-month`, { mode: 'extend', days: 5 }).expect(200);
  await owner.put(`/admin/stores/${shop._id}/free-month`, { mode: 'extend', days: 7 }).expect(200);
  assert.equal(await startOf('driver'), new Date(one.freeUntil).getTime() + 5 * DAY);
  assert.equal(await startOf('store'), new Date(shop.freeUntil).getTime() + 7 * DAY);
  const { extendAllFreeMonths } = require('../src/services/freeMonth');
  await extendAllFreeMonths('drivers', 3);
  assert.equal(await startOf('driver'), new Date(one.freeUntil).getTime() + 8 * DAY);
  assert.equal((await RepLink.findOne({ accountId: one._id }).lean()).free.length, 3);
});

test('a deleted, restored and purged driver: what the rep earned stays', async () => {
  const one = await h.driver({ fullName: 'أحمد سالم' });
  const rep = await repWith([[one, 'driver', '2026-09-01', '']]);
  await h.order(one, '2026-09-10', 100); await h.paid(one, '2026-09-20', 100);
  await User.updateOne({ _id: one._id }, { $set: { commissionPaid: true, commissionPaidAt: at('2026-09-20', 12) } });
  await owner.post(`/admin/reps/${rep.id}/invoices`, { from: '2026-09-01', to: '2026-09-30' }).expect(200);
  const earned = async () => (await h.row(owner, rep.id)).earned;
  assert.equal(await earned(), 30);

  await owner.del(`/admin/drivers/${one._id}`).expect(200);
  assert.equal(await earned(), 30);
  let [row] = (await h.details(owner, rep.id)).accounts;
  assert.deepEqual([row.name, row.deleted, row.canOpen], ['أحمد سالم', true, false]);
  const archive = await h.model('DeletedAccount').findOne().lean();
  await owner.post(`/admin/deleted-accounts/${archive._id}/restore`).expect(200);
  assert.equal(await earned(), 30);
  // Still his, as he was.
  assert.equal(await RepLink.countDocuments({ accountId: one._id, open: true }), 1);
  await h.order(one, '2026-10-10', 50); await h.paid(one, '2026-10-20', 50);
  assert.equal(await earned(), 45);

  await User.updateOne({ _id: one._id }, { $set: { commissionPaidAt: at('2026-10-20', 12) } });
  await owner.del(`/admin/drivers/${one._id}`).expect(200);
  const again = await h.model('DeletedAccount').findOne().lean();
  const { purgeDeletedAccount } = require('../src/services/deletedAccounts');
  await purgeDeletedAccount(again);
  assert.equal(await earned(), 45);
  [row] = (await h.details(owner, rep.id)).accounts;
  assert.doesNotMatch(row.name, /أحمد/);
  const [{ id }] = (await owner.get(`/admin/reps/${rep.id}/invoices`).expect(200)).body.invoices;
  const kept = await owner.get(`/admin/reps/${rep.id}/invoices/${id}`).expect(200);
  assert.doesNotMatch(kept.text, /أحمد/);
  assert.equal(kept.body.invoice.totals.earned, 30);
});

test('a demo account never counts, even one linked before it became one', async () => {
  const one = await h.driver();
  const rep = await repWith([[one, 'driver', '2026-09-01', '']]);
  await h.order(one, '2026-09-10', 100); await h.paid(one, '2026-09-20', 100);
  await User.updateOne({ _id: one._id }, { $set: { demoKitId: '0123456789abcdef01234567' } });
  assert.equal((await h.row(owner, rep.id)).received, 0);
});

test('the private page: read only, no name or number of an account, not kept and not found', async () => {
  const one = await h.driver({ fullName: 'أحمد سالم' });
  const rep = await repWith([[one, 'driver', '2026-09-01', '']], { name: 'سامر عودة' });
  await h.order(one, '2026-09-10', 200); await h.paid(one, '2026-09-20', 200);
  await pay(rep, { amount: 20, left: 60, day: '2026-10-01', note: 'سر بيني وبينه' }).expect(200);
  const path = new URL(rep.link).pathname;
  assert.match(path, /^\/rep\/[A-Za-z0-9_-]{43}$/);
  const get = (url) => h.request().get(url).set('X-Forwarded-For', h.from());
  const page = await get(path).expect(200);
  assert.match(page.headers['cache-control'], /no-store/);
  assert.match(page.headers['x-robots-tag'], /noindex/);
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.match(page.headers['content-security-policy'], /connect-src 'self'/);
  for (const text of ['أهلاً سامر</h1>', rep.code, 'كودك لمحافظة نابلس', 'شهر 09/2026', '60.00', '30%', '20%']) assert.ok(page.text.includes(text), text);
  for (const secret of ['أحمد', one.publicId, one.phoneNumbers[0].number, String(one._id), rep.id, 'سر بيني', 'باقي', 'أخدت', '40.00', '01/10/2026']) assert.ok(!page.text.includes(secret), secret);
  // Nothing can be sent to it.
  await h.request().post(path).set('X-Forwarded-For', h.from()).expect(404);
  // Wrong, cut and hostile addresses: the same "not here", not kept either.
  for (const wrong of ['/rep/x', `${path}A`, `/rep/${'A'.repeat(43)}`, '/rep/%7B%22$gt%22:%22%22%7D', `/rep/${rep.id}`]) {
    const res = await get(wrong).expect(404); // eslint-disable-line no-await-in-loop
    assert.match(res.headers['cache-control'], /no-store/);
    assert.match(res.text, /هالرابط ما عاد يشتغل/);
  }
  // Stopped: his money still shows, his code does not.
  await owner.post(`/admin/reps/${rep.id}/stop`, { version: rep.version }).expect(200);
  const stopped = await get(path).expect(200);
  assert.ok(stopped.text.includes('كودك موقوف هلأ') && stopped.text.includes('60.00') && !stopped.text.includes(rep.code));
  // Renewed: the old one is dead at once.
  const { link } = (await owner.post(`/admin/reps/${rep.id}/link`, { version: rep.version + 1 }).expect(200)).body;
  await get(path).expect(404);
  await get(new URL(link).pathname).expect(200);
});

test('this month: seen as it comes in, and paid when it is over, never before', async () => {
  const { isoDay } = require('../src/services/displayTime');
  const today = isoDay(new Date());
  const [year, month] = today.split('-').map(Number);
  const lastMonth = isoDay(new Date(Date.UTC(year, month - 2, 15, 12)));
  const next = `01/${String((month % 12) + 1).padStart(2, '0')}/${month === 12 ? year + 1 : year}`;
  const [one, shop] = [await h.driver(), await h.store()];
  const start = isoDay(new Date(Date.UTC(year, month - 3, 1, 12)));
  const rep = await repWith([[one, 'driver', start, ''], [shop, 'store', start, '']]);
  await h.model('FieldRep').updateOne({ _id: rep.id }, { $set: { 'terms.0.at': at(start, 0) } });
  await h.order(one, lastMonth, 200); await h.paid(one, lastMonth, 200);
  const path = new URL(rep.link).pathname;
  const page = async () => (await h.request().get(path).set('X-Forwarded-For', h.from()).expect(200)).text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(await page(), new RegExp(`لحد هلأ 0\\.00 ₪.*شهر ${lastMonth.slice(5, 7)}/${lastMonth.slice(0, 4)} 60\\.00 ₪`));

  // Money of today, from a driver and from a store: there at the next look.
  const now = new Date();
  await h.model('Order').collection.insertOne({
    providerId: one._id, customerId: one._id, type: 'product', description: 'خبز', status: 'completed', price: 100, demoKitId: null,
    platformCommission: 100, commissionVat: 0, commissionVatPercent: 0, acceptedAt: now, completedAt: now, createdAt: now,
  });
  await h.model('CommissionPayment').create({ driverId: one._id, amount: 100, paidAt: now });
  await h.storeLine(shop, { kind: 'commission', amount: 50, vat: 0, vatPercent: 0, at: now });
  await h.storeLine(shop, { kind: 'payment', amount: -50, at: now, method: 'manual_admin' });
  const seen = await page();
  assert.match(seen, /لحد هلأ 40\.00 ₪ مباشر/);
  assert.match(seen, /السائقين عدد اللي جبتهم 1 نسبتك 30% ربحك هالشهر 30\.00 ₪ .*المتاجر عدد اللي جبتهم 1 نسبتك 20% ربحك هالشهر 10\.00 ₪/);
  const row = await h.row(owner, rep.id);
  assert.deepEqual([row.earned, row.thisMonth, row.due, row.left], [100, 40, 60, 100]);

  // Only the month that is over is paid.
  const refused = (await pay(rep, { day: today, amount: 61, left: 60 }).expect(409)).body;
  assert.deepEqual([refused.code, refused.left], ['MORE_THAN_DUE', 60]);
  assert.ok(refused.message.includes(`من ${next}.`), refused.message);
  assert.equal(await RepPayment.countDocuments(), 0);
  await pay(rep, { day: today, amount: 60, left: 60 }).expect(200);
  assert.equal((await pay(rep, { day: today, amount: 1, left: 0 }).expect(409)).body.code, 'MORE_THAN_DUE');
  const after = await h.row(owner, rep.id);
  assert.deepEqual([after.due, after.thisMonth, after.left], [0, 40, 40]);
  // What he took changes nothing on his page.
  assert.match(await page(), /لحد هلأ 40\.00 ₪.*60\.00 ₪/);
});

test('staff: a permission to see, in their governorates, and nothing of it to change', async () => {
  const one = await h.driver();
  const nablus = await repWith([[one, 'driver', '2026-09-01', '']], { name: 'مندوب نابلس' });
  await h.order(one, '2026-09-10', 200); await h.paid(one, '2026-09-20', 200);
  const jenin = await h.rep(owner, { name: 'مندوب جنين', governorate: 'جنين' });
  await owner.post(`/admin/reps/${nablus.id}/invoices`, { from: '2026-09-01', to: '2026-09-30' }).expect(200);
  const [{ id: invoiceId }] = (await owner.get(`/admin/reps/${nablus.id}/invoices`)).body.invoices;

  const none = await h.browserOf(await h.staffAccount(['drivers.view']));
  await none.get('/admin/reps').expect(403);
  await none.get(`/admin/reps/${nablus.id}`).expect(403);

  const viewer = await h.browserOf(await h.staffAccount(['reps.view']));
  assert.equal((await viewer.get('/admin/reps').expect(200)).body.reps.length, 2);
  const limited = await h.browserOf(await h.staffAccount(['reps.view'], { governorates: ['جنين'] }));
  const his = (await limited.get('/admin/reps').expect(200)).body;
  assert.deepEqual([his.reps.map((row) => row.name), his.totals], [['مندوب جنين'], { joined: 0, due: 0, thisMonth: 0, paid: 0 }]);
  await limited.get(`/admin/reps/${jenin.id}`).expect(200);
  for (const path of ['', '/statement', '/statement/print', '/statement.xlsx', '/invoices', `/invoices/${invoiceId}`, `/invoices/${invoiceId}/print`]) {
    const res = await limited.get(`/admin/reps/${nablus.id}${path}`); // eslint-disable-line no-await-in-loop
    assert.ok([403, 404].includes(res.status), `${path}: ${res.status}`);
  }
  const link = await RepLink.findOne().lean();
  for (const [method, path, body] of [
    ['post', '/admin/reps', { name: 'س ص', governorate: 'نابلس', driverPercent: 1, storePercent: 1, months: 1 }],
    ['put', `/admin/reps/${nablus.id}`, { name: 'س ص', governorate: 'نابلس', driverPercent: 99, storePercent: 99, months: 1, version: nablus.version }],
    ['post', `/admin/reps/${nablus.id}/stop`, { version: nablus.version }], ['post', `/admin/reps/${nablus.id}/start`, {}], ['post', `/admin/reps/${nablus.id}/link`, { version: nablus.version }],
    ['get', `/admin/reps/${nablus.id}/candidates?side=driver`], ['post', `/admin/reps/${nablus.id}/accounts`, { side: 'driver', accountId: String(one._id) }],
    ['post', `/admin/reps/${nablus.id}/accounts/${link._id}/remove`, { reason: 'تجربة' }], ['post', `/admin/reps/${nablus.id}/payments`, { amount: 1, left: 60, day: '2026-10-01' }],
    ['post', `/admin/reps/${nablus.id}/payments/${link._id}/undo`, {}], ['post', `/admin/reps/${nablus.id}/invoices`, { month: '2026-09', again: true }],
  ]) {
    const res = await viewer[method](path, body); // eslint-disable-line no-await-in-loop
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.deepEqual([await RepPayment.countDocuments(), (await h.row(owner, nablus.id)).driverPercent], [0, 30]);
});

test('the staff log says who did what, without the secret address', async () => {
  const one = await h.driver({ fullName: 'أحمد سالم' });
  const rep = await repWith([[one, 'driver', '2026-09-01', '']], { name: 'سامر عودة' });
  await h.order(one, '2026-09-10', 200); await h.paid(one, '2026-09-20', 200);
  await pay(rep, { amount: 20, left: 60, day: '2026-10-01' }).expect(200);
  await owner.put(`/admin/reps/${rep.id}`, { name: 'سامر عودة', governorate: 'نابلس', driverPercent: 25, storePercent: 20, months: 6, version: rep.version }).expect(200);
  await owner.post(`/admin/reps/${rep.id}/link`, { version: rep.version + 1 }).expect(200);
  const StaffActivity = h.model('StaffActivity');
  for (const action of ['إضافة مندوب', 'إضافة حساب لمندوب', 'تسجيل دفعة لمندوب', 'تعديل مندوب', 'تجديد رابط مندوب']) {
    const entry = await h.logged({ action }); // eslint-disable-line no-await-in-loop
    assert.ok(entry, action);
    assert.equal(entry.target?.kind, 'rep', action);
    assert.equal(String(entry.target?.id), rep.id, action);
  }
  const { linkToken } = await h.model('FieldRep').findById(rep.id).lean();
  const all = JSON.stringify(await StaffActivity.find({}).lean());
  assert.ok(!all.includes(linkToken) && !all.includes(new URL(rep.link).pathname.slice(5)), 'the private address is not in the log');
  assert.match(all, /من «30%» إلى «25%»/);
});
