'use strict';

// The words of the automatic notices (services/noticeRegistry.js): the usual
// ones, or those the owner wrote on the dashboard's page «الإشعارات
// التلقائية» (kept in ownerSettings.js, only what differs from the usual).
//
// A notice must arrive whatever was saved: a saved text whose part is missing
// this time, or that comes out empty, is left and the usual one is sent; and
// so is it when the settings cannot be read.
const mongoose = require('mongoose');
const { ownerValue } = require('./ownerSettings');
const { GROUPS, NOTICES, PARTS } = require('./noticeRegistry');
const { fill, isMissing, lines, oneLine, partViews, partsError, partsIn } = require('./textParts');

const KEY = 'noticeTexts';
const TITLE_MAX = 100;
const BODY_MAX = 600;
// What the phone shows of a long order or reason, as before the owner's texts.
const LONG_MAX = 300;

const has = (key) => Object.hasOwn(NOTICES, key);

/** The parts the notice [key] can fill: those of its usual words. */
const partsOf = (key) => partsIn(NOTICES[key].title, NOTICES[key].body);

/**
 * [parts] with the long one of the notice [key] cut so that the usual words
 * stay short. The owner's words carry as much of it, however long they are.
 */
function cutParts(key, parts) {
  const { body, long } = NOTICES[key];
  const over = long ? fill(body, parts).length - LONG_MAX : 0;
  if (over <= 0) return parts;
  const value = String(parts[long] ?? '');
  return { ...parts, [long]: value.slice(0, Math.max(0, value.length - over)) };
}

const filled = ({ title, body }, parts) => ({ title: fill(title, parts), body: fill(body, parts) });

/** «the order's text», short, for the part {وصف_الطلب}; '' for an order without one. */
function quotedText(text) {
  return text ? `«${String(text).slice(0, 80)}»` : '';
}

/** The usual words of the notice [key], whatever the owner wrote. */
function originalWords(key, parts = {}) {
  return filled(NOTICES[key], cutParts(key, parts));
}

/** What the owner saved: { [key]: { title, body, off } }; nothing when it cannot be read. */
async function savedNotices() {
  if (mongoose.connection.readyState !== 1) return {};
  try {
    return (await ownerValue(KEY)) || {};
  } catch (error) {
    console.error('Notice texts could not be read:', error.message);
    return {};
  }
}

/** The owner's words filled with [parts], or null when they cannot be sent. */
function savedWords(key, saved, parts) {
  if (!saved?.title || !saved?.body) return null;
  if (partsIn(saved.title, saved.body).some((name) => isMissing(parts[name]))) return null;
  const words = filled(saved, cutParts(key, parts));
  return words.title && words.body ? words : null;
}

/** What is sent now for [key]: { title, body, silent }. [silent]: the phone does not ring. */
async function noticeWords(key, parts = {}) {
  if (!has(key)) throw new Error(`Unknown automatic notice: ${key}`);
  const notice = NOTICES[key];
  const saved = (await savedNotices())[key];
  return {
    ...(savedWords(key, saved, parts) || originalWords(key, parts)),
    silent: notice.only === 'app' || (saved?.off === true && !notice.lock),
  };
}

// ---- The owner's page ------------------------------------------------------------

/** The page's { title, body, off } for [key]: { value } (null: as usual) or { error }. */
function inputOf(key, input = {}) {
  const notice = NOTICES[key];
  if (typeof input.title !== 'string' || typeof input.body !== 'string') return { error: 'اكتب العنوان والنص.' };
  const title = oneLine(input.title);
  const body = lines(input.body);
  if (!title || !body) return { error: 'اكتب العنوان والنص، ما بينفع واحد منهم فاضي.' };
  if (title.length > TITLE_MAX) return { error: `العنوان طويل: ${TITLE_MAX} حرف على الأكثر.` };
  if (body.length > BODY_MAX) return { error: `النص طويل: ${BODY_MAX} حرف على الأكثر.` };
  const error = partsError([title, body], { allowed: partsOf(key), need: notice.need });
  if (error) return { error };
  if (input.off !== undefined && typeof input.off !== 'boolean') return { error: 'حدد: الرنّة شغّالة أو مطفية.' };
  const off = input.off === true;
  if (off && notice.lock) return { error: 'هالإشعار مهم: بتقدر تغيّر كلامه، بس ما بينطفي.' };
  if (off && notice.only === 'app') return { error: 'هالإشعار أصلاً بدون رنّة.' };
  const same = title === notice.title && body === notice.body;
  if (same && !off) return { value: null };
  return { value: { ...(same ? {} : { title, body }), ...(off ? { off } : {}) } };
}

/** One notice as the page shows it. */
function viewOf(key, saved) {
  const notice = NOTICES[key];
  return {
    key,
    who: notice.who,
    when: notice.when,
    title: saved?.title || notice.title,
    body: saved?.body || notice.body,
    original: { title: notice.title, body: notice.body },
    changed: Boolean(saved?.title),
    off: saved?.off === true && !notice.lock,
    locked: notice.lock === true,
    only: notice.only || '',
    parts: partViews(PARTS, partsOf(key), notice.need),
  };
}

/** The whole page: every notice, in the order of its groups. */
function pageOf(saved) {
  return {
    groups: GROUPS,
    titleMax: TITLE_MAX,
    bodyMax: BODY_MAX,
    entries: Object.keys(NOTICES).map((key) => viewOf(key, saved[key])),
  };
}

/** The template of [key] now, for a preview the dashboard fills itself. */
async function templateOf(key) {
  const saved = (await savedNotices())[key];
  return saved?.body || NOTICES[key].body;
}

module.exports = {
  // What the page of the owner's texts reads (routes/adminTexts.js).
  FIELDS: { title: 'العنوان', body: 'النص', off: 'رنّة الجوال' },
  KEY,
  has,
  inputOf,
  noticeWords,
  originalWords,
  pageOf,
  quotedText,
  templateOf,
  viewOf,
};
