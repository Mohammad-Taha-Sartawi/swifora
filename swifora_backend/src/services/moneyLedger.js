// «حساب المصاري» (the owner, 2026-12-24): what every account was charged,
// what it paid, and which charge each payment was for. Pure: the rows are
// read by services/moneyLedgerReader.js, and nothing here is written back.
//
// One account's dated events are played again in their order, in agorot:
//   charge        { kind, amount, vat } it owes from [at]
//   payment       money it handed over
//   compensation  taken off what it owes, out of the insurance money
//   platform      taken off what it owes, paid by the platform itself
//   discount      taken off what it owes by hand (or a line given back)
//   waive         «تصفير»: the commission and subscription it owed, forgiven
//   setDue        a driver's due typed by hand: { from, to, by }
// What takes money off pays what is owed at that moment (the insurance
// first, then the oldest) and the rest waits for the next charges. So owing
// and having something left never meet, and what is owed here is what the
// account's own page says (commissionLedger.js, storeBilling.balanceOf).
//
// The answer is movements { col, at, row, net, vat }: 'charged' on the day
// of the charge, 'received' on the day of the payment. All the received ones
// together are exactly the payments. Money that waited is «مدفوع زيادة» on
// the day it was paid and passes to a later charge on that charge's day, so a
// month that is over keeps what it said.
//
// A 'received' of a commission or a subscription says too which charge it
// paid ([of]: { at, from, to, gift }), for the reps' shares
// (services/repShares.js): from and to of a subscription's month, and gift
// when the platform paid it itself and no money came in.

const ROWS = Object.freeze({
  insurance: 'insurance',
  commission: 'commission',
  subscription: 'subscription',
  manual: 'manual', // «تعديلات يدوية»
  platform: 'platform', // «تعويضات من المنصة»
  credit: 'credit', // «مدفوع زيادة»
  old: 'old', // «فروقات قديمة»
});

// Later insurance is paid first by insurance money that was waiting.
const LOT_ORDER = Object.freeze(['compensation', 'payment', 'platform', 'discount']);

const ORDER_AT_ONCE = Object.freeze({
  charge: 0, setDue: 1, waive: 2, compensation: 3, platform: 3, discount: 3, payment: 4,
});

const agorot = (value) => {
  const cents = Math.round((Number(value) || 0) * 100);
  return cents === 0 ? 0 : cents;
};
const time = (value) => {
  const at = value === null || value === undefined ? NaN : new Date(value).getTime();
  return Number.isFinite(at) ? at : null;
};

/** The VAT inside the first [part] agorot of a charge. */
const vatWithin = (charge, part) => (charge.amount > 0 ? Math.round((charge.vat * part) / charge.amount) : 0);

/** The row a compensation comes out of. */
const giverOf = (lot) => (lot.source === 'platform' ? ROWS.platform : ROWS.insurance);

/** Which charge a received amount paid, for the kinds a rep has a share of. */
function paidFor({ kind, at, from, to }, lot) {
  if (kind !== ROWS.commission && kind !== ROWS.subscription) return null;
  return { at, from, to, gift: lot.source === 'platform' };
}

/** One account's events, played: see the head of the file. */
class Account {
  constructor() {
    this.movements = [];
    this.open = { insurance: [], other: [] };
    this.lots = [];
    // What compensations paid of commissions since his last payment, which
    // «تصفير» gives back: { charge, lot, part, vat, at }.
    this.covered = [];
  }

  move(col, at, row, net, vat = 0, of = null) {
    if (net !== 0 || vat !== 0) this.movements.push({ col, at, row, net, vat, ...(of ? { of } : {}) });
  }

  owed() {
    return [...this.open.insurance, ...this.open.other].reduce((sum, charge) => sum + charge.left, 0);
  }

  waiting() {
    return this.lots.reduce((sum, lot) => sum + lot.left, 0);
  }

  charge({ at, kind, amount, vat = 0, from = null, to = null }) {
    if (!(amount > 0)) return;
    const charge = { at, kind, amount, vat: Math.min(Math.max(vat, 0), amount), left: amount, from, to };
    this.move('charged', at, kind, amount - charge.vat, charge.vat);
    const line = kind === ROWS.insurance ? this.open.insurance : this.open.other;
    line.push(charge);
    this.useLots(charge);
    if (charge.left === 0) line.pop();
  }

