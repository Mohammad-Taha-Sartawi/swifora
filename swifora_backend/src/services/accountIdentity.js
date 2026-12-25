// One person, one account (the owner, 2026-12-23): a phone number and an
// email each belong to one account only, whatever it is: a customer, a
// driver or a store, or a driver's or store's sign-up waiting for review.
//
// Everything that gives an account a number or an email asks here first:
// the sign-ups (email, Google, Apple, store), a first order from an account
// without a number, the app's «phones» and email change, and the dashboard
// (adding, editing, approving, restoring).
//
// - The same number written another way (+970…, +972…, 0…) is the same number.
// - The same mailbox written another way (gmail's dots, a "+word") is the
//   same email.
// - Two requests at the same moment: identityHold() lets one at a time check
//   and write a number or an email (models/IdentityLock.js).
//
// A frozen account keeps its number and email; a deleted one gives them back.
// Accounts from before the rule that share a number keep it, and can still
// be edited. «حساب عرض» accounts (services/demoKits.js) are three on one
// made-up number: they neither take a number from a real account nor count.
const crypto = require('node:crypto');
const IdentityLock = require('../models/IdentityLock');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const Store = require('../models/Store');
const User = require('../models/User');
const { normalizeMobileEmail } = require('../security/mobileEmail');
const { findActiveAccountByEmail } = require('./accountRelease');
const { hisHere } = require('./placeScope');

const PHONE_IN_USE = Object.freeze({
  error: 'رقم الهاتف مسجّل في حساب آخر. لكل رقم حساب واحد فقط: زبون أو سائق أو متجر. سجّل الدخول بذلك الحساب أو تواصل مع الدعم.',
  code: 'PHONE_IN_USE',
});

/** For an order from an account that has no number of its own yet. */
const FIRST_PHONE_IN_USE = Object.freeze({
  error: 'رقم الهاتف هذا مسجّل في حساب آخر. اكتب رقمك أنت، أو سجّل الدخول بالحساب المسجّل عليه هذا الرقم.',
  code: 'PHONE_IN_USE',
});

// --- The same number, the same mailbox --------------------------------------

const MOBILE = /^(?:0|\+97[02])(5\d{8})$/;

/** The number's local form (0599123456), or '' if it is not a mobile number. */
function phoneKey(number) {
  const match = MOBILE.exec(typeof number === 'string' ? number.trim() : '');
  return match ? `0${match[1]}` : '';
}

/** Every way the same number may be saved on an account. */
function phoneForms(key) {
  if (!key) return [];
  const rest = key.slice(1);
  return [key, `+970${rest}`, `+972${rest}`];
}

const GMAIL = new Set(['gmail.com', 'googlemail.com']);
// Providers where name+word@ reaches name@.
const PLUS_WORDS = new Set([
  ...GMAIL, 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com',
]);

/** { name, domain } of the mailbox [email] reaches; null for a bad address. */
function mailboxOf(email) {
  const clean = normalizeMobileEmail(email);
  const at = clean.lastIndexOf('@');
  if (at < 1) return null;
  let name = clean.slice(0, at);
  let domain = clean.slice(at + 1);
  if (PLUS_WORDS.has(domain)) name = name.split('+')[0] || name;
  if (GMAIL.has(domain)) {
    name = name.replace(/\./g, '') || name;
    domain = 'gmail.com';
  }
  return { name, domain };
}

