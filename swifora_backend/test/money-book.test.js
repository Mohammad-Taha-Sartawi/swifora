// The closed months of «حساب المصاري» (src/services/moneyBook.js) over the
// page's own figures (moneyAccount.moneyReport): a closed month never moves,
// a later change of it is counted once, and the months together are always
// «من البداية», to the agora, in every line and in both shares.
const test = require('node:test');
const assert = require('node:assert/strict');

const { firstDay, lastDay, monthOf, monthsBetween } = require('../src/services/calendarMonth');
const { closeFirst, moneyRange, moneyReport, monthCheck, openBook } = require('../src/services/moneyAccount');
const { keptMonths } = require('../src/services/moneyBook');
const { shareSteps } = require('../src/services/moneyShare');

const NOW = new Date('2027-03-20T10:00:00Z');
const TODAY = '2027-03-20';
const at = (day, hour = 10) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
const move = (day, col, row, net, vat = 0, side = 'driver') => ({ at: day && at(day), col, row, net, vat, side });

/** An account of the platform, the months he closed, and the page over them. */
function platform({ movements = [], entries = [], refunds = [], givenBack = [], changes = [] } = {}) {
  const now = { movements, entries, refunds, givenBack, changes, owed: 0 };
  const closings = [];
  const money = () => ({
    today: TODAY,
    closings,
    ledger: {
      accounts: [{ side: 'driver', gone: false, owed: { commission: { net: now.owed, vat: 0 } }, waiting: 0 }],
      movements: now.movements,
      givenBack: now.givenBack,
      wallets: 0,
      vatPercents: { commission: [16], subscription: [] },
    },
    refunds: now.refunds,
    entries: now.entries,
    share: { steps: shareSteps(now.changes) },
  });
  const report = (query) => moneyReport({ range: moneyRange(query, NOW).range, ...money() });
  return {
    now,
    closings,
    report,
    month: (month) => report({ month }),
    close(month) {
      const book = openBook(money());
      assert.equal(closeFirst(book, month), '', `${month} is next`);
      const { ledger } = money();
      const stood = { owed: [{ row: 'commission', side: 'driver', net: now.owed, vat: 0 }], gone: 0, waiting: 0, wallets: 0, vatPercents: ledger.vatPercents };
      closings.push(...structuredClone(keptMonths(book, book.steps, month)).map((kept) => ({ ...kept, stood, at: NOW, adminName: 'صاحب' })));
    },
    open: () => closings.pop(),
    check: (month) => monthCheck(openBook(money()), month),
    before: (month) => closeFirst(openBook(money()), month),
  };
}

const cents = (value) => Math.round(value * 100);
/** Every figure of a report that adds up over the months, in agorot. */
function figures({ squares, net, rows, totals }) {
  const all = { ownerShare: net.owner, partnerShare: net.partner, net: net.total };
  for (const key of ['received', 'insurance', 'insuranceReceived', 'insuranceGivenBack', 'without', 'vat']) all[`square ${key}`] = squares[key];
  for (const [key, value] of Object.entries(net.parts)) all[`part ${key}`] = value;
  for (const { key, charged, received } of [...rows, ...totals]) { all[`${key} charged`] = charged; all[`${key} received`] = received; }
  return Object.fromEntries(Object.entries(all).map(([key, value]) => [key, cents(value)]).filter(([, value]) => value !== 0));
}
function sum(reports) {
  const all = {};
  reports.forEach((report) => Object.entries(figures(report)).forEach(([key, value]) => { all[key] = (all[key] || 0) + value; }));
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== 0));
}
/** The months together are «من البداية», and that is what the accounts say now. */
function addsUp(page, first, say = '') {
  const months = monthsBetween(first, monthOf(TODAY));
  assert.deepEqual(sum(months.map(page.month)), figures(page.report({ range: 'all' })), say);
  const received = page.now.movements.filter((row) => row.col === 'received').reduce((total, row) => total + row.net + row.vat, 0);
  assert.equal(cents(page.report({ range: 'all' }).squares.received), received, `${say}: nothing lost`);
}

test('a closed month keeps its figures, and what changes in it is counted once in the first open month', () => {
  const page = platform({
    movements: [
      move('2027-01-05', 'charged', 'commission', 1000, 160), move('2027-01-20', 'received', 'commission', 1000, 160),
      move('2027-02-05', 'charged', 'commission', 500, 80), move('2027-02-06', 'received', 'commission', 500, 80),
    ],
    entries: [{ kind: 'expense', day: '2027-01-10', amount: 4 }],
  });
  page.now.owed = 700;
  page.close('2027-01');
  const january = page.month('2027-01');
  assert.deepEqual([january.net.total, january.month.closed.byName, january.changed], [6, 'صاحب', null]);

  // A paid order of January is cancelled in March.
  page.now.owed = 0;
  page.now.movements = [
    move('2027-01-05', 'charged', 'commission', 600, 96), move('2027-01-20', 'received', 'commission', 600, 96), move('2027-01-20', 'received', 'credit', 464),
    ...page.now.movements.slice(2),
  ];
  const after = page.month('2027-01');
  const { changed, ...kept } = after;
  const { changed: none, ...was } = january;
  assert.deepEqual(kept, was, 'what was owed then too');
  assert.deepEqual(changed.rows, [
    { key: 'driverCommission', charged: -4, received: -4 }, { key: 'commissionVat', charged: -0.64, received: -0.64 }, { key: 'credit', charged: 0, received: 4.64 },
  ]);
  assert.equal(changed.net, 0.64);
  assert.deepEqual(changed.countedIn, [{ month: '2027-02', name: 'شباط 2027', net: 0.64 }]);
  const february = page.month('2027-02');
  assert.deepEqual(february.carried.map(({ month, net }) => [month, net]), [['2027-01', 0.64]]);
  assert.equal(february.net.total, 5.64);
  assert.equal(page.month('2027-03').net.total, 0);
  addsUp(page, '2027-01');
});

