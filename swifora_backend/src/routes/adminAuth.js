const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const { ipKeyGenerator } = rateLimit;
const QRCode = require('qrcode');
const Admin = require('../models/Admin');
const { adminTwoFactorRequired } = require('../services/adminAccounts');
const { alertSecurityEvent, notifyAdmins } = require('../services/adminAlerts');
const {
  ownerForToken,
  requestOwnerPasswordReset,
  resetOwnerPassword,
  validTokenShape,
} = require('../services/adminPasswordReset');
const requireAdminSession = require('../middleware/requireAdminSession');
const adminDevices = require('../services/adminDevices');
const { outsideWork, refusalText } = require('../services/staffWorkTime');
const { ADMIN_SESSION_COOKIE, adminCookieName } = require('../middleware/adminSession');
const { adminCsrfProtection } = require('../security/adminCsrf');
const { isValidAdminPassword, MIN_ADMIN_PASSWORD_LENGTH } = require('../security/passwordPolicy');
const {
  generateTotpSecret,
  matchTotpStep,
  buildTotpUri,
  generateRecoveryCodes,
  hashRecoveryCode,
} = require('../security/totp');

const { adminPasswordMatches } = require('../security/adminPassword');
const { actorFields, recordStaffActivity, requestFields } = require('../services/staffActivity');

const router = express.Router();

const invalidCredentialsMessage = 'البريد الإلكتروني أو كلمة المرور غير صحيحة';
// Shown only after the right password, so it does not reveal which emails
// have an account.
const frozenAccountMessage = 'تم تجميد حسابك من قبل المسؤول.';

/** One line in the staff activity log about this account's own session. */
function logAccountEvent(req, admin, action, { success = true, message = '' } = {}) {
  if (!admin) return;
  recordStaffActivity({
    ...actorFields({
      id: String(admin._id || admin.id || ''),
      fullName: admin.fullName,
      email: admin.email,
      isOwner: admin.isOwner === true,
    }),
    ...requestFields(req),
    at: new Date(),
    action,
    success,
    message,
  }).catch(() => {});
}
// A temporary password from the owner signs in for three days. Whoever has
// it is the account until it is replaced, so it does not stay usable for
// ever in a chat or on a note.
const TEMPORARY_PASSWORD_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const expiredTemporaryPasswordMessage =
  'انتهت صلاحية كلمة المرور المؤقتة (صالحة 3 أيام). اطلب من المدير كلمة مرور مؤقتة جديدة.';
const CHANGE_TEMPORARY_PASSWORD_FIRST_MESSAGE =
  'غيّر كلمة المرور المؤقتة أولاً، وبعدها فعّل المصادقة الثنائية.';

/** True when [admin] still has an owner-given password older than its TTL. */
function temporaryPasswordExpired(admin, now = Date.now()) {
  if (admin?.mustChangePassword !== true) return false;
  const setAt = admin.temporaryPasswordSetAt ? new Date(admin.temporaryPasswordSetAt).getTime() : NaN;
  return Number.isFinite(setAt) && now - setAt > TEMPORARY_PASSWORD_TTL_MS;
}

/**
 * Two-factor setup belongs to the member, so it waits until the temporary
 * password (which the owner and the channel it was sent over know) has been
 * replaced: otherwise whoever read it could tie the account to their phone.
 */
function refuseWhileTemporaryPassword(req, res) {
  if (req.adminUser?.mustChangePassword !== true) return false;
  res.status(403).json({
    success: false,
    code: 'MUST_CHANGE_PASSWORD',
    message: CHANGE_TEMPORARY_PASSWORD_FIRST_MESSAGE,
  });
  return true;
}

const IDLE_SIGN_OUT_NOTICE = 'تم تسجيل خروجك تلقائياً بعد 30 دقيقة دون استخدام. سجّل الدخول من جديد.';
const WORK_OVER_NOTICE = 'خلص وقت دوامك، فتسكّرت لوحة التحكم. بتقدر تدخل بوقت دوامك الجاي.';
const ACCOUNT_OVER_NOTICE = 'خلصت مدة حسابك باللوحة. إذا في غلط احكي مع المدير.';
const EXPIRED_SIGN_OUT_NOTICE = 'انتهت مدة الدخول، فسُجّل خروجك تلقائياً. سجّل الدخول من جديد.';

