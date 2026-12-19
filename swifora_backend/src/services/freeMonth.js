'use strict';

// The free month (the owner, 2026-12-19): every driver and store accepted
// from now on starts with 30 days without commission or subscription,
// counted from the day the account is accepted. When it ends the system
// starts counting by itself; the account is told 3 days before and on the
// day. The owner may extend it for one account. Accounts from before keep
// freeUntil null: no free month unless the owner gives one.

const FREE_DAYS = 30;
const NOTICE_DAYS_BEFORE = 3;
const MAX_EXTEND_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(date, days) {
  return new Date(new Date(date).getTime() + days * DAY_MS);
}

/** The end of the free month of an account accepted at [acceptedAt]. */
function newFreeUntil(acceptedAt = new Date()) {
  return addDays(acceptedAt, FREE_DAYS);
}

/** The fields a newly accepted account starts with. */
function newAccountFreeFields(acceptedAt = new Date()) {
  return { freeUntil: newFreeUntil(acceptedAt) };
}

/** Whether [account] (a driver or a store) is in its free month at [at]. */
function isFreeAt(account, at = new Date()) {
  const until = account?.freeUntil ? new Date(account.freeUntil) : null;
  if (!until || Number.isNaN(until.getTime())) return false;
  return new Date(at) < until;
}

/**
 * What a subscription month [from, to) of [amount] costs with the free days
 * taken out: nothing when it is all inside the free month, the share of the
 * days after it when it ends in it.
 */
function paidPart(amount, from, to, freeUntil) {
  const value = Number(amount) || 0;
  if (!(value > 0) || !freeUntil) return value;
  const start = new Date(from).getTime();
  const end = new Date(to).getTime();
  const free = new Date(freeUntil).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(free) || end <= start) return value;
  if (free <= start) return value;
  if (free >= end) return 0;
  return Math.round(((value * (end - free)) / (end - start)) * 100) / 100;
}

/** Whole days from [from] to [to], never below 0. */
function daysBetween(from, to) {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.floor(ms / DAY_MS);
}

/**
 * The «بلّش · صرله» view of an account: when it started, its days since,
 * and the free month: still on (days left), ended, or none.
 */
function freeMonthView(startedAt, freeUntil, now = new Date()) {
  const start = startedAt ? new Date(startedAt) : null;
  const until = freeUntil ? new Date(freeUntil) : null;
  const validUntil = until && !Number.isNaN(until.getTime()) ? until : null;
  const on = Boolean(validUntil && now < validUntil);
  return {
    startedAt: start && !Number.isNaN(start.getTime()) ? start : null,
    days: start ? daysBetween(start, now) : null,
    freeUntil: validUntil,
    free: validUntil ? (on ? 'on' : 'ended') : 'none',
    // Days left, rounded up: the last day counts as one.
    freeDaysLeft: on ? Math.ceil((validUntil.getTime() - now.getTime()) / DAY_MS) : 0,
  };
}

/** The new end after extending by [days]: from today if it had ended. */
function extendedFreeUntil(freeUntil, days, now = new Date()) {
  const base = freeUntil && new Date(freeUntil) > now ? new Date(freeUntil) : now;
  return addDays(base, days);
}

function extendDaysOf(value) {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > MAX_EXTEND_DAYS) return null;
  return days;
}

// D/M/YYYY in Palestine time, whatever the server's own zone.
const dayParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Hebron', day: 'numeric', month: 'numeric', year: 'numeric',
});

function formatDay(date) {
  const parts = Object.fromEntries(dayParts.formatToParts(new Date(date)).map((part) => [part.type, part.value]));
  return `${parts.day}/${parts.month}/${parts.year}`;
}

/** The notice before the free month ends, and the one on the day. */
function freeSoonNotice(freeUntil, role) {
  const what = role === 'store' ? 'العمولة أو الاشتراك حسب خطة متجرك' : 'عمولة المنصة حسب خطتك';
  return {
    type: 'account_status',
    title: 'شهرك المجاني قرّب يخلص',
    body: `شهرك المجاني بسويفورا بيخلص يوم ${formatDay(freeUntil)}. من بعده بتنحسب ${what}.`,
  };
}

