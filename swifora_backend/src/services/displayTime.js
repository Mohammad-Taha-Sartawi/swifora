// Dates and times on server-rendered pages (statements, invoices), in
// Palestine time like the rest of the dashboard: "19/11/2026" and
// "10:17 PM" (or "22:17" when the admin chose 24 hours).
const { reportTimeZone } = require('./commissionReport');

const formatters = new Map();

function formatterFor(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return formatters.get(timeZone);
}

function parts(value, timeZone = reportTimeZone()) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const result = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) result[part.type] = part.value;
  return {
    day: result.day,
    month: result.month,
    year: result.year,
    hour: Number(result.hour) % 24,
    minute: result.minute,
  };
}

function formatDate(value) {
  const p = parts(value);
  return p ? `${p.day}/${p.month}/${p.year}` : '';
}

function formatTime(value, timeFormat = '12h') {
  const p = parts(value);
  if (!p) return '';
  if (timeFormat === '24h') return `${String(p.hour).padStart(2, '0')}:${p.minute}`;
  return `${p.hour % 12 || 12}:${p.minute} ${p.hour < 12 ? 'AM' : 'PM'}`;
}

function formatDateTime(value, timeFormat = '12h') {
  const date = formatDate(value);
  return date ? `${date} ${formatTime(value, timeFormat)}` : '';
}

/** "2026-11-19" for an <input type="date"> (Palestine calendar day). */
function isoDay(value) {
  const p = parts(value);
  return p ? `${p.year}-${p.month}-${p.day}` : '';
}

/**
 * The instant a Palestine calendar day starts ("2026-11-19" → its local
 * midnight). Null for anything that is not a real day.
 */
function dayStart(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  // Local midnight: start from UTC midnight and correct by the zone offset
  // (twice, in case the offset changes that day).
  let instant = Date.UTC(year, month - 1, day);
  for (let i = 0; i < 2; i += 1) {
    const p = parts(new Date(instant));
    const shownAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), p.hour, Number(p.minute));
    instant -= shownAsUtc - Date.UTC(year, month - 1, day);
  }
  return new Date(instant);
}

/**
 * The instant of a Palestine date and time as a dashboard form sends it
 * ("2026-12-24T22:30"). Null for anything that is not a real one.
 */
function palestineMoment(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::00)?$/.exec(String(value || ''));
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const midnight = dayStart(match[0].slice(0, 10));
  if (!midnight || hour > 23 || minute > 59) return null;
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  // From midnight, corrected by what the clock shows then (summer time may
  // start or end that day).
  let instant = midnight.getTime() + (hour * 60 + minute) * 60 * 1000;
  for (let i = 0; i < 2; i += 1) {
    const p = parts(new Date(instant));
    instant += wanted - Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), p.hour, Number(p.minute));
  }
  return new Date(instant);
}

/** The instant the day after [isoDate] starts (the end of that day). */
function dayEnd(isoDate) {
  const start = dayStart(isoDate);
  if (!start) return null;
  const next = new Date(start.getTime() + 36 * 60 * 60 * 1000);
  return dayStart(isoDay(next));
}

function money(value) {
  const number = Number(value) || 0;
  return (Math.round(number * 100) / 100).toFixed(2);
}

module.exports = {
  formatDate,
  formatTime,
  formatDateTime,
  isoDay,
  dayStart,
  dayEnd,
  palestineMoment,
  money,
};
