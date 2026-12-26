// The days a dashboard report is for («مبيعات المتاجر», «تقرير المنصة»): a
// ready period or any two days, in Palestine time, a year at most, and the
// periods it is compared with. A range is { key, fromDay, toDay, days } as
// calendar days ("2026-12-24", both included) and { from, to } as instants
// ([from, to), the shape of services/commissionReport.js reportPeriod).
const { dayEnd, dayStart, isoDay } = require('./displayTime');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;
const QUICK_RANGES = Object.freeze(['today', 'week', 'month', 'lastMonth']);

// Calendar arithmetic on the day itself, away from any clock change.
const asDate = (day) => new Date(`${day}T00:00:00Z`);
const asDay = (date) => date.toISOString().slice(0, 10);
const shiftDays = (day, count) => asDay(new Date(asDate(day).getTime() + count * DAY_MS));

/** The last day of the month [day] is in, moved by [months]. */
function monthEnd(day, months = 0) {
  const date = asDate(day);
  return asDay(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1 + months, 0)));
}

const monthStart = (day, months = 0) => `${monthEnd(day, months).slice(0, 8)}01`;

function rangeOf(key, fromDay, toDay) {
  return {
    key,
    fromDay,
    toDay,
    days: Math.round((asDate(toDay) - asDate(fromDay)) / DAY_MS) + 1,
    from: dayStart(fromDay),
    to: dayEnd(toDay),
  };
}

function quickRange(key, today) {
  // The Palestinian week starts on Saturday (as services/storeHours.js).
  if (key === 'week') return rangeOf(key, shiftDays(today, -((asDate(today).getUTCDay() + 1) % 7)), today);
  if (key === 'month') return rangeOf(key, monthStart(today), today);
  if (key === 'lastMonth') return rangeOf(key, monthStart(today, -1), monthEnd(today, -1));
  return rangeOf('today', today, today);
}

/**
 * The range a report was asked for: { range: 'today'|'week'|'month'|
 * 'lastMonth' } or { from, to } as "YYYY-MM-DD"; this month when nothing is
 * said. Days that have not come yet are left out. { range } or { error }.
 */
function reportRange(query = {}, now = new Date()) {
  const today = isoDay(now);
  const { from, to } = query;
  if (!from && !to) {
    const key = query.range || 'month';
    if (!QUICK_RANGES.includes(key)) return { error: 'اختار فترة صحيحة.' };
    return { range: quickRange(key, today) };
  }
  if (typeof from !== 'string' || typeof to !== 'string' || !dayStart(from) || !dayStart(to)) {
    return { error: 'اكتب التاريخين صح: يوم/شهر/سنة، مثل 13/12/2026.' };
  }
  if (from > to) return { error: 'تاريخ البداية لازم يكون قبل تاريخ النهاية.' };
  if (from > today) return { error: 'هالفترة لسا ما إجت. اختر أيام لحد اليوم.' };
  const range = rangeOf('days', from, to > today ? today : to);
  if (range.days > MAX_DAYS) return { error: 'أطول فترة سنة وحدة (366 يوم). قصّر الفترة.' };
  return { range };
}

/** The same number of days, just before [range]. */
function previousRange(range) {
  return rangeOf('previous', shiftDays(range.fromDay, -range.days), shiftDays(range.fromDay, -1));
}

/**
 * The same days of the month before, for a range inside one month; null for
 * a longer one. A month up to its last day is compared with the whole month
 * before it, and a day that month does not have is its last day.
 */
function sameDaysLastMonth(range) {
  if (range.fromDay.slice(0, 7) !== range.toDay.slice(0, 7)) return null;
  const end = monthEnd(range.fromDay, -1);
  const back = (day) => {
    const moved = `${end.slice(0, 8)}${day.slice(8)}`;
    return moved > end ? end : moved;
  };
  const wholeEnd = range.fromDay.endsWith('-01') && range.toDay === monthEnd(range.toDay);
  return rangeOf('lastMonthSameDays', back(range.fromDay), wholeEnd ? end : back(range.toDay));
}

/** What the dashboard gets of a range: its days, not the instants. */
function rangeView({ key, fromDay, toDay, days }) {
  return { key, fromDay, toDay, days };
}

module.exports = { MAX_DAYS, previousRange, rangeView, reportRange, sameDaysLastMonth };
