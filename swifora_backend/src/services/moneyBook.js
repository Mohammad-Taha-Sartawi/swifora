// The book of «حساب المصاري»: every amount of the platform on its day, with
// the months the owner closed kept as they stood (the owner, 2026-12-25).
// Pure, in agorot; read and saved by moneyAccount.js and moneyMonths.js.
//
// A cell is { day, col, row, side, net, vat }. col: 'charged' and 'received'
// (services/moneyLedger.js), 'givenBack' (insurance paid back in cash),
// 'refund' (given back to a customer) and 'entry' (row: its kind).
//
// The live cells are worked out again from the accounts each time, so an
// order cancelled today is less in its own month. For a closed month the
// book has what was kept, and the difference between the two goes on the
// first day of the first month still open:
//
//   pending(m) = live(m) − own(m) − what later closed months already took of it
//
// A month closed later keeps the differences it took (carried), so each is
// counted once, and all the months together are always the live total.
//
// An amount with no day («فروقات قديمة») is on the first day of the first
// month that has money.
const {
  firstDay, lastDay, monthOf, monthsBetween, nextMonth,
} = require('./calendarMonth');
const { isoDay } = require('./displayTime');
const { stepsWithin } = require('./moneyShare');

const FIRST_MONTH = '2024-01';
const HOUR = 60 * 60 * 1000;

/** The Palestine day of an instant, '' with none. Midnight there is on a whole hour. */
function dayFinder() {
  const days = new Map();
  return (at) => {
    const instant = at === null || at === undefined ? 0 : new Date(at).getTime();
    if (!(instant > 0)) return '';
    const hour = Math.floor(instant / HOUR);
    if (!days.has(hour)) days.set(hour, isoDay(new Date(instant)));
    return days.get(hour);
  };
}

/** Cells added up by [keys]; what comes to nothing is left out. */
class Tally {
  constructor(keys = ['col', 'row', 'side']) {
    this.keys = keys;
    this.cells = new Map();
  }

  add(cells, sign = 1) {
    cells.forEach((cell) => {
      const key = this.keys.map((name) => cell[name]).join('|');
      const sum = this.cells.get(key) || { ...Object.fromEntries(this.keys.map((name) => [name, cell[name]])), net: 0, vat: 0 };
      sum.net += sign * cell.net;
      sum.vat += sign * cell.vat;
      this.cells.set(key, sum);
    });
    return this;
  }

  list() {
    return [...this.cells].filter(([, { net, vat }]) => net !== 0 || vat !== 0)
      .sort(([a], [b]) => (a < b ? -1 : 1)).map(([, cell]) => cell);
  }
}

const BY_DAY = ['day', 'col', 'row', 'side'];

/**
 * The live cells: [movements] of every account and the insurance [givenBack]
 * (services/moneyLedgerReader.js), the customer [refunds] { at, cents } and
 * the [entries] { day, kind, cents } that count.
 */
function liveCells({ movements, givenBack, refunds, entries }) {
  const dayOf = dayFinder();
  const plain = (col, row, day, net) => ({ day, col, row, side: '', net, vat: 0 });
  return new Tally(BY_DAY)
    .add(movements.map((move) => ({ ...move, day: dayOf(move.at) })))
    .add(givenBack.map((row) => plain('givenBack', '', dayOf(row.at), row.amount)))
    .add(refunds.map((row) => plain('refund', '', dayOf(row.at), row.cents)))
    .add(entries.map((row) => plain('entry', row.kind, row.day, row.cents)))
    .list();
}

/** The first month with money in it; this month when there is none yet. */
function firstMonthOf(cells, today) {
  const first = cells.reduce((min, { day }) => (day && day < min ? day : min), today);
  return monthOf(first) < FIRST_MONTH ? FIRST_MONTH : monthOf(first);
}

/**
 * The whole book. [closings]: the closed months in their order, as
 * models/MoneyClosing.js. Returns:
 *   cells      what every period is added up from
 *   carries    { from, into, cells }: changes of the closed month [from],
 *              counted on the first day of [into]
 *   first      the first month; openMonth: the first one still open
 */
function moneyBook({ live, closings = [], today }) {
  const first = closings[0]?.month ?? firstMonthOf(live, today);
  const through = closings.at(-1)?.month ?? '';
  const openMonth = through ? nextMonth(through) : first;
  const start = firstDay(first);
  const byMonth = new Map();
  live.forEach((cell) => {
    const day = cell.day < start ? start : cell.day;
    const own = byMonth.get(monthOf(day));
    if (own) own.push({ ...cell, day });
    else byMonth.set(monthOf(day), [{ ...cell, day }]);
  });

  const carries = closings.flatMap(({ month, carried }) => carried.map(({ from, cells }) => ({ from, into: month, cells })));
  const pending = closings.map(({ month, own }) => {
    const change = new Tally().add(byMonth.get(month) || []).add(own, -1);
    carries.filter((carry) => carry.from === month).forEach((carry) => change.add(carry.cells, -1));
    return { from: month, into: openMonth, cells: change.list() };
  }).filter(({ cells }) => cells.length > 0);
  carries.push(...pending);

  const cells = new Tally(BY_DAY);
  closings.forEach(({ own }) => cells.add(own));
  carries.forEach((carry) => cells.add(carry.cells.map((cell) => ({ ...cell, day: firstDay(carry.into) }))));
  byMonth.forEach((own, month) => { if (month > through) cells.add(own); });
  return {
    first, through, openMonth, carries, cells: cells.list(), ownOf: (month) => byMonth.get(month) || [],
  };
}

/**
 * The owner's percents over the book: a closed month keeps the ones it had,
 * whatever is written after it; no day before a closed month can change. Same shape as moneyShare.js shareSteps.
 */
function bookSteps(live, closings = []) {
  if (closings.length === 0) return live;
  const from = (steps, day) => steps
    .filter((step, index) => !steps[index + 1] || steps[index + 1].fromDay > day)
    .map((step) => ({ ...step, fromDay: step.fromDay > day ? step.fromDay : day }));
  const start = firstDay(closings[0].month);
  const open = firstDay(nextMonth(closings.at(-1).month));
  return [
    ...live.filter((step) => step.fromDay < start),
    ...closings.flatMap(({ month, steps }) => from(steps, firstDay(month))),
    ...from(live, open),
  ].map(({ fromDay, percent }) => ({ fromDay, percent }))
    .filter((step, index, steps) => index === 0 || step.percent !== steps[index - 1].percent);
}

/** The percents of [month]: [{ fromDay, percent }], of the book's [steps]. */
function monthSteps(steps, month) {
  return stepsWithin(steps, firstDay(month), lastDay(month)).map(({ fromDay, percent }) => ({ fromDay, percent }));
}

/** What closing [month] keeps, and the empty months before it: { month, own, carried, steps } of each. */
function keptMonths(book, steps, month) {
  return monthsBetween(book.openMonth, month).map((each) => ({
    month: each,
    own: book.ownOf(each),
    carried: book.carries.filter((carry) => carry.into === each).map(({ from, cells }) => ({ from, cells })),
    steps: monthSteps(steps, each),
  }));
}

module.exports = {
  FIRST_MONTH, Tally, bookSteps, dayFinder, keptMonths, liveCells, monthSteps, moneyBook,
};
