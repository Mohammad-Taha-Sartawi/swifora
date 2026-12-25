// The rep's invoice (the owner, 2026-12-25): what came in from each of his
// accounts in a period and his share of it. Shown for any period from the
// live figures; issued, it gets a number and is kept as it stands. What
// changes later shows in «باقي من قبل» of the next one.
const Counter = require('../models/Counter');
const FieldRep = require('../models/FieldRep');
const RepInvoice = require('../models/RepInvoice');
const { firstDay, isMonth, lastDay, monthOf } = require('./calendarMonth');
const { dayEnd, dayStart, formatDate, isoDay } = require('./displayTime');
const { inTransaction, lockRep, requestIdOf } = require('./repPayments');
const { linkRow, namesOf, readBooks, refuse, repById, shekels } = require('./reps');
const { STATES, termsAt } = require('./repShares');

const FIRST_DAY = '2024-01-01';
const LIST_LIMIT = 200;

/** ?month=2026-11, or ?from=&to= (days); this month up to today without them. */
function periodOf(query = {}, now = new Date()) {
  const today = isoDay(now);
  let { from: fromDay, to: toDay } = query;
  if (!fromDay && !toDay) {
    const month = query.month || monthOf(today);
    if (!isMonth(month) || month < monthOf(FIRST_DAY) || month > monthOf(today)) throw refuse(400, 'INVALID_MONTH', 'اختار شهر صحيح.');
    fromDay = firstDay(month);
    toDay = lastDay(month) > today ? today : lastDay(month);
  }
  if (typeof fromDay !== 'string' || typeof toDay !== 'string' || !dayStart(fromDay) || !dayStart(toDay)) throw refuse(400, 'INVALID_DAY', 'اختار اليوم الأول والأخير.');
  if (fromDay > toDay) throw refuse(400, 'INVALID_DAY', 'أول يوم لازم يكون قبل آخر يوم.');
  if (toDay > today) throw refuse(400, 'INVALID_DAY', 'آخر يوم لسا ما إجا.');
  if (fromDay < FIRST_DAY) throw refuse(400, 'INVALID_DAY', 'أقدم يوم بتقدر تختاره 01/01/2024.');
  const month = monthOf(fromDay);
  const whole = fromDay === firstDay(month) && (toDay === lastDay(month) || (toDay === today && month === monthOf(today)));
  return { fromDay, toDay, month: whole ? month : '' };
}

/** An account that has something to say in the period: money, or his in it. */
function belongs(shares, row, period, at) {
  if (row.received !== 0 || row.share !== 0) return true;
  if (new Date(row.since).getTime() > at) return false;
  const start = dayStart(period.fromDay).getTime();
  if (row.state === 'left') return new Date(shares.link.until).getTime() >= start;
  return row.state !== 'over' || shares.monthsEnd(at) >= start;
}

/** The period's figures as they are now: { rep, period, rows, totals }, in shekels. */
async function statement(rep, period, now = new Date()) {
  const book = (await readBooks([rep])).books.get(String(rep._id));
  const named = await namesOf(book.links.map((shares) => shares.link));
  // The state at the period's last moment, not today's.
  const at = Math.min(now.getTime(), dayEnd(period.toDay).getTime() - 1);
  const terms = termsAt(rep.terms, at);
  const rows = book.links.toReversed()
    .map((shares) => ({ shares, row: linkRow(shares, named, { ...period, at }) }))
    .filter(({ shares, row }) => belongs(shares, row, period, at))
    .map(({ row }) => ({
      accountId: row.accountId,
      side: row.side,
      name: row.name,
      publicId: row.publicId,
      signedUpDay: row.signedUpDay,
      received: row.received,
      share: row.share,
      percents: row.percents,
      state: row.state,
      stateText: row.stateText,
      leftTo: row.leftTo || '',
      leftDay: row.leftDay || '',
      leftWhy: row.leftWhy || '',
    }));
  const totals = book.totals(period.fromDay, period.toDay);
  return {
    rep: { id: String(rep._id), name: rep.name, governorate: rep.governorate, driverPercent: terms.driverPercent, storePercent: terms.storePercent },
    period,
    rows,
    totals: {
      received: shekels(book.received(period.fromDay, period.toDay)),
      ...Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, shekels(value)])),
    },
  };
}

