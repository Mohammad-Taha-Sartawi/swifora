// A staff member's hours in the dashboard, and the last day of his account
// (the owner, 2026-12-24). Both are empty until the owner writes them: he
// comes in whenever he likes, as before. They never apply to the owner.
//
// Outside them: signing in is refused with a sentence that says when he may,
// his sessions and live connection end, the support conversations and the
// reports he holds are free again (services/staffHolds.js), and no alert
// reaches his phone (services/alertRecipients.js).
// He is warned WARN_MINUTES before. The hours have the shape and the clock
// of services/storeHours.js: 7 days from Saturday, up to two times a day,
// over midnight allowed, on the clock in Palestine.
const Admin = require('../models/Admin');
const adminDevices = require('./adminDevices');
const { formatDate, isoDay, dayStart } = require('./displayTime');
const { freeAllOf } = require('./staffHolds');
const { isWithinHours, nextOpening, normalizeHours, publicHours } = require('./storeHours');

const WARN_MINUTES = 10;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// Further than this is a slip of the finger.
const LAST_DAY_MAX_YEARS = 5;
const WEEKDAYS = ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

/** 'ended', 'hours', or null when [admin] may use the dashboard at [now]. */
function outsideWork(admin, now = new Date()) {
  if (!admin || admin.isOwner === true) return null;
  if (admin.lastWorkDay && isoDay(now) > admin.lastWorkDay) return 'ended';
  if (publicHours(admin.workHours) && !isWithinHours(admin.workHours, now)) return 'hours';
  return null;
}

/** When his time is up, if that is within WARN_MINUTES; else null. */
function endsSoon(admin, now = new Date()) {
  if (!admin || admin.isOwner === true || (!admin.workHours && !admin.lastWorkDay) || outsideWork(admin, now)) return null;
  const minute = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS;
  for (let ahead = 1; ahead <= WARN_MINUTES; ahead += 1) {
    const at = new Date(minute + ahead * MINUTE_MS);
    if (outsideWork(admin, at)) return at;
  }
  return null;
}

function clockText(time) {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

const endedText = (admin) => `حسابك باللوحة وقف: آخر يوم إلك كان ${formatDate(dayStart(admin.lastWorkDay))}. إذا في غلط احكي مع المدير.`;

/** What he reads when he may not come in now. */
function refusalText(admin, now = new Date()) {
  if (outsideWork(admin, now) === 'ended') return endedText(admin);
  const next = nextOpening(admin.workHours, now);
  // Counted from noon: a day of 23 or 25 hours changes nothing.
  const day = isoDay(new Date(dayStart(isoDay(now)).getTime() + (next.daysAhead + 0.5) * DAY_MS));
  // No time of his is left before the last day.
  if (admin.lastWorkDay && day > admin.lastWorkDay) return endedText(admin);
  const when = { 0: 'اليوم', 1: 'بكرا' }[next.daysAhead] || `يوم ${WEEKDAYS[next.day]}`;
  return `لوحة التحكم مسكّرة إلك هلأ لأنه مش وقت دوامك. بتقدر تدخل ${when} الساعة ${clockText(next.time)}.`;
}

/** What the owner sent: { value: { workHours, lastWorkDay } } or { error }. */
function parseWorkTime(body, current, now = new Date()) {
  const checked = normalizeHours(body?.workHours ?? null);
  if (checked.error) return { error: checked.error };
  if (checked.hours?.every((ranges) => !ranges.length)) return { error: 'اكتب دوام يوم واحد على الأقل، أو اختار «بدون ساعات».' };
  const lastWorkDay = body?.lastWorkDay ?? '';
  if (lastWorkDay !== '') {
    if (typeof lastWorkDay !== 'string' || !dayStart(lastWorkDay)) return { error: 'آخر يوم مش مكتوب صح.' };
    const latest = `${Number(isoDay(now).slice(0, 4)) + LAST_DAY_MAX_YEARS}${isoDay(now).slice(4)}`;
    if (lastWorkDay !== current.lastWorkDay && lastWorkDay < isoDay(now)) return { error: 'آخر يوم لازم يكون اليوم أو بعده. لتوقيفه هلأ استعمل «تجميد الدخول».' };
    if (lastWorkDay > latest) return { error: `آخر يوم أبعد من ${LAST_DAY_MAX_YEARS} سنين. تأكد من التاريخ.` };
  }
  return { value: { workHours: checked.hours, lastWorkDay } };
}

const workTimeOf = (admin) => ({ workHours: publicHours(admin.workHours), lastWorkDay: admin.lastWorkDay || '' });

const rangesText = (ranges) => ranges.map(({ from, to }) => `${clockText(from)} لـ${clockText(to)}`).join(' و');

/** The hours in one line, days with the same times together. */
function hoursText(hours) {
  if (!hours) return 'بدون ساعات (بيدخل بأي وقت)';
  const groups = new Map();
  hours.forEach((ranges, day) => {
    if (ranges.length) groups.set(rangesText(ranges), [...(groups.get(rangesText(ranges)) || []), WEEKDAYS[day]]);
  });
  return [...groups].map(([times, days]) => `${days.join(' و')}: ${times}`).join('، ');
}

const lastDayText = (day) => (day ? formatDate(dayStart(day)) : 'بدون');

/** For the staff log: what changed, before and after. */
function workTimeChanges(before, after) {
  const rows = [
    ['workHours', 'ساعات الدوام', hoursText(before.workHours), hoursText(after.workHours)],
    ['lastWorkDay', 'آخر يوم', lastDayText(before.lastWorkDay), lastDayText(after.lastWorkDay)],
  ];
  return rows.filter(([, , from, to]) => from !== to).map(([field, label, from, to]) => ({ field, label, from, to }));
}

// Whose time was up at the last look: their sessions are over already.
const closed = new Set();

/**
 * Brings the open dashboards of [admin] in line with his time at [now]: out
 * with him when it is over, a warning when it soon is.
 */
async function applyWorkTime(io, admin, now = new Date()) {
  const id = String(admin._id);
  const over = outsideWork(admin, now);
  if (!over) {
    closed.delete(id);
    // Also when there is no end near any more: the warning goes away.
    io?.to(`admin:${id}`).emit('admin_work_time', { endsAt: endsSoon(admin, now) });
    return;
  }
  if (!closed.has(id)) {
    io?.to(`admin:${id}`).emit('admin_work_time', { over });
    // Alerts are not forgotten: his phone rings again in his next hours.
    await adminDevices.signOutEverywhere(io, admin._id, { forget: false, now });
    closed.add(id);
  }
  await freeAllOf(io, admin._id);
}

/** Every half minute (src/index.js): only accounts with hours or a last day. */
async function runWorkTimeSweep({ io, now = new Date() } = {}) {
  const staff = await Admin.find({
    isOwner: { $ne: true },
    status: 'active',
    deleted: { $ne: true },
    $or: [{ workHours: { $ne: null } }, { lastWorkDay: { $gt: '' } }],
  }).select('isOwner workHours lastWorkDay').lean();
  // eslint-disable-next-line no-await-in-loop
  for (const admin of staff) await applyWorkTime(io, admin, now);
}

module.exports = {
  WARN_MINUTES, applyWorkTime, endsSoon, hoursText, outsideWork, parseWorkTime, refusalText, runWorkTimeSweep, workTimeChanges, workTimeOf,
};
