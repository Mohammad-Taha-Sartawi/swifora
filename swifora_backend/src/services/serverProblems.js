'use strict';

// The server's errors, grouped for the owner's «الأعطال» page (2026-12-24):
// what happened in plain words, where, how many times, the first and the
// last. Every error the log gets (services/errorLog.js) and the failures of
// the server's own rounds come here through noteProblem, which
//   - never throws and never waits: it only counts in memory;
//   - is written to the database at most once every FLUSH_MS, one line for
//     each kind of error, so a storm of errors is a handful of writes;
//   - keeps nothing about people: the address is the route's pattern, never
//     its ids, and the text is scrubbed (scrubText).
// At most MAX_WAITING kinds wait in memory and MAX_GROUPS are kept.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const ServerProblem = require('../models/ServerProblem');
const { ruleFor } = require('./adminPermissions');

const FLUSH_MS = 10 * 1000;
const MAX_WAITING = 100;
const MAX_GROUPS = 200;
const MAX_DETAIL = 200;

const CATEGORIES = Object.freeze({
  duplicate: 'معلومة مكررة ما قدر السيرفر يحفظها',
  invalid: 'معلومة وصلت بشكل غلط فما انحفظت',
  code: 'غلط بالبرمجة',
  database: 'قاعدة البيانات ما ردّت',
  space: 'مساحة السيرفر خلصت',
  file: 'ملف ناقص أو ممنوع على السيرفر',
  network: 'خدمة برّا السيرفر ما ردّت',
  crash: 'السيرفر وقف ورجع اشتغل لحاله',
  other: 'خطأ بالسيرفر',
});

// The app's addresses (src/index.js), in the owner's words.
const AREAS = Object.freeze({
  '/api/auth': 'الدخول والتسجيل',
  '/api/orders': 'طلبات التوصيل',
  '/api/delivery-photos': 'صور التسليم',
  '/api/order-chat': 'محادثة الطلب',
  '/api/provider': 'شاشات السائق',
  '/api/offers': 'عروض السائقين',
  '/api/notifications': 'الإشعارات',
  '/api/reports': 'البلاغات',
  '/api/feedback': 'الاقتراحات',
  '/api/chat': 'محادثة الدعم',
  '/api/users': 'حساب الشخص',
  '/api/ads': 'الإعلانات',
  '/api/locations': 'الأماكن والخريطة',
  '/api/stores': 'المتاجر',
  '/api/store-orders': 'طلبات المتاجر',
  '/api/insurance': 'التأمين',
  '/api/money-settings': 'طريقة الدفع والأسعار',
  '/api/store-order-chat': 'محادثة طلب المتجر',
  '/api/app': 'تحديث التطبيق',
  '/api/legal': 'الشروط والخصوصية',
  '/api/contact-links': 'تواصل معنا',
  '/api/reps': 'كود المندوب بالتسجيل',
  '/rep': 'صفحة المندوب الخاصة',
  '/delete-account': 'صفحة حذف الحساب',
  '/verify-email': 'صفحة تأكيد البريد',
});

// Work the server does without a request, by the name its code gives it.
const JOBS = Object.freeze([
  [/^unhandled promise/, 'شغل بالخلفية'],
  [/^uncaught/, 'السيرفر نفسه'],
  [/^order sweep/, 'المتابعة التلقائية للطلبات'],
  [/billing|subscription/, 'التحصيل التلقائي'],
  [/^web-deletion/, 'صفحة حذف الحساب'],
  [/^store-re/, 'رجوع طلبات المتاجر'],
  [/^work hours/, 'مواعيد الدوام التلقائية'],
  [/^driver reminders/, 'تذكير السائقين'],
  [/^scheduled messages/, 'الرسائل المجدولة'],
  [/^deleted accounts/, 'تنظيف الحسابات المحذوفة'],
  [/^server check/, 'مراقبة السيرفر'],
  [/^database/, 'قاعدة البيانات'],
]);

const SPACE_CODES = ['ENOSPC', 'EDQUOT', 'ENOMEM'];
const FILE_CODES = ['ENOENT', 'EACCES', 'EPERM', 'EROFS', 'EISDIR', 'ENOTDIR', 'EMFILE'];
const NETWORK_CODES = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'EHOSTUNREACH', 'ECONNECTION', 'ESOCKET', 'EDNS'];

