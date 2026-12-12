// Maintenance mode (وضع الصيانة), switched on by the owner in the
// dashboard's settings. While it is on, the app (customer, driver, store)
// is answered 503 { code: 'MAINTENANCE', message } on every request and
// shows a full-screen page with the owner's message; the dashboard keeps
// working. Turning it off brings everything back.
//
// Read on every /api request, so it is cached for a few seconds; saving it
// replaces the cached value at once (other server processes see it within
// CACHE_MS).
const AppFeature = require('../models/AppFeature');

const KEY = 'maintenance';
const MESSAGE_MAX = 300;
const DEFAULT_MESSAGE = 'نعمل على تحسين الخدمة، نعود خلال وقت قصير.';
const CACHE_MS = 5000;
// What the 503 asks the app to wait before trying again (seconds).
const RETRY_AFTER_SECONDS = 60;

// Always reachable while it is on (paths under /api):
//   /health       the server's own health check (keeps its meaning)
//   /config       development-only LAN discovery
//   /maintenance  the app's own check (start and "حاول مرة أخرى")
//   /app/...      whether a newer version is in the store
//   /legal/...    privacy policy and terms (public, read-only)
//   /chat/admin/  the dashboard's support inbox (the dashboard keeps working)
const OPEN_PATHS = Object.freeze([
  /^\/health\/?$/i,
  /^\/config\/?$/i,
  /^\/maintenance\/?$/i,
  /^\/app(?:\/|$)/i,
  /^\/legal(?:\/|$)/i,
  /^\/chat\/admin(?:\/|$)/i,
]);

const OFF = Object.freeze({ enabled: false, message: DEFAULT_MESSAGE, customMessage: '', updatedAt: null });

let cached = null; // { value, until }
let reading = null;

/** The owner's text, cleaned: no control characters, at most MESSAGE_MAX. */
function normalizeMessage(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stateOf(doc) {
  if (!doc) return OFF;
  const customMessage = normalizeMessage(doc.message || '').slice(0, MESSAGE_MAX);
  return Object.freeze({
    enabled: doc.enabled === true,
    message: customMessage || DEFAULT_MESSAGE,
    customMessage,
    updatedAt: doc.updatedAt || null,
  });
}

/**
 * { enabled, message, customMessage, updatedAt }: cached CACHE_MS. When the
 * database cannot be read, the last known state (else off): a database
 * problem is answered by its own 503 (src/index.js), never by this one.
 */
async function maintenanceState({ fresh = false } = {}) {
  if (!fresh && cached && cached.until > Date.now()) return cached.value;
  if (!fresh && reading) return reading;
  const read = AppFeature.findOne({ key: KEY })
    .select('enabled message updatedAt')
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

/** The dashboard's input, checked: { enabled, text } or { error }. */
function maintenanceInput(body) {
  if (typeof body?.enabled !== 'boolean') return { error: 'قيمة غير صحيحة' };
  if (body.text !== undefined && body.text !== null && typeof body.text !== 'string') {
    return { error: 'نص الرسالة غير صحيح' };
  }
  const text = normalizeMessage(body.text || '');
  if (text.length > MESSAGE_MAX) {
    return { error: `رسالة الصيانة ${MESSAGE_MAX} حرف كحد أقصى.` };
  }
  return { enabled: body.enabled, text };
}

/** Saves the switch and the message; the new state is used at once. */
async function setMaintenance({ enabled, text }) {
  const doc = await AppFeature.findOneAndUpdate(
    { key: KEY },
    { $set: { enabled: enabled === true, message: normalizeMessage(text || '').slice(0, MESSAGE_MAX), updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true },
  ).lean();
  const value = stateOf(doc);
  cached = { value, until: Date.now() + CACHE_MS };
  return value;
}

function isOpenPath(path) {
  return OPEN_PATHS.some((pattern) => pattern.test(String(path || '')));
}

function sendMaintenance(res, state) {
  res.set('Retry-After', String(RETRY_AFTER_SECONDS));
  res.set('Cache-Control', 'no-store');
  return res.status(503).json({
    success: false,
    code: 'MAINTENANCE',
    message: state.message,
    // '' when the owner left the default: the app shows it in its language.
    customMessage: state.customMessage,
    retryAfter: RETRY_AFTER_SECONDS,
  });
}

/** Mounted at /api: every request but OPEN_PATHS is refused while it is on. */
async function maintenanceGate(req, res, next) {
  try {
    if (req.method === 'OPTIONS' || isOpenPath(req.path)) return next();
    const state = await maintenanceState();
    if (!state.enabled) return next();
    return sendMaintenance(res, state);
  } catch (error) {
    return next(error);
  }
}

/** GET /api/maintenance: the app's check, public and cheap. */
async function maintenanceStatus(req, res, next) {
  try {
    const state = await maintenanceState();
    res.set('Cache-Control', 'no-store');
    return res.json({
      maintenance: state.enabled,
      message: state.enabled ? state.message : '',
      customMessage: state.enabled ? state.customMessage : '',
      retryAfter: RETRY_AFTER_SECONDS,
    });
  } catch (error) {
    return next(error);
  }
}

function resetMaintenanceCacheForTesting() {
  cached = null;
  reading = null;
}

module.exports = {
  CACHE_MS,
  DEFAULT_MESSAGE,
  MESSAGE_MAX,
  OPEN_PATHS,
  RETRY_AFTER_SECONDS,
  isOpenPath,
  maintenanceGate,
  maintenanceInput,
  maintenanceState,
  maintenanceStatus,
  normalizeMessage,
  resetMaintenanceCacheForTesting,
  setMaintenance,
};
