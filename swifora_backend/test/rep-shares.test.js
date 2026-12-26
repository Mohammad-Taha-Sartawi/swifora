// The reps' shares (services/repShares.js), worked out by hand beside each
// figure: scratch notes of the owner's design are in its head.
const test = require('node:test');
const assert = require('node:assert/strict');
const { playAccount, driverEvents, storeEvents } = require('../src/services/moneyLedger');
const { addMonths, percentOf, repBooks } = require('../src/services/repShares');

const at = (day, hour = 10) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);
const ID = 'a'.repeat(24);
const TERMS = [{ at: at('2026-08-01'), driverPercent: 30, storePercent: 20, months: 6 }];
const linkOf = (extra = {}) => ({ _id: 'l1', repId: 'r1', side: 'driver', accountId: ID, from: at('2026-09-01'), until: null, free: [], ...extra });
const order = (day, net, vat = 0) => ({ at: at(day), amount: (net * 100 + vat * 100) / 100, vat });
const paid = (day, amount) => ({ paidAt: at(day, 12), amount });

/** The book of a rep with one driver, from the driver's stored rows. */
function book(rows, { link = {}, terms = TERMS, payments = [], id = ID } = {}) {
  const account = { side: 'driver', id, ...playAccount(driverEvents(rows)) };
  return repBooks({ reps: [{ _id: 'r1', terms }], links: [linkOf({ accountId: id, ...link })], payments, accounts: [account] }).get('r1');
}

test('only what was received counts, split over the orders in their order', () => {
  // 10.00 + VAT 1.60, 1.00 of insurance; he pays 7.30: 1.00 insurance, 6.30 of the order.
  const rows = {
    orders: [order('2026-09-10', 10, 1.6)],
    insurance: [{ kind: 'collected', amount: 1, at: at('2026-09-10'), orderId: 'o1' }],
    payments: [paid('2026-10-02', 7.3)],
  };
  const first = book(rows);
  // Of 6.30, VAT is round(1.60 x 6.30 / 11.60) = 0.87, so 5.43 x 30% = 1.63.
  assert.deepEqual([first.received(), first.earned()], [543, 163]);
  // The rest, 5.30: 4.57 without VAT; 10.00 x 30% = 3.00 in all.
  const all = book({ ...rows, payments: [...rows.payments, paid('2026-11-05', 5.3)] });
  assert.deepEqual([all.received(), all.earned(), all.earned('2026-11-01', '2026-11-30')], [1000, 300, 137]);
  // Nothing before it is paid.
  assert.equal(book({ ...rows, payments: [] }).earned(), 0);
});

test('money paid ahead counts when a later order uses it', () => {
  const shares = book({ orders: [order('2026-09-10', 20), order('2026-10-10', 30)], payments: [paid('2026-09-20', 100)] });
  assert.equal(shares.earned('2026-09-01', '2026-09-30'), 600);
  assert.equal(shares.earned('2026-10-01', '2026-10-31'), 900);
  assert.equal(shares.earned(), 1500);
});

test('forgiven, given as a gift, and typed by hand are not in it; paid out of the insurance is', () => {
  const orders = [order('2026-09-10', 20), order('2026-09-12', 30)];
  const gift = { kind: 'compensation', amount: 20, at: at('2026-09-15'), byPlatform: true };
  assert.equal(book({ orders, insurance: [gift] }).received(), 0);
  assert.equal(book({ orders, insurance: [{ ...gift, byPlatform: false }] }).received(), 2000);
  // «تصفير» of the second order, then the first is paid.
  assert.equal(book({ orders: [orders[0]], resets: [{ at: at('2026-09-13'), adjustment: 0, orders: [orders[1]] }], payments: [paid('2026-09-14', 20)] }).received(), 2000);
  // His due put up by 50 by hand: it is no commission.
  assert.equal(book({ orders: [orders[0]], changes: [{ at: at('2026-09-11'), from: 20, to: 70, by: 50 }], payments: [paid('2026-09-14', 70)] }).received(), 2000);
});

