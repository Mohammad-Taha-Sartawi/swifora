// A stop with an optional start and end time (Palestine time): maintenance
// (services/maintenance.js) and a part of the app (services/appPauses.js).
// Nothing runs on a timer: each request asks whether the stop is on now, so
// it starts and ends at its minute by itself.
const { palestineMoment } = require('./displayTime');

// The furthest day the owner may write: a mistyped year never leaves the
// app stopped, or a stop forgotten, for longer.
const MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;

function dateOf(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Switched on and not over: it is on now, or will be at its start. */
function isSwitchedOn(stop, now = Date.now()) {
  if (stop?.enabled !== true) return false;
  const end = dateOf(stop.endsAt);
  return !end || end.getTime() > now;
}

/** On at this moment. */
function isOnNow(stop, now = Date.now()) {
  if (!isSwitchedOn(stop, now)) return false;
  const start = dateOf(stop.startsAt);
  return !start || start.getTime() <= now;
}

/**
 * The times the dashboard sent ("2026-12-24T22:00" in Palestine time, or
 * nothing), checked: { startsAt, endsAt } or { error }.
 */
function windowInput(body, now = Date.now()) {
  const times = {};
  for (const [key, name] of [['startsAt', 'البداية'], ['endsAt', 'النهاية']]) {
    const value = body?.[key];
    if (value === undefined || value === null || value === '') {
      times[key] = null;
      continue;
    }
    times[key] = palestineMoment(value);
    if (!times[key]) return { error: `وقت ${name} غير صحيح.` };
    if (times[key].getTime() > now + MAX_AHEAD_MS) return { error: `وقت ${name} بعيد كثير (أكثر من سنة).` };
  }
  if (times.endsAt && times.endsAt.getTime() <= now) return { error: 'وقت النهاية مرّ. اختر وقتاً جاي أو اترك الخانة فاضية.' };
  if (times.startsAt && times.endsAt && times.endsAt <= times.startsAt) {
    return { error: 'وقت النهاية لازم يكون بعد وقت البداية.' };
  }
  return times;
}

module.exports = { MAX_AHEAD_MS, dateOf, isOnNow, isSwitchedOn, windowInput };
