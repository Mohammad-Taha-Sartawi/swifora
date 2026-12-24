'use strict';

// How many free days a NEW driver and a NEW store get (the owner,
// 2026-12-24), counted from the day the account is accepted; 0: none. It is
// read when an account is accepted and never again: an account already in its
// free month, or past it, keeps what it has (services/freeMonth.js).
const { readFresh } = require('./ownerSettings');
const { FREE_DAYS } = require('./freeMonth');

const KEY = 'newAccountFreeDays';
const DEFAULT = Object.freeze({ drivers: FREE_DAYS, stores: FREE_DAYS });
const MAX_DAYS = 365;

const daysText = (days) => (days === 0 ? 'بدون أيام مجانية' : `${days} يوم`);

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const read = (raw) => {
    const typed = typeof raw === 'string' && raw.trim() ? Number(raw.trim()) : raw;
    return Number.isInteger(typed) && typed >= 0 && typed <= MAX_DAYS ? typed : null;
  };
  const value = { drivers: read(body.drivers), stores: read(body.stores) };
  if (value.drivers === null || value.stores === null) {
    return { error: `اكتب عدد الأيام رقم صحيح من 0 إلى ${MAX_DAYS} (0 يعني بدون أيام مجانية).` };
  }
  return { value };
}

function changes(from, to) {
  return [
    { label: 'السائق الجديد', from: daysText(from.drivers), to: daysText(to.drivers) },
    { label: 'المتجر الجديد', from: daysText(from.stores), to: daysText(to.stores) },
  ].filter((change) => change.from !== change.to);
}

/**
 * The free days of an account accepted now ([kind] 'drivers' or 'stores').
 * Read from the database, not the cache: money follows it, and an account is
 * accepted once.
 */
async function newAccountFreeDays(kind) {
  const value = (await readFresh(KEY))?.value || DEFAULT;
  return value[kind];
}

module.exports = { DEFAULT, KEY, MAX_DAYS, changes, newAccountFreeDays, parse };
