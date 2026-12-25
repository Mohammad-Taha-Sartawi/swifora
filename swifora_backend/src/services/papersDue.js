// «لحد يوم كذا، وبعدها بتوقف عنه الطلبات»: the owner's day for the required
// papers a driver still misses (the owner, 2026-12-24), for one driver or for
// everybody who misses one. No day set, nobody is ever stopped.
//
// The day is on the account (User.papersDue): the last day, the kinds he was
// asked for, and what he was told. He is told at once and once more the day
// before the last; from the day after it, who still misses one of those kinds
// gets no new orders (services/driverStops.js): he signs in, finishes what he
// has and sends the paper. The moment the last one is there, from him or from
// the team, it is all over by itself, and only this: other stops stay.
//
// Each step is claimed on the account first, so two rounds, or a paper that
// comes in the same moment, never tell or stop him twice (runPapersRound).
const Notification = require('../models/Notification');
const User = require('../models/User');
const { recordActivity } = require('./accountActivity');
const { dayStart, formatDate, isoDay } = require('./displayTime');
const { daysLeft, dayText } = require('./driverLicence');
const {
  DriverPapersError, PAPER_FIELDS, REQUIRABLE, REQUIRED_KEY, labelsOf, missingPapers, requiredKinds,
} = require('./driverPapers');
const { createUserNotification } = require('./mobileNotifications');
const { noticeWords } = require('./noticeTexts');
const { readFresh, saveOwnerValue } = require('./ownerSettings');
const { remainingStops } = require('./remainingStops');
const { sendSupportMessage } = require('./supportMessage');

const MIN_DAYS = 3;
const MAX_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const REAL_DRIVERS = Object.freeze({ role: 'provider', status: 'active', deleted: { $ne: true }, demoKitId: null });
const DUE_FIELDS = `status fullName commissionBilling.frozenAt papersAppAt ${PAPER_FIELDS}`;
// Its notices while the day stands (services/noticeRegistry.js).
const ASKING = Object.freeze(['papers_asked', 'papers_day_before', 'papers_stopped']);

const refuse = (status, message, code = '') => { throw new DriverPapersError(status, code, message); };

/** The last day as the owner chose it, checked. */
function checkedDay(value, now = new Date()) {
  const day = typeof value === 'string' && dayStart(value) ? value : '';
  const left = day ? daysLeft(day, now) : 0;
  if (!day || left < MIN_DAYS || left > MAX_DAYS) {
    const at = (days) => formatDate(new Date(now.getTime() + days * DAY_MS));
    refuse(400, `اختار يوم من ${at(MIN_DAYS)} إلى ${at(MAX_DAYS)}: من ${MIN_DAYS} إلى ${MAX_DAYS} يوم من اليوم.`);
  }
  return day;
}

/** What he was asked for and still misses. */
const stillMissing = (driver, required, now) => missingPapers(driver, (driver.papersDue?.kinds || []).filter((kind) => required.includes(kind)), now);

/** Every real driver who misses a required paper: [{ driver, missing }]. */
async function driversMissing(now = new Date(), also = {}) {
  const required = await requiredKinds();
  if (required.length === 0) return [];
  const drivers = await User.find({ ...REAL_DRIVERS, ...also }).select(`${DUE_FIELDS} papersNewAt publicId phoneNumbers phone area governorate`).lean();
  return drivers.map((driver) => ({ driver, missing: missingPapers(driver, required, now) })).filter(({ missing }) => missing.length > 0);
}

/** Whom a day would be for: everybody, or driver [id]. */
async function whoWouldBeTold(id, now) {
  const rows = await driversMissing(now, id ? { _id: id } : {});
  if (rows.length === 0) refuse(409, id ? 'ما ناقصه ولا وثيقة مطلوبة، أو حسابه مش فعّال. حدّث الملف.' : 'ما في سائق ناقصه وثيقة مطلوبة.');
  return rows;
}

/**
 * Before a day is set: how many miss something, how many of them have no such
 * page in their app as far as we know, how many have a day already.
 */
async function previewDue({ id = '', day, now = new Date() }) {
  const checked = checkedDay(day, now);
  const rows = await whoWouldBeTold(id, now);
  const count = (test) => rows.filter(test).length;
  return {
    day: checked,
    stopsFrom: isoDay(new Date(dayStart(checked).getTime() + 36 * 60 * 60 * 1000)),
    missing: rows.length,
    withoutPage: count(({ driver }) => !driver.papersAppAt),
    already: count(({ driver }) => driver.papersDue?.day),
    kinds: REQUIRABLE.map((kind) => ({ label: labelsOf([kind])[0], count: count(({ missing }) => missing.includes(kind)) })).filter((kind) => kind.count > 0),
  };
}

