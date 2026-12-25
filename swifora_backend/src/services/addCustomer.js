// «إضافة زبون» (the owner, 2026-12-24): the team makes a customer's account
// from the dashboard, as it makes a driver's or a store's: active at once,
// with a first password he is asked to change when he signs in.
//
// The email is optional: without one he gets a sign-in name made from his
// phone (services/phoneSignIn.js). One phone and one email, one account
// (services/accountIdentity.js): when it is taken the answer names the
// account that has it, so the dashboard can open it.
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { normalizeMobileEmail } = require('../security/mobileEmail');
const { personName, PERSON_NAME_MESSAGE } = require('../security/requestInput');
const {
  MIN_PROVIDER_BOOTSTRAP_PASSWORD_LENGTH,
  PASSWORD_HASH_ROUNDS,
  isValidProviderBootstrapPassword,
} = require('../security/passwordPolicy');
const { existingAccount, identityConflict, identityHold, phoneKey } = require('./accountIdentity');
const { newAccountEmailProblem } = require('./emailCheck');
const { INVALID_PHONE_MESSAGE, isValidPhoneNumber, normalizePhoneNumber } = require('./phoneNumbers');
const { phoneSignInName } = require('./phoneSignIn');
const { canonicalArea, canonicalGovernorate, isValidAreaForGovernorate } = require('./registrationLocation');
const { generatePublicId } = require('../utils/publicId');

/** The new account's fields from the form, or { message } saying what is wrong. */
async function customerInput(body) {
  const fullName = personName(body.fullName);
  if (!fullName) return { message: PERSON_NAME_MESSAGE };
  const phone = normalizePhoneNumber(body.phone);
  if (!isValidPhoneNumber(phone)) return { message: INVALID_PHONE_MESSAGE };
  const governorate = canonicalGovernorate(typeof body.governorate === 'string' ? body.governorate.trim() : '');
  const area = canonicalArea(governorate, body.area);
  if (!isValidAreaForGovernorate(governorate, area)) return { message: 'اختر المحافظة والقرية أو المدينة.' };
  const password = typeof body.password === 'string' ? body.password : '';
  if (!isValidProviderBootstrapPassword(password)) {
    return { message: `كلمة المرور الأولية لازم تكون بين ${MIN_PROVIDER_BOOTSTRAP_PASSWORD_LENGTH} و128 حرف، وما تكون كلمة سهلة ومعروفة.` };
  }
  if (password !== body.passwordConfirm) return { message: 'كلمتا المرور غير متطابقتين.' };
  const email = normalizeMobileEmail(body.email);
  if (email) {
    const problem = await newAccountEmailProblem(email);
    if (problem) return { message: problem.error };
  }
  return { fields: { fullName, phone, governorate, area, password, email } };
}

const emailTaken = (email) => User.exists({ email });

function doneMessage({ fullName, email, hasEmail }) {
  const name = `تمت إضافة الزبون (${fullName}).`;
  return hasEmail
    ? `${name} بيدخل على التطبيق بإيميله وكلمة المرور الأولية، وأول ما يدخل بينطلب منه يغيّرها.`
    : `${name} ما إله إيميل، فاسم الدخول تبعه: ${email} . اعطيه إياه مع كلمة المرور الأولية، وأول ما يدخل بينطلب منه يغيّرها.`;
}

/** POST /admin/users */
async function addCustomer(req, res) {
  const hold = identityHold();
  try {
    const { fields, message } = await customerInput(req.body || {});
    if (message) return res.status(400).json({ success: false, message });

    const identity = { ...(fields.email ? { email: fields.email } : {}), phones: [fields.phone] };
    await hold.take(identity);
    const conflict = await identityConflict(identity);
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: conflict.message,
        ...(conflict.holder ? { existing: await existingAccount(conflict.holder) } : {}),
      });
    }

    const email = fields.email || await phoneSignInName(phoneKey(fields.phone), emailTaken);
    const user = await User.create({
      fullName: fields.fullName,
      email,
      phoneNumbers: [{ number: fields.phone, primary: true }],
      password: await bcrypt.hash(fields.password, PASSWORD_HASH_ROUNDS),
      mustChangePassword: true,
      role: 'customer',
      area: fields.area,
      governorate: fields.governorate,
      governorateLevel: false,
      status: 'active',
      publicId: await generatePublicId(),
    });
    return res.status(201).json({
      success: true,
      // The staff log names the new customer from it.
      id: String(user._id),
      publicId: user.publicId,
      signInName: email,
      message: doneMessage({ fullName: fields.fullName, email, hasEmail: Boolean(fields.email) }),
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ success: false, message: 'هذا الحساب انضاف للتو. حدّث الصفحة وشوف قائمة الزبائن.' });
    }
    return sendInternalServerFailure(res, err);
  } finally {
    await hold.release();
  }
}

module.exports = { addCustomer };