  /** What was waiting pays a new charge. */
  useLots(charge) {
    if (this.lots.length === 0) return;
    const lots = charge.kind === ROWS.insurance
      ? LOT_ORDER.flatMap((source) => this.lots.filter((lot) => lot.source === source))
      : [...this.lots];
    lots.forEach((lot) => { if (charge.left > 0) this.settle(charge, lot, { waited: true }); });
    this.lots = this.lots.filter((lot) => lot.left > 0);
  }

  /** [lot] pays what it can of [charge]. [waited]: it was there before the charge. */
  settle(charge, lot, { waited = false } = {}) {
    const part = Math.min(charge.left, lot.left);
    if (part <= 0) return;
    const before = charge.amount - charge.left;
    const vat = vatWithin(charge, before + part) - vatWithin(charge, before);
    charge.left -= part;
    lot.left -= part;
    if (lot.source === 'payment') {
      const at = waited ? charge.at : lot.at;
      this.move('received', at, charge.kind, part - vat, vat, paidFor(charge, lot));
      if (waited) this.move('received', at, ROWS.credit, -part);
    } else if (lot.source === 'platform' || (lot.source === 'compensation' && charge.kind !== ROWS.insurance)) {
      // No money moved: what the platform (or the insurance) gave him paid
      // his charge, so one row takes in exactly what the other gave.
      const at = Math.max(lot.at ?? 0, charge.at ?? 0);
      this.move('received', at, charge.kind, part - vat, vat, paidFor(charge, lot));
      this.move('received', at, giverOf(lot), -part);
      if (charge.kind !== ROWS.insurance) this.covered.push({ charge, lot, part, vat, at });
    }
  }

  /**
   * «تصفير» at [at] of [amount] that compensations had paid: they are his
   * again, the newest first. Returns what is left of it.
   */
  uncover(at, amount) {
    let left = amount;
    while (left > 0 && this.covered.length > 0) {
      const paid = this.covered.at(-1);
      const { charge, lot } = paid;
      const part = Math.min(paid.part, left);
      const vat = Math.round((paid.vat * part) / paid.part);
      this.move('charged', charge.at, charge.kind, -(part - vat), -vat);
      this.move('received', Math.max(at, paid.at), charge.kind, -(part - vat), -vat, paidFor(charge, lot));
      this.move('received', Math.max(at, paid.at), giverOf(lot), part);
      charge.amount -= part;
      charge.vat -= vat;
      paid.part -= part;
      paid.vat -= vat;
      lot.left += part;
      if (!this.lots.includes(lot)) this.lots.push(lot);
      left -= part;
      if (paid.part === 0) this.covered.pop();
    }
    if (left < amount) {
      this.lots.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
      this.open.insurance.forEach((charge) => this.useLots(charge));
      this.open.insurance = this.open.insurance.filter((charge) => charge.left > 0);
    }
    return left;
  }

  /** Something taken off what is owed: the insurance first, then the oldest. */
  give(source, at, amount, { othersFirst = false } = {}) {
    if (!(amount > 0)) return;
    const lot = { source, at, left: amount };
    const lines = othersFirst ? ['other', 'insurance'] : ['insurance', 'other'];
    lines.forEach((line) => {
      let done = 0;
      while (lot.left > 0 && done < this.open[line].length) {
        const charge = this.open[line][done];
        this.settle(charge, lot);
        if (charge.left === 0) done += 1;
      }
      if (done > 0) this.open[line].splice(0, done);
    });
    // A payment closes what came before it (commissionLedger.js).
    if (source === 'payment') this.covered = [];
    if (lot.left === 0) return;
    this.lots.push(lot);
    if (source === 'payment') this.move('received', at, ROWS.credit, lot.left);
  }

  /** Taken off by hand: less was charged, and nothing was received. */
  discount({ at, amount, vat = 0, kind = ROWS.manual }) {
    if (!(amount > 0)) return;
    this.move('charged', at, kind, -(amount - vat), -vat);
    this.give('discount', at, amount, { othersFirst: kind !== ROWS.insurance });
  }

