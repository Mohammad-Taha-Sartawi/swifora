// «حساب المصاري»: the owner's page (2026-12-24). All the platform's money for
// a period: what was charged, what arrived, what accounts still have, the
// insurance put aside for its owners, and the net shared by the partners.
// The rules of the money itself are in services/moneyLedger.js.
// A month the owner closed keeps its figures, and what changes in it later is
// counted in the first month still open: services/moneyBook.js.
const crypto = require('node:crypto');
const CustomerRefund = require('../models/CustomerRefund');
const MoneyClosing = require('../models/MoneyClosing');
const { firstDay, isMonth, lastDay, monthName, monthOf, monthsBetween } = require('./calendarMonth');
const { isoDay } = require('./displayTime');
const {
  FIRST_MONTH, Tally, bookSteps, liveCells, monthSteps, moneyBook,
} = require('./moneyBook');
const {
  countedEntries, KINDS, LIST_LIMIT, listEntries,
} = require('./moneyEntries');
const { agorot, ROWS } = require('./moneyLedger');
const { readMoneyLedger } = require('./moneyLedgerReader');
const { readMonths } = require('./moneyMonthLock');
const { listRules } = require('./moneyRules');
const { readShare, split, stepsWithin } = require('./moneyShare');
const { rangeView, reportRange } = require('./reportRange');
const { repsStanding } = require('./reps');

const shekels = (cents) => (cents === 0 ? 0 : cents / 100);

/** The table's rows in their order; the last four only when they say something. */
const TABLE = Object.freeze([
  ['driverCommission', ROWS.commission, 'driver'],
  ['storeCommission', ROWS.commission, 'store'],
  ['driverSubscription', ROWS.subscription, 'driver'],
  ['storeSubscription', ROWS.subscription, 'store'],
  ['commissionVat', ROWS.commission, 'vat'],
  ['subscriptionVat', ROWS.subscription, 'vat'],
  ['manual', ROWS.manual],
  ['platform', ROWS.platform],
  ['credit', ROWS.credit],
  ['old', ROWS.old],
]);
const SHOWN_WHEN_USED = new Set([ROWS.manual, ROWS.platform, ROWS.credit, ROWS.old]);

/** «من البداية» and one month (?month=2026-11), as well as every period of services/reportRange.js. */
function moneyRange(query = {}, now = new Date()) {
  if (query.month !== undefined && !query.from && !query.to) {
    const { month } = query;
    if (!isMonth(month) || month < FIRST_MONTH || month > monthOf(isoDay(now))) return { error: 'اختار شهر صحيح.' };
    if (month === monthOf(isoDay(now))) return reportRange({ range: 'month' }, now);
    return reportRange({ from: firstDay(month), to: lastDay(month) }, now);
  }
  if (query.range === 'all' && !query.from && !query.to) {
    return { range: { key: 'all', fromDay: '', toDay: isoDay(now), days: null, from: null, to: null } };
  }
  return reportRange(query, now);
}

/** A sum per row and side of [amounts]: { row, side, net, vat }. */
class Sums {
  constructor() { this.cells = new Map(); }

  add({ row, side, net, vat }) {
    const key = `${row}|${side}`;
    const cell = this.cells.get(key) || { row, side, net: 0, vat: 0 };
    cell.net += net;
    cell.vat += vat;
    this.cells.set(key, cell);
  }

  /** [part]: a side's net, 'vat' for the VAT of both, or all of the row. */
  of(row, part = '') {
    return [...this.cells.values()].filter((cell) => cell.row === row).reduce((sum, cell) => {
      if (part === 'vat') return sum + cell.vat;
      if (part) return cell.side === part ? sum + cell.net : sum;
      return sum + cell.net + cell.vat;
    }, 0);
  }

  all() { return [...this.cells.values()].reduce((sum, cell) => sum + cell.net + cell.vat, 0); }

  vat() { return [...this.cells.values()].reduce((sum, cell) => sum + cell.vat, 0); }
}