// «احفظ هذا الجهاز» (the owner, 2026-12-16): the session is open 24 hours
// from sign-in, idle or not (middleware/requireAdminSession.js). This
// cookie only keeps the box ticked on this browser's next sign-in.
const REMEMBER_COOKIE = adminCookieName('swifora_admin.remember');
const REMEMBER_COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;

function rememberWanted(req) {
  const value = req.body?.rememberDevice;
  return value === true || value === '1' || value === 'on' || value === 'true';
}

function keepRememberChoice(res, remember) {
  const options = {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/admin',
  };
  if (remember) res.cookie(REMEMBER_COOKIE, '1', { ...options, maxAge: REMEMBER_COOKIE_MAX_AGE_MS });
  else res.clearCookie(REMEMBER_COOKIE, options);
}
const TWO_FACTOR_REQUIRED_MESSAGE =
  'المصادقة الثنائية إجبارية على حسابات لوحة التحكم ولا يمكن تعطيلها.';

// ------------------------------------------------------------------
// Known devices: a random cookie per browser, kept as a hash on the
// account. A sign-in from a browser the account has not used before is
// written in the activity log and alerts the owner.
// ------------------------------------------------------------------
const { DEVICE_COOKIE } = adminDevices;
const DEVICE_COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;
const MAX_KNOWN_DEVICES = 20;

function deviceHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Marks this browser as used by [admin]: { hash, isNew }. */
async function recognizeDevice(req, res, admin) {
  let token = req.cookies?.[DEVICE_COOKIE];
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    token = crypto.randomBytes(32).toString('base64url');
  }
  res.cookie(DEVICE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: DEVICE_COOKIE_MAX_AGE_MS,
    path: '/admin',
  });

  const hash = deviceHash(token);
  const now = new Date();
  const known = (admin.knownDevices || []).some((device) => device.hash === hash);
  if (known) {
    await Admin.updateOne(
      { _id: admin._id, 'knownDevices.hash': hash },
      { $set: { 'knownDevices.$.lastSeenAt': now } },
    );
  } else {
    await Admin.updateOne(
      { _id: admin._id },
      { $push: { knownDevices: { $each: [{ hash, firstSeenAt: now, lastSeenAt: now }], $slice: -MAX_KNOWN_DEVICES } } },
    );
  }
  return { hash, isNew: !known };
}

// One lockout alert per account in this window, however many attempts.
const LOCKOUT_ALERT_WINDOW_MS = 15 * 60 * 1000;
const lockoutAlertedAt = new Map();

/** Sign-in to an account was locked: logged, and the owner is told. */
async function reportLockout(req) {
  const identifier = typeof req.body?.identifier === 'string'
    ? req.body.identifier.trim().toLowerCase()
    : '';
  if (!identifier) return;
  const admin = await Admin.findOne({ email: identifier, role: 'admin', deleted: { $ne: true } })
    .select('_id fullName email isOwner')
    .lean();
  if (!admin) return;
  const key = String(admin._id);
  const now = Date.now();
  if (now - (lockoutAlertedAt.get(key) || 0) < LOCKOUT_ALERT_WINDOW_MS) return;
  lockoutAlertedAt.set(key, now);
  logAccountEvent(req, admin, 'إيقاف الدخول مؤقتاً بعد محاولات خاطئة متكررة', { success: false });
  alertSecurityEvent('login-lockout', admin);
}

/** True when [code] is an unused recovery code of [admin]; it is used up. */
async function consumeRecoveryCode(admin, code) {
  if (typeof code !== 'string' || !code.trim()) return false;
  const digest = hashRecoveryCode(code);
  const used = await Admin.updateOne(
    { _id: admin._id, adminTotpRecoveryCodeHashes: digest },
    { $pull: { adminTotpRecoveryCodeHashes: digest } },
  );
  return used.modifiedCount === 1;
}

// Shown once sign-in is locked for too many failed attempts, so a correct
// password typed during the lockout is not mistaken for a wrong one.
const tooManyAttemptsMessage =
  'محاولات دخول كثيرة. تم إيقاف الدخول مؤقتاً، انتظر 15 دقيقة ثم حاول مرة أخرى.';
// The account's overall limit (attempts from many networks) lasts an hour.
const tooManyAccountAttemptsMessage =
  'محاولات دخول كثيرة على هذا الحساب. تم إيقاف الدخول مؤقتاً، حاول مرة أخرى بعد ساعة.';