  /** «تصفير»: what is not insurance is forgiven, the newest first. */
  waive({ at, amount }) {
    // Below zero: money of his that was waiting was dropped.
    if (amount < 0) { this.charge({ at, kind: ROWS.manual, amount: -amount }); return; }
    let left = amount;
    const { other } = this.open;
    while (left > 0 && other.length > 0) {
      const charge = other.at(-1);
      const part = Math.min(charge.left, left);
      const settled = charge.amount - charge.left;
      const vat = vatWithin(charge, settled + charge.left) - vatWithin(charge, settled + charge.left - part);
      // The charge itself was less, on its own day.
      this.move('charged', charge.at, charge.kind, -(part - vat), -vat);
      charge.amount -= part;
      charge.vat -= vat;
      charge.left -= part;
      left -= part;
      if (charge.left === 0) other.pop();
    }
    if (left > 0) left = this.uncover(at, left);
    if (left > 0) this.discount({ at, amount: left });
  }

  /** [by]: the change itself, kept since 2026-12-25; before it, a guess. */
  setDue({ at, from, to, by: known = null }) {
    // A driver with money waiting is shown as owing nothing (from: 0).
    const now = this.owed() - this.waiting();
    const by = known ?? to - (from === 0 && now < 0 ? now : from);
    if (by > 0) this.charge({ at, kind: ROWS.manual, amount: by });
    else if (by < 0) this.discount({ at, amount: -by });
  }

  play(event) {
    switch (event.type) {
      case 'charge': return this.charge(event);
      case 'payment': return this.give('payment', event.at, event.amount);
      case 'compensation':
        this.move('charged', event.at, ROWS.insurance, -event.amount);
        return this.give('compensation', event.at, event.amount);
      case 'platform':
        this.move('charged', event.at, ROWS.platform, -event.amount);
        return this.give('platform', event.at, event.amount);
      case 'discount': return this.discount(event);
      case 'waive': return this.waive(event);
      case 'setDue': return this.setDue(event);
      default: throw new Error(`Unknown money event: ${event.type}`);
    }
  }

  /**
   * [due]: what the account's own page says it owes (below zero: it is owed).
   * What the events do not explain is one line, «فروقات قديمة», with no day:
   * it is never put on a kind. [settledUntil]: charges up to then were marked
   * as settled, whether their payment was kept or not.
   */
  close(due, settledUntil = null) {
    const more = due - (this.owed() - this.waiting());
    if (more > 0) {
      this.charge({ at: null, kind: ROWS.old, amount: more });
      return 0;
    }
    if (more === 0) return 0;
    this.move('charged', null, ROWS.old, more);
    let left = -more;
    if (settledUntil !== null) {
      ['other', 'insurance'].forEach((line) => {
        this.open[line].forEach((charge) => {
          if (charge.at !== null && charge.at > settledUntil) return;
          const part = Math.min(charge.left, left);
          charge.left -= part;
          left -= part;
        });
        this.open[line] = this.open[line].filter((charge) => charge.left > 0);
      });
    }
    // The rest shows below zero on its own line, beside what the kinds say.
    const shown = Math.min(left, this.owed());
    if (left > shown) this.lots.push({ source: 'old', at: null, left: left - shown });
    return shown === 0 ? 0 : -shown;
  }
}

/**
 * [events] of one account and what it owes: { movements, owed, waiting }.
 * owed: { row: { net, vat } }, adding up to what its page says it owes;
 * waiting: what the platform still has of it. [due] null: an account that is
 * gone, with nothing to compare with.
 */
function playAccount(events, { due = null, settledUntil = null } = {}) {
  const account = new Account();
  [...events]
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || ORDER_AT_ONCE[a.type] - ORDER_AT_ONCE[b.type])
    .forEach((event) => account.play(event));
  const old = due === null ? 0 : account.close(due, settledUntil);
  const owed = {};
  const add = (row, net, vat) => {
    owed[row] ??= { net: 0, vat: 0 };
    owed[row].net += net;
    owed[row].vat += vat;
  };
  [...account.open.insurance, ...account.open.other].forEach((charge) => {
    const vat = charge.vat - vatWithin(charge, charge.amount - charge.left);
    add(charge.kind, charge.left - vat, vat);
  });
  if (old !== 0) add(ROWS.old, old, 0);
  return { movements: account.movements, owed, waiting: account.waiting() };
}

