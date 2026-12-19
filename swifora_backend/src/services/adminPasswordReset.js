// «نسيت كلمة المرور؟» on the dashboard's sign-in page, for the platform
// owner only (owner, 2026-12-15). Staff accounts keep asking the owner for
// a temporary password (routes/adminStaff.js).
//
//  * The owner types their email; a link is emailed to the owner's address
//    (only if it is the owner's: the page says the same whatever is typed,
//    so it never tells who has an account).
//  * The link works once, for LINK_TTL_MS; a newer one replaces it. Only a
//    hash of it is kept.
//  * Opening it asks for a new password. Saving it signs out every session
//    of the account, and the owner is told by email and on their devices.
//  * Two-factor sign-in is not touched: the code is still asked at sign-in.
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const { getPasswordRecoveryMailer } = require('./passwordRecoveryMailer');
const { linkBaseUrl } = require('./emailVerification');

const LINK_TTL_MS = 30 * 60 * 1000;
// One email per account in this window, however often the form is sent.
const RESEND_COOLDOWN_MS = 2 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

let mailerOverride = null;

/** Tests: the mailer used for these emails (null: the real one). */
function setAdminPasswordResetMailerForTests(mailer) {
  mailerOverride = mailer;
}

function mailer() {
  return mailerOverride || getPasswordRecoveryMailer();
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function validTokenShape(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

/** The owner account [email] names, if it may get a link. */
async function ownerByEmail(email) {
  const clean = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!clean || clean.length > 254) return null;
  return Admin.findOne({
    email: clean,
    role: 'admin',
    isOwner: true,
    status: 'active',
    deleted: { $ne: true },
  }).select('_id email fullName isOwner passwordResetRequestedAt');
}

/**
 * Emails a reset link when [email] is the owner's: { sent, reason }. Callers
 * answer the same either way.
 */
async function requestOwnerPasswordReset(req, email, { now = Date.now() } = {}) {
  const owner = await ownerByEmail(email);
  if (!owner) return { sent: false, reason: 'not-owner' };
  const last = owner.passwordResetRequestedAt ? new Date(owner.passwordResetRequestedAt).getTime() : 0;
  if (now - last < RESEND_COOLDOWN_MS) return { sent: false, reason: 'cooldown', owner };
  const token = crypto.randomBytes(32).toString('base64url');
  // Claimed atomically: two forms sent together give one link.
  const claimed = await Admin.updateOne(
    {
      _id: owner._id,
      $or: [
        { passwordResetRequestedAt: null },
        { passwordResetRequestedAt: { $lte: new Date(now - RESEND_COOLDOWN_MS) } },
      ],
    },
    {
      $set: {
        passwordResetTokenHash: tokenHash(token),
        passwordResetExpiresAt: new Date(now + LINK_TTL_MS),
        passwordResetRequestedAt: new Date(now),
      },
    },
  );
  if (claimed.modifiedCount !== 1) return { sent: false, reason: 'cooldown', owner };
  const link = `${linkBaseUrl(req)}/admin/password-reset?token=${encodeURIComponent(token)}`;
  await mailer().sendAdminPasswordReset({ to: owner.email, name: owner.fullName, link });
  return { sent: true, owner };
}

/** The owner account a link still opens, or null. */
async function ownerForToken(token, { now = Date.now() } = {}) {
  if (!validTokenShape(token)) return null;
  return Admin.findOne({
    passwordResetTokenHash: tokenHash(token),
    passwordResetExpiresAt: { $gt: new Date(now) },
    role: 'admin',
    isOwner: true,
    status: 'active',
    deleted: { $ne: true },
  }).select('_id email fullName isOwner sessionVersion');
}

/**
 * Sets [password] (already checked) as the owner's, using the link up:
 * the updated owner, or null when the link no longer works. Every session
 * of the account ends (sessionVersion).
 */
async function resetOwnerPassword(token, password, { now = Date.now() } = {}) {
  if (!validTokenShape(token)) return null;
  const hash = await bcrypt.hash(password, 12);
  const owner = await Admin.findOneAndUpdate(
    {
      passwordResetTokenHash: tokenHash(token),
      passwordResetExpiresAt: { $gt: new Date(now) },
      role: 'admin',
      isOwner: true,
      status: 'active',
      deleted: { $ne: true },
    },
    {
      $set: {
        password: hash,
        mustChangePassword: false,
        temporaryPasswordSetAt: null,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
      },
      $inc: { sessionVersion: 1 },
    },
    { returnDocument: 'after' },
  ).select('_id email fullName isOwner sessionVersion');
  if (!owner) return null;
  mailer().sendAdminPasswordChanged({ to: owner.email, name: owner.fullName }).catch((error) => {
    console.error('Admin password changed notice not sent:', String(error?.message || error).split('\n')[0]);
  });
  return owner;
}

module.exports = {
  LINK_TTL_MS,
  RESEND_COOLDOWN_MS,
  ownerForToken,
  requestOwnerPasswordReset,
  resetOwnerPassword,
  setAdminPasswordResetMailerForTests,
  validTokenShape,
};
