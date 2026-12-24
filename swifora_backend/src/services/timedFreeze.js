// A freeze for some days (the owner, 2026-12-24), beside the open one: the
// account comes back by itself at User.frozenUntil. Frozen in every other way
// as today (status 'blocked', services/accountFreeze.js); null = open.
//
// Coming back lifts this freeze alone. What an account owes, a licence that
// ran out and the month's end are kept elsewhere and go on stopping it; and a
// freeze that comes meanwhile for another reason (store orders left at the
// door, an insurance case) takes this one's place with no end (keepFrozen).
//
// Two steps, so nobody waits for the round: a request or a sign-in after the
// time finds the account open (settleTimedFreeze), and the round
// (endTimedFreezes, every 30 seconds) opens the rest and does what follows
// once: the blocks the freeze made, the statement and the notice. Until it has,
// frozenUntil stays on the account as its mark.
const mongoose = require('mongoose');
const Store = require('../models/Store');
const User = require('../models/User');
const { formatDateTime } = require('./displayTime');
const { accountStatusLabel, recordActivity } = require('./accountActivity');
const {
  ACTIVATED_MESSAGE,
  FROZEN_TITLE,
  REACTIVATED,
  freezeFields,
  frozenMessage,
  normalizeFreezeReason,
  notifyAccountStatus,
  settleFreezeNotices,
} = require('./accountFreeze');
const { liftAccountBlocks } = require('./accountBans');
const { createUserNotification } = require('./mobileNotifications');
const { partialStopSentences } = require('./partialStops');
const { remainingStops } = require('./remainingStops');
const { resumeWorkHours } = require('./workHours');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FREEZE_DAYS = 365;
const DAYS_ERROR = `اكتب عدد أيام التجميد من 1 إلى ${MAX_FREEZE_DAYS}، أو اختار تجميد مفتوح.`;
const CHANGED = 'الحساب مش مجمّد هلأ، أو تغيّر تجميده قبل شوي. حدّث الصفحة.';
const BACK_BY_ITSELF = 'تلقائي: خلصت مدة التجميد';

// Open again. A customer the freeze found waiting for the team's review
// (accountBans.js) goes back to waiting: that is not this freeze's to lift.
const OPENED = [{
  $set: {
    status: { $cond: [{ $ne: [{ $ifNull: ['$reviewHold', null] }, null] }, 'pending', 'active'] },
    freezeReason: '',
    frozenByStaffAt: null,
    frozenByName: '',
  },
}];
// Mongoose 9 asks for an update pipeline by name.
const AS_PIPELINE = { updatePipeline: true };

class TimedFreezeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The end of a freeze of [value] days from now: { until } (null: open) or { error }. */
function freezeEnd(value, now = new Date()) {
  if (value === undefined || value === null || value === '') return { until: null };
  const text = typeof value === 'number' ? String(value) : value;
  const days = typeof text === 'string' && /^\d{1,3}$/.test(text.trim()) ? Number(text) : NaN;
  if (!(days >= 1 && days <= MAX_FREEZE_DAYS)) return { error: DAYS_ERROR };
  return { until: new Date(now.getTime() + days * DAY_MS) };
}

/** What the freeze window sends ({ reason, days }): { reason, until } or { error }. */
function freezeInput(body, now = new Date()) {
  const { reason, error } = normalizeFreezeReason(body?.reason);
  if (error) return { error };
  const end = freezeEnd(body?.days, now);
  return end.error ? end : { reason, until: end.until };
}

const isOver = (user, now) => user?.status === 'blocked'
  && Boolean(user.frozenUntil) && new Date(user.frozenUntil) <= now;

/**
 * [user], just read for a request or a sign-in, open again if its freeze is
 * over. Written only while it is still that freeze, so a new one made this
 * moment stays.
 */
