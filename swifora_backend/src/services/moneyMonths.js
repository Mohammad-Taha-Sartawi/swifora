// «سكّر الشهر» on «حساب المصاري» (the owner, 2026-12-25): the figures of a
// month that is over are kept as they stand, and its entries stop changing.
// What changes in it later is worked out by services/moneyBook.js. Months are
// closed in their order (the empty ones before it with it), and only the last
// closed one can be opened.
const MoneyClosing = require('../models/MoneyClosing');
const MoneyMonths = require('../models/MoneyMonths');
const {
  firstDay, isMonth, lastDay, monthName, monthOf,
} = require('./calendarMonth');
const { isoDay } = require('./displayTime');
const {
  closeFirst, monthCheck, moneyReport, openBook, readMoney, standing,
} = require('./moneyAccount');
const { keptMonths, Tally } = require('./moneyBook');
const { amountText, listEntries } = require('./moneyEntries');
const { agorot } = require('./moneyLedger');
const { KEY, readMonths } = require('./moneyMonthLock');
const { writeDueEntries } = require('./moneyRules');
const { OrderActionError } = require('./orderEvents');

const refuse = (status, code, message) => new OrderActionError(status, code, message);
const ELSEWHERE = 'الشهور تغيّرت من شاشة ثانية. هاي آخر نسخة، شوفها وجرّب كمان مرة.';

function monthInput(month) {
  if (!isMonth(month)) throw refuse(400, 'INVALID_MONTH', 'اختار شهر صحيح.');
  return month;
}

/** Moves the list of closed months on, from the version that was read; false when another was first. */
async function saveMonths(version, update) {
  try {
    return Boolean(await MoneyMonths.findOneAndUpdate(
      { _id: KEY, version: version === 0 ? { $in: [0, null] } : version },
      { ...update, $inc: { version: 1 } },
      { upsert: version === 0, returnDocument: 'after' },
    ).lean());
  } catch (error) {
    // Two first closings at once.
    if (error?.code !== 11000) throw error;
    return false;
  }
}

/** Whether the listed [entries] are the ones the figures of the [kept] months came from. */
function sameEntries(kept, entries) {
  return new Tally(['day', 'row'])
    .add(kept.flatMap(({ own }) => own.filter((cell) => cell.col === 'entry')))
    .add(entries.filter((entry) => !entry.cancelledAt)
      .map(({ day, kind, amount }) => ({ day, row: kind, net: agorot(amount), vat: 0 })), -1)
    .list().length === 0;
}

/** [check]: what the owner's screen had of the month (moneyAccount.js monthCheck). */
async function closeMonth({ month, check = '', admin = {}, now = new Date() }) {
  monthInput(month);
  const name = monthName(month);
  if (month >= monthOf(isoDay(now))) throw refuse(400, 'MONTH_NOT_OVER', `شهر ${name} لسا ما خلص. بيتسكّر بعد آخر يوم فيه.`);
  // What the server was off for is written before the month shuts.
  await writeDueEntries({ now });
  const money = await readMoney(now);
  const book = openBook(money);
  if (month <= book.through) throw refuse(409, 'ALREADY_CLOSED', `شهر ${name} مسكّر من قبل.`);
  if (month < book.first) throw refuse(400, 'EMPTY_MONTH', `ما في مصاري بشهر ${name} ولا قبله.`);
  const earlier = closeFirst(book, month);
  if (earlier) throw refuse(409, 'CLOSE_FIRST', `الشهور بتتسكّر بالترتيب: سكّر ${monthName(earlier)} أول.`);
  const changed = () => refuse(409, 'FIGURES_CHANGED', `أرقام شهر ${name} تغيّرت من لما فتحت الصفحة. هاي آخر أرقام، شوفها وسكّره كمان مرة.`);
  if (check !== monthCheck(book, month)) throw changed();

  const stood = standing(money.ledger);
  const list = await listEntries({ fromDay: firstDay(book.openMonth), toDay: lastDay(month) }, { all: true });
  const kept = keptMonths(book, book.steps, month);
  // Written or cancelled on another screen between the two readings.
  if (!sameEntries(kept, list.entries)) throw changed();
  const closings = kept.map((each) => ({
    ...each,
    at: now,
    adminId: admin.adminId || null,
    adminName: admin.adminName || '',
    stood,
    entries: list.entries.filter((entry) => monthOf(entry.day) === each.month),
  }));
  const saved = await MoneyClosing.insertMany(closings);
  const closed = saved.map((row) => ({ month: row.month, closingId: row._id }));
  if (!await saveMonths(money.months.version, { $push: { closed: { $each: closed } } })) {
    await MoneyClosing.deleteMany({ _id: { $in: closed.map((row) => row.closingId) } });
    throw refuse(409, 'MONTHS_CHANGED', ELSEWHERE);
  }
  const { net } = moneyReport({ range: { key: 'days', fromDay: firstDay(month), toDay: lastDay(month) }, ...money });
  return { message: `تسكّر شهر ${name}، وصافيه ${amountText(net.total)}.` };
}

/** Opens the last closed month: its live figures again, and its entries can change. */
async function openMonth({ month, version, admin = {}, now = new Date() }) {
  monthInput(month);
  const name = monthName(month);
  const { version: read, closed, through } = await readMonths();
  if (month > through) throw refuse(409, 'NOT_CLOSED', `شهر ${name} مفتوح.`);
  if (month !== through) throw refuse(409, 'NOT_LAST', `بينفتح بس آخر شهر تسكّر، وهو ${monthName(through)}.`);
  if (version !== read || !await saveMonths(read, { $pop: { closed: 1 } })) throw refuse(409, 'MONTHS_CHANGED', ELSEWHERE);
  await MoneyClosing.updateOne({ _id: closed.at(-1).closingId }, { $set: { openedAt: now, openedByName: admin.adminName || '' } });
  return { message: `انفتح شهر ${name}، ورجعت أرقامه بتتغيّر.` };
}

module.exports = { closeMonth, openMonth };
