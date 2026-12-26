const { sendInternalServerError } = require('../security/errorResponse');
const { logServerError } = require('../services/errorLog');
const express = require('express');
const { personName, PERSON_NAME_MESSAGE } = require('../security/requestInput');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const PendingProvider = require('../models/PendingProvider');
const { DEFAULT_PLAN, getPlanSettings, normalizePlan } = require('../services/commissionSettings');
const PendingStore = require('../models/PendingStore');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const passwordRecoveryRouter = require('./passwordRecovery');
const { generatePublicId } = require('../utils/publicId');
const { isMobileRole } = require('../middleware/mobileRole');
const { loadSecurityConfig } = require('../config');
const { isReservedGuestEmail } = require('../services/contactRequest');
const { newAccountEmailProblem } = require('../services/emailCheck');
const {
  normalizePhoneNumber,
  isValidPhoneNumber,
  INVALID_PHONE_MESSAGE,
  primaryPhoneOf,
} = require('../services/phoneNumbers');
const {
  normalizeMobileEmail,
  isValidMobileEmail,
} = require('../security/mobileEmail');
const {
  isActiveMobileAccount,
  outsideState,
  publicMobileUser,
  mobileSessionVersion,
  mobileSessionRotationFilter,
} = require('../services/mobileSession');
const { canonicalArea, governorateKey, isValidAreaForGovernorate } = require('../services/registrationLocation');
const { findActiveAccountByEmail } = require('../services/accountRelease');
const { PHONE_IN_USE, emailHolder, identityHold, phoneInUse } = require('../services/accountIdentity');
const { inactiveAccountMessage, inactiveAccountState } = require('../services/accountFreeze');
const { settleTimedFreeze } = require('../services/timedFreeze');
const { requestDevice } = require('../services/deviceIdentity');
const { rejectionFor, rejectionMessage, clearRejection } = require('../services/signupRejections');
const {
  isEmailVerificationOn,
  emailVerificationPending,
  newAccountVerificationFields,
  sendVerificationEmail,
} = require('../services/emailVerification');
const { emailStateFields, isOldUnconfirmed, warmOldAccountsEmail } = require('../services/oldAccountsEmail');
const {
  UNDER_REVIEW,
  alertIfBlockedDevice,
  findBlocks,
  holdRecord,
  noteDevices,
} = require('../services/accountBans');
const { alertAdmins, alertNewCustomer } = require('../services/adminAlerts');
const { createWithPapers, papersAnswer, signupForm } = require('../services/signupPapers');
const { signupPushFrom } = require('../services/signupPush');
const { hasCode, repOfCode } = require('../services/repCodes');
const { acceptedAtSignUp, recordSignUp } = require('../services/legalConsent');
const {
  isGoogleSignInConfigured,
  verifyGoogleIdToken,
  GoogleTokenError,
} = require('../services/googleSignIn');
const {
  isAppleSignInConfigured,
  verifyAppleIdentityToken,
  AppleTokenError,
} = require('../services/appleSignIn');
const PushToken = require('../models/PushToken');
const {
  MIN_MOBILE_PASSWORD_LENGTH,
  MAX_MOBILE_PASSWORD_LENGTH,
  isValidMobilePassword,
  PASSWORD_HASH_ROUNDS,
} = require('../security/passwordPolicy');
const {
  createMobileLoginLimiter,
  createMobileLoginAccountLimiter,
  createMobileLoginAccountWideLimiter,
  createMobileRegistrationLimiter,
  createEmailVerificationResendIpLimiter,
} = require('../security/mobileAuthRateLimit');

const JWT_SECRET = loadSecurityConfig().jwtSecret;
const DUMMY_PASSWORD_HASH =
  '$2a$12$sGnyg4das1q00q6NeIP1SOg243vtjXF8zU8iycDT6Nna.E1CnAr76';

const invalidCredentialsMessage = 'Invalid credentials';
const mobileLoginLimiter = createMobileLoginLimiter();
const mobileLoginAccountLimiter =
  createMobileLoginAccountLimiter();
const mobileLoginAccountWideLimiter =
  createMobileLoginAccountWideLimiter();
const mobileRegistrationLimiter =
  createMobileRegistrationLimiter();

const { noteDriverSeen } = require('../services/driverPresence');
const demoKits = require('../services/demoKits');

const router = express.Router();

/**
 * The account is made: a record that could not be written is logged, and does
 * not answer him that the sign-up failed (his email would be taken next time).
 */
async function keepAcceptance(req, user, accepted) {
  try {
    await recordSignUp(user._id, accepted);
  } catch (error) {
    logServerError(error, { req });
  }
}