test('the charge decides whose it is: before he left stays his, paid later or not', () => {
  const link = { until: at('2026-11-14'), ended: { why: 'governorate', to: 'جنين' } };
  const rows = { orders: [order('2026-11-10', 40), order('2026-11-20', 60)], payments: [paid('2026-12-05', 100)] };
  const shares = book(rows, { link });
  assert.deepEqual([shares.received(), shares.earned('2026-12-01', '2026-12-31')], [4000, 1200]);
  // Before he was his: nothing, though it is paid after.
  assert.equal(book({ orders: [order('2026-08-20', 40)], payments: [paid('2026-09-05', 40)] }).received(), 0);
});

test('his months start after the free ones and last as many as he was promised', () => {
  const free = [{ at: at('2026-09-01'), from: null, until: at('2026-10-01') }];
  const link = { free };
  const window = book({}, { link }).links[0];
  assert.deepEqual([new Date(window.months.start), new Date(window.monthsEnd(Date.now()))], [at('2026-10-01'), at('2027-04-01')]);
  assert.deepEqual(['2026-09-15', '2026-10-02', '2027-04-02'].map((day) => window.state(at(day).getTime())), ['free', 'on', 'over']);
  const rows = { orders: [order('2027-03-31', 10), order('2027-04-02', 10)], payments: [paid('2027-04-03', 20)] };
  assert.equal(book(rows, { link }).received(), 1000);
  // Made longer while it runs, shorter, or ended: only the start moves.
  const moved = (change) => book({}, { link: { free: [...free, change] } }).links[0].months.start;
  assert.equal(moved({ at: at('2026-09-20'), from: null, until: at('2026-10-11') }), at('2026-10-11').getTime());
  assert.equal(moved({ at: at('2026-09-20'), from: null, until: at('2026-09-25') }), at('2026-09-25').getTime());
  assert.equal(moved({ at: at('2026-09-20'), from: null, until: at('2026-09-20') }), at('2026-09-20').getTime());
});

test('free days the owner gives later push the end, and what was earned stays', () => {
  const free = [{ at: at('2026-11-01'), from: null, until: at('2026-11-11') }];
  // (The first line is the free days at the link: none.)
  const link = { free: [{ at: at('2026-09-01'), from: null, until: null }, ...free] };
  const shares = book({ orders: [order('2026-09-10', 10), order('2027-03-05', 10)], payments: [paid('2027-03-06', 20)] }, { link });
  // (The same hour there: the clock went back in between.)
  assert.equal(new Date(shares.links[0].monthsEnd(Date.now())).toISOString(), at('2027-03-11', 11).toISOString());
  assert.equal(shares.received(), 2000);
  assert.equal(shares.links[0].state(at('2026-11-05').getTime()), 'free');
  // Given after his months were over: nothing opens again.
  const late = { free: [{ at: at('2026-09-01'), until: null }, { at: at('2027-06-01'), until: at('2027-07-01') }] };
  assert.equal(new Date(book({}, { link: late }).links[0].monthsEnd(Date.now())).toISOString(), at('2027-03-01', 11).toISOString());
});

test('a changed percentage or number of months counts from the change on', () => {
  const terms = [...TERMS, { at: at('2026-10-01'), driverPercent: 10, storePercent: 5, months: 2 }];
  const rows = { orders: [order('2026-09-30', 100), order('2026-10-02', 100), order('2026-11-02', 100)], payments: [paid('2026-11-20', 300)] };
  const shares = book(rows, { terms });
  // 100 x 30% + 100 x 10%; the third is after two months.
  assert.equal(shares.earned(), 4000);
  assert.deepEqual(shares.links[0].between('2026-11-01', '2026-11-30').percents, [
    { percent: 30, received: 10000, share: 3000 }, { percent: 10, received: 10000, share: 1000 },
  ]);
  // More months than before: they open again from the change.
  const longer = [{ ...TERMS[0], months: 1 }, { ...TERMS[0], at: at('2026-11-01'), months: 6 }];
  assert.equal(book(rows, { terms: longer }).received(), 20000);
});

