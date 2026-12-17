// Phone numbers on accounts: one shape for the app and the dashboard.
//
// Accepted: mobile numbers used in Palestine, 05X followed by 7 digits
// (Jawwal 059, Ooredoo 056 and the other 05X networks), written locally
// (0599123456) or internationally (+970599123456, +972599123456,
// 00970599123456). Spaces, dashes, dots, brackets and direction marks are
// dropped, Arabic-Indic digits become 0-9, and a leading 00 becomes +.
// Numbers whose last 7 digits are all the same (0590000000) are rejected.

function normalizePhoneNumber(value) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return '';
  }
  let number = String(value)
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\s\-().‎‏‪-‮⁦-⁩]/g, '');
  if (number.startsWith('00')) number = `+${number.slice(2)}`;
  return number;
}

const MOBILE_NUMBER = /^(?:0|\+97[02])5\d(\d{7})$/;

function isValidPhoneNumber(value) {
  const match = MOBILE_NUMBER.exec(typeof value === 'string' ? value : '');
  if (!match) return false;
  return !/^(\d)\1{6}$/.test(match[1]);
}

/**
 * Returns a copy of [phoneNumbers] whose primary number is [phone]. Other
 * numbers on the account are kept (a duplicate of the new number is dropped).
 */
function replacePrimaryPhone(phoneNumbers, phone) {
  const others = (phoneNumbers || [])
    .filter((entry) => entry && !entry.primary && entry.number !== phone)
    .map((entry) => ({ number: entry.number, primary: false }));
  return [{ number: phone, primary: true }, ...others];
}

// The team may add up to this many numbers besides the main one.
const MAX_OTHER_PHONES = 3;

/**
 * The account's other numbers as the team's form sent them ([value]: an
 * array; empty entries, repeats and the main number [primary] are dropped,
 * and at most MAX_OTHER_PHONES may be left). { others } or { error }; { others:
 * undefined } when the form did not send them (kept as they are).
 */
function otherPhonesFrom(value, primary) {
  if (value === undefined) return { others: undefined };
  if (!Array.isArray(value) || value.length > MAX_OTHER_PHONES * 3) {
    return { error: `أرقام إضافية ${MAX_OTHER_PHONES} على الأكثر.` };
  }
  const others = [];
  for (const raw of value) {
    const number = normalizePhoneNumber(raw);
    if (!number) continue;
    if (!isValidPhoneNumber(number)) return { error: `الرقم الإضافي ${number} غير صحيح. ${INVALID_PHONE_MESSAGE}` };
    if (number !== primary && !others.includes(number)) others.push(number);
  }
  if (others.length > MAX_OTHER_PHONES) return { error: `أرقام إضافية ${MAX_OTHER_PHONES} على الأكثر.` };
  return { others };
}

/** The account's numbers: [primary] first, then [others]. */
function phoneListOf(primary, others) {
  return [
    { number: primary, primary: true },
    ...others.map((number) => ({ number, primary: false })),
  ];
}

/** The account's numbers other than the main one. */
function otherPhonesOf(user) {
  const main = primaryPhoneOf(user);
  return ((user && user.phoneNumbers) || [])
    .map((entry) => entry && entry.number)
    .filter((number) => number && number !== main);
}

/** The account's main number (older accounts may keep it in `phone`). */
function primaryPhoneOf(user) {
  const numbers = (user && user.phoneNumbers) || [];
  const primary = numbers.find((entry) => entry && entry.primary) || numbers[0];
  return (primary && primary.number) || (user && user.phone) || '';
}

/**
 * [number] with its last three digits hidden (0599123***), for a driver's
 * number shown to a customer before the customer accepted their offer.
 */
function maskPhone(number) {
  const value = typeof number === 'string' ? number : '';
  if (!value) return '';
  if (value.length <= 4) return '***';
  return `${value.slice(0, -3)}***`;
}

const INVALID_PHONE_MESSAGE =
  'رقم الهاتف غير صحيح. أدخل رقم جوال من 10 أرقام يبدأ بـ 05، مثل 0599123456، أو بالصيغة الدولية ‎+970599123456.';

module.exports = {
  normalizePhoneNumber,
  isValidPhoneNumber,
  replacePrimaryPhone,
  primaryPhoneOf,
  otherPhonesFrom,
  otherPhonesOf,
  phoneListOf,
  MAX_OTHER_PHONES,
  maskPhone,
  INVALID_PHONE_MESSAGE,
};
