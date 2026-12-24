'use strict';

// The names and titles on the owner's support lines, and the sentence that
// ends a conversation (the owner, 2026-12-24; services/supportVoice.js).
// The usual ones are those of 2026-12-21. «ميرنا» stays presented as what
// she is: her title always begins with AI_TITLE, and only words after it are
// the owner's.
const { ownerValue } = require('./ownerSettings');
const { lines, oneLine } = require('./textParts');

const KEY = 'supportNames';
const NAMES_MAX = 20;
const WORD_MAX = 30;
const END_MAX = 300;
const AI_TITLE = 'مساعدة ذكاء اصطناعي';

const DEFAULT = Object.freeze({
  names: Object.freeze(['ريم', 'لانا', 'دانة', 'شهيناز', 'جنى']),
  staffTitle: 'موظفة',
  managerName: 'المدير',
  managerTitle: 'فريق سويفورا',
  aiName: 'ميرنا',
  aiMore: '',
  endText: 'تم إنهاء المحادثة من فريق الدعم. إذا احتجت أي مساعدة أخرى، أرسل لنا رسالة جديدة.',
});

// A name or a title: letters, with a space, a dot or a dash between them.
const WORD = /^[\p{L}\p{M}](?:[\p{L}\p{M} .'-]*[\p{L}\p{M}.])$/u;
// Beside «ذكاء اصطناعي», words that say she is a person.
const A_PERSON = /مش |ليس|غير|بدون|إنسان|انسان|بشر|حقيقي|موظف/;

const FIELDS = Object.freeze({
  staffTitle: 'صفة الموظفات',
  managerName: 'اسم المدير',
  managerTitle: 'صفة المدير',
  aiName: 'اسم المساعدة',
  aiMore: 'إضافة على صفة المساعدة',
});

/** [name] without the marks and the stretching that change nothing in how it is read. */
const plain = (name) => name.normalize('NFC').replace(/[\p{M}ـ]/gu, '').toLowerCase();

/** Whether [name] (or its first word) is hers: the one she has now, or the usual one people know. */
const isHers = (name, aiName) => [aiName, DEFAULT.aiName].map(plain).some((hers) => plain(name) === hers || plain(name).startsWith(`${hers} `));

const typed = (value) => (typeof value === 'string' ? oneLine(value) : '');

function wordError(label, word) {
  if (!word) return `${label}: ما بينفع فاضي.`;
  if (word.length > WORD_MAX) return `${label}: ${WORD_MAX} حرف على الأكثر.`;
  return WORD.test(word) ? '' : `${label}: حروف بس، حرفين على الأقل.`;
}

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const names = (Array.isArray(body?.names) ? body.names : []).map(typed).filter(Boolean);
  if (names.length === 0) return { error: 'لازم يضل اسم واحد على الأقل.' };
  if (names.length > NAMES_MAX) return { error: `أكثر إشي ${NAMES_MAX} اسم.` };
  if (new Set(names).size !== names.length) return { error: 'في اسم مكتوب مرتين.' };
  const wrong = names.map((name) => wordError(`«${name.slice(0, WORD_MAX)}»`, name)).find(Boolean);
  if (wrong) return { error: wrong };

  const value = { names };
  for (const [key, label] of Object.entries(FIELDS)) {
    value[key] = typed(body?.[key]);
    const error = key === 'aiMore' && !value[key] ? '' : wordError(label, value[key]);
    if (error) return { error };
  }
  if (A_PERSON.test(`${value.aiName} ${value.aiMore}`)) {
    return { error: 'المساعدة ذكاء اصطناعي، ولازم الناس يعرفوا: ما بينفع اسمها أو صفتها تقول غير هيك.' };
  }
  const hers = [...names, value.managerName].find((name) => isHers(name, value.aiName));
  if (hers) return { error: `«${hers}» اسم مساعدة الذكاء الاصطناعي: ما بينفع يكون لحدا من الفريق.` };
  value.endText = typeof body?.endText === 'string' ? lines(body.endText) : '';
  if (value.endText.length < 10) return { error: 'اكتب الجملة اللي بتنهي المحادثة (10 أحرف على الأقل).' };
  if (value.endText.length > END_MAX) return { error: `جملة النهاية ${END_MAX} حرف على الأكثر.` };
  return { value };
}

/** Each thing that changed: [{ label, from, to }]. */
function changes(from, to) {
  const rows = [
    ['الأسماء', from.names.join('، '), to.names.join('، ')],
    ...Object.entries(FIELDS).map(([key, label]) => [label, from[key] || 'فاضي', to[key] || 'فاضي']),
    ['جملة النهاية', from.endText, to.endText],
  ];
  return rows.filter(([, before, after]) => before !== after).map(([label, before, after]) => ({ label, from: before, to: after }));
}

/** The names of now: { names, titles: { staffTitle, manager, ai }, endText }. */
async function supportNames() {
  return namesFrom((await ownerValue(KEY)) || DEFAULT);
}

function namesFrom({ names, staffTitle, managerName, managerTitle, aiName, aiMore, endText }) {
  return {
    names,
    titles: {
      staffTitle,
      manager: { title: managerTitle, name: managerName },
      ai: { title: aiMore ? `${AI_TITLE} ${aiMore}` : AI_TITLE, name: aiName },
    },
    endText,
  };
}

module.exports = { AI_TITLE, DEFAULT, KEY, changes, namesFrom, parse, supportNames };