// The two commission plans a driver or a store picks at sign-up, with the
// values set in the dashboard (per-order fee, VAT, monthly subscription).
router.get('/commission-plans', async (req, res) => {
  try {
    return res.json(await getPlanSettings());
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/register', mobileRegistrationLimiter, ...signupForm, async (req, res) => {
  const hold = identityHold();
  try {
    const {
      fullName,
      email,
      password,
      role,
      area,
      governorate,
      privacyPolicy,
    } = req.body;
    const phone = normalizePhoneNumber(req.body.phone);
    const registrationGovernorate =
      typeof governorate === 'string' ? governorate.trim() : '';
    const registrationArea = canonicalArea(registrationGovernorate, area);
    const normalizedEmail =
      normalizeMobileEmail(email);

    // A store signs up at /api/stores/register (with its store's details).
    if (!isMobileRole(role) || role === 'store') {
      return res.status(400).json({ error: 'Invalid registration role' });
    }

    const name = personName(fullName);
    if (!name) {
      return res.status(400).json({ error: PERSON_NAME_MESSAGE, code: 'INVALID_NAME' });
    }

    if (
      !isValidMobileEmail(normalizedEmail)
      || isReservedGuestEmail(normalizedEmail)
    ) {
      return res.status(400).json({
        error: 'Invalid email address',
      });
    }

    // A complete address on a domain that really receives mail.
    const emailProblem = await newAccountEmailProblem(normalizedEmail);
    if (emailProblem) return res.status(400).json(emailProblem);

    if (!isValidPhoneNumber(phone)) {
      return res.status(400).json({ error: INVALID_PHONE_MESSAGE, code: 'INVALID_PHONE' });
    }

    if (!isValidMobilePassword(password)) {
      return res.status(400).json({
        error:
          `Password must be between ${MIN_MOBILE_PASSWORD_LENGTH} and ${MAX_MOBILE_PASSWORD_LENGTH} characters and must not be an obvious placeholder`,
        code: 'PASSWORD_POLICY',
      });
    }

    // A driver's code of a rep, optional: the wrong one is said now, and the
    // sign-up may go on without it (services/repCodes.js).
    const { rep, problem: repProblem } = role === 'provider' && hasCode(req.body.repCode)
      ? await repOfCode(req.body.repCode, { governorate: registrationGovernorate, area: registrationArea })
      : {};
    if (repProblem) return res.status(400).json(repProblem);

    // One email and one number, one account, whatever its kind
    // (services/accountIdentity.js). A deleted account's are free again.
    await hold.take({ email: normalizedEmail, phones: [phone] });
    const emailOwner = await emailHolder(normalizedEmail);
    if (emailOwner) {
      return res.status(400).json({
        error: emailOwner.pending ? 'Email already pending review' : 'Email already registered',
      });
    }
    if (await phoneInUse(phone)) return res.status(409).json(PHONE_IN_USE);
    // From a phone, or with a number, blocked when another account was
    // frozen: the sign-up waits for the team's review.
    const device = requestDevice(req);
    const blocks = await findBlocks({ device, phone });

    const hashed = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);

    // Providers go through admin approval flow.
    if (role === 'provider') {
      const legalAccepted = privacyPolicy === true ? await acceptedAtSignUp() : null;
      // With his vehicle and its papers, when his app sends them.
      const request = await createWithPapers(req.signupPapers, (papers) => PendingProvider.create({
        ...papers,
        fullName: name,
        email: normalizedEmail,
        phone,
        password: hashed,
        area: registrationArea,
        governorate: registrationGovernorate,
        commissionPlan: normalizePlan(req.body.commissionPlan) || DEFAULT_PLAN,
        repId: rep?._id || null,
        banMatch: holdRecord(blocks),
        signupPush: signupPushFrom(req.body),
        legalAccepted,
        ...(isEmailVerificationOn() ? { emailVerificationRequired: true } : {}),
      }));
      await hold.release();
      alertAdmins('pending-driver', [['pendingProvider', request._id]]);
      await clearRejection(normalizedEmail);
      const emailVerification = isEmailVerificationOn()
        ? await sendVerificationEmail({ email: normalizedEmail, name, req })
        : null;

      return res.status(201).json({
        pending: true,
        ...papersAnswer(req.signupPapers, request, 'تم تقديم طلب التسجيل بنجاح. حسابك قيد المراجعة من قبل الإدارة.'),
        emailVerification,
      });
    }

    // Customers register immediately
    const accepted = privacyPolicy === true ? await acceptedAtSignUp() : null;
    const publicId = await generatePublicId();
    const user = await User.create({
      fullName: name,
      email: normalizedEmail,
      password: hashed,
      role,
      area: registrationArea,
      governorate: registrationGovernorate,
      governorateLevel: false,
      publicId,
      phoneNumbers: [{ number: phone, primary: true }],
      privacyPolicy: privacyPolicy || false,
      ...newAccountVerificationFields(),
      ...(blocks ? { status: 'pending', reviewHold: holdRecord(blocks) } : {}),
    });
    await hold.release();
    await keepAcceptance(req, user, accepted);
    await noteDevices(user, device).catch(() => {});
    // The link that confirms the email; the account browses until it is opened.
    const emailVerification = user.emailVerificationRequired === true
      ? await sendVerificationEmail({ email: normalizedEmail, name, req })
      : null;

    if (blocks) {
      alertAdmins('account-review', [['account', user._id]]);
      return res.status(201).json({ ...UNDER_REVIEW, emailVerification });
    }
    alertNewCustomer(user);

    const sessionVersion =
      mobileSessionVersion(user);

    if (sessionVersion === null) {
      throw new Error(
        'Invalid mobile session version',
      );
    }

    const token = jwt.sign(
      {
        id: user._id,
        role: user.role,
        sessionVersion,
      },
      JWT_SECRET,
      {
        expiresIn: '7d',
      },
    );

    res.status(201).json({
      token,
      user: { id: user._id, fullName: user.fullName, email: user.email, phone, role: user.role, area: user.area, governorate: user.governorate || '', governorateLevel: user.governorateLevel === true, publicId: user.publicId, mustChangePassword: user.mustChangePassword === true, accountVerified: user.accountVerified === true, crossGovernorateOptIn: user.crossGovernorateOptIn === true, appTourSeen: Boolean(user.appTourSeenAt), ...emailStateFields(user) },
      emailVerification,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  } finally {
    await hold.release();
  }
});

router.post('/login', mobileLoginLimiter, mobileLoginAccountLimiter, mobileLoginAccountWideLimiter, async (req, res) => {
  try {
    const { email, password, role } = req.body;
    // «حساب عرض»: its username opens the kit's account of the chosen role
    // (services/demoKits.js).
    const normalizedEmail =
      demoKits.demoAccountEmail(normalizeMobileEmail(email), role);

    if (!isMobileRole(role)) {
      return res.status(400).json({ error: 'Invalid login role' });
    }

    if (
      !isValidMobileEmail(normalizedEmail)
      || isReservedGuestEmail(normalizedEmail)
    ) {
      return res.status(400).json({
        error: invalidCredentialsMessage,
      });
    }

    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    const suppliedPassword =
      typeof password === 'string'
        ? password
        : '';

    const match =
      await bcrypt.compare(
        suppliedPassword,
        user?.password || DUMMY_PASSWORD_HASH,
      );

    if (!user && (role === 'provider' || role === 'store')) {
      // A driver (or store) whose sign-up still waits for admin approval.
      // Answer with a clear status instead of "invalid credentials", and as
      // a 200 so these retries do not count towards the failed-login lockout.
      const pending = await (role === 'store' ? PendingStore : PendingProvider).findOne({
        email: normalizedEmail,
      }).select('+password');
      if (
        pending
        && await bcrypt.compare(suppliedPassword, pending.password || DUMMY_PASSWORD_HASH)
      ) {
        const confirmEmail = isEmailVerificationOn()
          && pending.emailVerificationRequired === true
          && pending.emailVerified !== true;
        return res.json({
          pending: true,
          code: 'ACCOUNT_PENDING_APPROVAL',
          message: confirmEmail
            ? 'حسابك قيد المراجعة من قبل الإدارة. أكّد بريدك الإلكتروني من الرابط الذي أرسلناه إليه، وستتمكن من تسجيل الدخول بعد الموافقة.'
            : 'حسابك قيد المراجعة من قبل الإدارة. ستتمكن من تسجيل الدخول بعد الموافقة عليه.',
          emailVerificationPending: confirmEmail,
        });
      }
      // Refused by the team: say so, with the reason (not "wrong password").
      const rejection = !pending && await rejectionFor({ email: normalizedEmail, role, password: suppliedPassword });
      if (rejection) {
        return res.status(403).json({
          error: rejectionMessage(rejection.reason),
          code: 'SIGNUP_REJECTED',
          reason: rejection.reason,
        });
      }
    }

    if (!user || !match || user.role !== role) {
      return res.status(400).json({
        error: invalidCredentialsMessage,
        code: 'INVALID_CREDENTIALS',
      });
    }


    // Frozen for some days that are over: open again.
    await settleTimedFreeze(user);
    if (!isActiveMobileAccount(user, role)) {
      return res.status(403).json({
        error: inactiveAccountMessage(user),
        code: 'ACCOUNT_INACTIVE',
        // The app shows a frozen or deleted account in its red window.
        state: inactiveAccountState(user),
      });
    }

    const sessionVersion =
      mobileSessionVersion(user);

    if (sessionVersion === null) {
      throw new Error(
        'Invalid mobile session version',
      );
    }

    const token = jwt.sign(
      {
        id: user._id,
        role: user.role,
        sessionVersion,
      },
      JWT_SECRET,
      {
        expiresIn: '7d',
      },
    );

    // The owner's day for old accounts' email confirmation (services/oldAccountsEmail.js).
    await warmOldAccountsEmail();
    const primaryPhone = primaryPhoneOf(user);
    // Signing in is using the app: the driver counts as around.
    await noteDriverSeen(user);
    // The phone it signed in on; from a blocked phone the team is told.
    const device = requestDevice(req);
    await noteDevices(user, device).catch(() => {});
    alertIfBlockedDevice(user, device).catch(() => {});

    res.json({
      token,
      user: { id: user._id, fullName: user.fullName, email: user.email, phone: primaryPhone, role: user.role, area: user.area, governorate: governorateKey(user) || user.governorate || '', governorateLevel: user.governorateLevel === true, publicId: user.publicId || '', mustChangePassword: user.mustChangePassword === true, accountVerified: user.accountVerified === true, crossGovernorateOptIn: user.crossGovernorateOptIn === true, vehicleType: user.vehicleType || '', appTourSeen: Boolean(user.appTourSeenAt), demo: user.demoKitId ? true : false, ...outsideState(user), ...emailStateFields(user) },
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// ---- Sign in with Google or Apple --------------------------------------
//
// POST /google { idToken, role }
// POST /apple { identityToken, rawNonce, fullName, role }  (the app of the
//   parallel release 1b296a6 sends the raw nonce as `nonce`: both work)
//   existing account (same Google/Apple account, or same verified email):
//   signs in, linking it to the account; a driver still under review gets
//   "pending"; a new person gets { needsProfile, registrationToken } so the
//   app can ask for the details every account needs (phone, governorate,
//   city).
// POST /google/complete, /apple/complete { registrationToken, fullName,
//   phone, governorate, area, privacyPolicy }: creates the customer account
//   (and signs in) or the driver's sign-up request (admin review, as usual).
//
// Both go the same way; only how the person is proved differs.
const GOOGLE_PENDING_MESSAGE =
  'حسابك قيد المراجعة من قبل الإدارة. ستتمكن من تسجيل الدخول بعد الموافقة عليه.';

const SOCIAL_PROVIDERS = {
  google: {
    label: 'Google',
    idField: 'googleId',
    codePrefix: 'GOOGLE',
    purpose: 'google-registration',
    isConfigured: () => isGoogleSignInConfigured(),
    TokenError: GoogleTokenError,
    verify: (body) => verifyGoogleIdToken(body?.idToken),
  },
  apple: {
    label: 'Apple',
    idField: 'appleId',
    codePrefix: 'APPLE',
    purpose: 'apple-registration',
    isConfigured: () => isAppleSignInConfigured(),
    TokenError: AppleTokenError,
    async verify(body) {
      const profile = await verifyAppleIdentityToken(body?.identityToken, body?.rawNonce ?? body?.nonce);
      // Apple gives the name to the app, on the first sign-in only.
      const name = typeof body?.fullName === 'string' ? body.fullName.trim().slice(0, 80) : '';
      return { ...profile, name };
    },
  },
};

function issueMobileSession(user) {
  const sessionVersion = mobileSessionVersion(user);
  if (sessionVersion === null) {
    throw new Error('Invalid mobile session version');
  }
  const token = jwt.sign(
    { id: user._id, role: user.role, sessionVersion },
    JWT_SECRET,
    { expiresIn: '7d' },
  );
  return {
    token,
    user: {
      ...publicMobileUser(user),
      mustChangePassword: user.mustChangePassword === true,
    },
  };
}

/** A password nobody knows: Google and Apple accounts sign in with them
 *  (or set a password later through "forgot password"). */
async function unusablePasswordHash() {
  return bcrypt.hash(crypto.randomBytes(32).toString('hex'), PASSWORD_HASH_ROUNDS);
}

/**
 * Links Google or Apple ([idField] = [id]) to an account found by its
 * email. Google or Apple has just proved this person owns the address; the
 * account's email was never proved (registering asks for none), so its
 * password may be someone else's who registered with this address first,
 * waiting for its owner to arrive. Then the password stops working and
 * every other session of the account ends: the account is the mailbox
 * owner's alone. A proved email (a recovery code reached it) is linked as
 * it is. Returns the account as it now is, or null if it changed meanwhile.
 */
async function linkSocialAccount(req, user, idField, id) {
  if (user.verified === true) {
    await User.updateOne({ _id: user._id }, { $set: { [idField]: id } });
    user[idField] = id;
    return user;
  }
  const rotationFilter = mobileSessionRotationFilter(user);
  if (!rotationFilter) throw new Error('Invalid mobile session version');
  const linked = await User.findOneAndUpdate(
    { _id: user._id, role: user.role, [idField]: { $in: [null, ''] }, ...rotationFilter },
    {
      $set: { [idField]: id, verified: true, password: await unusablePasswordHash() },
      $inc: { sessionVersion: 1 },
    },
    { returnDocument: 'after' },
  );
  if (!linked) return null;
  req.app.get('io')?.in(`user:${linked._id}`).disconnectSockets(true);
  return linked;
}

function roleMismatchMessage(accountRole) {
  // A store signs in with its email and password only.
  if (accountRole === 'store') {
    return 'هذا الحساب مسجّل كمتجر. اختر «متجر» وسجّل الدخول بالبريد الإلكتروني وكلمة المرور.';
  }
  return accountRole === 'provider'
    ? 'هذا الحساب مسجّل كسائق. اختر «سائق» ثم سجّل الدخول.'
    : 'هذا الحساب مسجّل كزبون. اختر «زبون» ثم سجّل الدخول.';
}

function socialSignIn(provider) {
  const { label, idField, codePrefix, purpose } = provider;
  return async (req, res) => {
    try {
      if (!provider.isConfigured()) {
        return res.status(503).json({
          error: `تسجيل الدخول عبر ${label} غير متاح حالياً.`,
          code: `${codePrefix}_NOT_CONFIGURED`,
        });
      }
      const { role } = req.body || {};
      // Stores sign in with their email and password.
      if (!isMobileRole(role) || role === 'store') {
        return res.status(400).json({ error: 'Invalid login role' });
      }

      let profile;
      try {
        profile = await provider.verify(req.body);
      } catch (error) {
        if (!(error instanceof provider.TokenError)) throw error;
        return res.status(401).json({
          error: `تعذّر التحقق من حساب ${label}. حاول مرة أخرى.`,
          code: `${codePrefix}_TOKEN_INVALID`,
        });
      }

      // The same Google/Apple account first.
      let user = await User.findOne({ [idField]: profile.sub, deleted: { $ne: true } });
      const email = profile.email ? normalizeMobileEmail(profile.email) : '';
      if (!user) {
        // Apple sends no email when the person did not share it: nothing
        // to find an account or make one with.
        if (!email) {
          return res.status(400).json({
            error: `لم يرسل ${label} بريدك الإلكتروني. من إعدادات حسابك أزل سويفورا من التطبيقات التي تستخدم ${label} للدخول، ثم حاول مرة أخرى واختر مشاركة البريد.`,
            code: `${codePrefix}_EMAIL_MISSING`,
          });
        }
        if (!isValidMobileEmail(email) || isReservedGuestEmail(email)) {
          return res.status(400).json({ error: 'Invalid email address' });
        }
        // Or an account with the same verified email.
        user = await findActiveAccountByEmail(email);
        if (user && user[idField] && user[idField] !== profile.sub) {
          return res.status(409).json({
            error: `هذا البريد مرتبط بحساب ${label} آخر.`,
            code: `${codePrefix}_ACCOUNT_MISMATCH`,
          });
        }
      }

      if (user) {
        if (user.role !== role) {
          return res.status(400).json({
            error: roleMismatchMessage(user.role),
            code: 'ROLE_MISMATCH',
          });
        }
        await settleTimedFreeze(user);
        if (!isActiveMobileAccount(user, role)) {
          return res.status(403).json({
            error: inactiveAccountMessage(user),
            code: 'ACCOUNT_INACTIVE',
            state: inactiveAccountState(user),
          });
        }
        if (!user[idField]) {
          user = await linkSocialAccount(req, user, idField, profile.sub);
          if (!user) {
            return res.status(409).json({ error: 'حاول مرة أخرى.', code: `${codePrefix}_LINK_CONFLICT` });
          }
        }
        await noteDriverSeen(user);
        const device = requestDevice(req);
        await noteDevices(user, device).catch(() => {});
        alertIfBlockedDevice(user, device).catch(() => {});
        return res.json(issueMobileSession(user));
      }

      const pending = await PendingProvider.findOne({
        $or: [{ [idField]: profile.sub }, { email }],
      }).lean();
      if (pending) {
        if (role !== 'provider') {
          return res.status(400).json({
            error: roleMismatchMessage('provider'),
            code: 'ROLE_MISMATCH',
          });
        }
        return res.json({
          pending: true,
          code: 'ACCOUNT_PENDING_APPROVAL',
          message: GOOGLE_PENDING_MESSAGE,
        });
      }

      // The same mailbox on an account that wrote it another way (gmail's
      // dots), or on a store's waiting sign-up: no second account.
      const holder = await emailHolder(email);
      if (holder) {
        return res.status(409).json({
          error: holder.pending
            ? 'هذا البريد له طلب تسجيل قيد المراجعة.'
            : `لديك حساب بهذا البريد مكتوباً هكذا: ${holder.email}. سجّل الدخول به.`,
          code: holder.pending ? 'EMAIL_PENDING' : 'EMAIL_IN_USE',
        });
      }

      // New: the app asks for the remaining details, then calls /complete.
      const registrationToken = jwt.sign(
        { purpose, sub: profile.sub, email, name: profile.name, role },
        JWT_SECRET,
        { expiresIn: '30m' },
      );
      return res.json({
        needsProfile: true,
        registrationToken,
        profile: { fullName: profile.name, email, role },
      });
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  };
}

function socialComplete(provider) {
  const { label, idField, codePrefix, purpose } = provider;
  const accountExists = {
    error: `يوجد حساب بهذا البريد. سجّل الدخول عبر ${label}.`,
    code: 'ACCOUNT_EXISTS',
  };
  return async (req, res) => {
    const hold = identityHold();
    try {
      let claims;
      try {
        claims = jwt.verify(String(req.body?.registrationToken || ''), JWT_SECRET, { algorithms: ['HS256'] });
      } catch (_) {
        claims = null;
      }
      if (!claims || claims.purpose !== purpose || !isMobileRole(claims.role) || claims.role === 'store') {
        return res.status(401).json({
          error: `انتهت صلاحية التسجيل عبر ${label}. ابدأ من جديد.`,
          code: `${codePrefix}_REGISTRATION_EXPIRED`,
        });
      }

      const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
      const isDriver = claims.role === 'provider';
      // The name Google or Apple gave (or the corrected one); the email's
      // first part when there is no usable name.
      const fullName = personName(req.body.fullName)
        || personName(claims.name)
        || personName(String(claims.email || '').split('@')[0])
        || '';
      const phone = normalizePhoneNumber(text(req.body.phone, 30));
      const governorate = text(req.body.governorate, 100);
      const area = canonicalArea(governorate, text(req.body.area, 100));

      // A driver's request goes to admin review with every detail. A
      // customer goes straight in: phone and place are asked with the first
      // order (orders.js) and saved then. When a customer does send them,
      // they must be right.
      const missing = [];
      if (fullName.length < 2) missing.push('fullName');
      if (isDriver || phone) {
        if (!isValidPhoneNumber(phone)) missing.push('phone');
      }
      if (isDriver || governorate || area) {
        if (!governorate) missing.push('governorate');
        if (!area) missing.push('area');
        if (governorate && area && !isValidAreaForGovernorate(governorate, area)) missing.push('area');
      }
      if (missing.length > 0) {
        return res.status(400).json({
          error: missing.length === 1 && missing[0] === 'phone'
            ? INVALID_PHONE_MESSAGE
            : 'أكمل البيانات المطلوبة.',
          code: 'PROFILE_INCOMPLETE',
          fields: missing,
        });
      }
      if (req.body.privacyPolicy !== true) {
        return res.status(400).json({
          error: 'يجب الموافقة على شروط الاستخدام وسياسة الخصوصية.',
          code: 'TERMS_REQUIRED',
        });
      }

      const email = claims.email;
      const cleanPhone = phone.replace(/[\s-]/g, '');
      // A driver's code of a rep, as in /register.
      const { rep, problem: repProblem } = isDriver && hasCode(req.body.repCode)
        ? await repOfCode(req.body.repCode, { governorate, area })
        : {};
      if (repProblem) return res.status(400).json(repProblem);
      // As in /register: one email and one number, one account.
      await hold.take({ email, phones: [cleanPhone] });
      const emailOwner = await emailHolder(email);
      if (
        await User.exists({ [idField]: claims.sub, deleted: { $ne: true } })
        || (emailOwner && !emailOwner.pending)
      ) {
        return res.status(409).json(accountExists);
      }
      if (emailOwner || await PendingProvider.exists({ [idField]: claims.sub })) {
        return res.status(409).json({ error: 'Email already pending review', code: 'ACCOUNT_PENDING_APPROVAL' });
      }

      const password = await unusablePasswordHash();
      if (await phoneInUse(cleanPhone)) return res.status(409).json(PHONE_IN_USE);
      // A sign-up from a blocked phone or number waits for review.
      const device = requestDevice(req);
      const blocks = await findBlocks({ device, phone: cleanPhone });

      if (claims.role === 'provider') {
        const legalAccepted = await acceptedAtSignUp();
        const request = await createWithPapers(req.signupPapers, (papers) => PendingProvider.create({
          ...papers,
          fullName,
          email,
          phone: cleanPhone,
          password,
          [idField]: claims.sub,
          area,
          governorate,
          commissionPlan: normalizePlan(req.body.commissionPlan) || DEFAULT_PLAN,
          repId: rep?._id || null,
          banMatch: holdRecord(blocks),
          signupPush: signupPushFrom(req.body),
          legalAccepted,
          // Google or Apple proved the email.
          emailVerified: true,
          emailVerifiedAt: new Date(),
        }), { emailProven: true });
        alertAdmins('pending-driver', [['pendingProvider', request._id]]);
        await clearRejection(email);
        return res.status(201).json({
          pending: true,
          ...papersAnswer(req.signupPapers, request, 'تم تقديم طلب التسجيل بنجاح. حسابك قيد المراجعة من قبل الإدارة.'),
        });
      }

      const accepted = await acceptedAtSignUp();
      const user = await User.create({
        fullName,
        email,
        password,
        [idField]: claims.sub,
        role: 'customer',
        area,
        governorate,
        governorateLevel: false,
        publicId: await generatePublicId(),
        phoneNumbers: cleanPhone ? [{ number: cleanPhone, primary: true }] : [],
        privacyPolicy: true,
        // Google or Apple proved the email.
        ...newAccountVerificationFields({ proved: true }),
        ...(blocks ? { status: 'pending', reviewHold: holdRecord(blocks) } : {}),
      });
      await keepAcceptance(req, user, accepted);
      await noteDevices(user, device).catch(() => {});
      if (blocks) {
        alertAdmins('account-review', [['account', user._id]]);
        return res.status(201).json(UNDER_REVIEW);
      }
      alertNewCustomer(user);
      await noteDriverSeen(user);
      return res.status(201).json(issueMobileSession(user));
    } catch (err) {
      if (err?.code === 11000) {
        return res.status(409).json(accountExists);
      }
      return sendInternalServerError(res, err);
    } finally {
      await hold.release();
    }
  };
}

router.post('/google', mobileLoginLimiter, socialSignIn(SOCIAL_PROVIDERS.google));
router.post('/google/complete', mobileRegistrationLimiter, ...signupForm, socialComplete(SOCIAL_PROVIDERS.google));
router.post('/apple', mobileLoginLimiter, socialSignIn(SOCIAL_PROVIDERS.apple));
router.post('/apple/complete', mobileRegistrationLimiter, ...signupForm, socialComplete(SOCIAL_PROVIDERS.apple));

router.use(
  '/password-recovery',
  passwordRecoveryRouter,
);

// ---- Email confirmation (services/emailVerification.js) ------------------
//
// POST /email-verification/resend (signed in): a new link to the account's
//   email.
// POST /email-verification/resend-pending { email, password, role }: the
//   same for a driver's or store's sign-up waiting for review (it cannot
//   sign in yet).
// Answers { sent: true, email }, { alreadyVerified: true }, 429 with
// retryAfterSeconds over a limit, or 503 when the mail server failed.
const emailVerificationResendIpLimiter = createEmailVerificationResendIpLimiter();

function sendResendResult(res, result) {
  if (result.sent) return res.json({ sent: true, email: result.email });
  if (result.code === 'EMAIL_VERIFICATION_SEND_FAILED') return res.status(503).json(result);
  return res.status(429).json(result);
}

router.post(
  '/email-verification/resend',
  emailVerificationResendIpLimiter,
  auth,
  requireRole('customer', 'provider', 'store'),
  async (req, res) => {
    try {
      const user = req.authUser;
      // A new account that has not opened its link, or an old one never asked
      // (services/oldAccountsEmail.js).
      if (!emailVerificationPending(user) && !isOldUnconfirmed(user)) return res.json({ alreadyVerified: true });
      const result = await sendVerificationEmail({ email: user.email, name: user.fullName, req });
      return sendResendResult(res, result);
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  },
);

router.post(
  '/email-verification/resend-pending',
  emailVerificationResendIpLimiter,
  async (req, res) => {
    try {
      const { password, role } = req.body || {};
      const email = normalizeMobileEmail(req.body?.email);
      const Model = role === 'store' ? PendingStore : role === 'provider' ? PendingProvider : null;
      const pending = Model && isValidMobileEmail(email)
        ? await Model.findOne({ email }).select('+password')
        : null;
      const match = await bcrypt.compare(
        typeof password === 'string' ? password : '',
        pending?.password || DUMMY_PASSWORD_HASH,
      );
      if (!pending || !match) {
        return res.status(400).json({ error: invalidCredentialsMessage, code: 'INVALID_CREDENTIALS' });
      }
      if (pending.emailVerificationRequired !== true || pending.emailVerified === true) {
        return res.json({ alreadyVerified: true });
      }
      const result = await sendVerificationEmail({
        email,
        name: pending.fullName || pending.ownerName || '',
        req,
      });
      return sendResendResult(res, result);
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  },
);

router.post(
  '/logout',
  auth,
  requireRole('customer', 'provider', 'store'),
  async (req, res) => {
    try {
      const rotationFilter =
        mobileSessionRotationFilter(
          req.authUser,
        );

      if (!rotationFilter) {
        throw new Error(
          'Invalid mobile session version',
        );
      }

      const rotation =
        await User.updateOne(
          {
            _id: req.userId,
            role: req.userRole,
            ...rotationFilter,
          },
          {
            $inc: {
              sessionVersion: 1,
            },
            // A driver who signs out stops receiving orders and no longer
            // counts as available; they switch it on again after signing in.
            ...(req.userRole === 'provider'
              ? { $set: { isAvailable: false } }
              : {}),
          },
        );

      if (rotation.matchedCount !== 1) {
        throw new Error(
          'Concurrent session revocation',
        );
      }

      // Logout ends every session of this account, so stop push delivery to
      // all of its devices too (the app's own token removal can race the
      // revocation and fail with 401).
      await PushToken.deleteMany({ userId: req.userId });

      const io = req.app.get('io');

      if (io) {
        io.in(
          `user:${req.userId}`,
        ).disconnectSockets(true);
      }

      return res.json({
        success: true,
        message: 'Logged out',
      });
    } catch (_err) {
      return sendInternalServerError(res, _err);
    }
  },
);

// A fresh 7-day session for the signed-in user (owner decision, 2026-12):
// the app asks for one in the background about once a day while it is
// used, so a driver or customer who opens the app is never signed out
// mid-delivery; one not opened for 7 days is. Signing out, a password
// change or a suspension still end every session at once: the new token
// carries the same session version, checked on every request.
router.post(
  '/renew',
  auth,
  requireRole('customer', 'provider', 'store'),
  (req, res) => {
    let session;
    try {
      session = issueMobileSession(req.authUser);
    } catch (_err) {
      return res.status(401).json({
        error: 'Invalid session',
        code: 'SESSION_INVALID',
      });
    }
    return res.json({ token: session.token });
  },
);

// «حساب عرض» (the owner, 2026-12-18): the app's bar opens another account
// of the same kit, while the kit runs (services/demoKits.js).
router.post(
  '/demo-switch',
  auth,
  requireRole('customer', 'provider', 'store'),
  async (req, res) => {
    try {
      const target = await demoKits.switchTarget(req.authUser, req.body?.role);
      return res.json(issueMobileSession(target));
    } catch (err) {
      if (err instanceof demoKits.DemoKitError) {
        return res.status(err.status).json({ error: err.message, code: 'DEMO_SWITCH_REFUSED' });
      }
      return sendInternalServerError(res, err);
    }
  },
);

router.get(
  '/me',
  auth,
  requireRole('customer', 'provider', 'store'),
  (req, res) => {
    return res.json({
      user: {
        ...publicMobileUser(
          req.authUser,
        ),
        mustChangePassword:
          req.authUser.mustChangePassword === true,
      },
    });
  },
);

module.exports = router;
