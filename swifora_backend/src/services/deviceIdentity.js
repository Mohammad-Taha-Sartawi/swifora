// Which phone a request comes from, for blocking a frozen account's phone
// (services/accountBans.js).
//
// The app sends the X-Device-Id header with every request:
//   "p:ios,i:<install id>"   or   "p:android,i:<install id>,a:<android id>"
//   or, from the web link (api.swifora.com/app/), "p:web,i:<install id>"
//   (an id kept in the browser's storage, so a frozen account is blocked
//   on the link too; the owner, 2026-12-18).
// - i: a random id the app makes once and keeps in secure storage. On an
//   iPhone it is kept in the Keychain, so it outlives deleting the app.
// - a: Android's ANDROID_ID: fixed per phone and app signing key, it
//   outlives deleting the app and changes only on a factory reset.
// - p: the platform, shown in the dashboard.
//
// Only keyed hashes of the ids are stored (HMAC-SHA256), never the ids: the
// key is DEVICE_ID_SECRET, or else derived from JWT_SECRET. Changing that
// key makes every saved device and device block unrecognisable, so set
// DEVICE_ID_SECRET before ever changing JWT_SECRET.
const crypto = require('crypto');
const { loadSecurityConfig } = require('../config');

const HEADER = 'x-device-id';
const KINDS = Object.freeze({ i: 'install', a: 'android' });
const PLATFORMS = Object.freeze(['ios', 'android', 'web']);
// A random UUID (the app makes a version 4 one; any version is accepted).
const INSTALL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// ANDROID_ID: a 64-bit number in hex (leading zeros may be dropped).
const ANDROID_ID = /^[0-9a-f]{8,16}$/;
// Ids every phone of a kind reports: no use for telling phones apart.
const SHARED_ANDROID_IDS = new Set(['9774d56d682e549c', '0000000000000000']);

let cachedKey = null;

function hashKey(env = process.env) {
  if (cachedKey && env === process.env) return cachedKey;
  const own = typeof env.DEVICE_ID_SECRET === 'string' ? env.DEVICE_ID_SECRET.trim() : '';
  const key = own.length >= 32
    ? Buffer.from(own, 'utf8')
    : crypto.createHmac('sha256', loadSecurityConfig(env).jwtSecret).update('swifora-device-id-v1').digest();
  if (env === process.env) cachedKey = key;
  return key;
}

/** The saved form of one id: never the id itself. */
function deviceHash(kind, value, env = process.env) {
  return crypto.createHmac('sha256', hashKey(env)).update(`${kind}:${value}`).digest('hex');
}

/**
 * The ids in a header value: { platform, ids: [{ kind, value }] }. Anything
 * malformed is left out; a header with nothing usable gives no ids.
 */
function parseDeviceHeader(value) {
  const result = { platform: '', ids: [] };
  if (typeof value !== 'string' || value.length > 200) return result;
  const seen = new Set();
  for (const part of value.split(',')) {
    const separator = part.indexOf(':');
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim().toLowerCase();
    const text = part.slice(separator + 1).trim().toLowerCase();
    if (name === 'p') {
      if (PLATFORMS.includes(text)) result.platform = text;
      continue;
    }
    const kind = KINDS[name];
    if (!kind || seen.has(kind)) continue;
    if (kind === 'install' && !INSTALL_ID.test(text)) continue;
    if (kind === 'android' && (!ANDROID_ID.test(text) || SHARED_ANDROID_IDS.has(text.padStart(16, '0')))) continue;
    seen.add(kind);
    result.ids.push({ kind, value: text });
  }
  return result;
}

/** The request's devices: { platform, ids: [{ kind, hash }] }. */
function requestDevice(req, env = process.env) {
  const header = typeof req?.get === 'function' ? req.get(HEADER) : req?.headers?.[HEADER];
  const parsed = parseDeviceHeader(header);
  return {
    platform: parsed.platform,
    ids: parsed.ids.map(({ kind, value }) => ({ kind, hash: deviceHash(kind, value, env) })),
  };
}

function resetForTesting() {
  cachedKey = null;
}

module.exports = {
  HEADER,
  deviceHash,
  parseDeviceHeader,
  requestDevice,
  resetForTesting,
};
