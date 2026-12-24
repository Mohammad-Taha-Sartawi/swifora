'use strict';

// A setting of the owner made of whole numbers, each within its own range
// (services/ownerSettings.js keeps it, routes/adminMoneySettings.js reads
// and saves it): { KEY, DEFAULT, parse, changes } from what each number is.
const { counted } = require('./arabicCount');

/** [fields]: name -> { label, unit, min, max, normal } ([unit]: arabicCount.js). */
function wholeNumberSetting(key, fields) {
  const entries = Object.entries(fields);
  const DEFAULT = Object.freeze(Object.fromEntries(entries.map(([name, { normal }]) => [name, normal])));

  /** What the owner typed, checked: { value } or { error }. */
  function parse(body = {}) {
    const value = {};
    for (const [name, { label, min, max }] of entries) {
      const raw = body[name];
      const typed = typeof raw === 'string' && /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : raw;
      if (!Number.isInteger(typed) || typed < min || typed > max) {
        return { error: `«${label}»: اكتب رقم صحيح من ${min} إلى ${max}.` };
      }
      value[name] = typed;
    }
    return { value };
  }

  function changes(from, to) {
    return entries
      .filter(([name]) => from[name] !== to[name])
      .map(([name, { label, unit }]) => ({ label, from: counted(from[name], unit), to: counted(to[name], unit) }));
  }

  return { KEY: key, DEFAULT, changes, parse };
}

module.exports = { wholeNumberSetting };
