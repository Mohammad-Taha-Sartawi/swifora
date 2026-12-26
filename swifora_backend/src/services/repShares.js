// The reps' shares (the owner, 2026-12-25): one calculation for the
// dashboard's page, the rep's private link, the invoice and «حساب المصاري».
// Pure: the accounts come played from services/moneyLedger.js, so what was
// received is what the money page says was received.
//
// - A share is a percentage of the platform's fee (commission and
//   subscription) really received, without VAT. The insurance shekel, what
//   the team typed by hand and what the platform gave as a gift are not in it.
// - Whose it is goes by the CHARGE, not by the payment: made while the
//   account was linked to him, inside his months for it, at the percentage in
//   force that moment. An order of before the account left him stays his when
//   it is paid later.
// - It counts on the day the money came in.
// - All in agorot. A share is rounded once on everything received up to a day,
//   and a period is the difference between its two ends: any periods add up
//   to the whole.
const { monthsAfter } = require('./billingMonth');
const { isoDay } = require('./displayTime');
const { ROWS, time } = require('./moneyLedger');

const STATES = Object.freeze({
  on: 'تابع له', left: 'بطل تابع له', free: 'بالشهر المجاني', over: 'خلصت شهوره', deleted: 'محذوف',
});
const SHARED_ROWS = new Set([ROWS.commission, ROWS.subscription]);
const LAST_DAY = '9999-12-31';

/** [at] and [months] calendar months, by the clock of Palestine. */
const addMonths = (at, months) => monthsAfter(at, months).getTime();

/** What the rep was promised at [at]: his terms then (the first ones before them). */
function termsAt(terms, at) {
  return terms.findLast((term) => time(term.at) <= at) || terms[0];
}

/**
 * The account's free days, one after the other: [{ from, to }]. [free] is
 * what the link of [linkFrom] kept of them: { at, from, until }, the first
 * one as the account was linked and one more at every change
 * (services/freeMonth.js). A change replaces what was still ahead; days added
 * after a month already charged start at [from]. The days it was linked with
 * had started before; those given to an account later start when given.
 */
function freeSpans(free = [], linkFrom = null) {
  const spans = [];
  free.forEach((change, index) => {
    const atLink = index === 0 && time(change.at) <= time(linkFrom);
    const from = time(change.from) ?? (atLink ? -Infinity : time(change.at));
    spans.forEach((span) => { span.to = Math.min(span.to, from); });
    const until = time(change.until);
    if (until !== null) spans.push({ from, to: until });
  });
  return spans.filter((span) => span.to > span.from).sort((a, b) => a.from - b.from);
}

/**
 * The rep's months for one account: from the end of its free month. One that
 * was over before the link, or an earlier link of the same rep, is where the
 * link says they are counted from (services/repLinks.js).
 */
class Months {
  constructor(link) {
    this.spans = freeSpans(link.free, link.from);
    this.start = this.spans.reduce((at, span) => (span.from <= at && at < span.to ? span.to : at), time(link.countedFrom) ?? time(link.from));
  }

  /** Their end. Free days given inside them later push it by as much. */
  end(months) {
    return this.spans.filter((span) => span.from >= this.start)
      .reduce((end, span) => (span.from < end ? end + (span.to - span.from) : end), addMonths(this.start, months));
  }

  isFree(at) {
    return this.spans.some((span) => span.from <= at && at < span.to);
  }
}

/** The rep's months for [link] by the terms of [at]: { from, until }. */
function monthsOf(link, terms, at) {
  const months = new Months(link);
  return { from: months.start, until: months.end(termsAt(terms, at).months) };
}

/** Rounds half an agora away from zero, so what is taken back is what was given. */
const rounded = (value) => Math.sign(value) * Math.round(Math.abs(value));
/** [percent] of [cents]; the percent has two digits after the point at most. */
const percentOf = (cents, percent) => rounded((cents * Math.round(percent * 100)) / 10000);

/** One account linked to a rep, with what came in from it for him. */
class LinkShares {
  constructor(link, rep, account) {
    this.link = link;
    this.side = link.side;
    this.terms = rep.terms;
    this.months = new Months(link);
    // Deleted for good, or still able to come back: it owes nothing more, and
    // what it paid stays whole.
    const purged = link.ended?.why === 'deleted';
    this.until = purged ? null : time(link.until);
    this.deletedAt = purged ? time(link.until) : time(link.deletedAt);
    // percent -> day -> received, in agorot.
    this.received = new Map();
    (account?.movements || []).forEach((move) => this.add(move));
  }

  /** The percentage a charge made at [at] pays him; null when it is not his. */
  percentAt(at) {
    if (at < time(this.link.from) || (this.until !== null && at >= this.until)) return null;
    if (at < this.months.start || at >= this.monthsEnd(at)) return null;
    return this.percentNow(at);
  }

  add({ col, row, at, net, of }) {
    if (col !== 'received' || !SHARED_ROWS.has(row) || !of || of.gift || net === 0) return;
    const day = isoDay(at);
    this.parts(of, net).forEach(([percent, cents]) => {
      if (percent === null || cents === 0) return;
      if (!this.received.has(percent)) this.received.set(percent, new Map());
      const days = this.received.get(percent);
      days.set(day, (days.get(day) || 0) + cents);
    });
  }