function categoryOf(error, source) {
  const name = String(error?.name || '');
  const code = error?.code;
  if (/^uncaught/.test(source)) return 'crash';
  if (code === 11000) return 'duplicate';
  if (SPACE_CODES.includes(code)) return 'space';
  if (FILE_CODES.includes(code)) return 'file';
  if (/^Mongo|^PoolCleared/.test(name) || /buffering timed out/.test(String(error?.message || ''))) return 'database';
  if (/^(ValidationError|CastError|BSONError|ObjectExpectedError|StrictModeError)$/.test(name)) return 'invalid';
  if (NETWORK_CODES.includes(code) || /^(AbortError|TimeoutError)$/.test(name)) return 'network';
  if (/^(TypeError|ReferenceError|RangeError|SyntaxError|AssertionError)$/.test(name)) return 'code';
  return 'other';
}

const FIRST_WORDS = /^(?:Cannot|Cast|Unexpected|Failed|Invalid|Missing|Request|Socket|Connection|Operation|Transaction|Maximum|Object|Write|No|The|Error|Timeout|Plan)$/;

/**
 * What may be kept of an error's text. Anything that could have come from a
 * person or a request goes: all between the first and the last quote (a
 * piece of a body has quotes of its own), what is in braces, addresses and
 * links, every word with a digit (phones, codes, ids), long runs (tokens),
 * letters that are not English, and capitalised words (names).
 */
