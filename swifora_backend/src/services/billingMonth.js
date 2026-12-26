'use strict';

// The month of collection, for drivers and stores (the owner, 2026-12-24):
//
// - A month is the calendar month in Palestine (28 to 31 days). It ends when
//   the next one starts: midnight, day 1.
// - Its last WARNING_DAYS days are the warning: what is owed when they start
//   has to be paid before the month ends. Not paid: frozen on day 1.
// - Someone who owed nothing when the warning started (or paid during it) is
//   not frozen for what came in the last days: that is due with the next
//   month (clearedEndsAt). So nobody is frozen without the full warning.
// - An account given another length in the dashboard (10 days, 60 days...)
//   counts days from its own start; the warning is its last days too.
//
// Dates only: the money and the writes are in commissionBilling.js and
// storeBilling.js.

const DAY_MS = 24 * 60 * 60 * 1000;
const WARNING_DAYS = 3;
// The cycleDays that means "a calendar month".
const MONTH_DAYS = 30;
const TIME_ZONE = 'Asia/Hebron';

const zoneParts = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

function addDays(date, days) {
  return new Date(new Date(date).getTime() + days * DAY_MS);
}

function localParts(date) {
  const parts = {};
  for (const { type, value } of zoneParts.formatToParts(new Date(date))) parts[type] = Number(value);
  return parts;
}

/** Palestine's offset from UTC at [date], in ms. */
function offsetAt(date) {
  const at = Math.floor(new Date(date).getTime() / 1000) * 1000;
  const p = localParts(at);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
}

/** Midnight in Palestine of day 1 of the month ([month] from 0, may pass 11). */
function monthStart(year, month) {
  const local = Date.UTC(year, month, 1);
  const guess = local - offsetAt(local);
  return new Date(local - offsetAt(guess));
}

/** The same day and hour [months] months after [date] in Palestine, on the last day of a shorter month. */
function monthsAfter(date, months) {
  const p = localParts(date);
  const day = Math.min(p.day, new Date(Date.UTC(p.year, p.month + months, 0)).getUTCDate());
  const local = Date.UTC(p.year, p.month - 1 + months, day, p.hour, p.minute, p.second) + (new Date(date).getTime() % 1000);
  const guess = local - offsetAt(local);
  return new Date(local - offsetAt(guess));
}

/** The end of the calendar month [date] is in: the start of the next one. */
function monthEndAfter(date) {
  const p = localParts(date);
  return monthStart(p.year, p.month);
}

/** Whether [date] is exactly the start of a calendar month. */
function isMonthStart(date) {
  const at = new Date(date).getTime();
  return Number.isFinite(at) && monthEndAfter(at - 1).getTime() === at;
}

/** [date] itself when it ends a calendar month, or the end of the month it is in. */
function monthEndFrom(date) {
  return isMonthStart(date) ? new Date(date) : monthEndAfter(date);
}

function isCalendar(cycleDays) {
  return Number(cycleDays) === MONTH_DAYS;
}

/** The end of the period that starts at [start]. */
function periodEnd(start, cycleDays) {
  return isCalendar(cycleDays) ? monthEndAfter(start) : addDays(start, Number(cycleDays));
}

/**
 * When the warning of the period ending at [end] starts. A period of
 * WARNING_DAYS or less has none inside it: the days are given after it.
 */
function warningFrom(end, cycleDays) {
  return Number(cycleDays) > WARNING_DAYS ? addDays(end, -WARNING_DAYS) : new Date(end);
}

/** Whether [now] is in the warning days of the period ending at [end]. */
function inWarning(end, cycleDays, now = new Date()) {
  if (!end) return false;
  return now >= warningFrom(end, cycleDays) && now < new Date(end);
}

/**
 * The period that starts at [start]: its end, and [clearedEndsAt] when it
 * starts inside its own warning days (what it brings waits for the next one).
 */
function openPeriod(start, cycleDays) {
  const from = new Date(start);
  const end = periodEnd(from, cycleDays);
  return {
    cycleStartedAt: from,
    cycleEndsAt: end,
    clearedEndsAt: from > warningFrom(end, cycleDays) && from < end ? end : null,
  };
}

