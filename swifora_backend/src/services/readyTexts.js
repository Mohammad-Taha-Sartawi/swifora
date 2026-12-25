'use strict';

// The ready reasons and ready messages of the dashboard as the owner keeps
// them (2026-12-24): changed, added, hidden and put in order on the page
// «الأسباب والرسائل الجاهزة». Only what differs from the usual
// (readyTextLists.js) is saved, so a usual text nobody touched follows the
// server's own. A record keeps the words it was given; nothing points here.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { ownerValue, readFresh, saveOwnerValue } = require('./ownerSettings');
const { LISTS, PARTS } = require('./readyTextLists');
const { aboutMoney } = require('./moneyVisibility');
const { lines, oneLine, partViews, partsError } = require('./textParts');

const KEY = 'readyTexts';
const ITEMS_MAX = 25;
const LABEL_MAX = 40;
const REASON_MAX = 200;
const MESSAGE_MAX = 600;

// The reasons that stay in an account's file, where staff who may not see
// money read «السبب مالي» for one that is about it (moneyVisibility.js).
const IN_THE_FILE = /^(?:freeze-|stop-|direct-orders$)/;

const has = (key) => Object.hasOwn(LISTS, key);
const originalOf = (list, id) => list.items.find((item) => item.id === id) || null;

/** The items of the list [key] in the owner's order, hidden ones included. */
function itemsOf(key, saved) {
  const list = LISTS[key];
  const kept = (saved?.[key] || []).flatMap((item) => {
    const original = originalOf(list, item.id);
    if (!original) return item.text ? [{ ...item, hidden: item.hidden === true }] : [];
    return [{
      ...original,
      ...(item.text && !original.fixed ? { label: item.label, text: item.text } : {}),
      hidden: item.hidden === true && !original.fixed && !original.keep,
    }];
  });
  // A usual one that came with a newer server.
  const missing = list.items.filter((original) => !kept.some((item) => item.id === original.id));
  return [...kept, ...missing.map((item) => ({ ...item, hidden: false }))];
}

/** { [key]: [{ id, label, text, only }] }: what the windows offer now. */
async function offered() {
  let saved = {};
  try {
    if (mongoose.connection.readyState === 1) saved = (await ownerValue(KEY)) || {};
  } catch (error) {
    console.error('Ready texts could not be read:', error.message);
  }
  return offeredFrom(saved);
}

function offeredFrom(saved) {
  return Object.fromEntries(Object.keys(LISTS).map((key) => [key, itemsOf(key, saved)
    .filter((item) => !item.hidden)
    .map(({ id, label, text, only }) => ({ id, label, text, ...(only ? { only } : {}) }))]));
}

/** The words offered in the list [key]. */
async function wordsOf(key) {
  return (await offered())[key].map((item) => item.text);
}

// ---- The owner's page ------------------------------------------------------------

function listView(key, saved) {
  const { items: originals, kind, labelled, must, name, need, parts, system, where } = LISTS[key];
  return {
    key, kind, labelled, must, name, system, where,
    changed: Boolean(saved?.[key]),
    parts: partViews(PARTS, parts, need),
    items: itemsOf(key, saved).map((item) => {
      const original = originals.find((one) => one.id === item.id);
      return {
        id: item.id,
        label: item.label,
        text: item.text,
        hidden: item.hidden,
        original: original ? { label: original.label, text: original.text } : null,
        fixed: original?.fixed === true,
        keep: original?.keep === true,
        only: item.only || '',
        money: IN_THE_FILE.test(key) && aboutMoney(item.text),
      };
    }),
  };
}

function pageOf(saved) {
  return {
    itemsMax: ITEMS_MAX,
    labelMax: LABEL_MAX,
    textMax: { reasons: REASON_MAX, messages: MESSAGE_MAX },
    lists: Object.keys(LISTS).map((key) => listView(key, saved)),
  };
}