const DUMMY_ADMIN_PASSWORD_HASH =
  '$2a$12$sGnyg4das1q00q6NeIP1SOg243vtjXF8zU8iycDT6Nna.E1CnAr76';
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).render('login', { error: tooManyAttemptsMessage }),
});

function adminLoginEmailHash(req) {
  const identifier =
    typeof req.body?.identifier === 'string'
      ? req.body.identifier.trim().toLowerCase()
      : '';

  return crypto
    .createHash('sha256')
    .update(identifier || '__invalid_admin_login__')
    .digest('hex');
}

// Wrong passwords lock an account's sign-in from the network they come
// from: someone who only knows the owner's email locks themselves out, not
// the owner. (Two-factor sign-in already stops password guessing.)
function adminLoginAccountKey(req) {
  const ip = typeof req.ip === 'string' && req.ip ? req.ip : 'unknown';
  return `admin-login:email-ip:${adminLoginEmailHash(req)}:${ipKeyGenerator(ip)}`;
}

// Across all networks, an account is locked only after many more wrong
// passwords (a guessing attempt spread over many addresses).
function adminLoginEmailKey(req) {
  return `admin-login:email:${adminLoginEmailHash(req)}`;
}

/**
 * True when this browser has signed in to the account it names before (its
 * device cookie is one of the account's known devices). Wrong passwords
 * sent from elsewhere do not lock such a browser out: whoever knows an
 * email could otherwise keep its owner out of the dashboard, for as long
 * as they like. The limits per network still apply to it.
 */
async function isKnownDeviceOfAccount(req) {
  const token = req.cookies?.[DEVICE_COOKIE];
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim().toLowerCase() : '';
  if (!identifier) return false;
  try {
    const known = await Admin.exists({
      email: identifier,
      role: 'admin',
      deleted: { $ne: true },
      'knownDevices.hash': deviceHash(token),
    });
    return Boolean(known);
  } catch {
    return false;
  }
}

const adminLoginEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: adminLoginEmailKey,
  skip: isKnownDeviceOfAccount,
  handler: (req, res) => {
    reportLockout(req).catch(() => {});
    return res.status(429).render('login', { error: tooManyAccountAttemptsMessage });
  },
});

const adminLoginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: adminLoginAccountKey,
  handler: (req, res) => {
    reportLockout(req).catch(() => {});
    return res.status(429).render('login', { error: tooManyAttemptsMessage });
  },
});

/**
 * True when [code] is a current authenticator code that has not been used
 * before. The accepted time step is claimed atomically, so a code seen over
 * someone's shoulder (or replayed) is refused for the rest of its lifetime.
 */
async function acceptTotpCode(admin, code) {
  const step = matchTotpStep(admin.adminTotpSecret, code);
  if (step < 0) return false;

  const claimed = await Admin.updateOne(
    {
      _id: admin._id,
      $or: [
        { adminTotpLastStep: null },
        { adminTotpLastStep: { $lt: step } },
      ],
    },
    { $set: { adminTotpLastStep: step } },
  );
  return claimed.modifiedCount === 1;
}

async function syncAdminSessionVersion(req, version) {
  if (!req.session?.admin) return;

  req.session.admin.sessionVersion = version;
  await adminDevices.keepVersion(req, version);

  if (typeof req.session.save === 'function') {
    await new Promise((resolve) => {
      req.session.save(() => resolve());
    });
  }

  const io = req.app?.get?.('io');
  const adminId = req.session.admin.id;

  if (io && adminId) {
    io.in(`admin:${adminId}`).disconnectSockets(true);
  }
}