/** One text for every way of writing the same mailbox. */
function emailKey(email) {
  const box = mailboxOf(email);
  return box ? `${box.name}@${box.domain}` : '';
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/** The query value that finds [email] in every way it may be written. */
function emailMatch(email) {
  const box = mailboxOf(email);
  if (!box || !PLUS_WORDS.has(box.domain)) return normalizeMobileEmail(email);
  const gmail = GMAIL.has(box.domain);
  const name = gmail ? [...box.name].map(escaped).join('\\.?') : escaped(box.name);
  const domain = gmail ? '(?:gmail|googlemail)\\.com' : escaped(box.domain);
  return new RegExp(`^${name}(?:\\+[^@]*)?@${domain}$`);
}

// --- Who has it ---------------------------------------------------------------

const not = (id) => (id ? { _id: { $ne: id } } : {});

async function pendingHolder(query, exceptPendingId) {
  const driver = await PendingProvider.findOne({ ...query, ...not(exceptPendingId) }).select('email').lean();
  if (driver) return { pending: true, role: 'provider', email: driver.email, id: driver._id };
  const store = await PendingStore.findOne({ ...query, ...not(exceptPendingId) }).select('email').lean();
  return store ? { pending: true, role: 'store', email: store.email, id: store._id } : null;
}

async function accountHolder(query, exceptUserId) {
  const user = await User.findOne({ deleted: { $ne: true }, demoKitId: null, ...query, ...not(exceptUserId) })
    .select('role publicId email').lean();
  return user
    ? { pending: false, role: user.role, publicId: user.publicId || '', email: user.email, id: user._id }
    : null;
}

/**
 * The account or waiting sign-up that has [phone], or null when it is free:
 * { pending, role, publicId, email, id }. [exceptUserId], [exceptPendingId]: the
 * account or sign-up asking.
 */
async function phoneHolder(phone, { exceptUserId = null, exceptPendingId = null } = {}) {
  const forms = phoneForms(phoneKey(phone));
  if (forms.length === 0) return null;
  return await accountHolder({ 'phoneNumbers.number': { $in: forms } }, exceptUserId)
    || pendingHolder({ phone: { $in: forms } }, exceptPendingId);
}

/** The same for [email]. A deleted account's email is released here. */
async function emailHolder(email, { exceptUserId = null, exceptPendingId = null } = {}) {
  const clean = normalizeMobileEmail(email);
  if (!clean) return null;
  const exact = await findActiveAccountByEmail(clean);
  if (exact && String(exact._id) !== String(exceptUserId)) {
    return { pending: false, role: exact.role, publicId: exact.publicId || '', email: exact.email, id: exact._id };
  }
  const match = emailMatch(clean);
  return await accountHolder({ email: match }, exceptUserId)
    || pendingHolder({ email: match }, exceptPendingId);
}

async function phoneInUse(phone, except) {
  return Boolean(await phoneHolder(phone, except));
}

const ROLE_NAMES = { customer: 'زبون', provider: 'سائق', store: 'متجر' };

/** [holder] for the team: «حساب سائق (ID 1234)»; null for one that is not named. */
function holderText(holder) {
  if (!holder) return ELSEWHERE;
  const role = ROLE_NAMES[holder.role] || '';
  if (holder.pending) return `طلب انضمام ${role} قيد المراجعة`;
  return `حساب ${role}${holder.publicId ? ` (ID ${holder.publicId})` : ''}`;
}

// To a staff member of some governorates, about an account of another one:
// that it is taken, not whose it is.
const ELSEWHERE = 'حساب ثاني';

/** Whether [holder] may be named to who is asking (services/placeScope.js). */
async function mayName(holder) {
  const kind = holder.pending ? { provider: 'pendingProvider', store: 'pendingStore' }[holder.role] : 'account';
  return (await hisHere(kind, [holder.id]))(holder.id);
}

const phoneTakenMessage = (phone, holder) => `الرقم ${phone} مستخدم في ${holderText(holder)}. لكل رقم حساب واحد فقط.`;
const emailTakenMessage = (holder) => `البريد الإلكتروني مستخدم في ${holderText(holder)}. لكل بريد حساب واحد فقط.`;

async function conflictWith(holder, sentence) {
  const named = await mayName(holder) ? holder : null;
  return { message: sentence(named), holder: named };
}

/**
 * Who stops the team from giving an account [email] and [phones], with the
 * sentence that says it: { message, holder }, or null when it can. [email]
 * undefined: not changed. The holder is null when it is not to be named.
 */
async function identityConflict({ email, phones = [] }, except = {}) {
  if (email !== undefined) {
    const holder = await emailHolder(email, except);
    if (holder) return conflictWith(holder, emailTakenMessage);
  }
  for (const phone of phones) {
    const holder = await phoneHolder(phone, except);
    if (holder) return conflictWith(holder, (who) => phoneTakenMessage(phone, who));
  }
  return null;
}

/** Only the sentence: '' when the account can have them. */
async function identityProblem(identity, except = {}) {
  return (await identityConflict(identity, except))?.message || '';
}

const FILE_KINDS = { customer: 'user', provider: 'driver', store: 'store' };

/**
 * [holder] for a link in the dashboard: { kind, fileId, publicId, pending }.
 * A store's file opens by the store's id, not its owner's account.
 */
async function existingAccount(holder) {
  const store = holder.role === 'store' && !holder.pending
    ? await Store.findOne({ userId: holder.id }).select('_id').lean()
    : null;
  return {
    kind: FILE_KINDS[holder.role],
    fileId: String(store?._id || holder.id),
    publicId: holder.publicId || '',
    pending: holder.pending,
  };
}

/** Those of [phones] that [user] does not have yet, however written. */
function newPhonesFor(user, phones) {
  const had = new Set((user?.phoneNumbers || []).map((entry) => phoneKey(entry?.number)));
  return phones.filter((phone) => !had.has(phoneKey(phone)));
}

// --- One request at a time ------------------------------------------------------

const HOLD_MS = 15 * 1000;
const WAIT_MS = 20 * 1000;
const RETRY_MS = 40;

const lockId = (kind, value) => crypto.createHash('sha256').update(`${kind}:${value}`).digest('hex');

async function takeLock(id, token) {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const now = Date.now();
    try {
      // Free, or left behind by a request that died: taken. Held: its _id
      // is there already (11000).
      await IdentityLock.updateOne(
        { _id: id, expiresAt: { $lt: new Date(now) } },
        { $set: { token, expiresAt: new Date(now + HOLD_MS) } },
        { upsert: true },
      );
      return;
    } catch (error) {
      if (error?.code !== 11000 || now >= until) throw error;
    }
    await new Promise((resolve) => { setTimeout(resolve, RETRY_MS); });
  }
}