test('a subscription counts by its days', () => {
  const charge = { bookedAt: at('2026-10-01', 0), amount: 300, vat: 0, periodFrom: at('2026-10-01', 0), periodTo: at('2026-10-31', 0) };
  const rows = { charges: [charge], payments: [paid('2026-10-01', 300)] };
  assert.equal(book(rows).received(), 30000);
  // He left after 10 of its 30 days.
  assert.equal(book(rows, { link: { until: at('2026-10-11', 0) } }).received(), 10000);
  // 20 days at 30%, 10 at 60%.
  const terms = [...TERMS, { at: at('2026-10-21', 0), driverPercent: 60, storePercent: 20, months: 6 }];
  assert.equal(book(rows, { terms }).earned(), 6000 + 6000);
  // Its first ten days were free, and not in the amount: 200 is for the 20 after them; he left after ten of those.
  const link = { free: [{ at: at('2026-09-11', 0), from: null, until: at('2026-10-11', 0) }], until: at('2026-10-21', 0) };
  assert.equal(book({ charges: [{ ...charge, amount: 200 }], payments: [paid('2026-10-01', 200)] }, { link }).received(), 10000);
  // Charged before the account was his: never his, not even its last days.
  assert.equal(book(rows, { link: { from: at('2026-10-05') } }).received(), 0);
  // Free days given after a month already charged start when it ends.
  const after = { free: [{ at: at('2026-09-01'), until: null }, { at: at('2026-10-15'), from: at('2026-10-31', 0), until: at('2026-11-10', 0) }] };
  assert.equal(book(rows, { link: after }).received(), 30000);
});

test('the store pays by the store percentage, for its delivery too', () => {
  const lines = [
    { kind: 'commission', amount: 11.6, vat: 1.6, at: at('2026-09-10'), storeOrderId: 'x'.repeat(16) },
    { kind: 'own_delivery', amount: 1.16, vat: 0.16, at: at('2026-09-11'), storeOrderId: 'y'.repeat(16) },
    { kind: 'insurance', amount: 1, vat: 0, at: at('2026-09-11'), storeOrderId: 'y'.repeat(16) },
    { kind: 'payment', amount: -13.76, vat: 0, at: at('2026-09-20') },
  ];
  const account = { side: 'store', id: ID, ...playAccount(storeEvents(lines)) };
  const shares = repBooks({ reps: [{ _id: 'r1', terms: TERMS }], links: [linkOf({ side: 'store' })], payments: [], accounts: [account] }).get('r1');
  assert.deepEqual([shares.received(), shares.earned()], [1100, 220]);
});

test('periods add up to the whole, whatever is cut', () => {
  const days = Array.from({ length: 20 }, (_, index) => `2026-09-${String(index + 5).padStart(2, '0')}`);
  const rows = { orders: days.map((day) => order(day, 1.33)), payments: days.map((day) => paid(day, 1.33)) };
  const shares = book(rows, { terms: [{ ...TERMS[0], driverPercent: 33.33 }] });
  const pieces = days.map((day) => shares.earned(day, day));
  assert.equal(pieces.reduce((sum, value) => sum + value, 0), shares.earned());
  // 26.60 x 33.33% = 8.8658
  assert.equal(shares.earned(), 887);
  assert.equal(shares.earned('', '2026-09-10') + shares.earned('2026-09-11'), shares.earned());
  assert.deepEqual([percentOf(5, 30), percentOf(-5, 30), percentOf(1, 50), percentOf(-1, 50)], [2, -2, 1, -1]);
});

