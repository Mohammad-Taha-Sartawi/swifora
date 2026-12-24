'use strict';

// «تواصل معنا» in the app (the owner, 2026-12-24): where people reach
// Swifora. The owner fills these in; the app shows the filled ones, always
// in the order of FIELDS. Until he saves something they are the phone and
// the email written in the terms of use the app comes with
// (services/legalDefaults.js); nothing else is known, so the rest is empty.
const { isCompleteEmail } = require('./emailCheck');
const { DEFAULT_LEGAL_TEXT } = require('./legalDefaults');
const { ownerValue } = require('./ownerSettings');
const { toInternational } = require('./signupContact');

const KEY = 'contactLinks';
const LINK_MAX = 300;

/** «- الهاتف: …» of the contact lines at the end of the terms. */
function lineOfTerms(label) {
  return new RegExp(`^- ${label}: (\\S+)$`, 'm').exec(DEFAULT_LEGAL_TEXT.terms)?.[1] || '';
}

const WRITTEN_PHONE = lineOfTerms('الهاتف');
const DEFAULT = Object.freeze({
  whatsapp: WRITTEN_PHONE,
  phone: WRITTEN_PHONE,
  facebook: '',
  instagram: '',
  tiktok: '',
  threads: '',
  whatsappChannel: '',
  email: lineOfTerms('البريد الإلكتروني'),
  website: '',
});

function typed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Each check gives { value } or { error }; empty is always allowed.

function phone(value) {
  const digits = value.replace(/[\s()-]/g, '').replace(/^00/, '+');
  if (!/^\+?\d{9,15}$/.test(digits)) return { error: 'رقم الهاتف مش صحيح. اكتبه بالأرقام بس.' };
  return { value: toInternational(digits) || digits };
}

/** WhatsApp opens only a full number, with the country. */
function whatsapp(value) {
  const { value: number = '' } = phone(value);
  if (!/^\+[1-9]\d{8,14}$/.test(number)) return { error: 'رقم الواتساب مش صحيح. اكتبه مع مقدمة الدولة، مثل ‎+970 وبعدها الرقم.' };
  return { value: number };
}

function email(value) {
  if (value.length > 254 || !isCompleteEmail(value)) return { error: 'البريد مش صحيح. اكتبه كامل، مثل name@example.com.' };
  return { value: value.toLowerCase() };
}

/**
 * An https address, on one of [hosts] (or anything under them) when given and
 * with a page on it: a mistyped or strange link never reaches the app.
 */
function link(name, hosts = null, path = /^\/./) {
  return (value) => {
    const wrong = { error: `رابط ${name} مش صحيح. ${hosts ? `انسخه من ${name} نفسه، ولازم يكون على ${hosts[0]}.` : 'لازم يبدأ بـ https://.'}` };
    let url;
    try {
      url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
    } catch (_) {
      return wrong;
    }
    if (value.length > LINK_MAX || /\s/.test(value)) return wrong;
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return wrong;
    if (!/^(?:[a-z\d-]+\.)+[a-z]{2,}$/.test(url.hostname)) return wrong;
    if (hosts && !(hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)) && path.test(url.pathname))) return wrong;
    return { value: url.href };
  };
}

// The order the app shows them in.
const FIELDS = Object.freeze([
  ['whatsapp', 'واتساب', whatsapp],
  ['phone', 'الهاتف', phone],
  ['facebook', 'فيسبوك', link('فيسبوك', ['facebook.com', 'fb.com'])],
  ['instagram', 'إنستغرام', link('إنستغرام', ['instagram.com'])],
  ['tiktok', 'تيك توك', link('تيك توك', ['tiktok.com'])],
  ['threads', 'ثريدز', link('ثريدز', ['threads.com', 'threads.net'])],
  ['whatsappChannel', 'قناة الواتساب', link('قناة الواتساب', ['whatsapp.com'], /^\/channel\/./)],
  ['email', 'البريد', email],
  ['website', 'الموقع', link('الموقع')],
]);

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const value = {};
  for (const [key, , check] of FIELDS) {
    const text = typed(body?.[key]);
    const checked = text ? check(text) : { value: '' };
    if (checked.error) return checked;
    value[key] = checked.value;
  }
  return { value };
}

/** Each one that changed: [{ label, from, to }]. */
function changes(from, to) {
  return FIELDS
    .filter(([key]) => (from[key] || '') !== to[key])
    .map(([key, label]) => ({ label, from: from[key] || 'فاضي', to: to[key] || 'فاضي' }));
}

/** What everybody's app shows. */
async function contactLinks() {
  const saved = await ownerValue(KEY);
  if (!saved) return DEFAULT;
  return Object.fromEntries(FIELDS.map(([key]) => [key, saved[key] || '']));
}

module.exports = { DEFAULT, KEY, changes, contactLinks, parse };
