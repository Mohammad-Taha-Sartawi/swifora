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
const User = require('../models/User');
const { formatDateTime } = require('./displayTime');
const { accountStatusLabel, recordActivity } = require('./accountActivity');
const {
  FROZEN_TITLE,
  frozenMessage,
  normalizeFreezeReason,
  notifyAccountStatus,
  settleFreezeNotices,
} = require('./accountFreeze');
const { liftAccountBlocks } = require('./accountBans');
const { createUserNotification } = require('./mobileNotifications');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FREEZE_DAYS = 365;
const DAYS_ERROR = `اكتب عدد أيام التجميد من 1 إلى ${MAX_FREEZE_DAYS}، أو اختار تجميد مفتوح.`;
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
    ).select('status').lean();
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
      await notifyAccountStatus({ io, userId: user._id, status: 'active' })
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
  if (!user) throw new TimedFreezeError(409, 'الحساب مش مجمّد هلأ، أو تغيّر تجميده قبل شوي. حدّث الصفحة.');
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
  changeFreezeEnd,
  endTimedFreezes,
  freezeEnd,
  freezeInput,
  keepFrozen,
  settleTimedFreeze,
};