// The sign-in page carries a token that changes whenever someone signs in
// or out. A copy the browser kept (back button, restored tab) would send an
// old token, so the page is never stored.
function noStoreLoginPage(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

const PASSWORD_RESET_DONE_NOTICE = 'تم تغيير كلمة المرور، وسُجّل الخروج من كل الأجهزة. سجّل الدخول بكلمة المرور الجديدة.';

router.get('/login', noStoreLoginPage, adminCsrfProtection, (req, res) => {
  if (req.session.admin) return res.redirect('/admin');
  let notice = null;
  if (req.query?.reason === 'idle') notice = IDLE_SIGN_OUT_NOTICE;
  if (req.query?.reason === 'expired') notice = EXPIRED_SIGN_OUT_NOTICE;
  if (req.query?.reason === 'hours') notice = WORK_OVER_NOTICE;
  if (req.query?.reason === 'ended') notice = ACCOUNT_OVER_NOTICE;
  if (req.query?.reason === 'password-reset') notice = PASSWORD_RESET_DONE_NOTICE;
  res.render('login', { error: null, notice, rememberChecked: req.cookies?.[REMEMBER_COOKIE] === '1' });
});

// ------------------------------------------------------------------
// «نسيت كلمة المرور؟»: the owner only (services/adminPasswordReset.js).
// ------------------------------------------------------------------
const tooManyResetRequestsMessage = 'طلبات كثيرة. انتظر 15 دقيقة ثم حاول مرة أخرى.';

// The link pages are never stored, and never send their address (it
// carries the token) to another site. same-origin, not no-referrer: with
// no-referrer the browser sends the form's Origin as "null", and the origin
// guard (security/originPolicy.js) refuses the form with a 403.
function privateResetPage(req, res, next) {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'same-origin');
  next();
}

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).render('password-reset', { mode: 'request', error: tooManyResetRequestsMessage }),
});

const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).render('password-reset', { mode: 'invalid' }),
});

function resetTokenOf(value) {
  return typeof value === 'string' && validTokenShape(value) ? value : '';
}

router.get('/forgot-password', privateResetPage, adminCsrfProtection, (req, res) => {
  if (req.session.admin) return res.redirect('/admin');
  return res.render('password-reset', { mode: 'request' });
});

router.post('/forgot-password', privateResetPage, adminCsrfProtection, forgotPasswordLimiter, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email : '';
  // The answer is the same, and as quick, whatever the email: it never says
  // which emails have an account. The email goes out in the background.
  requestOwnerPasswordReset(req, email)
    .then(({ sent, owner }) => {
      if (sent) logAccountEvent(req, owner, 'طلب رابط لإعادة تعيين كلمة المرور عبر البريد');
    })
    .catch((error) => {
      console.error('Admin password reset email not sent:', String(error?.message || error).split('\n')[0]);
    });
  return res.render('password-reset', { mode: 'sent' });
});

router.get('/password-reset', privateResetPage, adminCsrfProtection, passwordResetLimiter, async (req, res) => {
  try {
    const token = resetTokenOf(req.query?.token);
    const owner = token ? await ownerForToken(token) : null;
    if (!owner) return res.status(410).render('password-reset', { mode: 'invalid' });
    return res.render('password-reset', { mode: 'form', token, minLength: MIN_ADMIN_PASSWORD_LENGTH });
  } catch {
    return res.status(500).render('password-reset', { mode: 'invalid' });
  }
});

router.post('/password-reset', privateResetPage, adminCsrfProtection, passwordResetLimiter, async (req, res) => {
  const token = resetTokenOf(req.body?.token);
  const again = (error, status = 400) => res.status(status).render('password-reset', {
    mode: 'form', token, minLength: MIN_ADMIN_PASSWORD_LENGTH, error,
  });
  try {
    const owner = token ? await ownerForToken(token) : null;
    if (!owner) return res.status(410).render('password-reset', { mode: 'invalid' });
    // Stored without surrounding spaces, the same as the dashboard form.
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
    const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword.trim() : '';
    if (!isValidAdminPassword(newPassword)) {
      return again(`كلمة المرور الجديدة يجب أن تكون ${MIN_ADMIN_PASSWORD_LENGTH} حرفاً على الأقل`);
    }
    if (newPassword !== confirmPassword) return again('كلمة المرور وتأكيدها غير متطابقين');
    // The owner's devices hear of it before the change signs them out.
    await notifyAdmins('password-reset').catch(() => {});
    const updated = await resetOwnerPassword(token, newPassword);
    if (!updated) return res.status(410).render('password-reset', { mode: 'invalid' });
    req.app?.get?.('io')?.in(`admin:${updated._id}`).disconnectSockets(true);
    logAccountEvent(req, updated, 'تغيير كلمة المرور عبر رابط البريد');
    const finish = () => res.redirect(303, '/admin/login?reason=password-reset');
    if (typeof req.session?.regenerate === 'function') return req.session.regenerate(() => finish());
    return finish();
  } catch {
    return again('حدث خطأ. يرجى المحاولة مرة أخرى.', 500);
  }
});