/** The amounts of some cells of the book, added up. */
class Amounts {
  constructor(cells = []) {
    this.charged = new Sums();
    this.received = new Sums();
    this.givenBack = 0;
    this.refunds = 0;
    this.entries = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, 0]));
    cells.forEach((cell) => this.add(cell));
  }

  add(cell) {
    if (cell.col === 'charged' || cell.col === 'received') this[cell.col].add(cell);
    else if (cell.col === 'givenBack') this.givenBack += cell.net;
    else if (cell.col === 'refund') this.refunds += cell.net;
    else this.entries[cell.row] += cell.net;
  }

  /** What makes the net, each in agorot as it adds to it. */
  net() {
    const { received } = this;
    const paidByPlatform = -received.of(ROWS.platform);
    const without = received.all() - received.of(ROWS.insurance);
    const parts = {
      // What the platform gave away paid charges that never came in: before it
      // is taken off, so its own line below takes it off once.
      received: without + paidByPlatform,
      vat: -received.vat(),
      refunds: -this.refunds,
      platform: -paidByPlatform,
      ...Object.fromEntries(Object.entries(KINDS).map(([kind, { sign }]) => [kind, sign * this.entries[kind]])),
    };
    return { parts, net: Object.values(parts).reduce((sum, value) => sum + value, 0) };
  }
}

const shekelParts = (parts) => Object.fromEntries(Object.entries(parts).map(([key, cents]) => [key, shekels(cents)]));

/** What a change of a closed month changed: only what is not zero. */
function changeView(cells) {
  const amounts = new Amounts(cells);
  const { parts, net } = amounts.net();
  return {
    rows: [...TABLE, ['insurance', ROWS.insurance]]
      .map(([key, row, part]) => ({ key, charged: shekels(amounts.charged.of(row, part)), received: shekels(amounts.received.of(row, part)) }))
      .filter(({ charged, received }) => charged !== 0 || received !== 0),
    parts: Object.fromEntries(['refunds', ...Object.keys(KINDS)].filter((key) => parts[key] !== 0).map((key) => [key, shekels(parts[key])])),
    givenBack: shekels(amounts.givenBack),
    net: shekels(net),
  };
}

/** What is owed now, and what is kept of it with a month that is closed. */
function standing({ accounts, wallets, vatPercents }) {
  const owed = new Tally(['row', 'side']);
  let gone = 0;
  let waiting = 0;
  accounts.forEach((account) => {
    const rows = Object.entries(account.owed);
    if (account.gone) { rows.forEach(([, { net, vat }]) => { gone += net + vat; }); return; }
    owed.add(rows.map(([row, { net, vat }]) => ({ row, side: account.side, net, vat })));
    waiting += account.waiting;
  });
  return { owed: owed.list(), gone, waiting, wallets, vatPercents };
}

/** The calendar month [range] is, up to today when it is this one; '' for any other period. */
function monthOfRange({ key, fromDay, toDay }, today) {
  if (key === 'all' || !fromDay.endsWith('-01')) return '';
  const month = monthOf(fromDay);
  return toDay === lastDay(month) || (month === monthOf(today) && toDay === today) ? month : '';
}

/** The book and its percents, from what was read (readMoney). */
function openBook({ today, ledger, refunds, entries, share, closings }) {
  const live = liveCells({
    movements: ledger.movements,
    givenBack: ledger.givenBack,
    refunds: refunds.map((row) => ({ at: row.at, cents: agorot(row.amount) })),
    entries: entries.map((row) => ({ day: row.day, kind: row.kind, cents: agorot(row.amount) })),
  });
  return { ...moneyBook({ live, closings, today }), steps: bookSteps(share.steps, closings) };
}

const cellsWithin = (cells, fromDay, toDay) => cells.filter((cell) => cell.day >= fromDay && cell.day <= toDay);

/** Tells whether the figures of [month] are still the ones the owner saw as he pressed «سكّر». */
function monthCheck(book, month) {
  const seen = [cellsWithin(book.cells, firstDay(month), lastDay(month)), monthSteps(book.steps, month)];
  return crypto.createHash('sha256').update(JSON.stringify(seen)).digest('hex').slice(0, 24);
}