/**
 * Keeps an email and numbers for one request from the check to the write:
 *   const hold = identityHold();
 *   try { await hold.take({ email, phones }); …check, write… }
 *   finally { await hold.release(); }
 * release() may be called more than once, and before any take().
 */
function identityHold() {
  const token = crypto.randomUUID();
  let held = [];
  return {
    async take({ email, phones = [] }) {
      const ids = [
        ...(email ? [lockId('email', emailKey(email))] : []),
        ...phones.map(phoneKey).filter(Boolean).map((key) => lockId('phone', key)),
      ];
      // Always in one order, so two requests never wait for each other.
      for (const id of [...new Set(ids)].sort()) {
        await takeLock(id, token);
        held.push(id);
      }
    },
    async release() {
      if (held.length === 0) return;
      const ids = held;
      held = [];
      // One that is not released ends by itself in seconds.
      await IdentityLock.deleteMany({ _id: { $in: ids }, token })
        .catch((error) => console.error('Identity lock not released:', error.message));
    },
  };
}

/**
 * The first number an account without one gives (with an order) becomes its
 * number: saved on [user], a document. False when another account has it.
 */
async function claimFirstPhone(user, phone) {
  const hold = identityHold();
  try {
    await hold.take({ phones: [phone] });
    if (await phoneInUse(phone, { exceptUserId: user._id })) return false;
    user.phoneNumbers = [{ number: phone, primary: true }];
    await user.save();
    return true;
  } finally {
    await hold.release();
  }
}

module.exports = {
  FIRST_PHONE_IN_USE,
  PHONE_IN_USE,
  claimFirstPhone,
  emailHolder,
  emailKey,
  emailMatch,
  emailTakenMessage,
  existingAccount,
  holderText,
  identityConflict,
  identityHold,
  identityProblem,
  newPhonesFor,
  phoneForms,
  phoneHolder,
  phoneInUse,
  phoneKey,
  phoneTakenMessage,
};