function freeEndedNotice(role) {
  const what = role === 'store' ? 'العمولة أو الاشتراك حسب خطة متجرك' : 'عمولة المنصة حسب خطتك';
  return {
    type: 'account_status',
    title: 'خلص شهرك المجاني',
    body: `خلص شهرك المجاني بسويفورا، ومن اليوم بتنحسب ${what}. شكراً إنك معنا 💙`,
  };
}

/**
 * Tells every driver and store whose free month ends within 3 days, and
 * every one whose month just ended, once each. Safe to run often: each
 * notice is claimed on the account before it is sent.
 */
async function runFreeMonthNotices({ io = null, now = new Date() } = {}) {
  const User = require('../models/User');
  const Store = require('../models/Store');
  const { createUserNotification } = require('./mobileNotifications');
  const soonBefore = addDays(now, NOTICE_DAYS_BEFORE);
  const send = (userId, notice) => createUserNotification({ io, userId, ...notice, pinned: true })
    .catch((error) => console.error('Free month notice failed:', error.message));
  let sent = 0;

  const drivers = [
    ['soon', { freeUntil: { $gt: now, $lte: soonBefore }, freeSoonNoticeAt: null }, 'freeSoonNoticeAt'],
    ['ended', { freeUntil: { $lte: now }, freeEndedNoticeAt: null }, 'freeEndedNoticeAt'],
  ];
  for (const [kind, filter, field] of drivers) {
    const rows = await User.find({ role: 'provider', deleted: { $ne: true }, ...filter })
      .select('_id freeUntil').limit(200).lean();
    for (const row of rows) {
      const claimed = await User.updateOne({ _id: row._id, [field]: null }, { $set: { [field]: now } });
      if (claimed.modifiedCount !== 1) continue;
      await send(row._id, kind === 'soon' ? freeSoonNotice(row.freeUntil, 'provider') : freeEndedNotice('provider'));
      sent += 1;
    }
  }
  for (const [kind, filter, field] of drivers) {
    const rows = await Store.find(filter).select('_id userId freeUntil').limit(200).lean();
    for (const row of rows) {
      const claimed = await Store.updateOne({ _id: row._id, [field]: null }, { $set: { [field]: now } });
      if (claimed.modifiedCount !== 1) continue;
      if (row.userId) {
        await send(row.userId, kind === 'soon' ? freeSoonNotice(row.freeUntil, 'store') : freeEndedNotice('store'));
        if (io) io.to(`user:${row.userId}`).emit('store_billing_changed', {});
      }
      sent += 1;
    }
  }
  return sent;
}

/**
 * Extends [account]'s free month by [days] (the owner). Returns the new
 * end and the $set to save: the notices are sent again for the new end.
 */
function extendFields(account, days, now = new Date()) {
  const freeUntil = extendedFreeUntil(account?.freeUntil, days, now);
  return {
    freeUntil,
    set: { freeUntil, freeSoonNoticeAt: null, freeEndedNoticeAt: null },
  };
}

const NOT_FREE_ERROR = 'هذا الحساب مش بالشهر المجاني هلأ: ما في إشي تقصّره أو تنهيه.';
const CHANGE_MODES = Object.freeze(['extend', 'shorten', 'end']);

/**
 * The owner's (or an approved staff member's) change of [account]'s free
 * month: 'extend' by [days], 'shorten' by [days] (to today at most), or
 * 'end' it now. Returns { freeUntil, set, told } or { error }.
 * [told]: 'extended', 'changed' (shortened, still free) or 'ended'.
 */
function changeFreeMonth(account, mode, days, now = new Date()) {
  if (mode === 'extend') return { ...extendFields(account, days, now), told: 'extended' };
  if (!isFreeAt(account, now)) return { error: NOT_FREE_ERROR };
  if (mode === 'shorten') {
    const freeUntil = addDays(account.freeUntil, -days);
    if (freeUntil > now) {
      return { freeUntil, set: { freeUntil, freeSoonNoticeAt: null, freeEndedNoticeAt: null }, told: 'changed' };
    }
  }
  // Ended now (or shortened to today or before): told once, here.
  return { freeUntil: now, set: { freeUntil: now, freeSoonNoticeAt: now, freeEndedNoticeAt: now }, told: 'ended' };
}