router.post('/login', noStoreLoginPage, adminCsrfProtection, adminLoginLimiter, adminLoginAccountLimiter, adminLoginEmailLimiter, async (req, res) => {
  // A refused sign-in shows the form again with the box as it was.
  const remember = rememberWanted(req);
  res.locals.rememberChecked = remember;
  try {
    const identifier = String(req.body.identifier || '').trim().toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const admin = identifier
      ? await Admin.findOne({ email: identifier, role: 'admin', deleted: { $ne: true } }).select('+password +adminTotpSecret +knownDevices')
      : null;

    const passwordMatches = await adminPasswordMatches(
      password,
      admin?.password || DUMMY_ADMIN_PASSWORD_HASH,
    );

    if (!admin || !passwordMatches) {
      if (admin) logAccountEvent(req, admin, 'محاولة دخول بكلمة مرور خاطئة', { success: false });
      return res.status(401).render('login', { error: invalidCredentialsMessage });
    }

    if (admin.status !== 'active') {
      logAccountEvent(req, admin, 'محاولة دخول لحساب مجمّد', { success: false, message: frozenAccountMessage });
      return res.status(403).render('login', { error: frozenAccountMessage });
    }

    if (outsideWork(admin)) {
      const message = refusalText(admin);
      logAccountEvent(req, admin, 'محاولة دخول برّا وقت الدوام', { success: false, message });
      return res.status(403).render('login', { error: message });
    }

    if (temporaryPasswordExpired(admin)) {
      logAccountEvent(req, admin, 'محاولة دخول بكلمة مرور مؤقتة منتهية', { success: false, message: expiredTemporaryPasswordMessage });
      return res.status(403).render('login', { error: expiredTemporaryPasswordMessage });
    }

    if (admin.adminTotpEnabled === true) {
      const twoFactorCode = typeof req.body.twoFactorCode === 'string'
        ? req.body.twoFactorCode.trim()
        : '';
      const validTotp = await acceptTotpCode(
        admin,
        twoFactorCode,
      );
      // A recovery code is used up in the same step it is accepted, so two
      // requests racing with one code cannot both get in.
      const usedRecoveryCode = !validTotp
        && await consumeRecoveryCode(admin, twoFactorCode);

      if (!validTotp && !usedRecoveryCode) {
        logAccountEvent(req, admin, 'محاولة دخول برمز تحقق خاطئ', { success: false });
        return res.status(401).render('login', { error: invalidCredentialsMessage });
      }
      if (usedRecoveryCode) {
        logAccountEvent(req, admin, 'دخول برمز استرداد للمصادقة الثنائية');
      }
    }

    let device = { hash: '', isNew: false };
    try {
      device = await recognizeDevice(req, res, admin);
    } catch {
      // Signing in does not wait on the list of known browsers.
    }

    req.session.regenerate(async (err) => {
      if (err) return res.status(500).render('login', { error: 'حدث خطأ. يرجى المحاولة مرة أخرى.' });
      req.session.admin = {
        id: admin._id.toString(),
        email: admin.email,
        fullName: admin.fullName,
        role: 'admin',
        sessionVersion: admin.sessionVersion ?? 0,
        // Start of the session's fixed lifetime (requireAdminSession).
        loginAt: Date.now(),
        lastActiveAt: Date.now(),
        // «احفظ هذا الجهاز»: 7 days, no idle sign-out.
        ...(remember ? { remembered: true } : {}),
      };
      // The browser keeps the cookie only as long as the session can live.
      req.session.cookie.maxAge = requireAdminSession.adminSessionLimits(req.session.admin).maxAgeMs;
      keepRememberChoice(res, remember);
      // The list the owner sees; a session that missed it joins at its next request.
      await adminDevices.startSession(req, req.session.admin, device.hash).catch(() => {});
      req.session.save((saveErr) => {
        if (saveErr) return res.status(500).render('login', { error: 'حدث خطأ. يرجى المحاولة مرة أخرى.' });
        Admin.updateOne({ _id: admin._id }, { $set: { lastLoginAt: new Date() } }).catch(() => {});
        if (device.isNew) {
          logAccountEvent(req, admin, 'تسجيل دخول من جهاز جديد');
          alertSecurityEvent('new-device', admin);
        } else {
          logAccountEvent(req, admin, 'تسجيل دخول');
        }
        return res.redirect('/admin');
      });
    });
  } catch {
    return res.status(401).render('login', { error: invalidCredentialsMessage });
  }
});