/** The month that has to be closed before [month]: the first open one with money in it; '' when none. */
function closeFirst(book, month) {
  const before = book.cells.find((cell) => cell.day >= firstDay(book.openMonth) && cell.day < firstDay(month));
  return before ? monthOf(before.day) : '';
}

/** What the page needs to know of the calendar month it shows. */
function monthView({ month, book, closings, today }) {
  if (!month) return null;
  const closing = closings.find((row) => row.month === month);
  const closable = !closing && month < monthOf(today) && month >= book.openMonth;
  return {
    key: month,
    name: monthName(month),
    closed: closing ? { at: closing.at, byName: closing.adminName || '' } : null,
    canOpen: Boolean(closing) && month === book.through,
    canClose: closable,
    closeFirst: closable ? closeFirst(book, month) : '',
    check: closable ? monthCheck(book, month) : '',
  };
}

/**
 * The page's figures for [range], from what was read. The net is split month
 * by month, each day by the percent of that day: the shares of the months
 * together are then the shares of «من البداية», to the agora.
 */
function moneyReport({
  range, ledger, refunds, entries, share, closings = [], today = range.toDay,
}) {
  const book = openBook({ today, ledger, refunds, entries, share, closings });
  const month = monthOfRange(range, today);
  const closing = closings.find((row) => row.month === month);
  const whole = new Amounts();
  const steps = stepsWithin(book.steps, range.fromDay, range.toDay);
  const pieces = new Map();
  const cells = range.key === 'all' ? book.cells : cellsWithin(book.cells, range.fromDay, range.toDay);
  cells.forEach((cell) => {
    whole.add(cell);
    const step = steps.findLast(({ fromDay }) => fromDay <= cell.day) || steps[0];
    const key = `${monthOf(cell.day)}|${step.fromDay}`;
    if (!pieces.has(key)) pieces.set(key, { percent: step.percent, amounts: new Amounts() });
    pieces.get(key).amounts.add(cell);
  });
  const stood = closing ? closing.stood : standing(ledger);
  const owed = new Sums();
  stood.owed.forEach((cell) => owed.add(cell));

  const { charged, received, givenBack } = whole;
  const figures = (row, part) => ({ charged: charged.of(row, part), received: received.of(row, part), owed: owed.of(row, part) });
  const view = (key, cell) => ({ key, charged: shekels(cell.charged), received: shekels(cell.received), owed: shekels(cell.owed) });
  const insurance = figures(ROWS.insurance);
  const total = { charged: charged.all(), received: received.all(), owed: owed.all() };
  const without = Object.fromEntries(Object.keys(total).map((col) => [col, total[col] - insurance[col]]));
  const rows = TABLE.map(([key, row, part]) => ({ row, ...view(key, figures(row, part)) }))
    .filter(({ row, ...cell }) => !SHOWN_WHEN_USED.has(row) || cell.charged !== 0 || cell.received !== 0 || cell.owed !== 0)
    .map(({ row, ...cell }) => cell);

  const { parts, net } = whole.net();
  const splits = [...pieces.values()].map(({ percent, amounts }) => split(amounts.net().net, percent));
  const sideOf = (side) => shekels(splits.reduce((sum, part) => sum + part[side], 0));
  const from = book.carries.filter((carry) => carry.from === month);
  const into = range.key === 'all' ? [] : book.carries.filter((carry) => cellsWithin([{ day: firstDay(carry.into) }], range.fromDay, range.toDay).length > 0);
  return {
    range: rangeView(range),
    month: monthView({ month, book, closings, today }),
    squares: {
      received: shekels(total.received),
      insurance: shekels(insurance.received - givenBack),
      insuranceReceived: shekels(insurance.received),
      insuranceGivenBack: shekels(givenBack),
      wallets: shekels(stood.wallets),
      without: shekels(without.received),
      vat: shekels(received.vat()),
    },
    net: {
      total: shekels(net),
      parts: shekelParts(parts),
      owner: sideOf('owner'),
      partner: sideOf('partner'),
      // More than one: the percent changed inside the period.
      percents: steps.map(({ percent, fromDay }) => ({ percent, fromDay })),
    },
    rows,
    totals: [view('without', without), view('insurance', insurance), view('total', total)],
    vatPercents: stood.vatPercents,
    // Owed by accounts that were deleted: no list of the dashboard has it.
    owedByGone: shekels(stood.gone),
    // Money of accounts that later charges will use.
    waiting: shekels(stood.waiting),
    // «تغيّر بعد التسكير»: what changed in this closed month since, and the
    // months that counted it.
    changed: from.length === 0 ? null : {
      ...changeView(from.flatMap((carry) => carry.cells)),
      countedIn: from.map((carry) => ({ month: carry.into, name: monthName(carry.into), net: shekels(new Amounts(carry.cells).net().net) })),
    },
    // Changes of closed months that are in the figures of this period.
    carried: into.map((carry) => ({ month: carry.from, name: monthName(carry.from), ...changeView(carry.cells) })),
  };
}

