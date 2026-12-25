// «حساب المصاري»: the rules of the money, account by account
// (src/services/moneyLedger.js), and what the page's figures are made of
// (src/services/moneyAccount.js). The real writers are in
// integration/money-account.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET ||= 'swifora-money-ledger-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET ||= 'swifora-money-ledger-test-session-secret-2026-m7';

const { driverEvents, playAccount, storeEvents } = require('../src/services/moneyLedger');
const { moneyRange, moneyReport } = require('../src/services/moneyAccount');
const { entryInput } = require('../src/services/moneyEntries');
const { shareSteps, split, stepsWithin } = require('../src/services/moneyShare');

const day = (n, hour = 10) => Date.UTC(2026, 11, n, hour);
const commission = (n, amount, vat = 0) => ({ type: 'charge', kind: 'commission', at: day(n), amount, vat });
const insurance = (n, amount) => ({ type: 'charge', kind: 'insurance', at: day(n), amount });
const paid = (n, amount) => ({ type: 'payment', at: day(n), amount });

/** { row: [net, vat] } of one column. */
function sums(movements, col, only = () => true) {
  const out = {};
  movements.filter((move) => move.col === col && only(move)).forEach(({ row, net, vat }) => {
    out[row] ??= [0, 0];
    out[row][0] += net;
    out[row][1] += vat;
  });
  return Object.fromEntries(Object.entries(out).filter(([, [net, vat]]) => net !== 0 || vat !== 0));
}
const all = (rows) => Object.values(rows).reduce((sum, [net, vat]) => sum + net + vat, 0);
const owedAll = (owed) => Object.values(owed).reduce((sum, { net, vat }) => sum + net + vat, 0);

test('less than everything pays the insurance first, then the oldest commission with its VAT', () => {
  const { movements, owed } = playAccount([commission(1, 348, 48), insurance(2, 100), commission(3, 232, 32), paid(4, 400)], { due: 280 });
  // 100 of insurance, then 300 of the 348: its VAT goes with it, by its part.
  assert.deepEqual(sums(movements, 'received'), { insurance: [100, 0], commission: [259, 41] });
  assert.deepEqual(owed, { commission: { net: 41 + 200, vat: 7 + 32 } });
  assert.equal(owedAll(owed), 280);
});

test('a charge paid in many small parts gives exactly its VAT in the end', () => {
  const parts = Array.from({ length: 7 }, (_, index) => paid(2 + index, index === 6 ? 341 - 6 * 48 : 48));
  const { movements, owed } = playAccount([commission(1, 341, 47), ...parts], { due: 0 });
  assert.deepEqual(sums(movements, 'received'), { commission: [294, 47] });
  assert.deepEqual(owed, {});
});

test('money above what is owed waits, and moves to the next charges on their day: the day it was paid stays as it was', () => {
  const waiting = playAccount([commission(1, 200), paid(2, 500)], { due: -300 });
  assert.deepEqual(sums(waiting.movements, 'received'), { commission: [200, 0], credit: [300, 0] });
  assert.equal(waiting.waiting, 300);
  const later = playAccount([commission(1, 200), paid(2, 500), insurance(9, 100), commission(9, 250)], { due: 50 });
  assert.deepEqual(sums(later.movements, 'received', ({ at }) => at === day(2)), { commission: [200, 0], credit: [300, 0] });
  assert.deepEqual(sums(later.movements, 'received', ({ at }) => at === day(9)), { commission: [200, 0], insurance: [100, 0], credit: [-300, 0] });
  assert.deepEqual(sums(later.movements, 'received'), { commission: [400, 0], insurance: [100, 0] });
  assert.equal(owedAll(later.owed), 50);
});

test('a compensation comes out of the insurance money; the platform pays its own', () => {
  // 50 owed for commission is settled by insurance money: nothing arrived.
  const fromInsurance = playAccount([commission(1, 50, 7), { type: 'compensation', at: day(2), amount: 80 }], { due: -30 });
  assert.deepEqual(sums(fromInsurance.movements, 'received'), { commission: [43, 7], insurance: [-50, 0] });
  assert.equal(all(sums(fromInsurance.movements, 'received')), 0);
  assert.equal(fromInsurance.waiting, 30);
  const byPlatform = playAccount([insurance(1, 40), commission(1, 50), { type: 'platform', at: day(2), amount: 60 }, paid(3, 30)], { due: 0 });
  assert.deepEqual(sums(byPlatform.movements, 'received'), { insurance: [40, 0], commission: [50, 0], platform: [-60, 0] });
});