router.post('/reset-password', requireAdminSession, adminCsrfProtection, async (req, res) => {
  try {
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    // Stored without surrounding spaces, the same as the dashboard form sends.
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
    const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword.trim() : '';
    const admin = await Admin.findOne({
      _id: req.session.admin.id,
      role: 'admin',
      deleted: { $ne: true },
      status: 'active',
    }).select('+password');
    if (!admin || !(await adminPasswordMatches(currentPassword, admin.password))) {
      return res.json({ success: false, message: 'كلمة المرور الحالية غير صحيحة' });
    }
    if (!isValidAdminPassword(newPassword)) {
      return res.json({ success: false, message: `كلمة المرور الجديدة يجب أن تكون ${MIN_ADMIN_PASSWORD_LENGTH} حرفاً على الأقل` });
    }
    if (newPassword !== confirmPassword) {
      return res.json({ success: false, message: 'كلمة المرور وتأكيدها غير متطابقين' });
    }

    if (await adminPasswordMatches(newPassword, admin.password)) {
      return res.json({ success: false, message: 'اختر كلمة مرور جديدة تختلف عن الحالية.' });
    }

    admin.password = await bcrypt.hash(newPassword, 12);
    // A temporary password from the owner is replaced now.
    admin.mustChangePassword = false;
    admin.temporaryPasswordSetAt = null;
    admin.sessionVersion =
      (Number.isSafeInteger(admin.sessionVersion)
        ? admin.sessionVersion
        : 0) + 1;
    await admin.save();

    // Keep the current browser signed in while invalidating every other
    // administrator session for this account.
    await syncAdminSessionVersion(
      req,
      admin.sessionVersion,
    );
    logAccountEvent(req, admin, 'تغيير كلمة المرور الخاصة');

    return res.json({ success: true, message: 'تم تغيير كلمة المرور بنجاح' });
  } catch {
    return res.status(500).json({ success: false, message: 'حدث خطأ. يرجى المحاولة مرة أخرى.' });
  }
});

router.get('/2fa/status', requireAdminSession, adminCsrfProtection, async (req, res) => {
  try {
    const admin = await Admin.findOne({
      _id: req.session.admin.id,
      role: 'admin',
      status: 'active',
      deleted: { $ne: true },
    })
      .select('adminTotpEnabled adminTotpEnabledAt')
      .lean();

    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'انتهت الجلسة.',
      });
    }

    return res.json({
      success: true,
      enabled: admin.adminTotpEnabled === true,
      enabledAt: admin.adminTotpEnabledAt || null,
      required: adminTwoFactorRequired(),
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: 'حدث خطأ. يرجى المحاولة مرة أخرى.',
    });
  }
});

router.post('/2fa/setup', requireAdminSession, adminCsrfProtection, async (req, res) => {
  if (refuseWhileTemporaryPassword(req, res)) return undefined;
  try {
    const admin = await Admin.findOne({
      _id: req.session.admin.id,
      role: 'admin',
      status: 'active',
      deleted: { $ne: true },
    }).select('+password +adminTotpSecret');

    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'انتهت الجلسة.',
      });
    }

    if (admin.adminTotpEnabled === true) {
      return res.status(409).json({
        success: false,
        message: 'المصادقة الثنائية مفعّلة بالفعل.',
      });
    }

    const secret = generateTotpSecret();
    admin.adminTotpSecret = secret;
    await admin.save();

    const otpauthUri = buildTotpUri({
      secret,
      email: admin.email,
    });
    // Scanned with the authenticator app (shown as an image: CSP allows
    // data: images only).
    const qrSvg = await QRCode.toString(otpauthUri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });

    return res.json({
      success: true,
      secret,
      otpauthUri,
      qrSvg,
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: 'حدث خطأ. يرجى المحاولة مرة أخرى.',
    });
  }
});