test('each month closed later keeps the difference it took; a new one goes to the next open month', () => {
  const page = platform({ movements: [move('2027-01-05', 'received', 'manual', 1000), move('2027-02-05', 'received', 'manual', 700)] });
  page.close('2027-01');
  page.now.movements = [move('2027-01-05', 'received', 'manual', 900), move('2027-02-05', 'received', 'manual', 700)];
  assert.equal(page.month('2027-02').net.total, 6);
  page.close('2027-02');
  assert.deepEqual([page.month('2027-02').net.total, page.month('2027-03').net.total], [6, 0], 'counted once');
  page.now.movements = [move('2027-01-05', 'received', 'manual', 850), move('2027-02-05', 'received', 'manual', 1000)];
  assert.deepEqual([page.month('2027-01').net.total, page.month('2027-02').net.total, page.month('2027-03').net.total], [10, 6, 2.5]);
  assert.deepEqual(page.month('2027-01').changed.countedIn.map(({ month, net }) => [month, net]), [['2027-02', -1], ['2027-03', -0.5]]);
  assert.deepEqual(page.month('2027-02').changed.countedIn.map(({ month, net }) => [month, net]), [['2027-03', 3]]);
  addsUp(page, '2027-01');

  // Opened again: the differences wait in it, and it can be closed anew.
  page.open();
  assert.deepEqual([page.month('2027-02').net.total, page.month('2027-03').net.total], [8.5, 0]);
  addsUp(page, '2027-01');
  page.open();
  assert.deepEqual([page.month('2027-01').net.total, page.month('2027-01').changed], [8.5, null]);
  addsUp(page, '2027-01');
});

test('put back as it was: no difference is left', () => {
  const movements = [move('2027-01-05', 'received', 'manual', 1000)];
  const page = platform({ movements });
  page.close('2027-01');
  page.now.movements = [];
  assert.equal(page.month('2027-02').net.total, -10);
  page.now.movements = movements;
  assert.deepEqual([page.month('2027-02').net.total, page.month('2027-01').changed, page.month('2027-02').carried], [0, null, []]);
});

test('a part of a closed month is of the kept days, and the difference is on the first open day', () => {
  const page = platform({ movements: [move('2027-01-05', 'received', 'manual', 1000), move('2027-01-25', 'received', 'manual', 300)] });
  page.close('2027-01');
  page.now.movements = [];
  assert.equal(page.report({ from: '2027-01-20', to: '2027-01-31' }).net.total, 3);
  assert.equal(page.report({ from: '2027-01-20', to: '2027-02-01' }).net.total, -10);
  assert.equal(page.report({ from: '2027-02-02', to: '2027-02-28' }).net.total, 0);
  assert.equal(page.report({ range: 'all' }).net.total, 0);
});

test('the percent of a closed month stays, whatever is written after it', () => {
  const page = platform({ movements: [move('2027-01-05', 'received', 'manual', 1000), move('2027-02-05', 'received', 'manual', 1000)], changes: [{ fromDay: '2027-01-01', percent: 60 }] });
  page.close('2027-01');
  page.now.changes = [{ fromDay: '2027-01-01', percent: 10 }];
  const [january, february] = [page.month('2027-01'), page.month('2027-02')];
  assert.deepEqual([january.net.owner, january.net.percents.map(({ percent }) => percent)], [6, [60]]);
  assert.deepEqual([february.net.owner, february.net.percents.map(({ percent }) => percent)], [1, [10]]);
  assert.deepEqual(page.report({ range: 'all' }).net.percents, [{ percent: 50, fromDay: '' }, { percent: 60, fromDay: '2027-01-01' }, { percent: 10, fromDay: '2027-02-01' }]);
  addsUp(page, '2027-01');
});

test('closing a month changes no percent: not of the days before the first one, nor of «من البداية»', () => {
  const page = platform({ movements: [move('2027-01-05', 'received', 'manual', 1000)], changes: [{ fromDay: '2026-12-20', percent: 60 }, { fromDay: '2027-01-10', percent: 70 }] });
  const queries = [{ from: '2026-12-01', to: '2026-12-10' }, { from: '2026-12-15', to: '2026-12-31' }, { month: '2027-01' }, { range: 'all' }];
  const percents = () => queries.map((query) => page.report(query).net.percents.map(({ percent }) => percent));
  const seen = percents();
  assert.deepEqual(seen, [[50], [50, 60], [60, 70], [50, 60, 70]]);
  page.close('2027-01');
  assert.deepEqual(percents(), seen);
  page.close('2027-02');
  assert.deepEqual(percents(), seen);
});

