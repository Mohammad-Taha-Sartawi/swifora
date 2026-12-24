'use strict';

// Reads and saves the settings of models/OwnerSetting.js. Each setting has
// its own file, which knows its default and checks what is typed:
// paymentContact.js, offerPricing.js, newAccountFreeDays.js,
// customerRefusals.js, storeOrderTimes.js and contactLinks.js.
const OwnerSetting = require('../models/OwnerSetting');

// The app reads some of these often: another server process sees a change
// within this time, the one that saved it at once.
const CACHE_MS = 5000;

const cache = new Map(); // key -> { doc, until }

/** The saved { value, version, updatedAt } of [key], or null when never set. */
async function readFresh(key) {
  const doc = await OwnerSetting.findOne({ key }).select('value version updatedAt').lean();
  cache.set(key, { doc: doc || null, until: Date.now() + CACHE_MS });
  return doc || null;
}

/** The saved value of [key], or null when it was never set (cached). */
async function ownerValue(key) {
  const kept = cache.get(key);
  if (kept && kept.until > Date.now()) return kept.doc?.value ?? null;
  return (await readFresh(key))?.value ?? null;
}

/**
 * Saves [value] over the version the form was opened with (0: never set).
 * Null when someone saved another one meanwhile.
 */
async function saveOwnerValue(key, value, { version, adminId = null, now = new Date() }) {
  const fields = { value, updatedAt: now, updatedBy: adminId };
  let doc;
  if (version === 0) {
    try {
      doc = (await OwnerSetting.create({ key, ...fields, version: 1 })).toObject();
    } catch (error) {
      if (error?.code === 11000) return null;
      throw error;
    }
  } else {
    doc = await OwnerSetting.findOneAndUpdate(
      { key, version },
      { $set: fields, $inc: { version: 1 } },
      { returnDocument: 'after' },
    ).lean();
  }
  if (!doc) return null;
  cache.set(key, { doc, until: Date.now() + CACHE_MS });
  return doc;
}

function resetOwnerSettingsCacheForTesting() {
  cache.clear();
}

module.exports = {
  CACHE_MS,
  ownerValue,
  readFresh,
  resetOwnerSettingsCacheForTesting,
  saveOwnerValue,
};