/** The closings of [closed] (services/moneyMonthLock.js), in their order. */
async function readClosings(closed) {
  if (closed.length === 0) return [];
  const rows = await MoneyClosing.find({ _id: { $in: closed.map((row) => row.closingId) } }).select('-entries').lean();
  const byId = new Map(rows.map((row) => [String(row._id), row]));
  return closed.map(({ month, closingId }) => {
    const closing = byId.get(String(closingId));
    if (!closing) throw new Error(`The closing of ${month} is missing`);
    return closing;
  });
}

/** Everything the figures come from, as it is now. */
async function readMoney(now = new Date()) {
  // First, so what they kept is never newer than what it is compared with.
  const months = await readMonths();
  const closings = await readClosings(months.closed);
  const [ledger, refunds, entries, share] = await Promise.all([
    readMoneyLedger(),
    CustomerRefund.find({ cancelledAt: null }).select('amount at').lean(),
    countedEntries(),
    readShare(now),
  ]);
  return {
    today: isoDay(now), months, closings, ledger, refunds, entries, share,
  };
}

/** The months to choose from, the newest first. */
function monthList(money) {
  const { first, through } = openBook(money);
  return monthsBetween(first, monthOf(money.today)).toReversed()
    .map((month) => ({ month, name: monthName(month), closed: month <= through }));
}

/**
 * The page: { report, entries, entriesTotal, rules, months, share }, or
 * { error }. [allEntries]: without the limit of the page's list, for the file.
 */
async function moneyAccount(query = {}, now = new Date(), { allEntries = false } = {}) {
  const { range, error } = moneyRange(query, now);
  if (error) return { error };
  const money = await readMoney(now);
  const report = moneyReport({ range, ...money });
  const list = report.month?.closed
    ? await keptEntries(money.months.closed.find(({ month }) => month === report.month.key).closingId, allEntries)
    : await listEntries(range, { all: allEntries });
  return {
    today: money.today,
    report,
    // Those of a closed month are only shown.
    entries: list.entries.map((entry) => ({ ...entry, locked: monthOf(entry.day) <= money.months.through })),
    entriesTotal: list.total,
    rules: await listRules(now),
    months: monthList(money),
    monthsVersion: money.months.version,
    share: money.share,
    // What the reps have left now: shown, and not in the net until it is paid
    // (services/repPayments.js writes the expense then). Null without reps.
    reps: await repsStanding(money.ledger.accounts),
  };
}

async function keptEntries(closingId, all) {
  const { entries } = await MoneyClosing.findById(closingId).select('entries').lean();
  return { entries: all ? entries : entries.slice(0, LIST_LIMIT), total: entries.length };
}

module.exports = {
  closeFirst, moneyAccount, moneyRange, moneyReport, monthCheck, openBook, readMoney, standing,
};
