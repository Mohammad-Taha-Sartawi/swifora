'use strict';

// The emails that did not go out (the owner, 2026-12-24): written by the
// mailer itself (services/passwordRecoveryMailer.js), so whichever screen
// asked for the email it is here, and removed when a later one of the same
// kind arrives (not an answer of support, see OWN_WORDS). Recording never
// throws and never holds the email back.
const mongoose = require('mongoose');
const FailedMail = require('../models/FailedMail');
const { isPhoneSignIn } = require('./phoneSignIn');

const MAX_ROWS = 500;

// Each email the mailer sends, by the mailer's own function name.
const KINDS = Object.freeze({
  sendRecoveryCode: 'رمز نسيت كلمة المرور',
  sendPasswordChangedNotice: 'خبر إنه كلمة المرور تغيّرت',
  sendSupportReply: 'رد الدعم على زائر',
  sendSignupRejected: 'سبب رفض طلب التسجيل',
  sendSignupApproved: 'خبر قبول التسجيل',
  sendEmailVerification: 'رابط تأكيد البريد',
  sendDeletionConfirmation: 'رابط تأكيد حذف الحساب',
  sendAdminPasswordReset: 'رابط كلمة مرور لوحة التحكم',
  sendAdminPasswordChanged: 'خبر إنه كلمة مرور لوحة التحكم تغيّرت',
});

const REASONS = Object.freeze({
  setup: 'إعدادات البريد ناقصة على السيرفر',
  login: 'خدمة البريد ما قبلت كلمة سر سويفورا',
  address: 'خدمة البريد ما قبلت العنوان، ممكن مكتوب غلط',
  busy: 'خدمة البريد أجّلت الرسالة، ممكن زحمة أو وصلنا الحد اليومي',
  unreachable: 'السيرفر ما قدر يوصل لخدمة البريد',
  other: 'خدمة البريد ما قبلت الرسالة',
});

const UNREACHABLE = ['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ETLS'];

function reasonOf(error) {
  const code = String(error?.code || '');
  const answer = Number(error?.responseCode) || 0;
  if (!code && !answer) return 'setup';
  if (code === 'EAUTH' || code === 'ENOAUTH' || answer === 535) return 'login';
  if (answer >= 400 && answer < 500) return 'busy';
  if (code === 'EENVELOPE') return 'address';
  if (UNREACHABLE.includes(code)) return 'unreachable';
  return 'other';
}

/** "mo***@gmail.com": enough to know which one, not to write to it. */
function maskEmail(email) {
  const [name, domain = ''] = String(email || '').split('@');
  return `${name.slice(0, name.length > 3 ? 2 : 1)}***@${domain}`;
}

const connected = () => mongoose.connection.readyState === 1;

async function removeOldest() {
  const extra = (await FailedMail.countDocuments({})) - MAX_ROWS;
  if (extra <= 0) return;
  const oldest = await FailedMail.find({}).sort({ lastAt: 1 }).limit(extra).select('_id').lean();
  await FailedMail.deleteMany({ _id: { $in: oldest.map(({ _id }) => _id) } });
}

async function noteFailure(kind, email, error) {
  // Nothing is ever sent to a sign-in name made from a phone: no email failed.
  if (!email || isPhoneSignIn(email) || !connected()) return;
  const now = new Date();
  const { upsertedCount } = await FailedMail.updateOne(
    { email: email.toLowerCase(), kind },
    { $set: { reason: reasonOf(error), lastAt: now }, $inc: { count: 1 }, $setOnInsert: { firstAt: now } },
    { upsert: true },
  );
  if (upsertedCount) await removeOldest();
}

// Each answer of support has its own words: the next one arriving does not
// bring the one that failed. Its line goes only when it is sent again.
const OWN_WORDS = 'sendSupportReply';

async function noteSent(kind, email) {
  if (kind !== OWN_WORDS && email && connected()) await FailedMail.deleteOne({ email: email.toLowerCase(), kind });
}

/**
 * A mailer whose failures are kept here. [getMailer] is asked at every send:
 * missing mail settings are a failed email like any other.
 */
function watchedMailer(getMailer) {
  const send = (kind) => async (message) => {
    const email = String(message?.to || '').trim();
    try {
      const result = await getMailer()[kind](message);
      noteSent(kind, email).catch(() => {});
      return result;
    } catch (error) {
      await noteFailure(kind, email, error).catch(() => {});
      throw error;
    }
  };
  return Object.freeze({
    ...Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, send(kind)])),
    // The owner's trial of an email (routes/adminTexts.js): he sees there that it failed.
    sendOperatorAlert: async (message) => getMailer().sendOperatorAlert(message),
  });
}

/** What the page shows, the last to fail first. */
async function failedMailsList() {
  const rows = await FailedMail.find({}).sort({ lastAt: -1 }).limit(MAX_ROWS).select('+email').lean();
  return rows.map((row) => ({
    id: String(row._id),
    to: maskEmail(row.email),
    what: KINDS[row.kind] || row.kind,
    why: REASONS[row.reason] || REASONS.other,
    count: row.count,
    lastAt: row.lastAt,
  }));
}

/** The account of [email] is deleted: nothing about it stays here. */
function forgetFailedMails(email) {
  return email ? FailedMail.deleteMany({ email: String(email).toLowerCase() }) : Promise.resolve();
}

module.exports = {
  KINDS,
  MAX_ROWS,
  REASONS,
  failedMailsList,
  forgetFailedMails,
  maskEmail,
  reasonOf,
  watchedMailer,
};