const repStatement = async (id, query, now = new Date()) => statement(await repById(id), periodOf(query, now), now);

const sameTotals = (a, b) => ['received', 'earned', 'before', 'taken', 'left'].every((key) => a[key] === b[key]);

/** An issued invoice in the shape of a statement, with its number. */
function invoiceView(invoice) {
  return {
    id: String(invoice._id),
    number: invoice.number,
    issuedAt: invoice.issuedAt,
    byName: invoice.adminName || '',
    rep: { id: String(invoice.repId), ...invoice.rep },
    period: { fromDay: invoice.fromDay, toDay: invoice.toDay, month: invoice.month || '' },
    rows: invoice.rows.map((row) => ({ ...row, accountId: String(row.accountId), stateText: STATES[row.state] })),
    totals: invoice.totals,
  };
}

/** Issues the invoice of a period. Another one for the same days needs [input].again. */
async function issueInvoice({ id, input = {}, admin = {}, now = new Date() }) {
  const rep = await repById(id);
  const period = periodOf(input, now);
  const figures = await statement(rep, period, now);
  const requestId = requestIdOf(input);
  const invoice = await inTransaction(async (session) => {
    await lockRep(id, session);
    const pressed = requestId && await RepInvoice.findOne({ requestId }).session(session).lean();
    if (pressed) return pressed;
    const before = await RepInvoice.findOne({ repId: id, fromDay: period.fromDay, toDay: period.toDay }).sort({ number: -1 }).session(session).lean();
    if (before && input.again !== true) {
      throw refuse(409, 'INVOICE_EXISTS', `طلعت فاتورة رقم ${before.number} لنفس المدة من قبل. بدك تطلّع وحدة جديدة؟`, { invoiceId: String(before._id), number: before.number });
    }
    const counter = await Counter.findOneAndUpdate({ _id: 'repInvoice' }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session });
    const { id: repId, ...kept } = figures.rep;
    const [created] = await RepInvoice.create([{
      repId, number: counter.seq, ...period, issuedAt: now, adminName: admin.adminName || '', rep: kept, rows: figures.rows, totals: figures.totals, requestId,
    }], { session });
    return created.toObject();
  });
  return {
    invoice: invoiceView(invoice),
    name: rep.name,
    message: `طلعت فاتورة رقم ${invoice.number} للمندوب ${rep.name}، من ${formatDate(dayStart(period.fromDay))} لـ ${formatDate(dayStart(period.toDay))}.`,
  };
}

/** One issued invoice of the rep [repId]. */
async function readInvoice(repId, invoiceId) {
  const invoice = await RepInvoice.findOne({ _id: invoiceId, repId }).lean();
  if (!invoice) throw refuse(404, 'INVOICE_NOT_FOUND', 'هالفاتورة مش موجودة.');
  return invoiceView(invoice);
}

/** With what the same days say today when it is not the same any more (a payment undone since), or null. */
async function openInvoice(repId, invoiceId, now = new Date()) {
  const invoice = await readInvoice(repId, invoiceId);
  const live = await statement(await FieldRep.findById(repId).lean(), invoice.period, now);
  return { invoice, totalsNow: sameTotals(live.totals, invoice.totals) ? null : live.totals };
}

async function listInvoices(repId) {
  await repById(repId);
  const rows = await RepInvoice.find({ repId }).sort({ number: -1 }).limit(LIST_LIMIT).select('number fromDay toDay month issuedAt adminName totals').lean();
  return rows.map((row) => ({
    id: String(row._id), number: row.number, period: { fromDay: row.fromDay, toDay: row.toDay, month: row.month || '' }, issuedAt: row.issuedAt, byName: row.adminName || '', totals: row.totals,
  }));
}

module.exports = { issueInvoice, listInvoices, openInvoice, periodOf, readInvoice, repStatement };
