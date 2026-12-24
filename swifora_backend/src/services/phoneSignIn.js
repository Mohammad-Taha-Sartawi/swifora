// A customer the team adds without an email (the owner, 2026-12-24). The app
// signs in with an email and a password only, so the account gets a sign-in
// name made from its phone: <phone>@phone.swifora.com. It is a name, not a
// mailbox: nothing is ever sent to it, nobody can sign up with it, and it is
// never asked to be confirmed. He may put his real email in the app later.
const { normalizeMobileEmail } = require('../security/mobileEmail');

const PHONE_SIGN_IN_DOMAIN = 'phone.swifora.com';
// Names tried for one phone: a deleted account may still hold the first.
const TRIES = 20;

/** True for a sign-in name made here (never a real mailbox). */
function isPhoneSignIn(email) {
  return normalizeMobileEmail(email).endsWith(`@${PHONE_SIGN_IN_DOMAIN}`);
}

/** A sign-in name for [phoneKey] (0599123456) that [isTaken] says is free. */
async function phoneSignInName(phoneKey, isTaken) {
  for (let n = 1; n <= TRIES; n += 1) {
    const name = `${phoneKey}${n > 1 ? `.${n}` : ''}@${PHONE_SIGN_IN_DOMAIN}`;
    if (!await isTaken(name)) return name;
  }
  throw new Error('No free sign-in name for this phone');
}

module.exports = { PHONE_SIGN_IN_DOMAIN, isPhoneSignIn, phoneSignInName };