router.post('/2fa/enable', requireAdminSession, adminCsrfProtection, async (req, res) => {
  if (refuseWhileTemporaryPassword(req, res)) return undefined;
  try {
    const code = typeof req.body?.code === 'string'
      ? req.body.code.trim()
      : '';
    const admin = await Admin.findOne({
      _id: req.session.admin.id,
      role: 'admin',
      status: 'active',
      deleted: { $ne: true },
    }).select('+password +adminTotpSecret +adminTotpRecoveryCodeHashes');

    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'انتهت الجلسة.',
      });
    }

    if (!admin.adminTotpSecret) {
      return res.status(400).json({
        success: false,
        message: 'ابدأ إعداد المصادقة الثنائية أولاً.',
      });
    }

    if (!(await acceptTotpCode(admin, code))) {
      return res.status(400).json({
        success: false,
        message: 'رمز التحقق غير صحيح.',
      });
    }

    const recoveryCodes = generateRecoveryCodes();
    admin.adminTotpEnabled = true;
    admin.adminTotpEnabledAt = new Date();
    admin.adminTotpRecoveryCodeHashes =
      recoveryCodes.map(hashRecoveryCode);
    admin.sessionVersion =
      (Number.isSafeInteger(admin.sessionVersion)
        ? admin.sessionVersion
        : 0) + 1;
    await admin.save();
    await syncAdminSessionVersion(
      req,
      admin.sessionVersion,
    );

    logAccountEvent(req, admin, 'تفعيل المصادقة الثنائية');
    return res.json({
      success: true,
      message: 'تم تفعيل المصادقة الثنائية.',
      recoveryCodes,
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: 'حدث خطأ. يرجى المحاولة مرة أخرى.',
    });
  }
});

router.post('/2fa/disable', requireAdminSession, adminCsrfProtection, async (req, res) => {
  try {
    if (adminTwoFactorRequired()) {
      return res.status(409).json({
        success: false,
        message: TWO_FACTOR_REQUIRED_MESSAGE,
      });
    }
    const password = typeof req.body?.password === 'string'
      ? req.body.password
      : '';
    const code = typeof req.body?.code === 'string'
      ? req.body.code.trim()
      : '';
    const admin = await Admin.findOne({
      _id: req.session.admin.id,
      role: 'admin',
      status: 'active',
      deleted: { $ne: true },
    }).select('+password +adminTotpSecret +adminTotpRecoveryCodeHashes');

    if (
      !admin
      || !(await adminPasswordMatches(password, admin.password))
    ) {
      return res.status(400).json({
        success: false,
        message: 'كلمة المرور غير صحيحة.',
      });
    }

    if (admin.adminTotpEnabled === true) {
      const validTotp = await acceptTotpCode(admin, code);
      const usedRecoveryCode = !validTotp
        && await consumeRecoveryCode(admin, code);

      if (!validTotp && !usedRecoveryCode) {
        return res.status(400).json({
          success: false,
          message: 'رمز التحقق غير صحيح.',
        });
      }
    }

    admin.adminTotpEnabled = false;
    admin.adminTotpSecret = '';
    admin.adminTotpRecoveryCodeHashes = [];
    admin.adminTotpEnabledAt = null;
    admin.sessionVersion =
      (Number.isSafeInteger(admin.sessionVersion)
        ? admin.sessionVersion
        : 0) + 1;
    await admin.save();
    await syncAdminSessionVersion(
      req,
      admin.sessionVersion,
    );

    logAccountEvent(req, admin, 'تعطيل المصادقة الثنائية');
    return res.json({
      success: true,
      message: 'تم تعطيل المصادقة الثنائية.',
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: 'حدث خطأ. يرجى المحاولة مرة أخرى.',
    });
  }
});

// The open dashboard reports that its user is still working on it (a long
// form with no other request): see the idle sign-out in requireAdminSession.
router.post('/heartbeat', requireAdminSession, adminCsrfProtection, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true });
});

router.post('/logout', requireAdminSession, adminCsrfProtection, (req, res) => {
  const adminId = req.session?.admin?.id;
  const io = req.app?.get?.('io');
  logAccountEvent(req, { ...req.adminUser, _id: adminId }, 'تسجيل خروج');
  adminDevices.dropSession(adminId, adminDevices.sessionKey(req.sessionID)).catch(() => {});

  req.session.destroy(() => {
    if (io && adminId) {
      io.in(`admin:${adminId}`).disconnectSockets(true);
    }

    res.clearCookie(ADMIN_SESSION_COOKIE);
    res.redirect('/admin/login');
  });
});

module.exports = router;
