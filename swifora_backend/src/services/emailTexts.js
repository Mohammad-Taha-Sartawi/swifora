'use strict';

// The words of every email a customer, a driver, a store or a guest gets:
// the usual ones, or those the owner wrote on the dashboard's page «نصوص
// الإيميلات» (kept in ownerSettings.js, only what differs). Plain text
// only: the emails have no HTML. The emails about the dashboard's own
// password and the server's alerts are not here: they go to the owner.
//
// An email must go out whatever was saved: words that cannot be filled this
// time, or cannot be read, are left and the usual ones are sent.
const mongoose = require('mongoose');
const { ownerValue } = require('./ownerSettings');
const { fill, isMissing, lines, oneLine, partViews, partsError, partsIn } = require('./textParts');

const KEY = 'emailTexts';
const SUBJECT_MAX = 120;
const BODY_MAX = 2000;

const GROUPS = Object.freeze({
  any: 'لأي حساب',
  new: 'للسائق أو المتجر الجديد',
  guest: 'للي كتب للدعم بدون حساب',
});

/** What each part is, with an example: [what, example, sometimes empty]. */
const PARTS = Object.freeze({
  الاسم: ['اسم صاحب الحساب', 'أحمد', true],
  الرمز: ['رمز استرجاع كلمة المرور', '123456'],
  الرابط: ['الرابط اللي بيأكد فيه', 'https://api.swifora.com/example'],
  السبب: ['سبب الرفض', 'صورة الهوية مش واضحة أو ناقصة'],
  الرد: ['رد الدعم كامل', 'أهلاً، انحلت المشكلة. جرّب تسجّل هلأ.'],
});

const HELLO = 'مرحباً {الاسم}،\n\n';
const BYE = '\n\nفريق Swifora';
const rejected = (what) => `${HELLO}نأسف، لم تتم الموافقة على ${what} في Swifora.\nالسبب: {السبب}\n\nيمكنك التسجيل من جديد من التطبيق بعد معالجة السبب.${BYE}`;
const approved = (what, next) => `${HELLO}يسعدنا إخبارك بأنه تم قبول ${what} في Swifora.\n${next}${BYE}`;

// [secret]: carries a code or a link that opens something: no other link may
// stand in it, so nobody is led elsewhere by an email of ours.
const EMAILS = Object.freeze({
  recovery_code: {
    who: 'any', when: 'طلب رمز لأنه نسي كلمة المرور', secret: true, need: ['الرمز'],
    note: 'الرمز بيشتغل 10 دقايق ومرة وحدة. هالمدة ما بتتغيّر من النص.',
    title: 'Swifora password recovery code',
    body: 'Your Swifora password recovery code is {الرمز}.\n\nThis code expires in 10 minutes and can be used only once.\n\nIf you did not request a password reset, ignore this email.',
  },
  password_changed: {
    who: 'any', when: 'كلمة مروره تغيّرت بالرمز', need: [],
    title: 'Swifora password changed',
    body: 'Your Swifora password was changed using the password recovery flow.\n\nIf you did not perform this action, contact support immediately.',
  },
  email_verification: {
    who: 'any', when: 'رابط تأكيد البريد', secret: true, need: ['الرابط'],
    note: 'الرابط بيشتغل 24 ساعة ومرة وحدة. هالمدة ما بتتغيّر من النص.',
    title: 'أكّد بريدك الإلكتروني في Swifora',
    body: `${HELLO}شكراً لتسجيلك في Swifora. لتأكيد أن هذا البريد لك، افتح الرابط التالي:\n\n{الرابط}\n\nالرابط صالح لمدة 24 ساعة ويعمل مرة واحدة فقط.\nإن لم تسجّل في Swifora فتجاهل هذه الرسالة.${BYE}`,
  },
  deletion_confirmation: {
    who: 'any', when: 'طلب حذف حسابه من صفحة الموقع', secret: true, need: ['الرابط'],
    note: 'الرابط بيشتغل 24 ساعة ومرة وحدة. هالمدة ما بتتغيّر من النص.',
    title: 'تأكيد طلب حذف حسابك في Swifora',
    body: `${HELLO}وصلنا طلب لحذف حسابك في Swifora من صفحة الموقع. لتأكيد أنك صاحب الطلب، افتح الرابط التالي واضغط «تأكيد طلب الحذف»:\n\n{الرابط}\n\nالرابط صالح لمدة 24 ساعة ويعمل مرة واحدة فقط. بعد التأكيد يراجع فريق Swifora الطلب ثم يُحذف الحساب.\nإن لم تطلب حذف حسابك فتجاهل هذه الرسالة، ولن يتغير شيء.${BYE}`,
  },
  signup_approved_driver: {
    who: 'new', when: 'انقبل تسجيله كسائق', need: [],
    title: 'تم قبول تسجيلك في Swifora',
    body: approved('طلب تسجيلك كسائق', 'سجّل دخولك في تطبيق Swifora بنفس البريد وكلمة المرور، ثم شغّل «استقبال الطلبات» لتبدأ.'),
  },
  signup_approved_store: {
    who: 'new', when: 'انقبل تسجيل متجره', need: [],
    title: 'تم قبول تسجيلك في Swifora',
    body: approved('طلب تسجيل متجرك', 'سجّل دخولك في تطبيق Swifora بنفس البريد وكلمة المرور، ثم افتح متجرك لتبدأ باستقبال الطلبات.'),
  },
  signup_rejected_driver: {
    who: 'new', when: 'انرفض تسجيله كسائق', need: ['السبب'],
    title: 'طلب التسجيل في Swifora',
    body: rejected('طلب تسجيلك كسائق'),
  },
  signup_rejected_store: {
    who: 'new', when: 'انرفض تسجيل متجره', need: ['السبب'],
    title: 'طلب التسجيل في Swifora',
    body: rejected('طلب تسجيل متجرك'),
  },
  support_reply: {
    who: 'guest', when: 'الدعم رد على رسالته', need: ['الرد'],
    title: 'رد فريق دعم Swifora',
    body: `${HELLO}{الرد}\n\nيمكنك متابعة المحادثة من نافذة "التواصل مع الدعم" في تطبيق Swifora.${BYE}`,
  },
});

