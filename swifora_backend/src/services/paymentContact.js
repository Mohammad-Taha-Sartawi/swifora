'use strict';

// How a driver or a store pays the platform (the owner, 2026-12-24): the
// WhatsApp number to write to, and, when the owner fills them in, a bank
// account and a wallet to send the money to. Nothing set: the app shows the
// number written in it, as before.
const { ownerValue } = require('./ownerSettings');

const KEY = 'paymentContact';
const DEFAULT = Object.freeze({
  whatsapp: '',
  bank: Object.freeze({ name: '', holder: '', account: '' }),
  wallet: Object.freeze({ name: '', number: '' }),
});
const NAME_MAX = 60;

const FIELDS = [
  ['واتساب الدفع', (value) => value.whatsapp],
  ['اسم البنك', (value) => value.bank.name],
  ['صاحب الحساب', (value) => value.bank.holder],
  ['رقم الحساب أو IBAN', (value) => value.bank.account],
  ['اسم المحفظة', (value) => value.wallet.name],
  ['رقم المحفظة', (value) => value.wallet.number],
];

function text(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** A phone number without its spaces and dashes, 00 written as +. */
function phoneText(value) {
  return text(value).replace(/[\s()-]/g, '').replace(/^00/, '+');
}

/** The check digits of an IBAN: a mistyped one is caught before it is shown. */
function isValidIban(iban) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith('PS') && iban.length !== 29) return false;
  const digits = `${iban.slice(4)}${iban.slice(0, 4)}`.replace(/[A-Z]/g, (letter) => letter.charCodeAt(0) - 55);
  let rest = 0;
  for (const digit of digits) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}

const PHONE = /^\+?\d{9,15}$/;

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const value = {
    whatsapp: phoneText(body.whatsapp),
    bank: {
      name: text(body.bank?.name),
      holder: text(body.bank?.holder),
      account: text(body.bank?.account).replace(/\s/g, '').toUpperCase(),
    },
    wallet: { name: text(body.wallet?.name), number: phoneText(body.wallet?.number) },
  };
  const { bank, wallet } = value;
  if (value.whatsapp && !PHONE.test(value.whatsapp)) {
    return { error: 'رقم واتساب مش صحيح. اكتبه بالأرقام، ومعه مقدمة الدولة أحسن.' };
  }
  if ([bank.name, bank.holder, wallet.name].some((name) => name.length > NAME_MAX)) {
    return { error: `الاسم ${NAME_MAX} حرف كحد أقصى.` };
  }
  const bankParts = [bank.name, bank.holder, bank.account].filter(Boolean).length;
  if (bankParts > 0 && bankParts < 3) {
    return { error: 'للحساب البنكي اكتب الثلاثة: اسم البنك وصاحب الحساب ورقمه، أو اتركهم كلهم فاضيين.' };
  }
  if (bank.account && /^[A-Z]{2}\d{2}/.test(bank.account) && !isValidIban(bank.account)) {
    return { error: 'رقم IBAN مش صحيح: في رقم ناقص أو غلط. راجعه وانسخه من البنك.' };
  }
  if (bank.account && !/^[A-Z0-9-]{4,34}$/.test(bank.account)) {
    return { error: 'رقم الحساب مش صحيح. اكتبه بالأرقام والحروف الإنجليزية بس.' };
  }
  if (Boolean(wallet.name) !== Boolean(wallet.number)) {
    return { error: 'للمحفظة اكتب اسمها ورقمها، أو اترك الاثنين فاضيين.' };
  }
  if (wallet.number && !PHONE.test(wallet.number)) {
    return { error: 'رقم المحفظة مش صحيح. اكتبه بالأرقام.' };
  }
  return { value };
}

/** Each detail that changed: [{ label, from, to }]. */
function changes(from, to) {
  return FIELDS
    .filter(([, read]) => read(from) !== read(to))
    .map(([label, read]) => ({ label, from: read(from) || 'فاضي', to: read(to) || 'فاضي' }));
}

/** What the app of a driver or a store shows. */
async function paymentContact() {
  return (await ownerValue(KEY)) || DEFAULT;
}

module.exports = { DEFAULT, KEY, changes, isValidIban, parse, paymentContact };
