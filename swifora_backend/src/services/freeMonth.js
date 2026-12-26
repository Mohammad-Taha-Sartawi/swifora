'use strict';

// The free month (the owner, 2026-12-19): every driver and store accepted
// from now on starts with free days (30, until the owner sets another number:
// services/newAccountFreeDays.js) without commission or subscription,
// counted from the day the account is accepted. When it ends the system
// starts counting by itself; the account is told 3 days before and on the
// day. The owner may extend it for one account. Accounts from before keep
// freeUntil null: no free month unless the owner gives one.

const { movedRate, periodAfterFree, subscriptionAfterFree } = require('./billingMonth');

const FREE_DAYS = 30;
const NOTICE_DAYS_BEFORE = 3;
const MAX_EXTEND_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(date, days) {
  return new Date(new Date(date).getTime() + days * DAY_MS);
}

/** The end of the free days of an account accepted at [acceptedAt]; none: null. */
function newFreeUntil(acceptedAt = new Date(), days = FREE_DAYS) {
  return days > 0 ? addDays(acceptedAt, days) : null;
}

/** The fields a newly accepted account with [days] free days starts with. */
function newAccountFreeFields(acceptedAt = new Date(), days = FREE_DAYS) {
  return { freeUntil: newFreeUntil(acceptedAt, days) };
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

/**
 * The new end after extending by [days]: from today if it had ended, and
 * from the end of a subscription month already charged ([chargedUntil]):
 * the free days come after it, not on top of it (the owner, 2026-12-23).
 */
function extendedFreeUntil(freeUntil, days, now = new Date(), chargedUntil = null) {
  const base = [freeUntil, chargedUntil].reduce(
    (latest, date) => (date && new Date(date) > latest ? new Date(date) : latest),
    new Date(now),
  );
  return addDays(base, days);
}

/**
 * The end of the subscription month each of [rows] is in and was charged
 * for, by account id; none for an account on another plan. [kind]: 'stores'
 * (rows with billing.plan) or 'drivers' (rows with commissionPlan).
 */
async function chargedUntilOf(kind, rows, now = new Date()) {
  const running = { amount: { $gt: 0 }, periodFrom: { $lte: now }, periodTo: { $gt: now } };
  const onIt = (plan) => rows.filter((row) => plan(row) === 'subscription').map((row) => row._id);
  let charges;
  if (kind === 'stores') {
    const storeIds = onIt((row) => row.billing?.plan);
    charges = storeIds.length === 0 ? [] : (await require('../models/StoreBillingEntry')
      .find({ storeId: { $in: storeIds }, kind: 'subscription', voidedAt: null, ...running })
      .select('storeId periodTo').lean()).map((row) => [row.storeId, row.periodTo]);
  } else {
    const driverIds = onIt((row) => row.commissionPlan);
    charges = driverIds.length === 0 ? [] : (await require('../models/DriverSubscriptionCharge')
      .find({ driverId: { $in: driverIds }, ...running })
      .select('driverId periodTo').lean()).map((row) => [row.driverId, row.periodTo]);
  }
  return new Map(charges.map(([id, periodTo]) => [String(id), periodTo]));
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

/**
 * The notice before the free month ends, and the one on the day. [month]:
 * new accounts get a month; when the owner set another number of days the
 * texts do not call it one.
 */
function freeSoonNotice(freeUntil, role, { month = true } = {}) {
  return {
    type: 'account_status',
    notice: month ? 'free_month_soon' : 'free_days_soon',
    parts: { اليوم: formatDay(freeUntil), شو_بينحسب: countedAfter(role) },
  };
}

const countedAfter = (role) => (role === 'store' ? 'العمولة أو الاشتراك حسب خطة متجرك' : 'عمولة المنصة حسب خطتك');

function freeEndedNotice(role, { month = true } = {}) {
  return {
    type: 'account_status',
    notice: month ? 'free_month_over' : 'free_days_over',
    parts: { شو_بينحسب: countedAfter(role) },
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
  const { newAccountFreeDays } = require('./newAccountFreeDays');
  const driverWords = { month: await newAccountFreeDays('drivers') === FREE_DAYS };
  const storeWords = { month: await newAccountFreeDays('stores') === FREE_DAYS };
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
      await send(row._id, kind === 'soon' ? freeSoonNotice(row.freeUntil, 'provider', driverWords) : freeEndedNotice('provider', driverWords));
      sent += 1;
    }
  }
  for (const [kind, filter, field] of drivers) {
    const rows = await Store.find(filter).select('_id userId freeUntil').limit(200).lean();
    for (const row of rows) {
      const claimed = await Store.updateOne({ _id: row._id, [field]: null }, { $set: { [field]: now } });
      if (claimed.modifiedCount !== 1) continue;
      if (row.userId) {
        await send(row.userId, kind === 'soon' ? freeSoonNotice(row.freeUntil, 'store', storeWords) : freeEndedNotice('store', storeWords));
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
 * [freeFrom]: when the added days start, if a charged month comes first.
 */
function extendFields(account, days, now = new Date(), chargedUntil = null) {
  const freeUntil = extendedFreeUntil(account?.freeUntil, days, now, chargedUntil);
  return {
    freeUntil,
    freeFrom: afterCharged(freeUntil, now, chargedUntil),
    set: { freeUntil, freeSoonNoticeAt: null, freeEndedNoticeAt: null },
  };
}

/**
 * When the free days that end at [freeUntil] start, if the month the account
 * is charged for comes first; null when they run from now. Asked again at
 * every change of them: added to twice, they still start when it ends.
 */
function afterCharged(freeUntil, now, chargedUntil) {
  const charged = chargedUntil ? new Date(chargedUntil) : null;
  return charged && charged > now && new Date(freeUntil) > charged ? charged : null;
}

const NOT_FREE_ERROR = 'هذا الحساب مش بالشهر المجاني هلأ: ما في إشي تقصّره أو تنهيه.';

/**
 * The $set that brings the month of [account] (a driver or a store) back to
 * where its free days now end. A subscription month already charged
 * ([chargedUntil]) stays as it was sold.
 */
function monthFields(account, freeUntil, now, chargedUntil) {
  const store = Boolean(account?.billing);
  const plan = store ? account.billing.plan : account?.commissionPlan;
  const billing = store ? account.billing : account?.commissionBilling;
  const path = store ? 'billing' : 'commissionBilling';
  if (plan === 'subscription') {
    const month = chargedUntil ? null : subscriptionAfterFree(billing, freeUntil, now);
    if (!month) return {};
    return {
      [`${path}.cycleStartedAt`]: month.cycleStartedAt,
      [`${path}.cycleEndsAt`]: month.cycleEndsAt,
      [`${path}.clearedEndsAt`]: month.clearedEndsAt,
      ...movedRate(path, billing, month.cycleEndsAt),
    };
  }
  const period = periodAfterFree(billing, freeUntil, now);
  if (!period) return {};
  return {
    [`${path}.cycleEndsAt`]: period.cycleEndsAt,
    [`${path}.clearedEndsAt`]: period.clearedEndsAt,
    ...movedRate(path, billing, period.cycleEndsAt),
  };
}

const CHANGE_MODES = Object.freeze(['extend', 'shorten', 'end']);

/**
 * The owner's (or an approved staff member's) change of [account]'s free
 * month: 'extend' by [days], 'shorten' by [days] (to today at most), or
 * 'end' it now. Returns { freeUntil, set, told } or { error }.
 * [told]: 'extended', 'changed' (shortened, still free) or 'ended'.
 * [chargedUntil]: from chargedUntilOf.
 */
function changeFreeMonth(account, mode, days, now = new Date(), chargedUntil = null) {
  if (mode === 'extend') return { ...extendFields(account, days, now, chargedUntil), told: 'extended' };
  if (!isFreeAt(account, now)) return { error: NOT_FREE_ERROR };
  if (mode === 'shorten') {
    const freeUntil = addDays(account.freeUntil, -days);
    if (freeUntil > now) {
      return {
        freeUntil,
        // By where they were: shortened to before the end of the charged
        // month, none of them is left.
        freeFrom: afterCharged(account.freeUntil, now, chargedUntil),
        set: { freeUntil, freeSoonNoticeAt: null, freeEndedNoticeAt: null, ...monthFields(account, freeUntil, now, chargedUntil) },
        told: 'changed',
      };
    }
  }
  // Ended now (or shortened to today or before): told once, here.
  return {
    freeUntil: now,
    set: { freeUntil: now, freeSoonNoticeAt: now, freeEndedNoticeAt: now, ...monthFields(account, now, now, chargedUntil) },
    told: 'ended',
  };
}

/**
 * Saves a change of changeFreeMonth on a driver or a store ([kind] as in
 * chargedUntilOf), and on its rep's link with it: the rep's months are
 * counted from the end of the free ones (services/repLinks.js).
 */
async function saveFreeMonth(kind, id, change, now = new Date()) {
  const mongoose = require('mongoose');
  const { executeTransaction } = require('./transaction');
  const { keepFreeDays } = require('./repLinks');
  const Model = kind === 'stores' ? require('../models/Store') : require('../models/User');
  await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      await Model.updateOne({ _id: id }, { $set: change.set }, { session });
      await keepFreeDays(kind === 'stores' ? 'store' : 'driver', [{ accountId: id, ...change }], { now, session });
    },
  });
}

/**
 * Reads { mode, days, tell } of a change request, or { error }. [tell]:
 * whether the account gets a notice of this change (the owner, 2026-12-26);
 * a page that does not say means yes. The reminders 3 days before the end
 * and on the day are not this notice: they are always sent.
 */
function changeInput(body = {}) {
  const mode = String(body.mode || 'extend');
  if (!CHANGE_MODES.includes(mode)) return { error: 'اختار: تمديد أو تقصير أو إنهاء.' };
  const tell = body.tell !== false;
  if (mode === 'end') return { mode, days: 0, tell };
  const days = extendDaysOf(body.days);
  return days ? { mode, days, tell } : { error: EXTEND_DAYS_ERROR };
}

/** Tells the account what changed in its free month. */
async function notifyChanged(io, userId, told, freeUntil, role, freeFrom = null) {
  if (!userId) return;
  if (told === 'extended') return notifyExtended(io, userId, freeUntil, freeFrom);
  const { createUserNotification } = require('./mobileNotifications');
  const notice = told === 'ended'
    ? freeEndedNotice(role)
    : {
      type: 'account_status',
      notice: 'free_month_changed',
      parts: { اليوم: formatDay(freeUntil) },
    };
  await createUserNotification({ io, userId, ...notice, pinned: true })
    .catch((error) => console.error('Free month notice failed:', error.message));
}

/**
 * Tells the account its free month was extended to [freeUntil], and from
 * when ([freeFrom]) if the month it was charged for ends first.
 */
async function notifyExtended(io, userId, freeUntil, freeFrom = null) {
  if (!userId) return;
  const { createUserNotification } = require('./mobileNotifications');
  await createUserNotification({
    io,
    userId,
    type: 'account_status',
    notice: freeFrom ? 'free_month_extended_after' : 'free_month_extended',
    parts: { بداية_الأيام: freeFrom ? formatDay(freeFrom) : '', اليوم: formatDay(freeUntil) },
    pinned: true,
  }).catch((error) => console.error('Free month notice failed:', error.message));
}

/**
 * Extends the free month of every driver ([kind] 'drivers') or every store
 * ([kind] 'stores') by [days], each from its own end (or from today when it
 * is over or never had one; after a subscription month already charged),
 * and tells each account unless [tell] is false. Returns how many.
 */
async function extendAllFreeMonths(kind, days, { io = null, now = new Date(), tell = true } = {}) {
  const User = require('../models/User');
  const Store = require('../models/Store');
  const stores = kind === 'stores';
  const Model = stores ? Store : User;
  const rows = stores
    ? await Store.find({}).select('_id userId freeUntil billing.plan').lean()
    : await User.find({ role: 'provider', deleted: { $ne: true } }).select('_id freeUntil commissionPlan').lean();
  const charged = await chargedUntilOf(kind, rows, now);
  const done = rows.map((row) => ({ row, ...extendFields(row, days, now, charged.get(String(row._id))) }));
  const { keepFreeDays } = require('./repLinks');
  for (let i = 0; i < done.length; i += 500) {
    const batch = done.slice(i, i + 500);
    await Model.bulkWrite(batch.map(({ row, set }) => ({
      updateOne: { filter: { _id: row._id }, update: { $set: set } },
    })), { ordered: false });
    // Their reps' months wait for the new end too.
    await keepFreeDays(stores ? 'store' : 'driver', batch.map(({ row, freeUntil, freeFrom }) => ({ accountId: row._id, freeUntil, freeFrom })), { now });
  }
  for (let i = 0; i < done.length; i += 20) {
    await Promise.all(done.slice(i, i + 20).map(async ({ row, freeUntil, freeFrom }) => {
      const userId = stores ? row.userId : row._id;
      if (tell) await notifyExtended(io, userId, freeUntil, freeFrom);
      if (stores && io && userId) io.to(`user:${userId}`).emit('store_billing_changed', {});
    }));
  }
  return done.length;
}

/**
 * Ends today, or shortens by [days], the free month of every driver ([kind]
 * 'drivers') or every store ('stores') that is in one now (the owner,
 * 2026-12-26), as doing it to each by itself, and tells each account unless
 * [tell] is false. Shortened to today or before: it ends today. One that
 * fails is left as it was and the rest go on: doing all of it again would
 * take the days twice. Returns { count, ended, failed }.
 */
async function cutAllFreeMonths(kind, mode, days, { io = null, now = new Date(), tell = true } = {}) {
  const stores = kind === 'stores';
  const free = { freeUntil: { $gt: now } };
  const rows = stores
    ? await require('../models/Store').find(free).select('_id userId freeUntil billing').lean()
    : await require('../models/User').find({ role: 'provider', deleted: { $ne: true }, ...free })
      .select('_id freeUntil commissionPlan commissionBilling').lean();
  const charged = await chargedUntilOf(kind, rows, now);
  const done = { count: 0, ended: 0, failed: 0 };
  const cut = async (row) => {
    const change = changeFreeMonth(row, mode, days, now, charged.get(String(row._id)));
    try {
      await saveFreeMonth(kind, row._id, change, now);
    } catch (error) {
      console.error('Free month of all: one failed:', error.message);
      done.failed += 1;
      return;
    }
    done.count += 1;
    if (change.told === 'ended') done.ended += 1;
    const userId = stores ? row.userId : row._id;
    if (tell) await notifyChanged(io, userId, change.told, change.freeUntil, stores ? 'store' : 'provider', change.freeFrom);
    if (stores && io && userId) io.to(`user:${userId}`).emit('store_billing_changed', {});
  };
  // eslint-disable-next-line no-await-in-loop
  for (let i = 0; i < rows.length; i += 10) await Promise.all(rows.slice(i, i + 10).map(cut));
  return done;
}

/**
 * «تعديل المجاني للكل»: reads { mode, days, tell } and does it for every
 * account of [kind]. Returns { count, ended, failed, mode, days, notified }
 * or { error }.
 */
async function changeAllFreeMonths(kind, body, { io = null } = {}) {
  const input = changeInput(body || {});
  if (input.error) return input;
  const { mode, days, tell } = input;
  const done = mode === 'extend'
    ? { count: await extendAllFreeMonths(kind, days, { io, tell }), ended: 0, failed: 0 }
    : await cutAllFreeMonths(kind, mode, days, { io, tell });
  return { ...done, mode, days, notified: tell };
}

const EXTEND_DAYS_ERROR = `اكتب عدد الأيام من 1 إلى ${MAX_EXTEND_DAYS}.`;

module.exports = {
  afterCharged,
  changeAllFreeMonths,
  cutAllFreeMonths,
  EXTEND_DAYS_ERROR,
  NOT_FREE_ERROR,
  changeFreeMonth,
  changeInput,
  chargedUntilOf,
  notifyChanged,
  extendAllFreeMonths,
  notifyExtended,
  saveFreeMonth,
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