test('the invoice of the drawing: 98 this month, 32 before, 70 taken, 60 left', () => {
  const ids = ['1', '2', '3', '4', '5'].map((digit) => digit.repeat(24));
  const driver = (id, rows) => ({ side: 'driver', id, ...playAccount(driverEvents(rows)) });
  const accounts = [
    // 32 left from October: 106.67 x 30% = 32.00.
    driver(ids[0], { orders: [order('2026-10-12', 106.67), order('2026-11-02', 120)], payments: [paid('2026-10-20', 106.67), paid('2026-11-05', 120)] }),
    driver(ids[1], { orders: [order('2026-11-03', 100)], payments: [paid('2026-11-06', 100)] }),
    { side: 'store', id: ids[2], ...playAccount(storeEvents([{ kind: 'commission', amount: 116, vat: 16, at: at('2026-11-07') }, { kind: 'payment', amount: -116, at: at('2026-11-08') }])) },
    // Left on 14/11: 40 of before it, and 25 after it that are not his.
    driver(ids[3], { orders: [order('2026-11-10', 40), order('2026-11-20', 25)], payments: [paid('2026-11-25', 65)] }),
    driver(ids[4], {}),
  ];
  const free = (until) => [{ at: at('2026-09-01'), from: null, until: at(until) }];
  const links = [
    linkOf({ accountId: ids[0], from: at('2026-09-10'), free: free('2026-10-10') }),
    linkOf({ accountId: ids[1], from: at('2026-09-22'), free: free('2026-10-22') }),
    linkOf({ accountId: ids[2], side: 'store', from: at('2026-10-03'), free: free('2026-11-02') }),
    linkOf({ accountId: ids[3], from: at('2026-09-15'), free: free('2026-10-15'), until: at('2026-11-14') }),
    linkOf({ accountId: ids[4], from: at('2026-11-20'), free: free('2026-12-20') }),
  ];
  const payments = [{ repId: 'r1', amount: 70, day: '2026-11-30' }, { repId: 'r1', amount: 15, day: '2026-11-30', undoneAt: new Date() }];
  const shares = repBooks({ reps: [{ _id: 'r1', terms: TERMS }], links, payments, accounts }).get('r1');
  assert.deepEqual(shares.links.map((link) => link.between('2026-11-01', '2026-11-30')).map(({ received, share }) => [received, share]),
    [[12000, 3600], [10000, 3000], [10000, 2000], [4000, 1200], [0, 0]]);
  assert.deepEqual(shares.totals('2026-11-01', '2026-11-30'), { earned: 9800, before: 3200, taken: 7000, left: 6000 });
  assert.equal(shares.left(), 6000);
  assert.deepEqual(shares.links.map((link) => link.state(at('2026-11-30', 20).getTime())), ['on', 'on', 'on', 'left', 'free']);
});

test('free days given to an account that had none push the end only: the past stays his', () => {
  const rows = { orders: [order('2026-09-10', 100), order('2026-10-10', 100)], payments: [paid('2026-10-11', 200)] };
  // Linked without free days, with the line of that and without it.
  for (const start of [[{ at: at('2026-09-01'), from: null, until: null }], []]) {
    const later = [...start, { at: at('2026-11-01'), from: null, until: at('2026-11-06') }];
    assert.equal(book(rows, { link: { free: start } }).earned(), 6000);
    const shares = book(rows, { link: { free: later } });
    assert.equal(shares.earned(), 6000);
    assert.deepEqual(new Date(shares.links[0].months.start), at('2026-09-01'));
    assert.equal(shares.links[0].state(at('2026-11-03').getTime()), 'free');
  }
});

test('days still ahead of him keep their place when they are changed again', () => {
  // A month charged until 31/10; five days after it, then five more of them.
  const start = { at: at('2026-09-01'), from: null, until: null };
  const after = (day, until) => ({ at: at(day), from: at('2026-10-31', 0), until: at(until, 0) });
  const window = (free) => { const [link] = book({}, { link: { free } }).links; return [link.months.start, link.monthsEnd(Date.now()), link.state(at('2026-10-20').getTime())]; };
  assert.deepEqual(window([start, after('2026-10-10', '2026-11-05'), after('2026-10-12', '2026-11-10')]), window([start, after('2026-10-10', '2026-11-10')]));
  // Linked while the charged month runs: his months start at once.
  assert.equal(window([{ ...after('2026-10-05', '2026-11-05'), at: at('2026-09-01') }])[2], 'on');
});