async function settleTimedFreeze(user, { now = new Date(), UserModel = User } = {}) {
  if (!isOver(user, now)) return user;
  await UserModel.updateOne(
    { _id: user._id, status: 'blocked', frozenUntil: { $ne: null, $lte: now } },
    OPENED,
    AS_PIPELINE,
  );
  const today = await UserModel.findById(user._id, 'status freezeReason frozenUntil');
  if (today) {
    user.status = today.status;
    user.freezeReason = today.freezeReason;
    user.frozenUntil = today.frozenUntil;
  }
  return user;
}

/** The movement on the statement of a driver or a customer (a store has none). */
function recordStatus(user, entry) {
  if (user.role === 'store') return null;
  const whose = user.role === 'provider' ? { providerId: user._id } : { customerId: user._id };
  return recordActivity({ type: 'account_status_changed', ...whose, ...entry });
}

/**
 * What somebody reads when his account is open again, after his days or by
 * hand: «بشكل طبيعي» only when nothing else still stops him. [user]: its role,
 * status, commissionBilling.frozenAt, licenseExpiresOn, papersDue and partialStops as
 * they are now.
 */
async function backMessage(user, now = new Date()) {
  const store = user.role === 'store'
    ? await Store.findOne({ userId: user._id }).select('open billing.frozenAt autoOpen.enabled').lean()
    : null;
  const left = remainingStops({
    status: user.status,
    duesFrozenAt: store ? store.billing?.frozenAt : user.commissionBilling?.frozenAt,
    licenseExpiresOn: user.licenseExpiresOn,
    papersDue: user.papersDue,
  }, now);
  // The chat or the ratings alone (services/partialStops.js): the rest works.
  const partly = partialStopSentences(user, now);
  if (left.length > 0) return [REACTIVATED, ...left, ...partly].join(' ');
  // The freeze closed it, and without automatic hours nothing opens it (but
  // «أجّل التجميد» of its dues, pressed meanwhile).
  const closed = store && store.open !== true && store.autoOpen?.enabled !== true
    && 'متجرك لسا مسكّر: افتحه من التطبيق حتى ترجع توصلك الطلبات.';
  return [partly.length > 0 ? REACTIVATED : ACTIVATED_MESSAGE, closed, ...partly].filter(Boolean).join(' ');
}

/** One round: every freeze whose time is over. Returns how many came back. */
async function endTimedFreezes({ io = null, now = new Date() } = {}) {
  // From the first date on, as its index is written (models/User.js).
  const due = await User.find({ frozenUntil: { $gt: new Date(0), $lte: now }, deleted: { $ne: true } })
    .select('role status frozenUntil').limit(200).lean();
  let back = 0;
  for (const user of due) {
    await User.updateOne(
      { _id: user._id, status: 'blocked', frozenUntil: user.frozenUntil },
      OPENED,
      AS_PIPELINE,
    );
    const claimed = await User.findOneAndUpdate(
      { _id: user._id, status: { $ne: 'blocked' }, frozenUntil: user.frozenUntil },
      { $set: { frozenUntil: null } },
    ).select('role status commissionBilling.frozenAt licenseExpiresOn papersDue.frozenAt partialStops').lean();
    if (!claimed) continue;
    await liftAccountBlocks(user._id, { fullName: BACK_BY_ITSELF }, now);
    await recordStatus(user, {
      at: now,
      by: 'system',
      meta: { from: accountStatusLabel('blocked'), to: accountStatusLabel(claimed.status), reason: 'خلصت مدة التجميد' },
    });
    // Not «تم تفعيل حسابك» to one that still waits for the review, or that a
    // stopped «حساب عرض» closed meanwhile.
    if (claimed.status === 'active') {
      await resumeWorkHours(claimed, { now });
      await notifyAccountStatus({ io, userId: user._id, status: 'active', activated: await backMessage(claimed, now) })
        .catch((error) => console.error('Freeze end notice failed:', error.message));
    }
    back += 1;
  }
  return back;
}