/** Sets or moves the day. [seen]: how many the owner was shown. Returns { day, count }. */
async function setDue({ io = null, id = '', day, seen, admin = null, now = new Date() }) {
  const checked = checkedDay(day, now);
  const rows = await whoWouldBeTold(id, now);
  if (Number(seen) !== rows.length) refuse(409, `تغيّر العدد: هلأ ${rows.length} ناقصهم وثائق. شوف من جديد وابعت.`);
  // A second press, or a day for all after the same one for him: who has just
  // this day already is left as he is, and is not told again.
  const done = await Promise.all(rows.map(({ driver, missing }) => User.updateOne(
    { _id: driver._id, ...REAL_DRIVERS, $nor: [{ 'papersDue.day': checked, 'papersDue.kinds': missing, 'papersDue.frozenAt': null }] },
    { $set: { papersDue: { day: checked, kinds: missing, setAt: now, byName: String(admin?.fullName || '').slice(0, 120), toldAt: null, soonAt: null, frozenAt: null } } },
  )));
  const count = done.filter((result) => result.matchedCount === 1).length;
  if (count === 0) refuse(409, `هالموعد محطوط أصلاً${id ? ' إله' : ' لكل اللي ناقصهم'}، ووصلهم الخبر. ما بعتنا إشي جديد.`);
  rows.filter(({ driver }) => driver.papersDue?.frozenAt).forEach(({ driver }) => refreshHome(io, driver._id));
  // Told by the round, so a restart in the middle leaves nobody untold.
  runPapersRound({ io, now }).catch((error) => console.error('Papers notices failed:', error.message));
  return { day: checked, count };
}

/** Takes the day off one driver or all; who was stopped by it works again. */
async function cancelDue({ io = null, id = '', now = new Date() }) {
  const drivers = await User.find({ role: 'provider', 'papersDue.day': { $gt: '' }, ...(id ? { _id: id } : {}) }).select('_id').lean();
  if (drivers.length === 0) refuse(409, id ? 'ما إله موعد. حدّث الملف.' : 'ما في موعد لحدا.');
  let count = 0;
  for (const { _id } of drivers) if (await endDue({ io, id: _id, notice: 'papers_day_cancelled', now })) count += 1;
  return { count };
}

const refreshHome = (io, id) => { if (io) io.to(`user:${id}`).emit('provider_profile_updated', {}); };

/** What he was told before is over: none stays on top of his list. */
function settleNotices(id) {
  return Notification.updateMany(
    { userId: id, type: 'account_status', noticeKey: { $in: ASKING } },
    { $set: { pinned: false, read: true } },
  ).catch((error) => console.error('Old papers notices not settled:', error.message));
}

async function tell(io, id, notice, parts, { pinned = false, push = true } = {}) {
  await settleNotices(id);
  await createUserNotification({ io, userId: id, type: 'account_status', notice, parts, pinned, push })
    .catch((error) => console.error('Papers notice failed:', error.message));
}

/**
 * Ends the day of one driver, and the stop it made; false when there is none
 * any more. [setAt]: only the day set then, not one the owner set meanwhile.
 */
async function endDue({ io, id, setAt = null, notice, now }) {
  const before = await User.findOneAndUpdate(
    { _id: id, 'papersDue.day': { $gt: '' }, ...(setAt ? { 'papersDue.setAt': setAt } : {}) },
    { $unset: { papersDue: 1 } },
    { returnDocument: 'before' },
  ).select('status commissionBilling.frozenAt licenseExpiresOn papersDue').lean();
  if (!before) return false;
  const left = remainingStops({ status: before.status, duesFrozenAt: before.commissionBilling?.frozenAt, licenseExpiresOn: before.licenseExpiresOn }, now);
  const { frozenAt } = before.papersDue;
  if (frozenAt) {
    refreshHome(io, id);
    await recordActivity({ type: 'papers_stop_ended', at: now, by: 'system', providerId: id });
  }
  await tell(io, id, notice, { تكملة: (frozenAt && left.length === 0 ? ['رجعت توصلك الطلبات.'] : left).join(' ') });
  return true;
}

/**
 * A paper came, went, or the licence's day changed: a day whose papers are
 * all there is over. For driver [id], or everybody with a day.
 */
