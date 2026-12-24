'use strict';

// How long a payment code works (the owner, 2026-12-24): the driver's
// (commissionBilling.js) and the store's (storeBilling.js). A code keeps the
// time it was made with. And the lock after wrong tries, opened at once.
const Store = require('../models/Store');
const User = require('../models/User');
const { ownerValue } = require('./ownerSettings');

const KEY = 'paymentCodeHours';
const DEFAULT = Object.freeze({ hours: 24 });
const MAX_HOURS = 168;
const HOUR_MS = 60 * 60 * 1000;

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const typed = typeof body.hours === 'string' && body.hours.trim() ? Number(body.hours.trim()) : body.hours;
  if (!Number.isInteger(typed) || typed < 1 || typed > MAX_HOURS) {
    return { error: `اكتب عدد الساعات رقم صحيح من 1 إلى ${MAX_HOURS} (${MAX_HOURS / 24} أيام).` };
  }
  return { value: { hours: typed } };
}

function changes(from, to) {
  return from.hours === to.hours ? [] : [{ label: 'مدة رمز الدفع', from: `${from.hours} ساعة`, to: `${to.hours} ساعة` }];
}

/** How many hours a code made now works. */
async function codeHours() {
  return ((await ownerValue(KEY)) || DEFAULT).hours;
}

/** Until when a code made at [now] works. */
async function codeExpiry(now = new Date()) {
  return new Date(now.getTime() + (await codeHours()) * HOUR_MS);
}

const ACCOUNTS = Object.freeze({
  driver: { Model: User, path: 'commissionBilling', filter: { role: 'provider' } },
  store: { Model: Store, path: 'billing', filter: {} },
});

/**
 * Opens the code box of an account locked after wrong tries ([kind]: driver
 * or store) and keeps who did it. False when it is not locked.
 */
async function unlockPaymentCode(kind, id, { byName = '', now = new Date() } = {}) {
  const { Model, path, filter } = ACCOUNTS[kind];
  const opened = await Model.updateOne(
    { _id: id, ...filter, [`${path}.codeLockedUntil`]: { $gt: now } },
    {
      $set: {
        [`${path}.codeFailures`]: 0,
        [`${path}.codeLockedUntil`]: null,
        [`${path}.codeUnlockedAt`]: now,
        [`${path}.codeUnlockedByName`]: byName,
      },
    },
  );
  return opened.modifiedCount === 1;
}

/** What the dashboard says about it: { lockedUntil, unlockedAt, unlockedByName }. */
function codeLockView(billing, now = new Date()) {
  const until = billing?.codeLockedUntil;
  return {
    lockedUntil: until && new Date(until) > now ? until : null,
    unlockedAt: billing?.codeUnlockedAt || null,
    unlockedByName: billing?.codeUnlockedByName || '',
  };
}

module.exports = {
  DEFAULT, KEY, MAX_HOURS, changes, codeExpiry, codeHours, codeLockView, parse, unlockPaymentCode,
};
