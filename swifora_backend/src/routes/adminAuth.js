const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const Admin = require('../models/Admin');
const requireAdminSession = require('../middleware/requireAdminSession');
const { ADMIN_SESSION_COOKIE } = require('../middleware/adminSession');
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

const invalidCredentialsMessage = 'اسم المستخدم أو كلمة المرور غير صحيحة';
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
// Shown once sign-in is locked for too many failed attempts, so a correct
// password typed during the lockout is not mistaken for a wrong one.
const tooManyAttemptsMessage =
  'محاولات دخول كثيرة. تم إيقاف الدخول مؤقتاً، انتظر 15 دقيقة ثم حاول مرة أخرى.';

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

function adminLoginAccountKey(req) {
  const identifier =
    typeof req.body?.identifier === 'string'
      ? req.body.identifier.trim().toLowerCase()
      : '';

  return (
    'admin-login:email:'
    + crypto
      .createHash('sha256')
      .update(identifier || '__invalid_admin_login__')
      .digest('hex')
  );
}

const adminLoginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: adminLoginAccountKey,
  handler: (req, res) => res.status(429).render('login', { error: tooManyAttemptsMessage }),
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

router.get('/login', adminCsrfProtection, (req, res) => {
  if (req.session.admin) return res.redirect('/admin');
  res.render('login', { error: null });
});

router.post('/login', adminCsrfProtection, adminLoginLimiter, adminLoginAccountLimiter, async (req, res) => {
  try {
    const identifier = String(req.body.identifier || '').trim().toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const admin = identifier
      ? await Admin.findOne({ email: identifier, role: 'admin', deleted: { $ne: true } }).select('+password +adminTotpSecret +adminTotpRecoveryCodeHashes')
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

    if (admin.adminTotpEnabled === true) {
      const twoFactorCode = typeof req.body.twoFactorCode === 'string'
        ? req.body.twoFactorCode.trim()
        : '';
      const validTotp = await acceptTotpCode(
        admin,
        twoFactorCode,
      );
      const recoveryDigest = hashRecoveryCode(
        twoFactorCode,
      );
      const recoveryIndex = validTotp
        ? -1
        : (admin.adminTotpRecoveryCodeHashes || [])
          .indexOf(recoveryDigest);

      if (!validTotp && recoveryIndex === -1) {
        logAccountEvent(req, admin, 'محاولة دخول برمز تحقق خاطئ', { success: false });
        return res.status(401).render('login', { error: invalidCredentialsMessage });
      }

      if (recoveryIndex !== -1) {
        admin.adminTotpRecoveryCodeHashes.splice(
          recoveryIndex,
          1,
        );
        await admin.save();
      }
    }

    req.session.regenerate((err) => {
      if (err) return res.status(500).render('login', { error: 'حدث خطأ. يرجى المحاولة مرة أخرى.' });
      req.session.admin = {
        id: admin._id.toString(),
        email: admin.email,
        fullName: admin.fullName,
        role: 'admin',
        sessionVersion: admin.sessionVersion ?? 0,
        // Start of the session's fixed lifetime (requireAdminSession).
        loginAt: Date.now(),
      };
      req.session.save((saveErr) => {
        if (saveErr) return res.status(500).render('login', { error: 'حدث خطأ. يرجى المحاولة مرة أخرى.' });
        Admin.updateOne({ _id: admin._id }, { $set: { lastLoginAt: new Date() } }).catch(() => {});
        logAccountEvent(req, admin, 'تسجيل دخول');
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
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: 'حدث خطأ. يرجى المحاولة مرة أخرى.',
    });
  }
});

router.post('/2fa/setup', requireAdminSession, adminCsrfProtection, async (req, res) => {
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

    return res.json({
      success: true,
      secret,
      otpauthUri: buildTotpUri({
        secret,
        email: admin.email,
      }),
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: 'حدث خطأ. يرجى المحاولة مرة أخرى.',
    });
  }
});

router.post('/2fa/enable', requireAdminSession, adminCsrfProtection, async (req, res) => {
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
      const recoveryDigest = hashRecoveryCode(code);
      const recoveryIndex = validTotp
        ? -1
        : (admin.adminTotpRecoveryCodeHashes || [])
          .indexOf(recoveryDigest);

      if (!validTotp && recoveryIndex === -1) {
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

router.post('/logout', requireAdminSession, adminCsrfProtection, (req, res) => {
  const adminId = req.session?.admin?.id;
  const io = req.app?.get?.('io');
  logAccountEvent(req, { ...req.adminUser, _id: adminId }, 'تسجيل خروج');

  req.session.destroy(() => {
    if (io && adminId) {
      io.in(`admin:${adminId}`).disconnectSockets(true);
    }

    res.clearCookie(ADMIN_SESSION_COOKIE);
    res.redirect('/admin/login');
  });
});

module.exports = router;