/**
 * A freeze for another reason reached an account frozen for some days: it
 * stays frozen, for [reason] and with no end. False when it was not so frozen.
 */
async function keepFrozen(userId, fields) {
  const kept = await User.updateOne(
    { _id: userId, status: 'blocked', frozenUntil: { $ne: null } },
    { $set: { frozenByStaffAt: null, frozenByName: '', ...fields, frozenUntil: null } },
  );
  return kept.modifiedCount === 1;
}

/**
 * «تجميد مفتوح» pressed on [user], frozen already for some days (an old
 * screen, or a request the owner approved later): it is open from now, with
 * the new reason. Since when stays the first day, as when its end is changed:
 * the starts of his hours missed from then on count (workHours.js). False when
 * he is not so frozen, and the freeze is the caller's to make; 409 when that
 * one ended this moment.
 */
async function freezeOpenly({ io = null, user, reason = '', admin = null, now = new Date() }) {
  if (user.status !== 'blocked' || !user.frozenUntil) return false;
  const fields = { ...freezeFields('blocked', reason, { admin, now }), frozenByStaffAt: user.frozenByStaffAt || now };
  if (!await keepFrozen(user._id, fields)) {
    throw new TimedFreezeError(409, CHANGED);
  }
  await recordStatus(user, {
    at: now,
    by: 'admin',
    adminId: admin?.id,
    meta: {
      from: accountStatusLabel('blocked'),
      to: accountStatusLabel('blocked'),
      reason: ['التجميد صار مفتوح', reason].filter(Boolean).join(' · '),
    },
  });
  await settleFreezeNotices(user._id, now);
  await notifyAccountStatus({ io, userId: user._id, status: 'blocked', reason })
    .catch((err) => console.error('Freeze change notice failed:', err.message));
  return true;
}

/**
 * Another end for the freeze of [userId]: [days] from now, or none (''): open.
 * [seen]: the end on the staff member's screen ('' for an open freeze), so
 * two people at once do not undo each other. The person is told the new end.
 */
async function changeFreezeEnd({ io = null, userId, role, days, seen, admin = null, now = new Date() }) {
  const { until, error } = freezeEnd(days, now);
  if (error) throw new TimedFreezeError(400, error);
  const present = seen ? new Date(seen) : null;
  if (typeof (seen ?? '') !== 'string' || (present && Number.isNaN(present.getTime()))) {
    throw new TimedFreezeError(400, 'حدّث الصفحة وجرّب مرة ثانية.');
  }
  const user = mongoose.isValidObjectId(userId)
    ? await User.findOneAndUpdate(
      { _id: userId, role, deleted: { $ne: true }, status: 'blocked', frozenUntil: present },
      { $set: { frozenUntil: until, frozenByName: String(admin?.fullName || admin?.email || '').slice(0, 120) } },
      { returnDocument: 'after' },
    ).select('fullName role freezeReason').lean()
    : null;
  if (!user) throw new TimedFreezeError(409, CHANGED);
  await recordStatus(user, {
    at: now,
    by: 'admin',
    adminId: admin?.id,
    meta: {
      from: accountStatusLabel('blocked'),
      to: accountStatusLabel('blocked'),
      reason: until ? `التجميد صار لحد ${formatDateTime(until)}` : 'التجميد صار مفتوح',
    },
  });
  await settleFreezeNotices(user._id, now);
  await createUserNotification({
    io,
    userId: user._id,
    type: 'account_status',
    title: FROZEN_TITLE,
    body: frozenMessage(user.freezeReason, until),
  }).catch((err) => console.error('Freeze change notice failed:', err.message));
  return { name: user.fullName || '', until };
}

module.exports = {
  MAX_FREEZE_DAYS,
  TimedFreezeError,
  backMessage,
  changeFreezeEnd,
  endTimedFreezes,
  freezeEnd,
  freezeInput,
  freezeOpenly,
  keepFrozen,
  settleTimedFreeze,
};