test('«تصفير» forgives the commission still owed, on its own day, and not the insurance', () => {
  const events = driverEvents({
    // Forgiven: the order holds no commission now, its row says what it was.
    resets: [{ at: new Date(day(5)), adjustment: -3, orders: [{ at: new Date(day(1)), amount: 5.8, vat: 0.8 }] }],
    insurance: [{ kind: 'collected', amount: 2, at: new Date(day(2)), orderId: 'a' }],
    payments: [{ paidAt: new Date(day(3)), amount: 3 }],
  });
  // He owed 5.80 + 2, paid 3, and 2.80 was forgiven: 2 are left.
  const { movements, owed } = playAccount(events, { due: 200 });
  assert.equal(owedAll(owed), 200);
  assert.deepEqual(sums(movements, 'received'), { insurance: [200, 0], commission: [86, 14] });
  assert.equal(all(sums(movements, 'charged')), 500);
  assert.equal(sums(movements, 'charged', ({ at }) => at === day(5)).commission, undefined);
});

test('«تصفير» after a compensation paid the commission: it is the driver’s again, whoever gave it', () => {
  const reset = (n, amount) => ({ type: 'waive', at: day(n), amount });
  for (const type of ['compensation', 'platform']) {
    const { movements, owed, waiting } = playAccount([{ type, at: day(1), amount: 900 }, commission(2, 580, 80), reset(5, 580)], { due: -900 });
    assert.deepEqual([sums(movements, 'received'), owed, waiting], [{}, {}, 900], type);
    assert.deepEqual(sums(movements, 'charged'), { [type === 'platform' ? 'platform' : 'insurance']: [-900, 0] }, type);
    // The days before the reset keep what they said.
    assert.deepEqual(sums(movements, 'received', ({ at }) => at < day(5)).commission, [500, 80], type);
  }
  // A part of the order was still owed, and insurance came meanwhile: what
  // comes back to him pays it first.
  const mixed = playAccount([{ type: 'compensation', at: day(1), amount: 300 }, commission(2, 580, 80), insurance(3, 200), reset(5, 580)], { due: -100 });
  assert.deepEqual([sums(mixed.movements, 'received'), mixed.owed, mixed.waiting], [{}, {}, 100]);
  assert.equal(sums(mixed.movements, 'charged').manual, undefined);
  // What a payment closed since is closed: only the new order comes back.
  const paidSince = playAccount([{ type: 'compensation', at: day(1), amount: 300 }, commission(2, 580, 80), paid(3, 280), commission(4, 580, 80), reset(5, 580)], { due: 0 });
  assert.deepEqual(sums(paidSince.movements, 'received'), { commission: [500, 80], insurance: [-300, 0] });
  assert.equal(paidSince.waiting, 0);
});

test('a due typed by hand is its own row, and what no row explains is «فروقات قديمة»', () => {
  const up = playAccount([commission(1, 100), { type: 'setDue', at: day(2), from: 100, to: 160 }, paid(3, 120)], { due: 40 });
  assert.deepEqual(sums(up.movements, 'received'), { commission: [100, 0], manual: [20, 0] });
  const down = playAccount([commission(1, 100), { type: 'setDue', at: day(2), from: 100, to: 30 }], { due: 30 });
  assert.deepEqual(sums(down.movements, 'charged'), { commission: [100, 0], manual: [-70, 0] });
  // Money was waiting for him: his page said 0.
  const credit = playAccount([paid(1, 50), { type: 'setDue', at: day(2), from: 0, to: 20 }], { due: 20 });
  assert.equal(owedAll(credit.owed), 20);

  // The change itself is kept: right whatever was cancelled since.
  const known = playAccount([paid(1, 1100), { type: 'setDue', at: day(2), from: 0, to: 300, by: 820 }], { due: -280 });
  assert.deepEqual([sums(known.movements, 'charged'), known.owed, known.waiting], [{ manual: [820, 0] }, {}, 280]);

  const more = playAccount([commission(1, 100), paid(2, 130)], { due: 25 });
  assert.deepEqual(more.owed, { old: { net: 25, vat: 0 } });
  assert.deepEqual(sums(more.movements, 'received'), { commission: [100, 0], old: [30, 0] });
  // Marked paid with no payment kept: settled, and the difference is seen.
  const marked = playAccount([commission(1, 100), commission(8, 40)], { due: 40, settledUntil: day(5) });
  assert.deepEqual(marked.owed, { commission: { net: 40, vat: 0 } });
  assert.deepEqual(sums(marked.movements, 'charged'), { commission: [140, 0], old: [-100, 0] });
  const less = playAccount([commission(1, 100)], { due: 90 });
  assert.deepEqual(less.owed, { commission: { net: 100, vat: 0 }, old: { net: -10, vat: 0 } });
});