function scrubText(message) {
  const text = String(message ?? '').slice(0, 2000).replace(/\s+/g, ' ')
    .replace(/["'`«“‘].*["'`»”’]/, ' … ')
    .replace(/["'`«“‘].*$/, ' … ')
    .replace(/[{[(<].*[}\])>]/, ' … ')
    .replace(/[{[<].*$/, ' … ')
    .split(' ')
    .map((word, index) => {
      if (/[@\\/]|\.\w|\d|[^\x20-\x7E…]/.test(word) || word.length > 24) return '…';
      const letters = word.replace(/[^A-Za-z]/g, '');
      if (/^[A-Z][a-z]+$/.test(letters) && !(index === 0 && FIRST_WORDS.test(letters))) return '…';
      return word;
    })
    .join(' ')
    .replace(/…(?:[\s:,;.-]*…)+/g, '…')
    .trim();
  return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}…` : text;
}

const plainName = (value) => (/^[A-Za-z][\w.]{0,40}$/.test(String(value ?? '')) ? String(value) : 'Error');
const plainCode = (value) => (/^(?:[A-Z][A-Z_]{1,30}|\d{1,5})$/.test(String(value ?? '')) ? ` ${value}` : '');

/** "orders.js:812", the first of the server's own files in the stack. */
function placeOf(error) {
  const match = /\bsrc[\\/]((?:[\w-]+[\\/])*[\w.-]+\.js):(\d{1,6})/.exec(String(error?.stack || '').split('\n').filter((line) => /^\s*at /.test(line)).join('\n'));
  return match ? { file: match[1].replace(/\\/g, '/'), line: match[2] } : { file: '', line: '' };
}

/** "/api/orders/:id/accept": the route as the code writes it, no id in it. */
function routeOf(req) {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  const segments = path.split('/').filter(Boolean);
  const mount = Object.keys(AREAS).find((area) => path === area || path.startsWith(`${area}/`));
  if (typeof req.route?.path !== 'string') return mount || (segments[0] === 'admin' ? '/admin' : '/…');
  const pattern = req.route.path.split('/').filter(Boolean);
  const start = segments.length - pattern.length;
  const known = segments.slice(0, Math.max(0, start)).map((part) => (/^[a-z][a-z-]{0,30}$/.test(part) ? part : ':id'));
  return `/${[...known, ...pattern.map((part) => (part.startsWith(':') ? ':id' : part))].join('/')}`;
}

function whereOf(req, source) {
  if (!req) {
    return { route: source.slice(0, 80), where: JOBS.find(([pattern]) => pattern.test(source))?.[1] || 'شغل السيرفر التلقائي' };
  }
  const route = `${String(req.method || '').replace(/[^A-Z]/g, '')} ${routeOf(req)}`;
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  if (path.startsWith('/admin') || path.startsWith('/api/chat/admin')) {
    const action = ruleFor(req.method, path)?.rule.action;
    return { route, where: action ? `لوحة التحكم: ${action}` : 'لوحة التحكم' };
  }
  const area = Object.keys(AREAS).find((mount) => path === mount || path.startsWith(`${mount}/`));
  return { route, where: AREAS[area] || 'التطبيق' };
}

const canWriteProblems = () => mongoose.connection.readyState === 1;

const waiting = new Map(); // key -> { fields, count, firstAt }
let timer = null;
let writing = null;

/** What is kept of one error: its group and the words shown for it. */
function describeProblem(error, { req = null, source = 'request' } = {}) {
  const { route, where } = whereOf(req, String(source));
  const category = categoryOf(error, String(source));
  const name = `${plainName(error?.name)}${plainCode(error?.code)}`;
  const { file, line } = placeOf(error);
  const key = crypto.createHash('sha256').update([category, name, route, file].join('|')).digest('hex').slice(0, 32);
  return { key, category, where, route, name, place: file ? `${file}:${line}` : '', detail: scrubText(error?.message) };
}

/** Counts [error]. Never throws, never waits. */
function noteProblem(error, { req = null, source = 'request', now = Date.now() } = {}) {
  try {
    const { key, ...fields } = describeProblem(error, { req, source });
    const kept = waiting.get(key);
    if (!kept && waiting.size >= MAX_WAITING) return;
    waiting.set(key, { fields, count: (kept?.count || 0) + 1, firstAt: kept?.firstAt || now, lastAt: now });
    if (timer) return;
    timer = setTimeout(() => { timer = null; flushProblems(); }, FLUSH_MS);
    timer.unref?.();
  } catch {
    // The page misses one; the log has it.
  }
}

async function removeOldest() {
  const extra = (await ServerProblem.countDocuments({})) - MAX_GROUPS;
  if (extra <= 0) return;
  const oldest = await ServerProblem.find({}).sort({ lastAt: 1 }).limit(extra).select('_id').lean();
  await ServerProblem.deleteMany({ _id: { $in: oldest.map(({ _id }) => _id) } });
}

async function write() {
  if (waiting.size === 0 || !canWriteProblems()) return;
  const batch = [...waiting.entries()];
  waiting.clear();
  try {
    const result = await ServerProblem.bulkWrite(batch.map(([key, { fields, count, firstAt, lastAt }]) => ({
      updateOne: {
        filter: { key },
        update: {
          $set: { ...fields, lastAt: new Date(lastAt) },
          $inc: { count },
          $setOnInsert: { firstAt: new Date(firstAt) },
        },
        upsert: true,
      },
    })), { ordered: false });
    if (result.upsertedCount > 0) await removeOldest();
  } catch {
    // The database is the problem: these are counted again at the next one.
    for (const [key, entry] of batch) {
      const newer = waiting.get(key);
      if (!newer && waiting.size >= MAX_WAITING) continue;
      waiting.set(key, newer ? { ...newer, count: newer.count + entry.count, firstAt: entry.firstAt } : entry);
    }
  }
}

/** Writes what is counted so far. Never throws. */
function flushProblems() {
  writing = (writing || Promise.resolve()).then(write).catch(() => {});
  return writing;
}

/** What the page shows, the last to happen first; the ones «حلّيتها» hid are only counted. */
async function problemsList() {
  await flushProblems();
  const rows = await ServerProblem.find({}).sort({ lastAt: -1 }).limit(MAX_GROUPS).lean();
  const hidden = (row) => Boolean(row.solvedAt) && row.solvedAt >= row.lastAt;
  return {
    hidden: rows.filter(hidden).length,
    problems: rows.filter((row) => !hidden(row)).map((row) => ({
      id: String(row._id),
      what: CATEGORIES[row.category] || CATEGORIES.other,
      where: row.where,
      route: row.route,
      name: row.name,
      place: row.place,
      detail: row.detail,
      count: row.count,
      firstAt: row.firstAt,
      lastAt: row.lastAt,
      cameBack: Boolean(row.solvedAt),
    })),
  };
}

/**
 * «حلّيتها»: hides the group until it happens again. [lastAt] is what the
 * page showed: 'changed' when it happened once more meanwhile, 'missing'
 * when it is gone.
 */
async function solveProblem(id, lastAt) {
  await flushProblems();
  const seen = new Date(lastAt);
  if (!mongoose.isValidObjectId(id)) return { state: 'missing' };
  const row = await ServerProblem.findById(id).select('where category lastAt').lean();
  if (!row) return { state: 'missing' };
  const { matchedCount } = await ServerProblem.updateOne(
    { _id: id, lastAt: { $lte: Number.isNaN(seen.getTime()) ? new Date(0) : seen } },
    { $set: { solvedAt: new Date(Math.max(Date.now(), row.lastAt.getTime())) } },
  );
  return { state: matchedCount ? 'solved' : 'changed', name: `${CATEGORIES[row.category] || CATEGORIES.other} (${row.where})` };
}

function resetProblemsForTesting() {
  clearTimeout(timer);
  timer = null;
  waiting.clear();
}

module.exports = {
  CATEGORIES,
  FLUSH_MS,
  MAX_GROUPS,
  MAX_WAITING,
  canWriteProblems,
  describeProblem,
  flushProblems,
  noteProblem,
  problemsList,
  resetProblemsForTesting,
  scrubText,
  solveProblem,
};