test('his months are counted from the end of the free month, however late he got the account', () => {
  // Free until 10/10, his since 10/01: three of the six months are gone.
  const link = { from: at('2027-01-10'), countedFrom: at('2026-10-10'), free: [{ at: at('2027-01-10'), from: null, until: null }] };
  const rows = { orders: [order('2027-01-05', 10), order('2027-02-05', 10), order('2027-04-20', 10)], payments: [paid('2027-05-01', 30)] };
  const shares = book(rows, { link });
  assert.equal(shares.received(), 1000, 'only what was charged while it was his, inside his months');
  assert.equal(shares.links[0].state(at('2027-04-20').getTime()), 'over');
});

test('an account counts once, however often it came back; one given to him by mistake does not', () => {
  const link = (accountId, extra) => linkOf({ accountId, by: 'code', open: false, ended: { why: 'governorate' }, until: at('2026-10-01'), ...extra });
  const links = [link('d1'), link('d1', { by: 'team', open: true, ended: null, until: null }), link('d2', { by: 'team', ended: { why: 'removed' } }), link('d3', { ended: { why: 'removed' } }),
    link('d4', { open: true, ended: null, until: null, deletedAt: at('2026-12-01') }), link('s1', { side: 'store', ended: { why: 'deleted' } })];
  const shares = repBooks({ reps: [{ _id: 'r1', terms: TERMS }], links, payments: [], accounts: [] }).get('r1');
  assert.deepEqual([shares.count('driver'), shares.count('store')], [{ joined: 3, now: 1 }, { joined: 1, now: 0 }]);
});

test('an account deleted for good is not cut off: the subscription it paid stays whole', () => {
  const charge = { bookedAt: at('2026-10-01', 0), amount: 300, vat: 0, periodFrom: at('2026-10-01', 0), periodTo: at('2026-10-31', 0) };
  const rows = { charges: [charge], payments: [paid('2026-10-01', 300)] };
  const shares = book(rows, { link: { open: false, until: at('2026-10-11', 0), ended: { why: 'deleted' } } });
  assert.equal(shares.received(), 30000);
  assert.deepEqual(['2026-10-05', '2026-10-12'].map((day) => shares.links[0].state(at(day).getTime())), ['on', 'deleted']);
  // Deleted, and still able to come back.
  const kept = book(rows, { link: { deletedAt: at('2026-10-11', 0) } }).links[0];
  assert.deepEqual(['2026-10-05', '2026-10-12'].map((day) => kept.state(at(day).getTime())), ['on', 'deleted']);
  // It had left him before that.
  assert.equal(book(rows, { link: { until: at('2026-10-05'), ended: { why: 'governorate' }, deletedAt: at('2026-10-11') } }).links[0].state(at('2026-10-12').getTime()), 'left');
});

test('months are calendar months, by the clock of Palestine', () => {
  const day = (date) => date.toLocaleString('sv-SE', { timeZone: 'Asia/Hebron' }).slice(0, 16);
  const add = (moment, months) => day(new Date(addMonths(moment, months)));
  assert.deepEqual([add(at('2026-01-31'), 1), add(at('2026-11-15'), 6), add(at('2027-12-31'), 2)].map((text) => text.slice(0, 10)), ['2026-02-28', '2027-05-15', '2028-02-29']);
  // 00:30 and 01:00 at night there are still the day before in UTC.
  assert.equal(add(new Date('2027-02-28T22:30:00Z'), 1), '2027-04-01 00:30');
  assert.equal(add(new Date('2027-02-28T22:30:00Z'), 6), '2027-09-01 00:30');
  assert.equal(add(new Date('2026-11-30T23:00:00Z'), 6), '2027-06-01 01:00');
});