async function settleDue({ io = null, id = null, now = new Date() } = {}) {
  const [required, drivers] = await Promise.all([
    requiredKinds(),
    User.find({ role: 'provider', 'papersDue.day': { $gt: '' }, ...(id ? { _id: id } : {}) }).select(DUE_FIELDS).lean(),
  ]);
  for (const driver of drivers) {
    if (stillMissing(driver, required, now).length === 0) {
      await endDue({ io, id: driver._id, setAt: driver.papersDue.setAt, notice: 'papers_back', now });
    }
  }
}

/** The step due for a driver: { field, notice, parts }, or null. */
function stepDue({ day, setAt, toldAt, soonAt, frozenAt }, missing, now) {
  const parts = { الوثائق: labelsOf(missing).join('، '), اليوم: dayText(day) };
  const left = daysLeft(day, now);
  // The server was off till after the day: nobody is stopped who was not told.
  if (!toldAt) return left < 0 ? null : { field: 'toldAt', notice: 'papers_asked', parts };
  if (left < 0) return frozenAt ? null : { field: 'frozenAt', notice: 'papers_stopped', parts };
  if (left <= 1 && !soonAt && isoDay(setAt) !== isoDay(now)) {
    return { field: 'soonAt', notice: 'papers_day_before', parts };
  }
  return null;
}

/**
 * One round: every step whose time came, and the end of a day whose papers
 * are all there, also one stopped by it (the server went off in between).
 * Returns how many were told.
 */
async function runPapersRound({ io = null, now = new Date() } = {}) {
  const [required, drivers] = await Promise.all([
    requiredKinds(),
    User.find({ ...REAL_DRIVERS, 'papersDue.day': { $gt: '' } }).select(DUE_FIELDS).lean(),
  ]);
  let told = 0;
  for (const driver of drivers) {
    const missing = stillMissing(driver, required, now);
    if (missing.length === 0) {
      await settleDue({ io, id: driver._id, now });
      continue;
    }
    const step = stepDue(driver.papersDue, missing, now);
    if (!step) continue;
    const claimed = await User.updateOne(
      { _id: driver._id, 'papersDue.day': driver.papersDue.day, 'papersDue.setAt': driver.papersDue.setAt, [`papersDue.${step.field}`]: null },
      { $set: { [`papersDue.${step.field}`]: now } },
    );
    if (claimed.modifiedCount !== 1) continue;
    if (step.field === 'frozenAt') {
      refreshHome(io, driver._id);
      await recordActivity({ type: 'papers_stopped', at: now, by: 'system', providerId: driver._id, note: labelsOf(missing).join('، ') });
      // A paper that came while it was being written.
      await settleDue({ io, id: driver._id, now });
      if (!await User.exists({ _id: driver._id, 'papersDue.frozenAt': { $gt: new Date(0) } })) continue;
    }
    // The first is a line in his support chat too, where he may answer with
    // the pictures; its push is that line's.
    const first = step.field === 'toldAt';
    await tell(io, driver._id, step.notice, step.parts, { pinned: true, push: !first });
    if (first) await sendSupportMessage({ io, userId: driver._id, text: (await noticeWords(step.notice, step.parts)).body, adminUser: null }).catch((error) => console.error('Papers message failed:', error.message));
    told += 1;
  }
  return told;
}

/** The owner's page: which kinds are required, and the version of that choice. */
async function requiredView() {
  const saved = await readFresh(REQUIRED_KEY);
  const kinds = saved?.value?.kinds || [];
  return { version: saved?.version || 0, kinds: REQUIRABLE.map((kind) => ({ kind, label: labelsOf([kind])[0], required: kinds.includes(kind) })) };
}

/** Saves which kinds are required. A day already told is about what was asked then. */
async function saveRequired({ io = null, kinds, version, admin }) {
  if (!Array.isArray(kinds) || !kinds.every((kind) => REQUIRABLE.includes(kind)) || !Number.isInteger(version)) {
    refuse(400, 'اختار الوثائق من القائمة. حدّث الصفحة وجرّب مرة ثانية.');
  }
  const before = (await readFresh(REQUIRED_KEY))?.value?.kinds || [];
  const next = REQUIRABLE.filter((kind) => kinds.includes(kind));
  if (!await saveOwnerValue(REQUIRED_KEY, { kinds: next }, { version, adminId: admin?.id || null })) {
    refuse(409, 'تغيّرت الوثائق المطلوبة قبل شوي. حدّث الصفحة.');
  }
  await settleDue({ io });
  return { before, next };
}

module.exports = {
  MAX_DAYS, MIN_DAYS, cancelDue, checkedDay, driversMissing, previewDue, requiredView, runPapersRound, saveRequired, setDue, settleDue, stepDue,
};
