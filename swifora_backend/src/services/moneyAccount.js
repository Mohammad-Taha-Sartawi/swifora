// «حساب المصاري»: the owner's page (2026-12-24). All the platform's money for
// a period: what was charged, what arrived, what accounts still have, the
// insurance put aside for its owners, and the net shared by the partners.
// The rules of the money itself are in services/moneyLedger.js.
const CustomerRefund = require('../models/CustomerRefund');
const { dayStart, isoDay } = require('./displayTime');
const { countedEntries, KINDS, listEntries } = require('./moneyEntries');
const { agorot, ROWS } = require('./moneyLedger');
const { readMoneyLedger } = require('./moneyLedgerReader');
const { readShare, split, stepsWithin } = require('./moneyShare');
const { rangeView, reportRange } = require('./reportRange');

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

/** «من البداية» as well as every period of services/reportRange.js. */
function moneyRange(query = {}, now = new Date()) {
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

const inside = (range) => (at) => (at === null ? range.from === null
  : (range.from === null || at >= range.from.getTime()) && (range.to === null || at < range.to.getTime()));

/** What makes the net, each in agorot as it adds to it. */
function netParts({ received, refunds, entries }) {
  const paidByPlatform = -received.of(ROWS.platform);
  const without = received.all() - received.of(ROWS.insurance);
  const ofKind = (kind) => entries.filter((entry) => entry.kind === kind).reduce((sum, entry) => sum + agorot(entry.amount), 0);
  const parts = {
    // What the platform gave away paid charges that never came in: before it
    // is taken off, so its own line below takes it off once.
    received: without + paidByPlatform,
    vat: -received.vat(),
    refunds: -refunds.reduce((sum, row) => sum + agorot(row.amount), 0),
    platform: -paidByPlatform,
    ...Object.fromEntries(Object.entries(KINDS).map(([kind, { sign }]) => [kind, sign * ofKind(kind)])),
  };
  return { parts, net: Object.values(parts).reduce((sum, value) => sum + value, 0) };
}

/**
 * The page's figures for [range], from what was read. The net of each day is
 * split by the percent of that day.
 */
function moneyReport({ range, ledger, refunds, entries, share }) {
  const isInside = inside(range);
  const charged = new Sums();
  const received = new Sums();
  const owed = new Sums();
  const steps = stepsWithin(share.steps, range.fromDay, range.toDay)
    .map((step) => ({ ...step, from: step.fromDay ? dayStart(step.fromDay).getTime() : -Infinity, received: new Sums(), refunds: [], entries: [] }));
  const stepAt = (at) => steps.findLast((step) => step.from <= at) || steps[0];
  const stepOn = (day) => steps.findLast((step) => step.fromDay <= day) || steps[0];

  ledger.movements.forEach((move) => {
    if (!isInside(move.at)) return;
    if (move.col === 'charged') { charged.add(move); return; }
    received.add(move);
    stepAt(move.at).received.add(move);
  });
  let gone = 0;
  let waiting = 0;
  ledger.accounts.forEach((account) => {
    const rows = Object.entries(account.owed);
    if (account.gone) { rows.forEach(([, { net, vat }]) => { gone += net + vat; }); return; }
    rows.forEach(([row, { net, vat }]) => owed.add({ row, side: account.side, net, vat }));
    waiting += account.waiting;
  });
  refunds.forEach((row) => stepAt(new Date(row.at).getTime()).refunds.push(row));
  entries.forEach((entry) => stepOn(entry.day).entries.push(entry));

  const cells = (row, part) => ({ charged: charged.of(row, part), received: received.of(row, part), owed: owed.of(row, part) });
  const view = (key, cell) => ({ key, charged: shekels(cell.charged), received: shekels(cell.received), owed: shekels(cell.owed) });
  const insurance = cells(ROWS.insurance);
  const total = { charged: charged.all(), received: received.all(), owed: owed.all() };
  const without = Object.fromEntries(Object.keys(total).map((col) => [col, total[col] - insurance[col]]));
  const rows = TABLE.map(([key, row, part]) => ({ row, ...view(key, cells(row, part)) }))
    .filter(({ row, ...cell }) => !SHOWN_WHEN_USED.has(row) || cell.charged !== 0 || cell.received !== 0 || cell.owed !== 0)
    .map(({ row, ...cell }) => cell);

  const givenBack = ledger.givenBack.filter((row) => isInside(row.at)).reduce((sum, row) => sum + row.amount, 0);
  const whole = netParts({ received, refunds, entries });
  const splits = steps.map((step) => ({ percent: step.percent, fromDay: step.fromDay, ...split(netParts(step).net, step.percent) }));
  const sideOf = (side) => shekels(splits.reduce((sum, part) => sum + part[side], 0));
  return {
    range: rangeView(range),
    squares: {
      received: shekels(total.received),
      insurance: shekels(insurance.received - givenBack),
      insuranceReceived: shekels(insurance.received),
      insuranceGivenBack: shekels(givenBack),
      wallets: shekels(ledger.wallets),
      without: shekels(without.received),
      vat: shekels(received.vat()),
    },
    net: {
      total: shekels(whole.net),
      parts: Object.fromEntries(Object.entries(whole.parts).map(([key, cents]) => [key, shekels(cents)])),
      owner: sideOf('owner'),
      partner: sideOf('partner'),
      // More than one: the percent changed inside the period.
      percents: splits.map(({ percent, fromDay }) => ({ percent, fromDay })),
    },
    rows,
    totals: [view('without', without), view('insurance', insurance), view('total', total)],
    vatPercents: ledger.vatPercents,
    // Owed by accounts that were deleted: no list of the dashboard has it.
    owedByGone: shekels(gone),
    // Money of accounts that later charges will use.
    waiting: shekels(waiting),
  };
}

/** The page: { report, entries, entriesTotal, share }, or { error }. */
async function moneyAccount(query = {}, now = new Date()) {
  const { range, error } = moneyRange(query, now);
  if (error) return { error };
  const days = range.from ? { at: { $gte: range.from, $lt: range.to } } : {};
  const [ledger, refunds, entries, list, share] = await Promise.all([
    readMoneyLedger(),
    CustomerRefund.find({ ...days, cancelledAt: null }).select('amount at').lean(),
    countedEntries(range),
    listEntries(range),
    readShare(now),
  ]);
  return {
    today: isoDay(now),
    report: moneyReport({ range, ledger, refunds, entries, share }),
    entries: list.entries,
    entriesTotal: list.total,
    share,
  };
}

module.exports = { moneyAccount, moneyRange, moneyReport };
