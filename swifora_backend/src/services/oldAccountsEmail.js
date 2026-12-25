// Email confirmation for the accounts made before confirming was asked
// (the owner, 2026-12-13: «ليّنة هلأ، إلزام لاحقاً").
//
//  * An "old" account is a customer, driver or store that was never asked to
//    confirm (emailVerificationRequired is not true) and whose address was
//    never proved: not by the link (verified), not by a recovery code
//    (verified), not by Google or Apple (googleId / appleId).
//  * Now: the app shows it «أكّد بريدك» with a button that emails the link
//    (POST /auth/email-verification/resend). Nothing is refused.
//  * Later: the owner sets a day in the dashboard's settings. From that day
//    an old account that has still not confirmed is treated like a new one
//    that has not opened its link: it signs in and browses only
//    (middleware/auth.js, the same allowed actions). Clearing the day goes
//    back to "now".
//  * The team sees on each account whether its email is confirmed, and may
//    email the link from the account's card.
//
// The day is read on every app request, so it is cached for a few seconds;
// saving it replaces the cached value at once.
const mongoose = require('mongoose');
const AppFeature = require('../models/AppFeature');
const User = require('../models/User');
const { isEmailVerificationOn } = require('./emailVerification');
const { PHONE_SIGN_IN_DOMAIN, isPhoneSignIn } = require('./phoneSignIn');

const KEY = 'oldAccountsEmail';
const CACHE_MS = 5000;
const MOBILE_ROLES = Object.freeze(['customer', 'provider', 'store']);
const DAY_MS = 24 * 60 * 60 * 1000;
// The latest day the owner may choose (a year ahead).
const MAX_AHEAD_MS = 366 * DAY_MS;

let cached = null; // { value: { deadline: Date|null, updatedAt }, until }
let reading = null;

const OFF = Object.freeze({ deadline: null, updatedAt: null });

function stateOf(doc) {
  const deadline = doc?.deadline ? new Date(doc.deadline) : null;
  return Object.freeze({
    deadline: deadline && !Number.isNaN(deadline.getTime()) ? deadline : null,
    updatedAt: doc?.updatedAt || null,
  });
}

/** { deadline: Date|null, updatedAt }, cached CACHE_MS (the last known state when the database cannot be read). */
async function oldAccountsEmailState({ fresh = false } = {}) {
  if (!fresh && cached && cached.until > Date.now()) return cached.value;
  if (!fresh && reading) return reading;
  const read = AppFeature.findOne({ key: KEY })
    .select('deadline updatedAt')
    .lean()
    .then((doc) => {
      const value = stateOf(doc);
      cached = { value, until: Date.now() + CACHE_MS };
      return value;
    })
    .catch(() => cached?.value || OFF)
    .finally(() => {
      if (reading === read) reading = null;
    });
  reading = read;
  return read;
}

/** Reads the day again in the background when the cached one is old (never waits; nothing without a database). */
function refreshOldAccountsEmail() {
  if (cached && cached.until > Date.now()) return;
  if (reading || mongoose.connection.readyState !== 1) return;
  oldAccountsEmailState().catch(() => {});
}

/** The day, read now if the cached one is old (signing in); nothing without a database. */
async function warmOldAccountsEmail() {
  if (mongoose.connection.readyState !== 1) return cached?.value || OFF;
  return oldAccountsEmailState();
}

/** The day as last read (no database call); null before the first read. */
function cachedDeadline() {
  return cached?.value?.deadline || null;
}

function deadlinePassed(now = Date.now(), deadline = cachedDeadline()) {
  return Boolean(deadline) && deadline.getTime() <= now;
}

/** An account made before confirming was asked, whose address was never proved. */
function isOldUnconfirmed(user) {
  return Boolean(user)
    && MOBILE_ROLES.includes(user.role)
    && user.emailVerificationRequired !== true
    && user.verified !== true
    && !user.googleId
    && !user.appleId
    // No email at all: a sign-in name the team made from his phone.
    && !isPhoneSignIn(user.email);
}

/** Whether [user] is refused actions now because the owner's day has come (never while confirming is paused). */
function oldAccountMustConfirm(user, now = Date.now()) {
  return isEmailVerificationOn() && isOldUnconfirmed(user) && deadlinePassed(now);
}

/**
 * What the app is told about the account's email (with the cached day):
 *   emailVerificationPending     must open the link before doing anything;
 *   emailConfirmationSuggested   asked kindly, nothing refused (yet);
 *   emailConfirmationDeadline    the owner's day for an old account, or null.
 */
