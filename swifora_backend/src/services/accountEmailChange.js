// The dashboard changes an account's email (the sign-in name, and where the
// password can be reset to). A staff member needs the owner's approval each
// time (the owner, 2026-12-23; services/staffRequests.js), and the account
// is treated as when it changes the email itself (routes/users.js): the new
// email is not confirmed, every phone is signed out, and it is told.
const { createUserNotification } = require('./mobileNotifications');
const { forgetOtherPhones } = require('./pushDevices');
const { isEmailVerificationOn, sendVerificationEmail } = require('./emailVerification');
const { mobileSessionRotationFilter } = require('./mobileSession');
const { requireApproval } = require('./staffRequests');

const EMAIL_KINDS = { customer: 'customerEmail', provider: 'driverEmail', store: 'storeEmail' };

/**
 * False when it answered: a staff member without the owner's approval of
 * this exact new email. (A whole save the owner approved and that runs now
 * as the staff member's request, req.staffRun, showed him the email.)
 */
async function emailChangeAllowed(req, res, { role, targetId, email }) {
  if (!req.adminPermission || req.staffRun) return true;
  return requireApproval(req, res, EMAIL_KINDS[role], { targetId, to: email });
}

/**
 * For the write of an email change: { filter, set, inc }. The filter is the
 * session version read, as in every change of a sign-in.
 */
function emailChangeUpdate(user) {
  const filter = mobileSessionRotationFilter(user);
  if (!filter) throw new Error('Invalid mobile session version');
  return { filter, set: { verified: false }, inc: { sessionVersion: 1 } };
}

/** After the write: tells the account, signs its phones out, asks to confirm. */
async function afterEmailChange(req, user, email) {
  const io = req.app.get('io');
  await createUserNotification({
    io,
    userId: user._id,
    type: 'account_status',
    title: 'تغيّر إيميل حسابك',
    body: `غيّر فريق Swifora إيميل حسابك إلى ${email}. سجّل دخولك فيه من جديد. إذا ما طلبت هالتغيير، احكي مع الدعم.`,
    // The phones are forgotten right after: the push goes out first.
    push: 'wait',
  }).catch(() => {});
  if (io) io.in(`user:${user._id}`).disconnectSockets(true);
  await forgetOtherPhones(user._id);
  if (user.emailVerificationRequired === true && isEmailVerificationOn()) {
    await sendVerificationEmail({ email, name: user.fullName, req }).catch(() => {});
  }
}

module.exports = { afterEmailChange, emailChangeAllowed, emailChangeUpdate };