/**
 * The first period of an account accepted now with [freeDays]: they run to
 * the end of the calendar month they end in; a [subscription]'s first period
 * is the free days alone, and its first paid month the days left of that
 * month. With no free days the month it is in starts at once.
 */
function firstPeriod({ subscription, freeDays, now }) {
  if (!(freeDays > 0)) return openPeriod(now, MONTH_DAYS);
  const freeEnds = addDays(now, freeDays);
  return { cycleStartedAt: now, cycleEndsAt: subscription ? freeEnds : monthEndFrom(freeEnds) };
}

/**
 * Whether what is owed at the period's end waits for the next one: nothing
 * was due when its warning started, or the period ends inside a calendar
 * month (the free days, a month sold before 2026-12-24): nobody is frozen
 * before the calendar month ends.
 */
function isCleared(billing) {
  if (!billing?.cycleEndsAt) return false;
  if (isCalendar(billing.cycleDays || MONTH_DAYS) && !isMonthStart(billing.cycleEndsAt)) return true;
  return Boolean(billing.clearedEndsAt)
    && new Date(billing.clearedEndsAt).getTime() === new Date(billing.cycleEndsAt).getTime();
}

/** [date] as people read it: the end of a month as the last second of its last day. */
function lastMoment(date) {
  return date && isMonthStart(date) ? new Date(new Date(date).getTime() - 1000) : (date || null);
}

/**
 * For an account that still owes a month that ended: when the calendar month
 * it is in now started (or its own period ended, if that is later). What
 * came since is this month's, due at its own end, not with that rest. Null
 * when its period still runs, or is counted in days.
 */
function newMonthStart(billing, now = new Date()) {
  if (!billing?.cycleEndsAt || new Date(billing.cycleEndsAt) > now) return null;
  if (!isCalendar(billing.cycleDays || MONTH_DAYS)) return null;
  const p = localParts(now);
  const start = monthStart(p.year, p.month - 1);
  const ended = new Date(billing.cycleEndsAt);
  return ended > start ? ended : start;
}

/**
 * The per-order month of an account whose free month now ends at [freeUntil]
 * (shortened or ended by the owner): its end comes back to the calendar
 * month the free days end in, or null when it does not move. [billing]: the
 * driver's commissionBilling or the store's billing.
 */
function periodAfterFree(billing, freeUntil, now = new Date()) {
  if (billing?.enabled !== true || billing.graceEndsAt || billing.frozenAt) return null;
  if (!billing.cycleEndsAt || !isCalendar(billing.cycleDays || MONTH_DAYS)) return null;
  const period = openPeriod(new Date(freeUntil) > now ? freeUntil : now, MONTH_DAYS);
  const end = new Date(billing.cycleEndsAt);
  if (period.cycleEndsAt < end) return period;
  // Shortened into the month's last days before, and now to earlier in it:
  // that month is asked for after all.
  const cleared = billing.clearedEndsAt && new Date(billing.clearedEndsAt).getTime() === end.getTime();
  const reopened = cleared && !period.clearedEndsAt && period.cycleEndsAt.getTime() === end.getTime()
    && !inWarning(end, MONTH_DAYS, now);
  return reopened ? period : null;
}

/**
 * The same for a subscription whose free days were not charged for: ended
 * now, its month starts now (the days left in the calendar month are
 * charged); shortened, its free days end at [freeUntil] and the charged ones
 * start there. Null when nothing moves: also for a calendar month already
 * running, whose price leaves out its free days by itself.
 */
function subscriptionAfterFree(billing, freeUntil, now = new Date()) {
  if (billing?.enabled !== true || billing.graceEndsAt || billing.frozenAt) return null;
  if (!billing.cycleEndsAt || !isCalendar(billing.cycleDays || MONTH_DAYS)) return null;
  if (isMonthStart(billing.cycleEndsAt)) return null;
  if (new Date(freeUntil) <= now) return openPeriod(now, MONTH_DAYS);
  if (new Date(freeUntil) >= new Date(billing.cycleEndsAt)) return null;
  return { cycleStartedAt: billing.cycleStartedAt, cycleEndsAt: new Date(freeUntil), clearedEndsAt: null };
}