/** Reads { mode, days } of a change request, or { error }. */
function changeInput(body = {}) {
  const mode = String(body.mode || 'extend');
  if (!CHANGE_MODES.includes(mode)) return { error: 'اختار: تمديد أو تقصير أو إنهاء.' };
  if (mode === 'end') return { mode, days: 0 };
  const days = extendDaysOf(body.days);
  return days ? { mode, days } : { error: EXTEND_DAYS_ERROR };
}

/** Tells the account what changed in its free month. */
async function notifyChanged(io, userId, told, freeUntil, role) {
  if (!userId) return;
  if (told === 'extended') return notifyExtended(io, userId, freeUntil);
  const { createUserNotification } = require('./mobileNotifications');
  const notice = told === 'ended'
    ? freeEndedNotice(role)
    : {
      type: 'account_status',
      title: 'تعدّل شهرك المجاني',
      body: `شهرك المجاني بسويفورا صار لحد يوم ${formatDay(freeUntil)}.`,
    };
  await createUserNotification({ io, userId, ...notice, pinned: true })
    .catch((error) => console.error('Free month notice failed:', error.message));
}

/** Tells the account its free month was extended to [freeUntil]. */
async function notifyExtended(io, userId, freeUntil) {
  if (!userId) return;
  const { createUserNotification } = require('./mobileNotifications');
  await createUserNotification({
    io,
    userId,
    type: 'account_status',
    title: 'تمدّد شهرك المجاني 🎉',
    body: `فريق سويفورا مدّد شهرك المجاني لحد يوم ${formatDay(freeUntil)}.`,
    pinned: true,
  }).catch((error) => console.error('Free month notice failed:', error.message));
}

/**
 * Extends the free month of every driver ([kind] 'drivers') or every store
 * ([kind] 'stores') by [days], each from its own end (or from today when it
 * is over or never had one), and tells each account. Returns how many.
 */
async function extendAllFreeMonths(kind, days, { io = null, now = new Date() } = {}) {
  const User = require('../models/User');
  const Store = require('../models/Store');
  const stores = kind === 'stores';
  const Model = stores ? Store : User;
  const rows = stores
    ? await Store.find({}).select('_id userId freeUntil').lean()
    : await User.find({ role: 'provider', deleted: { $ne: true } }).select('_id freeUntil').lean();
  const done = rows.map((row) => ({ row, ...extendFields(row, days, now) }));
  for (let i = 0; i < done.length; i += 500) {
    await Model.bulkWrite(done.slice(i, i + 500).map(({ row, set }) => ({
      updateOne: { filter: { _id: row._id }, update: { $set: set } },
    })), { ordered: false });
  }
  for (let i = 0; i < done.length; i += 20) {
    await Promise.all(done.slice(i, i + 20).map(async ({ row, freeUntil }) => {
      const userId = stores ? row.userId : row._id;
      await notifyExtended(io, userId, freeUntil);
      if (stores && io && userId) io.to(`user:${userId}`).emit('store_billing_changed', {});
    }));
  }
  return done.length;
}

const EXTEND_DAYS_ERROR = `اكتب عدد الأيام من 1 إلى ${MAX_EXTEND_DAYS}.`;

module.exports = {
  EXTEND_DAYS_ERROR,
  NOT_FREE_ERROR,
  changeFreeMonth,
  changeInput,
  notifyChanged,
  extendAllFreeMonths,
  notifyExtended,
  FREE_DAYS,
  NOTICE_DAYS_BEFORE,
  MAX_EXTEND_DAYS,
  newFreeUntil,
  newAccountFreeFields,
  isFreeAt,
  paidPart,
  daysBetween,
  freeMonthView,
  extendedFreeUntil,
  extendDaysOf,
  extendFields,
  freeSoonNotice,
  freeEndedNotice,
  runFreeMonthNotices,
};