// ---- A line given back -------------------------------------------------------

/**
 * [charges] and the lines that give some of them back ([returns]: { at, kind,
 * amount, vat, ref } all above zero), as fewer charges: a store's commission
 * given back as its order was cancelled is then the same as a driver's, whose
 * cancelled order has none. Each comes off its own order's line (ref), then
 * off the latest ones before it. What finds no line stays a discount.
 */
function netReturns(charges, returns) {
  const lines = charges.map((charge) => ({ ...charge })).sort((a, b) => a.at - b.at);
  const discounts = [];
  returns.toSorted((a, b) => a.at - b.at).forEach((back) => {
    let { amount, vat = 0 } = back;
    const take = (line) => {
      if (amount <= 0 || line.amount <= 0 || line.kind !== back.kind || line.at > back.at) return;
      const part = Math.min(line.amount, amount);
      const partVat = part === amount ? vat : Math.round((vat * part) / amount);
      line.amount -= part;
      line.vat = Math.min(Math.max((line.vat || 0) - partVat, 0), line.amount);
      amount -= part;
      vat -= partVat;
    };
    if (back.ref) lines.filter((line) => line.ref === back.ref).forEach(take);
    if (amount > 0) lines.toReversed().forEach(take);
    if (amount > 0) discounts.push({ type: 'discount', at: back.at, kind: back.kind, amount, vat: Math.max(vat, 0) });
  });
  return [...lines.filter((line) => line.amount > 0), ...discounts];
}

/** The month a subscription charge is for. */
const monthOfCharge = (row) => ({ from: time(row.periodFrom), to: time(row.periodTo) });

// ---- A driver ------------------------------------------------------------------

const EPOCH = 0;

/**
 * [rows] of one driver, as stored:
 *   orders      { at, amount, vat }, the ones that still hold a commission
 *   resets      { at, adjustment, orders: [{ at, amount, vat }] }, not undone
 *   charges     subscription { bookedAt, amount, vat, periodFrom, periodTo }
 *   insurance   his InsuranceEntry lines
 *   changes     { at, from, to, by }, his due typed by hand
 *   payments    { paidAt, amount }
 */
function driverEvents({ orders = [], resets = [], charges = [], insurance = [], changes = [], payments = [] }) {
  const events = [];
  const commission = ({ at, amount, vat }) => events.push({
    type: 'charge', kind: ROWS.commission, at: time(at) ?? EPOCH, amount: agorot(amount), vat: agorot(vat),
  });
  orders.forEach(commission);
  resets.forEach((reset) => {
    const at = time(reset.at) ?? EPOCH;
    // The orders it forgave hold no commission now: they had it until then.
    reset.orders.forEach((order) => commission({ ...order, at: Math.min(time(order.at) ?? at, at) }));
    const amount = reset.orders.reduce((sum, order) => sum + agorot(order.amount), agorot(reset.adjustment));
    if (amount !== 0) events.push({ type: 'waive', at, amount });
  });
  charges.forEach((row) => events.push({
    type: 'charge', kind: ROWS.subscription, at: time(row.bookedAt) ?? EPOCH, amount: agorot(row.amount), vat: agorot(row.vat), ...monthOfCharge(row),
  }));

  const collected = [];
  const returned = [];
  insurance.forEach((entry) => {
    const at = time(entry.at) ?? EPOCH;
    const amount = agorot(entry.amount);
    const ref = entry.orderId ? String(entry.orderId) : '';
    const line = { type: 'charge', kind: ROWS.insurance, at, amount: Math.abs(amount), vat: 0, ref };
    if (entry.kind === 'collected') (amount > 0 ? collected : returned).push(line);
    // Written below zero: he owes it, for a customer he let down.
    else if (entry.kind === 'charged') (amount < 0 ? collected : returned).push(line);
    // Below zero: taken back from him.
    else if (entry.kind === 'compensation' && amount < 0) events.push(line);
    else if (entry.kind === 'compensation' && amount > 0) {
      events.push({ type: entry.byPlatform ? 'platform' : 'compensation', at, amount });
    }
  });
  events.push(...netReturns(collected, returned));

  changes.forEach((row) => events.push({ type: 'setDue', at: time(row.at) ?? EPOCH, from: agorot(row.from), to: agorot(row.to), by: Number.isFinite(row.by) ? agorot(row.by) : null }));
  payments.forEach((row) => events.push({ type: 'payment', at: time(row.paidAt) ?? EPOCH, amount: agorot(row.amount) }));
  return events;
}