/** One typed item: { item } or { error }. */
function readItem(list, input, usedIds) {
  const original = originalOf(list, input?.id);
  const text = typeof input?.text === 'string' ? (list.kind === 'messages' ? lines(input.text) : oneLine(input.text)) : '';
  const label = list.labelled ? oneLine(typeof input?.label === 'string' ? input.label : '') : text;
  const max = list.kind === 'messages' ? MESSAGE_MAX : REASON_MAX;
  if (list.labelled && !label) return { error: 'اكتب اسم قصير لكل زر.' };
  if (list.labelled && label.length > LABEL_MAX) return { error: `«${label.slice(0, 20)}…»: اسم الزر ${LABEL_MAX} حرف على الأكثر.` };
  if (text.length < 3) return { error: 'في نص فاضي أو أقصر من 3 أحرف. اكتبه أو احذفه.' };
  if (text.length > max) return { error: `«${label.slice(0, 20)}»: النص ${max} حرف على الأكثر.` };
  const error = partsError([text], { allowed: list.parts, need: [...list.need, ...(original?.need || [])] })
    || partsError([label], { allowed: [], need: [] });
  if (error) return { error: `«${label.slice(0, 20)}»: ${error}` };

  const hidden = input.hidden === true;
  if (original) {
    const same = original.text === text && original.label === label;
    if (original.fixed && (!same || hidden)) return { error: `«${original.label}» ثابت: النظام بيعرفه من كلامه. بتقدر تغيّر مكانه بس.` };
    if (original.keep && hidden) return { error: `«${label}» لازم يضل ظاهر. بتقدر تغيّر كلامه.` };
    return { item: { id: original.id, label, text, same, hidden } };
  }
  const known = /^c[0-9a-f]{10}$/.test(input.id) && !usedIds.has(input.id);
  return { item: { id: known ? input.id : `c${crypto.randomBytes(5).toString('hex')}`, label, text, hidden } };
}

/** The typed items of the list [key]: { value } to save (null: as usual) or { error }. */
function inputOf(key, items) {
  const list = LISTS[key];
  if (!Array.isArray(items)) return { error: 'ما وصلت القائمة. سكّر الشاشة وافتحها من جديد.' };
  if (items.length > ITEMS_MAX) return { error: `أكثر إشي ${ITEMS_MAX} بالقائمة. احذف اللي ما بتحتاجه.` };
  const read = [];
  for (const input of items) {
    const { item, error } = readItem(list, input, new Set(read.map((one) => one.id)));
    if (error) return { error };
    if (read.some((one) => one.id === item.id)) return { error: 'في سطر مكرر. سكّر الشاشة وافتحها من جديد.' };
    if (read.some((one) => one.label === item.label)) return { error: `«${item.label}» مكتوب مرتين.` };
    read.push(item);
  }
  const left = list.items.find((original) => !read.some((item) => item.id === original.id));
  if (left) return { error: `«${left.label}» من الأصلية: بتقدر تخفيه، ما بينحذف. سكّر الشاشة وافتحها من جديد.` };
  if (list.must && !read.some((item) => !item.hidden)) return { error: 'لازم يضل واحد ظاهر على الأقل.' };
  const usual = read.length === list.items.length
    && read.every((item, index) => item.id === list.items[index].id && item.same && !item.hidden);
  if (usual) return { value: null };
  return {
    value: read.map(({ id, label, text, same, hidden }) => ({ id, ...(same ? {} : { label, text }), ...(hidden ? { hidden } : {}) })),
  };
}

/** What changed between two views of a list, in words for the staff log. */
function changesOf(before, after) {
  const was = new Map(before.items.map((item) => [item.id, item]));
  const now = new Map(after.items.map((item) => [item.id, item]));
  const said = [];
  for (const item of after.items) {
    const old = was.get(item.id);
    if (!old) said.push(`ضاف «${item.text}»`);
    else {
      if (old.label !== item.label && after.labelled) said.push(`اسم الزر من «${old.label}» إلى «${item.label}»`);
      if (old.text !== item.text) said.push(`غيّر «${old.text}» إلى «${item.text}»`);
      if (old.hidden !== item.hidden) said.push(`${item.hidden ? 'أخفى' : 'أظهر'} «${item.label}»`);
    }
  }
  for (const item of before.items) if (!now.has(item.id)) said.push(`حذف «${item.text}»`);
  const order = (items, other) => items.filter((item) => other.has(item.id)).map((item) => item.id).join();
  if (order(before.items, now) !== order(after.items, was)) said.push('غيّر الترتيب');
  return said;
}

/**
 * Saves the list [key]: { items } or { reset }, over the [version] on the
 * screen. { list, version, changes, offered }, { error } or { stale }.
 */
async function saveList(key, { items, reset, version }, adminId) {
  const input = reset === true ? { value: null } : inputOf(key, items);
  if (input.error) return input;
  const doc = await readFresh(KEY);
  if ((doc?.version || 0) !== version) return { stale: true };
  const saved = doc?.value || {};
  const next = Object.fromEntries(Object.entries({ ...saved, [key]: input.value }).filter(([name, value]) => value && has(name)));
  const list = listView(key, next);
  const changes = changesOf(listView(key, saved), list);
  if (changes.length === 0) return { list, version, changes, offered: offeredFrom(next) };
  const kept = await saveOwnerValue(KEY, next, { version, adminId });
  return kept ? { list, version: kept.version, changes, offered: offeredFrom(next) } : { stale: true };
}

module.exports = {
  ITEMS_MAX,
  KEY,
  LABEL_MAX,
  MESSAGE_MAX,
  REASON_MAX,
  has,
  inputOf,
  itemsOf,
  offered,
  offeredFrom,
  pageOf,
  saveList,
  wordsOf,
};
