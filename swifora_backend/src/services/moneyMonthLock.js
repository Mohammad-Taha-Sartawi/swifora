// Which months of «حساب المصاري» are closed: what every write there asks
// before it touches a day (services/moneyMonths.js closes and opens them).
const MoneyMonths = require('../models/MoneyMonths');
const { monthName, monthOf } = require('./calendarMonth');
const { OrderActionError } = require('./orderEvents');

const KEY = 'platform';

/** { version, closed: [{ month, closingId }], through }: every month up to [through] is closed. */
async function readMonths() {
  const doc = await MoneyMonths.findById(KEY).lean();
  const closed = doc?.closed || [];
  return { version: doc?.version || 0, closed, through: closed.at(-1)?.month || '' };
}

/** Refuses a change on any of [days] that is in a closed month. */
async function refuseClosedDays(days, whatToDo) {
  const { through } = await readMonths();
  const shut = days.find((day) => monthOf(day) <= through);
  if (!shut) return;
  throw new OrderActionError(409, 'MONTH_CLOSED', `شهر ${monthName(monthOf(shut))} مسكّر. ${whatToDo}`);
}

module.exports = { KEY, readMonths, refuseClosedDays };