// ---- A store -------------------------------------------------------------------

// Adjustment lines the code writes (storeBilling.js, insurance.js,
// orderUndoMoney.js, commissionExemptions.js): told by their own words.
const LINE_WORDS = Object.freeze([
  // «توصيل بنفسك»: the commission on the store's own delivery.
  [/^(?:إرجاع|فرق) عمولة طلب|^عمولة طلب #|^(?:إرجاع )?توصيل بنفسك، طلب #/, ROWS.commission],
  [/^إرجاع (?:دين )?تأمين طلب|^تأمين طلب #|^دين تأمين على الزبون قبضه المتجر/, ROWS.insurance],
]);
const PAID_ABOVE = 'رصيد للمتجر: دفع برمز التأكيد أكثر مما بقي عليه';
const ORDER_NUMBER = /#([0-9a-f]{8})/;

/** The kind of an adjustment line the code wrote, or '' for one typed by the team. */
function writtenKind(row) {
  if (row.adminId) return '';
  return LINE_WORDS.find(([words]) => words.test(row.note || ''))?.[1] || '';
}

/**
 * [lines]: one store's ledger lines, not voided. [insurance]: a finder that
 * gives the insurance movement written with a line ({ kind, byPlatform }),
 * or null. [exemptions]: ids of the credit lines of exempted orders.
 */
function storeEvents(lines, { insuranceOf = () => null, exemptions = new Set() } = {}) {
  const events = [];
  const charges = [];
  const returns = [];
  const line = (row, kind, ref = '') => {
    const cents = agorot(row.amount);
    const into = cents > 0 ? charges : returns;
    into.push({ type: 'charge', kind, at: time(row.at) ?? EPOCH, amount: Math.abs(cents), vat: Math.abs(agorot(row.vat)), ref, ...monthOfCharge(row) });
  };
  lines.forEach((row) => {
    const at = time(row.at) ?? EPOCH;
    const cents = agorot(row.amount);
    if (cents === 0) return;
    const ref = row.storeOrderId ? String(row.storeOrderId).slice(-8) : (row.note || '').match(ORDER_NUMBER)?.[1] || '';
    if (row.kind === 'payment') { events.push({ type: 'payment', at, amount: -cents }); return; }
    if (row.kind === 'commission' || row.kind === 'subscription') { line(row, row.kind, ref); return; }
    // «بوصّلها أنا»: what a driver would have been charged for the delivery.
    if (row.kind === 'own_delivery') { line(row, ROWS.commission, ref); return; }
    if (row.kind === 'insurance' || row.kind === 'insurance_debt') { line(row, ROWS.insurance, ref); return; }

    if (exemptions.has(String(row._id))) { line(row, ROWS.commission, ref); return; }
    // Paid by code more than was left: it came with the money.
    if (cents < 0 && row.note === PAID_ABOVE) { events.push({ type: 'payment', at, amount: -cents }); return; }
    const passed = insuranceOf(row);
    if (passed && cents < 0) { events.push({ type: passed.byPlatform ? 'platform' : 'compensation', at, amount: -cents }); return; }
    // Charged for a customer, or a compensation taken back.
    if (passed) { events.push({ type: 'charge', kind: ROWS.insurance, at, amount: cents, vat: 0 }); return; }
    const kind = writtenKind(row);
    if (kind) { line(row, kind, ref); return; }
    if (cents > 0) events.push({ type: 'charge', kind: ROWS.manual, at, amount: cents, vat: 0 });
    else events.push({ type: 'discount', at, amount: -cents });
  });
  return [...events, ...netReturns(charges, returns)];
}

module.exports = { ROWS, agorot, driverEvents, netReturns, playAccount, storeEvents, time };
