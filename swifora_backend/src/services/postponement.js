'use strict';

// The dates of «أجّل التجميد» (the owner, 2026-12-24): the freeze of one
// account that owes the platform waits until a chosen day, and then the
// normal rule goes on by itself. Dates only, for drivers (commissionBilling)
// and stores (billing) alike; the writes are in freezePostponement.js and in
// the billing files.
//
// The day is the account's own graceEndsAt, as the rest of a part payment
// has: the warning, the freeze and the app all follow that date already.
const { addDays, isCleared } = require('./billingMonth');

const MAX_POSTPONE_DAYS = 30;

const time = (date) => (date ? new Date(date).getTime() : null);

/** $set fields that forget a postponement. [path]: 'commissionBilling' or 'billing'. */
function clearPostponement(path) {
  return {
    [`${path}.postponedUntil`]: null,
    [`${path}.postponedFrom`]: null,
    [`${path}.postponedAt`]: null,
    [`${path}.postponedBy`]: null,
    [`${path}.postponedByName`]: '',
  };
}

/** Whether the freeze is put off now: the day has not come, and still rules. */
function isPostponed(billing, now = new Date()) {
  if (!billing?.postponedUntil || new Date(billing.postponedUntil) <= now || billing.frozenAt) return false;
  return !billing.graceEndsAt || time(billing.graceEndsAt) === time(billing.postponedUntil);
}

/** Who put it off, when and until when, for the dashboard; null when nobody did. */
function postponementView(billing, now = new Date()) {
  if (!isPostponed(billing, now)) return null;
  return { until: billing.postponedUntil, at: billing.postponedAt || null, by: billing.postponedByName || '' };
}

/**
 * $set fields of a postponement after a payment: all paid ([settled]) ends
 * it. While something is still owed the day the account was given stays: its
 * next warning starts from it (deadlineFields).
 */
function postponementAfterPayment(path, billing, settled, now = new Date()) {
  if (settled || !isPostponed(billing, now)) return clearPostponement(path);
  return { [`${path}.postponedFrom`]: null };
}

/**
 * $set fields of a deadline to pay: [deadline], or the postponed day when
 * that is later. A postponement the deadline passes is over.
 */
function deadlineFields(path, billing, deadline, now = new Date()) {
  if (isPostponed(billing, now) && new Date(billing.postponedUntil) > new Date(deadline)) {
    return {
      [`${path}.graceEndsAt`]: billing.postponedUntil,
      [`${path}.postponedFrom`]: deadline,
    };
  }
  return {
    [`${path}.graceEndsAt`]: deadline,
    ...(billing?.postponedUntil ? clearPostponement(path) : {}),
  };
}

/** Whole days from 1 to MAX_POSTPONE_DAYS, or null. */
function postponeDaysOf(value) {
  const days = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  return Number.isInteger(days) && days >= 1 && days <= MAX_POSTPONE_DAYS ? days : null;
}

/**
 * When the account pays or is frozen without any postponement (a day given
 * before may be changed to a nearer one, but not nearer than this): the
 * deadline it was given, or the end of its running month. Null when it is
 * frozen, or that has passed; 'later' when what it owes waits for the month
 * after this one.
 */
function currentDeadline(billing, now = new Date()) {
  if (billing?.frozenAt) return null;
  if (billing?.graceEndsAt) {
    const given = isPostponed(billing, now) ? billing.postponedFrom : billing.graceEndsAt;
    return given && new Date(given) > now ? new Date(given) : null;
  }
  if (isCleared(billing)) return 'later';
  const end = billing?.cycleEndsAt ? new Date(billing.cycleEndsAt) : null;
  return end && end > now ? end : null;
}

module.exports = {
  MAX_POSTPONE_DAYS,
  addDays,
  clearPostponement,
  currentDeadline,
  deadlineFields,
  isPostponed,
  postponeDaysOf,
  postponementAfterPayment,
  postponementView,
};
