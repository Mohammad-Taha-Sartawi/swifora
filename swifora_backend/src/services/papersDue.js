// «لحد يوم كذا، وبعدها بتوقف عنه الطلبات»: the owner's day for a driver whose
// file misses his vehicle or its papers (services/vehiclePapers.js; the owner,
// 2026-12-24 and 25), for one driver or for everybody who misses something. No
// day set, nobody is ever stopped.
//
// The day is on the account (User.papersDue): the last day, what he missed when
// it was set, and what he was told. He is told at once and once more the day
// before the last; from the day after it, who still misses something gets no
// new orders (services/driverStops.js): he signs in, finishes what he has and
// sends it. The moment all of it is in his file, it is over by itself, and only
// this: other stops stay. What he sent and waits for the team counts as there
// for as long as it waits: the day stays, and nothing is told or stopped by it
// (services/paperReviews.js). A day for everybody is on him too, untold: if he
// is refused he hears of it then, and owes like the others.
//
// Each step is claimed on the account first, so two rounds, or a paper that
// comes in the same moment, never tell or stop him twice (runPapersRound).
const Notification = require('../models/Notification');
const User = require('../models/User');
const { recordActivity } = require('./accountActivity');
const { dayStart, formatDate, isoDay } = require('./displayTime');
const { daysLeft, dayText } = require('./driverLicence');
const { createUserNotification } = require('./mobileNotifications');
const { noticeWords } = require('./noticeTexts');
const { remainingStops } = require('./remainingStops');
const { sendSupportMessage } = require('./supportMessage');
const {
  DriverPapersError, OWED, PAPER_FIELDS, RULE_WORDS, VEHICLE, canSendIt, isWaiting, missingFromFile, owedLabels, paperState,
} = require('./vehiclePapers');

const MIN_DAYS = 3;
const MAX_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const REAL_DRIVERS = Object.freeze({ role: 'provider', status: 'active', deleted: { $ne: true }, demoKitId: null });
const DUE_FIELDS = `status fullName commissionBilling.frozenAt papersAppAt papersFormAt ${PAPER_FIELDS}`;
// The notices that ask him for something (services/noticeRegistry.js).
const ASKING = Object.freeze(['papers_asked', 'papers_day_before', 'papers_stopped', 'papers_refused']);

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

/**
 * What the day is about and is not in his file. A day set before 2026-12-25
 * asked for papers alone ([byVehicle] is not on it): all of those there, it is
 * over, and he is not stopped for a vehicle he was never asked about.
 */
function stillMissing(driver, now) {
  const missing = missingFromFile(driver, now);
  const { byVehicle, kinds = [] } = driver.papersDue || {};
  const askedThere = kinds.every((kind) => kind === VEHICLE || paperState(driver, kind, now) === 'arrived');
  return !byVehicle && askedThere ? [] : missing;
}

/** Every real driver whose file misses his vehicle or a paper of it: [{ driver, missing }]. */
async function driversMissing(now = new Date(), also = {}) {
  const drivers = await User.find({ ...REAL_DRIVERS, ...also }).select(DUE_FIELDS).lean();
  return drivers.map((driver) => ({ driver, missing: missingFromFile(driver, now) })).filter(({ missing }) => missing.length > 0);
}

/** Whom a day would be for, everybody or driver [id]: { rows } who hear of it now, { waiting } who sent, till they are refused. */
async function whoWouldBeTold(id, now) {
  const all = await driversMissing(now, id ? { _id: id } : {});
  const rows = all.filter(({ driver }) => !isWaiting(driver));
  if (rows.length === 0) refuse(409, id ? 'ما ناقصه إشي، أو بعت وبيستنى المراجعة، أو حسابه مش فعّال. حدّث الملف.' : 'ما في سائق ناقصه إشي.');
  return { rows, waiting: all.filter(({ driver }) => isWaiting(driver)) };
}

/**
 * Before a day is set: how many miss something, how many of them have no page
 * in their app to send it as far as we know, how many have a day already, and
 * how many sent and wait for the team (they hear of the day only if refused).
 */
async function previewDue({ id = '', day, now = new Date() }) {
  const checked = checkedDay(day, now);
  const [{ rows }, waiting] = await Promise.all([
    whoWouldBeTold(id, now),
    User.countDocuments({ ...REAL_DRIVERS, 'papersSent.status': 'waiting' }),
  ]);
  const count = (test) => rows.filter(test).length;
  return {
    day: checked,
    stopsFrom: isoDay(new Date(dayStart(checked).getTime() + 36 * 60 * 60 * 1000)),
    missing: rows.length,
    withoutPage: count(({ driver, missing }) => !canSendIt(driver, missing)),
    already: count(({ driver }) => driver.papersDue?.day),
    waiting,
    kinds: OWED.map((key) => ({ label: owedLabels([key])[0], count: count(({ missing }) => missing.includes(key)) })).filter((kind) => kind.count > 0),
  };
}