test('a store line given back comes off its own order, and its payment waits', () => {
  const at = (n) => new Date(day(n));
  const lines = [
    { _id: '1', kind: 'commission', amount: 5.8, vat: 0.8, at: at(1), storeOrderId: 'aaaaaaaaaaaaaaaa00000001' },
    { _id: '2', kind: 'insurance', amount: 1, at: at(1), storeOrderId: 'aaaaaaaaaaaaaaaa00000001' },
    { _id: '3', kind: 'commission', amount: 11.6, vat: 1.6, at: at(2), storeOrderId: 'aaaaaaaaaaaaaaaa00000002' },
    { _id: '4', kind: 'payment', amount: -18.4, at: at(3) },
    { _id: '5', kind: 'adjustment', amount: -5.8, vat: -0.8, at: at(4), note: 'إرجاع عمولة طلب #00000001 لم يتم (دُفعت سابقاً)' },
    { _id: '6', kind: 'adjustment', amount: -1, at: at(4), note: 'إرجاع تأمين طلب #00000001 لم يتم (دُفع سابقاً)' },
    // Typed by the team, in the same words: its own row.
    { _id: '7', kind: 'adjustment', amount: 3, at: at(5), note: 'إرجاع عمولة طلب #00000002', adminId: 'boss' },
  ];
  const { movements, owed } = playAccount(storeEvents(lines), { due: -380 });
  assert.deepEqual(sums(movements, 'charged'), { commission: [1000, 160], manual: [300, 0] });
  assert.deepEqual(sums(movements, 'received'), { commission: [1000, 160], manual: [300, 0], credit: [380, 0] });
  assert.deepEqual(owed, {});
});

test('any mix of events: received is exactly the payments, and owed is what the account owes', () => {
  let seed = 7;
  const random = (max) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
  for (let round = 0; round < 400; round += 1) {
    const events = [];
    let due = 0;
    for (let step = 0; step < 30; step += 1) {
      const amount = 1 + random(900);
      const at = day(1) + step * 1000;
      const type = ['charge', 'charge', 'charge', 'payment', 'compensation', 'platform', 'discount', 'setDue', 'waive'][random(9)];
      if (type === 'charge') {
        const kind = ['commission', 'subscription', 'insurance'][random(3)];
        events.push({ type, kind, at, amount, vat: kind === 'commission' ? Math.round(amount * 0.138) : 0 });
        due += amount;
      } else if (type === 'setDue') {
        events.push({ type, at, from: Math.max(0, due), to: amount });
        due = amount;
      } else {
        events.push({ type, at, amount });
        due -= amount;
      }
    }
    const unexplained = [0, 0, 137, -58][random(4)];
    const { movements, owed, waiting } = playAccount(events, { due: due + unexplained, settledUntil: random(2) ? day(1) + 9000 : null });
    const payments = events.filter((event) => event.type === 'payment').reduce((sum, event) => sum + event.amount, 0);
    assert.equal(all(sums(movements, 'received')), payments, `round ${round}`);
    assert.equal(owedAll(owed), Math.max(0, due + unexplained), `round ${round}`);
    assert.equal(all(sums(movements, 'charged')) - payments + waiting, owedAll(owed), `round ${round}`);
    assert.ok(Number.isInteger(waiting) && movements.every(({ net, vat }) => Number.isInteger(net) && Number.isInteger(vat)));
  }
});

// ---- The page's figures ---------------------------------------------------------

const NOW = new Date('2026-12-24T12:00:00Z');
const NO_VAT_WORDS = { commission: [], subscription: [] };

function reportOf({ events = [], due = null, query = { range: 'month' }, refunds = [], entries = [], changes = [], givenBack = [], wallets = 0 }) {
  const account = { side: 'driver', gone: false, ...playAccount(events, { due }) };
  const movements = account.movements.map((move) => ({ ...move, side: 'driver' }));
  return moneyReport({
    range: moneyRange(query, NOW).range,
    ledger: { accounts: [account], movements, givenBack, wallets, vatPercents: NO_VAT_WORDS },
    refunds,
    entries,
    share: { steps: shareSteps(changes) },
  });
}

