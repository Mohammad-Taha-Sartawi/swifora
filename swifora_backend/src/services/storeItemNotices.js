// What the team changed in a store's list of items, in words: for the
// store's notification and for the activity log
// (services/storeItemsByTeam.js). A change is a fact: { field, from, to }.
//
// The store gets one notification per item: what the team does to the same
// item within a few minutes, while the store has not read it, is added to
// that notification (its text says it all) without ringing again.
const Notification = require('../models/Notification');
const { createUserNotification, emitUnreadNotificationCount } = require('./mobileNotifications');
const { noticeWords } = require('./noticeTexts');

const GROUP_MS = 10 * 60 * 1000;

const STATUS_WORDS = Object.freeze({ available: 'متوفر', sold_out: 'نفد', hidden: 'مخفي عن الزبائن' });

/** 12 -> «12 ₪», 12.5 -> «12.50 ₪». */
function shekels(value) {
  const amount = Number(value) || 0;
  return `${Number.isInteger(amount) ? amount : amount.toFixed(2)} ₪`;
}

/** «الحجم: صغيرة، كبيرة (+3 ₪)»، one part for each question. */
function optionsText(groups) {
  return (groups || []).map((group) => {
    const options = group.options.map((option) => `${option.name}${option.price > 0 ? ` (+${shekels(option.price)})` : ''}`);
    return `${group.name}${group.max > 1 ? ' (أكثر من واحد)' : ''}: ${options.join('، ')}`;
  }).join('؛ ');
}

function saleText(item) {
  return item.sellBy === 'weight' ? 'بالوزن (السعر للكيلو)' : item.unit || 'بالحبة';
}

/** An item's fields as text: [field, its name in the log, text]. */
const FIELDS = Object.freeze([
  ['name', 'اسم الصنف', (item) => item.name],
  ['price', 'السعر', (item) => shekels(item.price)],
  ['category', 'القسم', (item) => item.categoryName || ''],
  ['status', 'الحالة', (item) => STATUS_WORDS[item.status] || ''],
  ['sale', 'طريقة البيع', saleText],
  ['description', 'الوصف', (item) => item.description || ''],
  ['options', 'الخيارات', (item) => optionsText(item.optionGroups)],
]);

/** What differs between two states of an item. */
function itemFacts(before, after) {
  return FIELDS
    .map(([field, , text]) => ({ field, from: text(before), to: text(after) }))
    .filter((fact) => fact.from !== fact.to);
}

const LOG_LABELS = Object.freeze({ ...Object.fromEntries(FIELDS.map(([field, label]) => [field, label])), picture: 'الصور' });
const MAX_LOG_TEXT = 300;
const logText = (value) => {
  const text = String(value || '—');
  return text.length > MAX_LOG_TEXT ? `${text.slice(0, MAX_LOG_TEXT)}…` : text;
};

const PICTURE_WORDS = Object.freeze({ added: 'أضاف صورة', removed: 'حذف صورة', main: 'غيّر الصورة الرئيسية' });

/** Facts as the activity log keeps them: old and new. */
function logChanges(facts) {
  return facts.map((fact) => ({
    field: fact.field,
    label: LOG_LABELS[fact.field],
    from: logText(fact.from),
    to: logText(fact.field === 'picture' ? PICTURE_WORDS[fact.to] : fact.to),
  }));
}

/** A new item's fields, for the log (nothing before it). */
function newItemChanges(item) {
  return logChanges(FIELDS.map(([field, , text]) => ({ field, from: '', to: text(item) })).filter((fact) => fact.to));
}

/** One line per field: from its first value to its last; undone ones go. */
function foldedFacts(facts) {
  const byField = new Map();
  for (const fact of facts) {
    if (fact.field === 'picture') continue;
    const first = byField.get(fact.field);
    byField.set(fact.field, { field: fact.field, from: first ? first.from : fact.from, to: fact.to });
  }
  return new Map([...byField].filter(([, fact]) => fact.field === 'created' || fact.from !== fact.to));
}

const CHANGE_WORDS = Object.freeze({
  name: ({ to }) => `الاسم صار «${to}»`,
  price: ({ from, to }) => `السعر صار ${to} (كان ${from})`,
  category: ({ to }) => `انتقل لقسم «${to}»`,
  status: ({ to }) => (to === STATUS_WORDS.sold_out ? 'صار «نفد»' : `صار ${to}`),
  sale: ({ to }) => `طريقة البيع صارت: ${to}`,
  description: ({ to }) => (to ? 'تغيّر الوصف' : 'انحذف الوصف'),
  options: ({ to }) => (to ? 'تغيّرت الخيارات' : 'انحذفت الخيارات'),
});

const pictureCount = (count) => (count === 1 ? 'صورة' : count === 2 ? 'صورتين' : `${count} صور`);

function pictureWords(facts) {
  const count = (what) => facts.filter((fact) => fact.field === 'picture' && fact.to === what).length;
  const [added, removed, main] = ['added', 'removed', 'main'].map(count);
  return [
    added ? `انضافت ${pictureCount(added)}` : '',
    removed ? `انحذفت ${pictureCount(removed)}` : '',
    main ? 'تغيّرت الصورة الرئيسية' : '',
  ].filter(Boolean);
}

/** The notification for [facts] of the item now called [name]: { notice, parts }. */
function noticeOf(facts, name) {
  const folded = foldedFacts(facts);
  const pictures = pictureWords(facts);
  const created = folded.get('created');
  if (created) {
    const now = (field) => folded.get(field)?.to || created.to[field];
    const state = folded.get('status');
    const more = [...(state ? [CHANGE_WORDS.status(state)] : []), ...pictures];
    return {
      notice: 'store_item_added',
      parts: { الصنف: name, القسم: now('category') ?? '', السعر: now('price'), تفاصيل_زيادة: more.length ? `، و${more.join('، و')}` : '' },
    };
  }
  const shown = folded.get('name')?.from || name;
  const words = [...FIELDS.map(([field]) => folded.get(field)).filter(Boolean).map((fact) => CHANGE_WORDS[fact.field](fact)), ...pictures];
  return {
    notice: words.length ? 'store_item_changed' : 'store_item_restored',
    parts: { الصنف: shown, التغييرات: words.join('، و') },
  };
}

/** Tells the store what the team did to its item (see the top). */
async function tellStoreOfItem({ io, userId, itemId, name, facts }) {
  if (!facts.length) return;
  const key = `store-item:${itemId}`;
  const open = await Notification.findOneAndUpdate(
    { userId, groupKey: key, read: { $ne: true }, createdAt: { $gte: new Date(Date.now() - GROUP_MS) } },
    { $push: { groupFacts: { $each: facts } } },
    { sort: { createdAt: -1 }, returnDocument: 'after' },
  ).select('+groupFacts').lean();
  if (!open) {
    await createUserNotification({ io, userId, type: 'store_catalog', ...noticeOf(facts, name), group: { key, facts } });
    return;
  }
  const { notice, parts } = noticeOf(open.groupFacts, name);
  const { title, body } = await noticeWords(notice, parts);
  // Written only while no newer change was added (that one writes it all).
  await Notification.updateOne(
    { _id: open._id, groupFacts: { $size: open.groupFacts.length } },
    { $set: { title, body, noticeKey: notice } },
  );
  await emitUnreadNotificationCount(io, userId);
}

module.exports = {
  itemFacts,
  logChanges,
  newItemChanges,
  noticeOf,
  shekels,
  tellStoreOfItem,
};
