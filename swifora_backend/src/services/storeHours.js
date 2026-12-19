// Working hours (ساعات الدوام): a store sets them in its app («حسابي»),
// customers see them on its page and, while it is closed, when it opens
// next. A driver sets the same shape (مواعيد دوامي). By themselves they are
// for display; with the automatic switch on (Store.autoOpen,
// User.workHours.auto) services/workHours.js opens and closes the store, or
// turns the driver's availability on and off, at each start and end.
//
// The shape (Store.hours): null when not set (nothing is shown), or 7 days,
// Saturday first as the Palestinian week starts:
//   index 0 Saturday, 1 Sunday, 2 Monday, 3 Tuesday, 4 Wednesday,
//         5 Thursday, 6 Friday.
// Each day is [] (closed) or one or two ranges { from: 'HH:MM', to: 'HH:MM' }
// in Palestine time, sorted by `from`. A range whose `to` comes before its
// `from` ends after midnight, on the next day (18:00–02:00; 18:00–00:00
// closes at midnight). The two ranges of one day may not overlap.
const { reportTimeZone } = require('./commissionReport');

const DAYS = 7;
const MAX_RANGES = 2;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTES_PER_DAY = 24 * 60;

const INVALID = Object.freeze({ error: 'ساعات الدوام غير صحيحة.', code: 'INVALID_HOURS' });
const OVERLAP = Object.freeze({ error: 'فترتا الدوام في اليوم نفسه متداخلتان.', code: 'INVALID_HOURS' });

function minutesOf(time) {
  const match = TIME.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** A range's start and end in minutes from its day's midnight. */
function span(range) {
  const from = minutesOf(range.from);
  const to = minutesOf(range.to);
  return { from, to: to < from ? to + MINUTES_PER_DAY : to };
}

function normalizeDay(day) {
  if (!Array.isArray(day) || day.length > MAX_RANGES) return null;
  const ranges = [];
  for (const range of day) {
    if (!range || typeof range !== 'object') return null;
    const { from, to } = range;
    if (typeof from !== 'string' || typeof to !== 'string') return null;
    if (!TIME.test(from) || !TIME.test(to) || from === to) return null;
    ranges.push({ from, to });
  }
  ranges.sort((a, b) => minutesOf(a.from) - minutesOf(b.from));
  return ranges;
}

/**
 * Checks hours sent by a store: { hours } (null clears them) or
 * { error, code } with the words to show.
 */
function normalizeHours(value) {
  if (value === null) return { hours: null };
  if (!Array.isArray(value) || value.length !== DAYS) return { ...INVALID };
  const hours = [];
  for (const day of value) {
    const ranges = normalizeDay(day);
    if (!ranges) return { ...INVALID };
    if (ranges.length === 2) {
      const [first, second] = ranges.map(span);
      // Sorted by start: the first must end before the second starts (so
      // only the later one may run past midnight).
      if (first.from === second.from || first.to > second.from) return { ...OVERLAP };
    }
    hours.push(ranges);
  }
  return { hours };
}

/** Stored hours as they are sent out; null when not set (or not valid). */
function publicHours(value) {
  if (value === null || value === undefined) return null;
  const { hours } = normalizeHours(value);
  return hours || null;
}

const WEEKDAY_INDEX = Object.freeze({ Sat: 0, Sun: 1, Mon: 2, Tue: 3, Wed: 4, Thu: 5, Fri: 6 });
const clocks = new Map();

/** The day of the week (0 Saturday ... 6 Friday) and minute of [now] in [timeZone]. */
function wallClock(now, timeZone) {
  if (!clocks.has(timeZone)) {
    clocks.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }));
  }
  const parts = {};
  for (const part of clocks.get(timeZone).formatToParts(now)) parts[part.type] = part.value;
  return {
    day: WEEKDAY_INDEX[parts.weekday],
    minute: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
  };
}

/**
 * When a closed store opens next by its hours, read on the wall clock in
 * Palestine (so daylight saving changes nothing): the first range starting
 * after [now] (a store closed inside its own hours opens at its next start).
 * { day: 0..6 (0 Saturday), daysAhead: 0 today, 1 tomorrow ... 7 the same
 * weekday next week, time: 'HH:MM' }, or null without hours or when every
 * day is closed.
 */
function nextOpening(value, now = new Date(), timeZone = reportTimeZone()) {
  const hours = publicHours(value);
  if (!hours) return null;
  const clock = wallClock(now, timeZone);
  for (let ahead = 0; ahead <= DAYS; ahead += 1) {
    const day = (clock.day + ahead) % DAYS;
    for (const range of hours[day]) {
      const start = minutesOf(range.from);
      if (ahead === 0 && start <= clock.minute) continue;
      if (ahead === DAYS && start > clock.minute) continue;
      return { day, daysAhead: ahead, time: range.from };
    }
  }
  return null;
}

/**
 * Whether [now] falls inside the hours, on the wall clock in Palestine: in
 * one of today's ranges, or in the part after midnight of a range of the
 * day before. False without hours.
 */
function isWithinHours(value, now = new Date(), timeZone = reportTimeZone()) {
  const hours = publicHours(value);
  if (!hours) return false;
  const clock = wallClock(now, timeZone);
  for (const range of hours[clock.day]) {
    const { from, to } = span(range);
    if (clock.minute >= from && clock.minute < to) return true;
  }
  for (const range of hours[(clock.day + DAYS - 1) % DAYS]) {
    const { to } = span(range);
    if (to > MINUTES_PER_DAY && clock.minute < to - MINUTES_PER_DAY) return true;
  }
  return false;
}

module.exports = {
  normalizeHours,
  publicHours,
  nextOpening,
  isWithinHours,
};