function emailStateFields(user, now = Date.now()) {
  // Paused (EMAIL_VERIFICATION=off): nothing is asked, no link could arrive.
  if (!isEmailVerificationOn()) {
    return {
      emailVerificationPending: false,
      emailConfirmationSuggested: false,
      emailConfirmationDeadline: null,
    };
  }
  refreshOldAccountsEmail();
  const pendingNew = user?.emailVerificationRequired === true && user?.verified !== true;
  const old = isOldUnconfirmed(user);
  const deadline = old ? cachedDeadline() : null;
  const passed = old && deadlinePassed(now, deadline);
  return {
    emailVerificationPending: pendingNew || passed,
    emailConfirmationSuggested: old && !passed,
    emailConfirmationDeadline: deadline ? deadline.toISOString() : null,
  };
}

/** For the dashboard's account cards: 'confirmed', 'waiting' (a new account), 'old' or 'none' (no email). */
function emailStateOf(user) {
  if (isPhoneSignIn(user?.email)) return 'none';
  if (user?.emailVerificationRequired === true && user?.verified !== true) return 'waiting';
  if (isOldUnconfirmed(user)) return 'old';
  return 'confirmed';
}

/** The fields emailStateOf reads (for .select). */
const EMAIL_STATE_FIELDS = 'role email verified emailVerificationRequired googleId appleId';

/** The Mongo filter for old accounts that have not confirmed. */
function oldUnconfirmedFilter() {
  return {
    role: { $in: MOBILE_ROLES },
    deleted: { $ne: true },
    emailVerificationRequired: { $ne: true },
    verified: { $ne: true },
    email: { $not: new RegExp(`@${PHONE_SIGN_IN_DOMAIN.replace(/\./g, '\\.')}$`) },
    $and: [
      { $or: [{ googleId: null }, { googleId: '' }] },
      { $or: [{ appleId: null }, { appleId: '' }] },
    ],
  };
}

/** How many old accounts have not confirmed, by role: { customer, provider, store, total }. */
async function oldUnconfirmedCounts() {
  const rows = await User.aggregate([
    { $match: oldUnconfirmedFilter() },
    { $group: { _id: '$role', n: { $sum: 1 } } },
  ]);
  const counts = { customer: 0, provider: 0, store: 0, total: 0 };
  for (const row of rows) {
    if (Object.hasOwn(counts, row._id)) counts[row._id] = row.n;
    counts.total += row.n;
  }
  return counts;
}

/**
 * The dashboard's input: { deadline: 'YYYY-MM-DD' } (the start of that day
 * in Palestine) or { deadline: null } to clear it. Returns { deadline } or
 * { error }.
 */
function deadlineInput(body, now = Date.now()) {
  const value = body?.deadline;
  if (value === null || value === '') return { deadline: null };
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { error: 'التاريخ غير صحيح.' };
  }
  const [year, month, day] = value.split('-').map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return { error: 'التاريخ غير صحيح.' };
  }
  const deadline = palestineDayStart(year, month, day);
  if (deadline.getTime() <= now) return { error: 'اختر يوماً بعد اليوم.' };
  if (deadline.getTime() > now + MAX_AHEAD_MS) return { error: 'اختر يوماً خلال سنة من اليوم.' };
  return { deadline };
}

/** Midnight at the start of [year]-[month]-[day] in Palestine (Asia/Hebron). */
function palestineDayStart(year, month, day) {
  const utcMidnight = Date.UTC(year, month - 1, day);
  // The offset that day (UTC+2 or UTC+3), from the time Palestine shows then.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Hebron', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(utcMidnight));
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return new Date(utcMidnight - (shown - utcMidnight));
}

/** Saves the day (or clears it); used at once. */
async function setOldAccountsDeadline(deadline) {
  const doc = await AppFeature.findOneAndUpdate(
    { key: KEY },
    { $set: { enabled: Boolean(deadline), deadline: deadline || null, updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true },
  ).lean();
  const value = stateOf(doc);
  cached = { value, until: Date.now() + CACHE_MS };
  return value;
}

function resetOldAccountsEmailCacheForTesting() {
  cached = null;
  reading = null;
}

module.exports = {
  CACHE_MS,
  EMAIL_STATE_FIELDS,
  cachedDeadline,
  deadlineInput,
  deadlinePassed,
  emailStateFields,
  emailStateOf,
  isOldUnconfirmed,
  oldAccountMustConfirm,
  oldAccountsEmailState,
  oldUnconfirmedCounts,
  oldUnconfirmedFilter,
  palestineDayStart,
  refreshOldAccountsEmail,
  warmOldAccountsEmail,
  resetOldAccountsEmailCacheForTesting,
  setOldAccountsDeadline,
};
