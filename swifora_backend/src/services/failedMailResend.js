'use strict';

// «ابعته مرة ثانية» on the owner's «الأعطال» page: the email is made again
// as it is needed now, never read back from anywhere. A code or a link is a
// new one (the old may have expired), and nothing of it is answered to the
// dashboard. An email that means nothing any more (the account is gone, the
// address is confirmed already) is not sent: its line just goes.
const FailedMail = require('../models/FailedMail');
const User = require('../models/User');
const Admin = require('../models/Admin');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const RejectedSignup = require('../models/RejectedSignup');
const ContactRequest = require('../models/ContactRequest');
const { sendVerificationEmail } = require('./emailVerification');
const { getPasswordRecoveryMailer } = require('./passwordRecoveryMailer');
const { KINDS, maskEmail } = require('./failedMails');

const RETRY_GAP_MS = 60 * 1000;
const MAX_REPLIES = 5;

const SENT = { state: 'sent' };
const GONE = { state: 'gone' };
const wait = (message) => ({ state: 'wait', message });

const activeAccount = (email, more = {}) => User.findOne({ email, deleted: { $ne: true }, ...more })
  .select('fullName email role verified').lean();

/** The answers of the team this visitor was not emailed, the last ones. */
async function supportReply(email) {
  const contact = await ContactRequest
    .findOne({ email, messages: { $elemMatch: { sender: 'admin', emailed: false, kind: { $exists: false } } } })
    .sort({ lastMessageAt: -1 });
  if (!contact) return GONE;
  const missed = contact.messages.filter((m) => m.sender === 'admin' && !m.emailed && !m.kind).slice(-MAX_REPLIES);
  await getPasswordRecoveryMailer().sendSupportReply({
    to: contact.email, name: contact.name, text: missed.map((m) => m.text).join('\n\n'),
  });
  await ContactRequest.updateOne(
    { _id: contact._id },
    { $set: { 'messages.$[missed].emailed': true } },
    { arrayFilters: [{ 'missed._id': { $in: missed.map((m) => m._id) } }] },
  );
  return SENT;
}

const AGAIN = {
  async sendRecoveryCode(email) {
    const { sendNewRecoveryCode } = require('../routes/passwordRecovery');
    return await sendNewRecoveryCode(email) ? SENT : GONE;
  },
  async sendPasswordChangedNotice(email) {
    if (!await activeAccount(email)) return GONE;
    await getPasswordRecoveryMailer().sendPasswordChangedNotice({ to: email });
    return SENT;
  },
  sendSupportReply: supportReply,
  async sendSignupRejected(email) {
    const refusal = await RejectedSignup.findOne({ email }).sort({ rejectedAt: -1 }).lean();
    if (!refusal) return GONE;
    await getPasswordRecoveryMailer().sendSignupRejected({
      to: email, name: '', kind: refusal.role === 'store' ? 'store' : 'driver', reason: refusal.reason,
    });
    return SENT;
  },
  async sendSignupApproved(email) {
    const user = await activeAccount(email, { role: { $in: ['provider', 'store'] } });
    if (!user) return GONE;
    await getPasswordRecoveryMailer().sendSignupApproved({
      to: email, name: user.fullName, kind: user.role === 'store' ? 'store' : 'driver',
    });
    return SENT;
  },
  async sendEmailVerification(email, req) {
    const asking = await activeAccount(email, { verified: { $ne: true } })
      || await PendingProvider.findOne({ email, emailVerified: { $ne: true } }).select('fullName').lean()
      || await PendingStore.findOne({ email, emailVerified: { $ne: true } }).select('ownerName').lean();
    if (!asking) return GONE;
    const result = await sendVerificationEmail({ email, name: asking.fullName || asking.ownerName || '', req });
    if (result.sent) return SENT;
    if (result.code === 'EMAIL_VERIFICATION_SEND_FAILED') return { state: 'failed' };
    return wait(result.error);
  },
  async sendDeletionConfirmation(email, req) {
    const { sendDeletionLink } = require('./webDeletion');
    const state = await sendDeletionLink(email, req);
    return state === 'wait' ? wait('وصل صاحب الحساب للحد المسموح من الرسائل اليوم. جرّب بعدين.') : { state };
  },
  async sendAdminPasswordReset(email, req) {
    const { requestOwnerPasswordReset } = require('./adminPasswordReset');
    const { sent, reason } = await requestOwnerPasswordReset(req, email);
    if (sent) return SENT;
    return reason === 'cooldown' ? wait('انبعت رابط قبل شوي. استنى دقيقتين وجرّب.') : GONE;
  },
  async sendAdminPasswordChanged(email) {
    const admin = await Admin.findOne({ email, deleted: { $ne: true } }).select('fullName').lean();
    if (!admin) return GONE;
    await getPasswordRecoveryMailer().sendAdminPasswordChanged({ to: email, name: admin.fullName });
    return SENT;
  },
};

/**
 * Sends the failed email [id] again. { state, name, message }: 'sent',
 * 'gone' (no use for it now; its line is removed), 'wait' (a limit),
 * 'failed' (it did not go out this time either), 'missing' (no such line).
 */
async function resendFailedMail(id, req, now = Date.now()) {
  const claimed = await FailedMail.findOneAndUpdate(
    { _id: id, $or: [{ retriedAt: null }, { retriedAt: { $lte: new Date(now - RETRY_GAP_MS) } }] },
    { $set: { retriedAt: new Date(now) } },
  ).select('+email').lean();
  if (!claimed) {
    return await FailedMail.exists({ _id: id })
      ? wait('جرّبنا نبعته قبل شوي. استنى دقيقة وجرّب مرة ثانية.') : { state: 'missing' };
  }
  const name = `${KINDS[claimed.kind] || 'بريد'} لـ ${maskEmail(claimed.email)}`;
  let result;
  try {
    result = await AGAIN[claimed.kind](claimed.email, req);
  } catch {
    result = { state: 'failed' };
  }
  if (result.state === 'sent' || result.state === 'gone') await FailedMail.deleteOne({ _id: id });
  return { ...result, name };
}

module.exports = { resendFailedMail };