test('months close in their order, the empty ones with the next, and what has no day is in the first', () => {
  const page = platform({ movements: [move(null, 'charged', 'old', 150), move('2026-11-05', 'received', 'manual', 1000), move('2027-01-05', 'received', 'manual', 500)] });
  assert.equal(page.month('2026-11').totals[2].charged, 1.5);
  assert.equal(page.before('2027-01'), '2026-11');
  assert.equal(page.month('2027-01').month.closeFirst, '2026-11');
  assert.equal(page.month('2026-10').month.canClose, false, 'before any money');
  assert.equal(page.month('2027-03').month.canClose, false, 'not over');
  page.close('2026-11');
  assert.equal(page.before('2027-01'), '', 'December has nothing');
  page.close('2027-01');
  assert.deepEqual(page.closings.map(({ month }) => month), ['2026-11', '2026-12', '2027-01']);
  // Something of December turns up: nothing is lost there either.
  page.now.movements.push(move('2026-12-09', 'received', 'manual', 77));
  assert.deepEqual([page.month('2026-12').net.total, page.month('2026-12').changed.net, page.month('2027-02').net.total], [0, 0.77, 0.77]);
  assert.equal(page.before('2027-02'), '');
  assert.equal(page.before('2027-03'), '2027-02', 'the difference alone makes a month to close');
  addsUp(page, '2026-11');
});

test('the check changes with any figure of the month or its percent, and with nothing else', () => {
  const page = platform({ movements: [move('2027-01-05', 'received', 'manual', 1000)] });
  const seen = page.check('2027-01');
  page.now.movements.push(move('2027-02-01', 'received', 'manual', 5));
  page.now.owed = 9;
  assert.equal(page.check('2027-01'), seen);
  page.now.movements.push(move('2027-01-31', 'received', 'manual', 1));
  assert.notEqual(page.check('2027-01'), seen);
  page.now.movements.pop();
  page.now.changes = [{ fromDay: '2027-01-15', percent: 70 }];
  assert.notEqual(page.check('2027-01'), seen);
});

test('80 random histories: closed months never move, and the months are always the whole', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const months = ['2026-12', '2027-01', '2027-02', '2027-03'];
  const anyDay = (from = 0) => {
    const month = months[from + random(months.length - from)];
    const day = 1 + random(month === '2027-03' ? 20 : Number(lastDay(month).slice(8)));
    return `${month}-${String(day).padStart(2, '0')}`;
  };
  const rows = ['commission', 'insurance', 'subscription', 'platform', 'credit', 'manual'];
  const anyMove = () => move(random(12) ? anyDay() : null, random(2) ? 'charged' : 'received', rows[random(rows.length)], random(9000) - 3000, random(500), random(2) ? 'driver' : 'store');
  for (let round = 0; round < 80; round += 1) {
    const page = platform({
      movements: [move(firstDay('2026-12'), 'received', 'manual', 1), ...Array.from({ length: 12 }, anyMove)],
      entries: Array.from({ length: 4 }, () => ({ kind: ['expense', 'withdrawal', 'addition'][random(3)], day: anyDay(), amount: random(9999) / 100 })),
      refunds: [{ at: new Date(at(anyDay())), amount: random(999) / 100 }],
      givenBack: [{ at: at(anyDay()), amount: random(900) }],
      changes: [{ fromDay: anyDay(), percent: random(10001) / 100 }],
    });
    const kept = new Map();
    for (let step = 0; step < 14; step += 1) {
      const next = months[page.closings.length];
      const act = random(6);
      if (act === 0 && next < '2027-03') {
        const seen = page.month(next);
        page.close(next);
        kept.set(next, figures(seen));
      } else if (act === 1 && page.closings.length) kept.delete(page.open().month);
      else if (act === 2) page.now.movements.splice(1 + random(page.now.movements.length - 1), 1);
      else if (act === 3) page.now.refunds = random(2) ? [] : [{ at: new Date(at(anyDay())), amount: random(999) / 100 }];
      else if (act === 4) page.now.changes.push({ fromDay: page.closings.length ? anyDay(page.closings.length) : anyDay(), percent: random(101) });
      else page.now.movements.push(anyMove());
      kept.forEach((was, month) => assert.deepEqual(figures(page.month(month)), was, `round ${round}, ${month} moved`));
      addsUp(page, '2026-12', `round ${round}, step ${step}`);
      page.closings.forEach(({ month }, index) => {
        const { changed } = page.month(month);
        if (changed) assert.equal(changed.countedIn.reduce((total, { net }) => total + cents(net), 0), cents(changed.net), `round ${round}: ${index}`);
      });
    }
  }
});