/** Sets or moves the day. [seen]: how many the owner was shown. Returns { day, count }. */
async function setDue({ io = null, id = '', day, seen, admin = null, now = new Date() }) {
  const checked = checkedDay(day, now);
  const { rows, waiting } = await whoWouldBeTold(id, now);
  if (Number(seen) !== rows.length) refuse(409, `تغيّر العدد: هلأ ${rows.length} ناقصهم وثائق. شوف من جديد وابعت.`);
  // A second press, or a day for all after the same one for him: who has just
  // this day already is left as he is, and is not told again. One whose papers
  // came since they were read gets it as those who wait do: nothing is told him
  // till they are decided (runPapersRound).
  const give = (all) => Promise.all(all.map(({ driver, missing }) => User.updateOne(
    {
      _id: driver._id, ...REAL_DRIVERS,
      $nor: [{ 'papersDue.day': checked, 'papersDue.kinds': missing, 'papersDue.byVehicle': true, 'papersDue.frozenAt': null }],
    },
    { $set: { papersDue: { day: checked, kinds: missing, byVehicle: true, setAt: now, byName: String(admin?.fullName || '').slice(0, 120), toldAt: null, soonAt: null, frozenAt: null } } },
  )));
  const [done] = await Promise.all([give(rows), give(waiting)]);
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
  // He sent before he heard of the day: that it is over says nothing to him.
  if (before.papersDue.toldAt || frozenAt) await tell(io, id, notice, { تكملة: (frozenAt && left.length === 0 ? ['رجعت توصلك الطلبات.'] : left).join(' ') });
  else await settleNotices(id);
  return true;
}

/**
 * A paper came, went, or his vehicle or the licence's day changed: a day with
 * nothing missing any more is over, and without a day, what a refusal asked of
 * driver [id]. For him, or everybody with a day.
 */
async function settleDue({ io = null, id = null, now = new Date() } = {}) {
  const drivers = await User.find({ role: 'provider', 'papersDue.day': { $gt: '' }, ...(id ? { _id: id } : {}) }).select(DUE_FIELDS).lean();
  for (const driver of drivers) {
    if (stillMissing(driver, now).length === 0) {
      await endDue({ io, id: driver._id, setAt: driver.papersDue.setAt, notice: 'papers_back', now });
    }
  }
  if (!id || drivers.length > 0) return;
  const driver = await User.findOne({ _id: id, role: 'provider' }).select(DUE_FIELDS).lean();
  if (driver && missingFromFile(driver, now).length === 0) await settleNotices(id);
}

/** The step due for a driver: { field, notice, parts }, or null. */
function stepDue({ day, setAt, toldAt, soonAt, frozenAt }, missing, now) {
  const parts = { الوثائق: owedLabels(missing).join('، '), اليوم: dayText(day) };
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
  const drivers = await User.find({ ...REAL_DRIVERS, 'papersDue.day': { $gt: '' } }).select(DUE_FIELDS).lean();
  let told = 0;
  for (const driver of drivers) {
    const missing = stillMissing(driver, now);
    if (missing.length === 0) {
      await settleDue({ io, id: driver._id, now });
      continue;
    }
    // The team has it: nothing is asked of him till it is decided.
    if (isWaiting(driver)) continue;
    const step = stepDue(driver.papersDue, missing, now);
    if (!step) continue;
    const claimed = await User.updateOne(
      {
        _id: driver._id, 'papersDue.day': driver.papersDue.day, 'papersDue.setAt': driver.papersDue.setAt,
        [`papersDue.${step.field}`]: null, 'papersSent.status': { $ne: 'waiting' },
      },
      { $set: { [`papersDue.${step.field}`]: now } },
    );
    if (claimed.modifiedCount !== 1) continue;
    if (step.field === 'frozenAt') {
      refreshHome(io, driver._id);
      await recordActivity({ type: 'papers_stopped', at: now, by: 'system', providerId: driver._id, note: owedLabels(missing).join('، ') });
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

/** The settings page: what each vehicle takes, in words. [version], [kinds]: the page from before reads them. */
const ruleView = () => ({ rule: RULE_WORDS, version: 0, kinds: [] });

module.exports = {
  MAX_DAYS, MIN_DAYS, cancelDue, checkedDay, driversMissing, previewDue, refreshHome, ruleView, runPapersRound, setDue, settleDue,
  settleNotices, stepDue, tell,
};
