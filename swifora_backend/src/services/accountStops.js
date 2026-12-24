// The dashboard's switch for one stopped thing of one person
// (services/partialStops.js): stopped with a reason, open or for some days,
// changed, or given back. He gets one notice of why and until when, and one
// when the team gives it back; a stop whose days are over says nothing (its
// notice said the day).
const Notification = require('../models/Notification');
const User = require('../models/User');
const { createUserNotification } = require('./mobileNotifications');
const { formatDateTime } = require('./displayTime');
const { STOPS, stopParts } = require('./partialStops');
const { remainingStops } = require('./remainingStops');
const { MAX_FREEZE_DAYS, freezeEnd } = require('./timedFreeze');

const REASON_MIN = 3;
const REASON_MAX = 300;
const CHANGED = 'تغيّر هالإشي قبل شوي. حدّث الصفحة.';

class AccountStopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The moment the screen showed ('' for none), as sent back: a Date or null. */
function seenMoment(value) {
  const text = value ?? '';
  const moment = text ? new Date(text) : null;
  if (typeof text !== 'string' || (moment && Number.isNaN(moment.getTime()))) {
    throw new AccountStopError(400, 'حدّث الصفحة وجرّب مرة ثانية.');
  }
  return moment;
}

/** { reason, until } of a new stop from what the window sent. */
function stopInput({ reason: typed, days }, now) {
  const reason = typeof typed === 'string' ? typed.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new AccountStopError(400, `اكتب السبب من ${REASON_MIN} إلى ${REASON_MAX} حرف: بيوصل لصاحب الحساب.`);
  }
  const { until, error } = freezeEnd(days, now);
  if (error) throw new AccountStopError(400, `اكتب عدد الأيام من 1 إلى ${MAX_FREEZE_DAYS}، أو اختار وقف مفتوح.`);
  return { reason, until };
}

/** What he was told of this before is over: read, and never in his face again. */
async function settleStopNotices(userId, what, now) {
  await Notification.updateMany(
    {
      userId,
      type: 'account_status',
      $or: [
        { noticeKey: { $in: Object.values(STOPS[what].notices) } },
        { title: { $in: STOPS[what].oldTitles } },
      ],
    },
    { $set: { pinned: false, read: true, acknowledgedAt: now } },
  );
}

async function tell({ io, userId, what, notice, parts, now }) {
  try {
    await settleStopNotices(userId, what, now);
    await createUserNotification({ io, userId, type: 'account_status', notice, parts });
  } catch (error) {
    console.error('Partial stop notice failed:', error.message);
  }
}

/** The account while it is as the screen showed it, and whether it still exists. */
async function changeOrRefuse({ userId, role, filter, update }) {
  const account = { _id: userId, role, deleted: { $ne: true } };
  const before = await User.findOneAndUpdate({ ...account, ...filter }, update, { returnDocument: 'before', runValidators: true })
    .select('status partialStops').lean();
  if (before) return before;
  if (await User.exists(account)) throw new AccountStopError(409, CHANGED);
  throw new AccountStopError(404, 'الحساب غير موجود.');
}

/**
 * Stops [what] ('chat', 'rating') for the account, or changes the reason and
 * the end of a stop that holds. [seen]: since when it is stopped on the staff
 * member's screen ('' when it is not), so a second press or a colleague's
 * change is refused. Returns { until, reason, before }.
 */
async function stopThing({ io = null, userId, role, what, reason: typed, days, seen, admin = null, now = new Date() }) {
  const { reason, until } = stopInput({ reason: typed, days }, now);
  const path = `partialStops.${what}`;
  const before = await changeOrRefuse({
    userId,
    role,
    filter: { [`${path}.at`]: seenMoment(seen) },
    update: {
      $set: {
        [path]: {
          at: now, until, reason, byId: admin?.id || null, byName: String(admin?.fullName || admin?.email || '').slice(0, 120),
        },
      },
    },
  });
  await tell({ io, userId, what, notice: STOPS[what].notices.stopped, parts: stopParts({ until, reason }), now });
  return { until, reason, before: before.partialStops?.[what] || null };
}

/** Gives [what] back before its time, or an open stop at any time. */
async function giveBackThing({ io = null, userId, role, what, seen, now = new Date() }) {
  const path = `partialStops.${what}`;
  const at = seenMoment(seen);
  if (!at) throw new AccountStopError(409, CHANGED);
  const before = await changeOrRefuse({
    userId,
    role,
    // One whose days are over is back already: no second notice.
    filter: { [`${path}.at`]: at, $or: [{ [`${path}.until`]: null }, { [`${path}.until`]: { $gt: now } }] },
    update: { $unset: { [path]: 1 } },
  });
  // To a frozen account: not «بتقدر من هلأ».
  const left = remainingStops({ status: before.status }, now);
  const { back, backFrozen } = STOPS[what].notices;
  await tell({ io, userId, what, notice: left.length > 0 ? backFrozen : back, parts: { شو_ضل: left.join(' ') }, now });
  return { before: before.partialStops?.[what] || null };
}

/** «موقوفة لحد …» or «موقوفة (مفتوح)», for the staff log. */
function stopLabel(stop, now = new Date()) {
  if (!stop?.at || (stop.until && new Date(stop.until) <= now)) return 'مسموح';
  return stop.until ? `ممنوع لحد ${formatDateTime(stop.until)}` : 'ممنوع لحد ما نرجّعه';
}

module.exports = { AccountStopError, giveBackThing, seenMoment, stopLabel, stopThing };