const FIELDS = Object.freeze({ title: 'عنوان الإيميل', body: 'النص' });
// Only his name may stand in the subject: phones show it on a locked screen.
const IN_SUBJECT = Object.freeze(['الاسم']);
// Anything a mail app turns into a link: an address, or a name with a dot in it.
const LINK = /:\/\/|www\.|[a-z0-9-][.。][a-z]{2,}|@/i;

const has = (key) => Object.hasOwn(EMAILS, key);
const partsOf = (key) => partsIn(EMAILS[key].title, EMAILS[key].body);

/** The usual words, letter for letter as the emails were before the page. */
function usualWords(key, parts) {
  const written = (text) => text.replace(/\{([^{}]*)\}/g, (_, name) => String(parts[name] ?? ''));
  return { subject: written(EMAILS[key].title), text: written(EMAILS[key].body) };
}

/** The owner's words filled with [parts], or null when they cannot be sent. */
function savedWords(saved, parts) {
  if (!saved?.title || !saved?.body) return null;
  if (partsIn(saved.title, saved.body).some((name) => isMissing(parts[name]))) return null;
  const subject = oneLine(fill(saved.title, parts));
  const text = fill(saved.body, parts);
  return subject && text ? { subject, text } : null;
}

/** What is sent now for [key]: { subject, text }. */
async function emailWords(key, parts = {}) {
  let saved = null;
  try {
    if (mongoose.connection.readyState === 1) saved = (await ownerValue(KEY))?.[key];
  } catch (error) {
    console.error('Email texts could not be read:', error.message);
  }
  return savedWords(saved, { ...parts, الاسم: parts.الاسم || '' }) || usualWords(key, parts);
}

// ---- The owner's page ------------------------------------------------------------

/** The page's { title, body } for [key]: { value } (null: as usual) or { error }. */
function inputOf(key, input = {}) {
  const email = EMAILS[key];
  if (typeof input.title !== 'string' || typeof input.body !== 'string') return { error: 'اكتب العنوان والنص.' };
  const title = oneLine(input.title);
  const body = lines(input.body);
  if (!title || !body) return { error: 'اكتب العنوان والنص، ما بينفع واحد منهم فاضي.' };
  if (title.length > SUBJECT_MAX) return { error: `العنوان طويل: ${SUBJECT_MAX} حرف على الأكثر.` };
  if (body.length > BODY_MAX) return { error: `النص طويل: ${BODY_MAX} حرف على الأكثر.` };
  const allowed = partsOf(key);
  const error = partsError([body], { allowed, need: email.need })
    || partsError([title], { allowed: allowed.filter((name) => IN_SUBJECT.includes(name)), need: [] });
  if (error) return { error };
  if (email.secret && LINK.test(`${title}\n${body}`.normalize('NFKC'))) {
    return { error: 'هالإيميل فيه رمز أو رابط سري، فما بينفع ينحط فيه رابط أو موقع أو إيميل ثاني. شيله من النص.' };
  }
  return { value: title === email.title && body === email.body ? null : { title, body } };
}

/** One email as the page shows it. */
function viewOf(key, saved) {
  const { body, need, note = '', secret = false, title, when, who } = EMAILS[key];
  return {
    key, who, when, note, secret,
    title: saved?.title || title,
    body: saved?.body || body,
    original: { title, body },
    changed: Boolean(saved?.title),
    parts: partViews(PARTS, partsOf(key), need),
  };
}

function pageOf(saved) {
  return {
    groups: GROUPS,
    titleMax: SUBJECT_MAX,
    bodyMax: BODY_MAX,
    titleName: FIELDS.title,
    canTry: true,
    entries: Object.keys(EMAILS).map((key) => viewOf(key, saved[key])),
  };
}

/** The typed words with the examples in them, for a trial to the owner: { subject, text } or { error }. */
function trialOf(key, input) {
  const { error, value } = inputOf(key, input);
  if (error) return { error };
  const examples = Object.fromEntries(Object.entries(PARTS).map(([name, [, example]]) => [name, example]));
  const { subject, text } = savedWords(value || EMAILS[key], examples);
  return { subject: `تجربة: ${subject}`, text };
}

module.exports = { FIELDS, KEY, emailWords, has, inputOf, pageOf, trialOf, viewOf };