test('the net: without the insurance, the VAT and what went out, and split to the agora', () => {
  const report = reportOf({
    events: [insurance(1, 40520), commission(1, 49880, 6880), { type: 'charge', kind: 'subscription', at: day(1), amount: 79600 }, paid(2, 170000)],
    due: 0,
    refunds: [{ amount: 45, at: new Date(day(3)) }],
    entries: [{ kind: 'expense', day: '2026-12-05', amount: 100.01 }, { kind: 'withdrawal', day: '2026-12-06', amount: 50 }, { kind: 'addition', day: '2026-12-07', amount: 20 }],
    givenBack: [{ at: day(4), amount: 520 }, { at: Date.UTC(2026, 10, 4), amount: 9900 }],
    wallets: 12345,
  });
  assert.deepEqual(report.squares, {
    received: 1700, insurance: 400, insuranceReceived: 405.2, insuranceGivenBack: 5.2, wallets: 123.45, without: 1294.8, vat: 68.8,
  });
  assert.deepEqual(report.net.parts, {
    received: 1294.8, vat: -68.8, refunds: -45, platform: 0, expense: -100.01, withdrawal: -50, addition: 20,
  });
  assert.equal(report.net.total, 1050.99);
  assert.equal(Math.round((report.net.owner + report.net.partner) * 100), 105099);
  assert.deepEqual([report.net.owner, report.net.partner], [525.5, 525.49]);
  assert.deepEqual(report.totals.map((row) => [row.key, row.received]), [['without', 1294.8], ['insurance', 405.2], ['total', 1700]]);
  // Nothing in the four rows that only sometimes say something.
  assert.deepEqual(report.rows.map((row) => row.key), ['driverCommission', 'storeCommission', 'driverSubscription', 'storeSubscription', 'commissionVat', 'subscriptionVat']);
});

test('what the platform gave away comes off the net once', () => {
  // He owed 10 and 5 of insurance; the platform took 5 off, he paid 10.
  const report = reportOf({ events: [insurance(1, 500), commission(1, 1000), { type: 'platform', at: day(2), amount: 500 }, paid(3, 1000)], due: 0 });
  assert.equal(report.squares.received, 10);
  assert.equal(report.squares.insurance, 5);
  assert.equal(report.squares.without, 5);
  assert.deepEqual([report.net.parts.received, report.net.parts.platform, report.net.total], [10, -5, 5]);
});

test('each day keeps its percent, and a loss is split as it is', () => {
  const changes = [{ fromDay: '2026-12-10', percent: 60 }, { fromDay: '2026-12-20', percent: 0 }];
  const report = reportOf({
    events: [commission(1, 1000), paid(9, 400), paid(10, 100), paid(21, 500)],
    due: 0,
    changes,
    // The night before the change, in Palestine: still the old percent.
    entries: [{ kind: 'expense', day: '2026-12-09', amount: 1 }],
    refunds: [{ amount: 1, at: new Date('2026-12-19T22:30:00Z') }],
  });
  // 3.00 at 50%, 1.00 at 60%, 4.00 (after the refund of that day) at 0%.
  assert.deepEqual([report.net.total, report.net.owner, report.net.partner], [8, 2.1, 5.9]);
  assert.deepEqual(report.net.percents, [{ percent: 50, fromDay: '' }, { percent: 60, fromDay: '2026-12-10' }, { percent: 0, fromDay: '2026-12-20' }]);
  const loss = reportOf({ entries: [{ kind: 'expense', day: '2026-12-02', amount: 10.01 }] });
  assert.deepEqual([loss.net.total, loss.net.owner, loss.net.partner], [-10.01, -5.01, -5]);
});

test('a percent put back the same day is no change', () => {
  assert.deepEqual(shareSteps([{ fromDay: '2026-12-24', percent: 60 }, { fromDay: '2026-12-24', percent: 50 }]), [{ fromDay: '', percent: 50 }]);
  assert.deepEqual(shareSteps([{ fromDay: '2026-12-01', percent: 60 }, { fromDay: '2026-12-10', percent: 60 }, { fromDay: '2026-12-20', percent: 50 }]).map((step) => step.fromDay), ['', '2026-12-01', '2026-12-20']);
});