  /** [net] received for the charge [of]: [[percent, cents]], percent null for what is not his. */
  parts(of, net) {
    if (of.from === null || of.to === null || of.to <= of.from) return [[this.percentAt(of.at), net]];
    // A subscription is charged for a month ahead: it counts by its days.
    // One charged before the account was his was never his.
    if (of.at < time(this.link.from)) return [[null, net]];
    const cuts = [of.from, of.to, time(this.link.from), this.until, this.months.start,
      ...this.terms.flatMap((term) => [time(term.at), this.months.end(term.months)]),
      ...this.months.spans.flatMap((span) => [span.from, span.to])]
      .filter((at) => at !== null && at >= of.from && at <= of.to);
    const pieces = [...new Set(cuts)].sort((a, b) => a - b)
      .map((at, index, all) => ({ at, length: all[index + 1] - at })).slice(0, -1);
    // Its free days were not charged.
    const charged = pieces.filter((piece) => !this.months.isFree(piece.at));
    const paid = charged.length > 0 ? charged : pieces;
    const length = paid.reduce((sum, piece) => sum + piece.length, 0);
    let [passed, given] = [0, 0];
    return paid.map((piece) => {
      passed += piece.length;
      const upTo = rounded((net * passed) / length);
      const cents = upTo - given;
      given = upTo;
      return [this.percentAt(piece.at), cents];
    });
  }

  /** Received and his share, from [fromDay] to [toDay]: { received, share, percents: [{ percent, received, share }] }. */
  between(fromDay = '', toDay = LAST_DAY) {
    const percents = [...this.received].map(([percent, days]) => {
      const sum = (inside) => [...days].reduce((total, [day, cents]) => (inside(day) ? total + cents : total), 0);
      const before = sum((day) => day < fromDay);
      const upTo = sum((day) => day <= toDay);
      return { percent, received: upTo - before, share: percentOf(upTo, percent) - percentOf(before, percent) };
    }).filter((row) => row.received !== 0 || row.share !== 0).sort((a, b) => b.percent - a.percent);
    return {
      received: percents.reduce((sum, row) => sum + row.received, 0),
      share: percents.reduce((sum, row) => sum + row.share, 0),
      percents,
    };
  }

  /** What a charge made at [at] would pay, whether it is his then or not. */
  percentNow(at) {
    const term = termsAt(this.terms, at);
    return this.side === 'store' ? term.storePercent : term.driverPercent;
  }

  /** The end of his months for it, by the terms of [at]. */
  monthsEnd(at) {
    return this.months.end(termsAt(this.terms, at).months);
  }

  /** 'on', 'left', 'deleted', 'free' or 'over' at [at]. */
  state(at) {
    if (this.until !== null && this.until <= at) return 'left';
    if (this.deletedAt !== null && this.deletedAt <= at) return 'deleted';
    if (this.months.isFree(at)) return 'free';
    return at >= this.monthsEnd(at) ? 'over' : 'on';
  }
}

/** Everything of one rep: see the head of the file. */
class RepBook {
  constructor(rep, links, payments, accountOf) {
    this.rep = rep;
    this.links = links.map((link) => new LinkShares(link, rep, accountOf(link)));
    this.payments = payments.filter((payment) => !payment.undoneAt);
  }

  /** His share of a period; of the accounts of one [side] only, when given. */
  earned(fromDay, toDay, side = '') {
    return this.links.filter((link) => !side || link.side === side)
      .reduce((sum, link) => sum + link.between(fromDay, toDay).share, 0);
  }

  received(fromDay, toDay) {
    return this.links.reduce((sum, link) => sum + link.between(fromDay, toDay).received, 0);
  }

  paid(fromDay = '', toDay = LAST_DAY) {
    return this.payments.reduce((sum, { day, amount }) => (day >= fromDay && day <= toDay ? sum + Math.round(amount * 100) : sum), 0);
  }

  /**
   * What may be paid to him on [today] (the owner, 2026-12-26: a month is
   * paid when it is over, never before): the months that are over, without
   * what he took. Money taken back in this month comes off it at once.
   */
  due(today) {
    // Every day of the months before sorts under «2026-12-00».
    return Math.min(this.earned('', `${today.slice(0, 7)}-00`), this.earned()) - this.paid();
  }

  /** «باقي إله». Below zero: he took more than what is his. */
  left() {
    return this.earned() - this.paid();
  }

  /** How many accounts he brought on [side], each once however often it came back, and how many are his now. */
  count(side) {
    const links = this.links.filter((link) => link.side === side).map(({ link, deletedAt }) => ({ ...link, deletedAt }));
    const accounts = (some) => new Set(some.map((link) => String(link.accountId))).size;
    return {
      // Given to him by mistake and taken back: he did not bring it.
      joined: accounts(links.filter((link) => link.by === 'code' || link.ended?.why !== 'removed')),
      now: accounts(links.filter((link) => link.open && link.deletedAt === null)),
    };
  }

  /** A period's four figures, in agorot: before + earned - taken = left. */
  totals(fromDay, toDay) {
    const dayBefore = fromDay ? isoDay(new Date(`${fromDay}T00:00:00Z`).getTime() - 12 * 3600 * 1000) : '';
    const before = fromDay ? this.earned('', dayBefore) - this.paid('', dayBefore) : 0;
    const earned = this.earned(fromDay, toDay);
    const taken = this.paid(fromDay, toDay);
    return { earned, before, taken, left: before + earned - taken };
  }
}

/**
 * The books of [reps] by id. [accounts]: played (moneyLedgerReader.js), only
 * those of [links] are looked at.
 */
function repBooks({ reps, links, payments, accounts }) {
  const played = new Map(accounts.map((account) => [`${account.side}|${account.id}`, account]));
  const accountOf = (link) => played.get(`${link.side}|${link.accountId}`);
  const of = (rows, rep) => rows.filter((row) => String(row.repId) === String(rep._id));
  return new Map(reps.map((rep) => [String(rep._id), new RepBook(rep, of(links, rep), of(payments, rep), accountOf)]));
}

module.exports = { STATES, addMonths, monthsOf, percentOf, repBooks, termsAt };
