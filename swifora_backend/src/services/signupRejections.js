// A refused sign-up is told why (audit 2026-12-10: the request was deleted
// and signing in said "wrong password", so the person never knew).
//
//  * The team writes a reason when refusing (3 to 300 letters).
//  * Signing in with that email and its password answers SIGNUP_REJECTED
//    with the reason, for 30 days (models/RejectedSignup.js).
//  * If the request has an email, the reason is also sent there.
//  * Signing up again is allowed at once; the new request replaces the
//    refusal.
//  * The request is kept with the refusal, so the team can put it back
//    (services/refusedSignups.js).
const bcrypt = require('bcryptjs');
const RejectedSignup = require('../models/RejectedSignup');
const { getPasswordRecoveryMailer } = require('./passwordRecoveryMailer');

// Compared when there is no refusal, so the answer takes as long either way.
const DUMMY_HASH = bcrypt.hashSync('no refusal for this email', 10);

/** The reason the team wrote, tidied, or an error message. */
function rejectionReasonFrom(body) {
  const reason = typeof body?.reason === 'string' ? body.reason.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < 3 || reason.length > 300) {
    return { error: 'اكتب سبب الرفض (من 3 إلى 300 حرف): يصل إلى صاحب الطلب.' };
  }
  return { reason };
}

/** What the person sees when they sign in. */
function rejectionMessage(reason) {
  return `تم رفض طلب تسجيلك. السبب: ${reason}. يمكنك التسجيل من جديد بعد معالجة السبب.`;
}

/** What the refusal keeps of [pending]: the request itself, and what the list shows. */
function refusedApplication(pending) {
  const {
    __v, password, providerDocuments, papers, logoUrl, returned, ...application
  } = typeof pending.toObject === 'function' ? pending.toObject() : pending;
  return {
    name: pending.fullName || pending.ownerName || '',
    storeName: pending.storeName || '',
    phone: pending.phone || '',
    governorate: pending.governorate || '',
    area: pending.area || '',
    // Also what it lost at an earlier refusal, when it had been put back.
    lostFiles: (providerDocuments || []).length + (logoUrl ? 1 : 0) + (returned?.lostFiles || 0),
    kept: true,
    application,
  };
}

/**
 * Keeps the refusal of [pending] (a PendingProvider or PendingStore read with
 * its password) by [admin] and emails the reason. The caller deletes the
 * request.
 */
async function recordRejection({ pending, role, reason, admin = null, mailer = null }) {
  if (pending?.email && pending.password) {
    await RejectedSignup.findOneAndUpdate(
      { email: pending.email, role },
      {
        $set: {
          password: pending.password,
          reason,
          rejectedAt: new Date(),
          rejectedById: admin?.id || null,
          rejectedByName: admin?.fullName || admin?.email || '',
          ...refusedApplication(pending),
        },
      },
      { upsert: true },
    );
  }
  let emailed = false;
  if (pending?.email) {
    try {
      await (mailer || getPasswordRecoveryMailer()).sendSignupRejected({
        to: pending.email,
        name: pending.fullName || pending.ownerName || '',
        kind: role === 'store' ? 'store' : 'driver',
        reason,
      });
      emailed = true;
    } catch (_) {
      // Signing in still says why.
    }
  }
  return { emailed };
}

/**
 * The refusal for [email] as [role] when [password] is its password, else
 * null (a stranger learns nothing).
 */
async function rejectionFor({ email, role, password }) {
  if (role !== 'provider' && role !== 'store') return null;
  const rejection = await RejectedSignup.findOne({ email, role }).select('+password').lean();
  const match = await bcrypt.compare(String(password || ''), rejection?.password || DUMMY_HASH);
  return rejection && match ? { reason: rejection.reason, rejectedAt: rejection.rejectedAt } : null;
}

let approvalMailerOverride = null;

/** Tests: the mailer used for approval emails (null: the real one). */
function setApprovalMailerForTests(mailer) {
  approvalMailerOverride = mailer;
}

/**
 * Tells an accepted driver or store by email that they can sign in now
 * (audit 2026-12-09: only a refusal was told). Never throws; returns
 * whether it was sent.
 */
async function tellApproved({ email, name = '', role, mailer = null }) {
  if (!email) return false;
  try {
    await (mailer || approvalMailerOverride || getPasswordRecoveryMailer()).sendSignupApproved({
      to: email,
      name,
      kind: role === 'store' ? 'store' : 'driver',
    });
    return true;
  } catch (_) {
    // The account works anyway; signing in is the proof.
    return false;
  }
}

/** A new sign-up with [email]: the old refusal no longer applies. */
function clearRejection(email) {
  return email ? RejectedSignup.deleteMany({ email }) : Promise.resolve();
}

module.exports = {
  rejectionReasonFrom,
  rejectionMessage,
  recordRejection,
  rejectionFor,
  tellApproved,
  setApprovalMailerForTests,
  clearRejection,
};