test('a change of the percent counts from its day, over the later ones it was written after', () => {
  assert.deepEqual(shareSteps([{ fromDay: '2026-12-10', percent: 40 }, { fromDay: '2026-12-01', percent: 70 }]), [{ fromDay: '', percent: 50 }, { fromDay: '2026-12-01', percent: 70 }]);
  const steps = shareSteps([{ fromDay: '2026-11-01', percent: 40 }, { fromDay: '2026-12-10', percent: 70 }]);
  assert.deepEqual(stepsWithin(steps, '2026-12-01', '2026-12-09').map((step) => step.percent), [40]);
  assert.deepEqual(stepsWithin(steps, '', '2026-12-24').map((step) => step.percent), [50, 40, 70]);
  for (const [net, percent] of [[1, 50], [-1, 50], [101, 33.33], [999, 0], [999, 100], [-777, 12.5]]) {
    const { owner, partner } = split(net, percent);
    assert.equal(owner + partner, net);
    assert.ok(Math.abs(owner - (net * percent) / 100) <= 0.5);
  }
});

test('the periods are Palestine days, and «من البداية» has no first one', () => {
  assert.deepEqual(moneyRange({ range: 'all' }, NOW).range, { key: 'all', fromDay: '', toDay: '2026-12-24', days: null, from: null, to: null });
  const { range } = moneyRange({ range: 'lastMonth' }, NOW);
  assert.deepEqual([range.fromDay, range.toDay, range.from.toISOString()], ['2026-11-01', '2026-11-30', '2026-10-31T22:00:00.000Z']);
  assert.ok(moneyRange({ from: '2026-12-09', to: '2026-12-01' }, NOW).error);
  // An old difference has no day: it is in the first month with money, so
  // that the months together are always «من البداية».
  const old = { events: [commission(1, 100)], due: 150 };
  assert.equal(reportOf(old).totals[2].charged, 1.5);
  assert.equal(reportOf({ ...old, query: { from: '2026-12-02', to: '2026-12-24' } }).totals[2].charged, 0);
  assert.equal(reportOf({ ...old, query: { range: 'all' } }).totals[2].charged, 1.5);
  assert.equal(reportOf(old).totals[2].owed, 1.5);
});

test('what is typed for an entry is checked', () => {
  const good = { amount: '12.50', purpose: 'ads', day: '2026-12-01', payVia: 'cash', note: '  حملة   العيد ' };
  assert.deepEqual(entryInput('expense', good, NOW), { amount: 12.5, purpose: 'ads', purposeText: '', day: '2026-12-01', payVia: 'cash', note: 'حملة العيد' });
  assert.equal(entryInput('expense', { ...good, day: '' }, NOW).day, '2026-12-24');
  assert.equal(entryInput('withdrawal', { ...good, purposeText: 'سلفة' }, NOW).purpose, '');
  const refused = (kind, change) => assert.throws(() => entryInput(kind, { ...good, ...change }, NOW), (error) => error.status === 400, JSON.stringify(change));
  assert.equal(entryInput('expense', { ...good, amount: '1500' }, NOW).amount, 1500);
  // «1,500» as the number box leaves it is not one and a half.
  for (const amount of [0, -5, 0.001, 12.345, 1000000.01, '', 'x', null, NaN, Infinity, '1e9', '1e3', '0x10', '1,500', '1.500', '1.50000', '.']) refused('expense', { amount });
  for (const day of ['2026-12-25', '2023-12-31', '2026-02-30', '24/12/2026', 5]) refused('expense', { day });
  for (const purpose of ['', 'x', 'constructor', 'other']) refused('expense', { purpose });
  refused('addition', {});
  refused('withdrawal', { purposeText: 'س' });
  refused('addition', { purposeText: 'س'.repeat(61) });
  refused('expense', { payVia: 'gold' });
  refused('expense', { note: 'س'.repeat(301) });
});

test('a store that delivers itself: its commission is commission, taken off and charged again in its own words', () => {
  const id = 'aaaaaaaaaaaaaaaa12345678';
  const rows = [
    { kind: 'own_delivery', storeOrderId: id, at: new Date(day(1)), amount: 1.16, vat: 0.16, note: 'توصيل بنفسك' },
    { kind: 'adjustment', at: new Date(day(2)), amount: -1.16, vat: -0.16, note: 'إرجاع توصيل بنفسك، طلب #12345678 لم يتم (دُفع سابقاً)' },
    { kind: 'adjustment', at: new Date(day(3)), amount: 1.16, vat: 0.16, note: 'توصيل بنفسك، طلب #12345678: رجع الطلب بعد إلغائه' },
  ];
  const charged = (count) => sums(playAccount(storeEvents(rows.slice(0, count)), { due: [116, 0, 116][count - 1] }).movements, 'charged');
  assert.deepEqual([charged(1), charged(2), charged(3)], [{ commission: [100, 16] }, {}, { commission: [100, 16] }]);
});