/**
 * The last moment to pay for someone warned [now]: the end of the period;
 * told more than a day late (the server was off, a payment was undone),
 * the full WARNING_DAYS from now.
 */
function payDeadline(end, cycleDays, now = new Date()) {
  const onTime = Number(cycleDays) > WARNING_DAYS && now < addDays(warningFrom(end, cycleDays), 1);
  return onTime ? new Date(end) : addDays(now, WARNING_DAYS);
}

/**
 * Until when the rest of a part payment may wait: [days] from now, and never
 * before the end of the period whose warning is running, nor before the 3
 * days of a warning already given.
 */
function instalmentDeadline(billing, days, now = new Date()) {
  const asked = addDays(now, days);
  const warned = billing?.graceEndsAt && !billing.frozenAt ? new Date(billing.graceEndsAt) : null;
  const by = warned && warned > asked && warned <= addDays(now, WARNING_DAYS) ? warned : asked;
  const end = billing?.cycleEndsAt ? new Date(billing.cycleEndsAt) : null;
  if (end && end > by
    && inWarning(end, Number(billing.cycleDays) || MONTH_DAYS, now)) return end;
  return by;
}

/**
 * What the subscription costs for the period [from, to): [amount], or, for
 * a part of a calendar month (started inside it), the share of its days in
 * whole shekels, as payments are.
 */
function periodPrice(amount, from, to, cycleDays) {
  const value = Number(amount) || 0;
  if (!(value > 0) || !isCalendar(cycleDays) || !isMonthStart(to)) return value;
  const end = new Date(to).getTime();
  const last = localParts(end - 1);
  const start = monthStart(last.year, last.month - 1).getTime();
  const share = (end - new Date(from).getTime()) / (end - start);
  if (!(share > 0) || share >= 1) return value;
  return Math.round(value * share);
}

const dayFormat = new Intl.DateTimeFormat('ar-u-nu-latn', {
  timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long',
});
const timeFormat = new Intl.DateTimeFormat('ar-u-nu-latn', {
  timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit',
});

// The per-order amount kept when the general one changes (lockedRateUntil on
// a driver's commissionBilling or a store's billing) belongs to the month
// that was running then: it ends when that month does, wherever its end is
// moved to. Every place that moves an end asks movedRate.

/** Whether [billing] keeps an amount for the month it is in now. */
function keepsRate(billing) {
  return Boolean(billing?.lockedRateUntil && billing.cycleEndsAt)
    && new Date(billing.lockedRateUntil).getTime() === new Date(billing.cycleEndsAt).getTime();
}

/** What the end of the month of [billing] (its fields under [path]) moving to [end] changes in it. */
function movedRate(path, billing, end) {
  return keepsRate(billing) ? { [`${path}.lockedRateUntil`]: end } : {};
}

/** A deadline in words: the end of a month as its last day, not as midnight. */
function formatDeadline(date) {
  try {
    if (isMonthStart(date)) return `نهاية يوم ${dayFormat.format(new Date(new Date(date).getTime() - 1))}`;
    return timeFormat.format(new Date(date));
  } catch (_) {
    return new Date(date).toISOString().slice(0, 16).replace('T', ' ');
  }
}

module.exports = {
  MONTH_DAYS,
  WARNING_DAYS,
  addDays,
  firstPeriod,
  formatDeadline,
  inWarning,
  instalmentDeadline,
  isCalendar,
  isCleared,
  isMonthStart,
  keepsRate,
  lastMoment,
  monthEndAfter,
  monthEndFrom,
  monthsAfter,
  movedRate,
  newMonthStart,
  openPeriod,
  payDeadline,
  periodAfterFree,
  periodEnd,
  periodPrice,
  subscriptionAfterFree,
  warningFrom,
};
