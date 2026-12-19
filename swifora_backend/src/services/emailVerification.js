// Confirming that a new account's email is real and its owner's (the owner,
// 2026-12-11).
//
//  * At sign-up (customer, driver, store) the server emails a link with a
//    random token. Only its SHA-256 is kept (models/EmailVerification.js).
//  * The link works once, for 24 hours. A newer email replaces it.
//  * Resending: once a minute, 5 emails a day for each address.
//  * Until the link is opened, a customer, driver or store signs in and
//    browses, but every action is refused with EMAIL_NOT_VERIFIED
//    (middleware/auth.js), except signing out, resending, fixing the email
//    or password, notifications, support chat and account deletion.
//  * Accounts made before this, and accounts made in the dashboard, are not
//    asked (emailVerificationRequired stays false). Google and Apple accounts
//    are confirmed already: Google or Apple proved the address.
//  * EMAIL_VERIFICATION=off (server env) pauses confirming while the mail
//    server cannot send (the owner, 2026-12-19: paused until outbound mail
//    works again). New accounts are not asked, and no account is held or
//    asked meanwhile: the ones still waiting for their link act normally and
//    are held again only if it is switched back on before they confirm.
const crypto = require('crypto');
const EmailVerification = require('../models/EmailVerification');
const User = require('../models/User');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const { getPasswordRecoveryMailer } = require('./passwordRecoveryMailer');
const { logServerError } = require('./errorLog');

const LINK_TTL_MS = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const DAILY_SEND_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_AFTER_MS = 2 * DAY_MS;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const NOT_VERIFIED = Object.freeze({
  error: 'أكّد بريدك الإلكتروني أولاً: افتح الرسالة التي أرسلناها إلى بريدك واضغط رابط التأكيد. حتى ذلك يمكنك تصفّح التطبيق فقط.',
  code: 'EMAIL_NOT_VERIFIED',
});

function isEmailVerificationOn() {
  return process.env.EMAIL_VERIFICATION !== 'off';
}

/** Whether [user] (a User) still has to open the link (never while paused). */
function emailVerificationPending(user) {
  return isEmailVerificationOn()
    && Boolean(user)
    && user.emailVerificationRequired === true
    && user.verified !== true;
}

/** The fields a new account (or sign-up request) starts with. */
function newAccountVerificationFields({ proved = false } = {}) {
  if (proved) return { verified: true, emailVerifiedAt: new Date() };
  if (!isEmailVerificationOn()) return {};
  return { emailVerificationRequired: true, verified: false };
}

/** What an approved sign-up request carries to its new account. */
function approvedAccountVerificationFields(pending) {
  return {
    verified: pending?.emailVerified === true,
    emailVerifiedAt: pending?.emailVerifiedAt || null,
    emailVerificationRequired: pending?.emailVerificationRequired === true,
  };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// The address the link points at. EMAIL_LINK_BASE_URL when set; otherwise the
// address the request came to, if it is the server's own name (never a Host
// header someone made up: the link would carry the token to them).
const TRUSTED_HOST = /^(api\.swifora\.com|localhost|127\.0\.0\.1)(:\d{1,5})?$/i;
const DEFAULT_BASE_URL = 'https://api.swifora.com';

function linkBaseUrl(req) {
  const configured = (process.env.EMAIL_LINK_BASE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^\s/]+$/i.test(configured)) return configured;
  const host = typeof req?.get === 'function' ? String(req.get('host') || '') : '';
  if (TRUSTED_HOST.test(host)) {
    const local = /^(localhost|127\.0\.0\.1)/i.test(host);
    const protocol = local ? (req.protocol || 'http') : 'https';
    return `${protocol}://${host}`;
  }
  return DEFAULT_BASE_URL;
}

let mailerOverride = null;

/** Tests: the mailer used for confirmation emails (null: the real one). */
function setEmailVerificationMailerForTests(mailer) {
  mailerOverride = mailer;
}

function secondsUntil(date, now) {
  return Math.max(1, Math.ceil((date.getTime() - now) / 1000));
}

/** Why [record] may not send now, or null. */
function limitOf(record, now) {
  const recent = (record?.sends || []).map((d) => new Date(d)).filter((d) => d.getTime() > now - DAY_MS);
  if (recent.length === 0) return null;
  const last = recent.reduce((a, b) => (a > b ? a : b));
  if (last.getTime() > now - RESEND_COOLDOWN_MS) {
    return {
      code: 'EMAIL_VERIFICATION_COOLDOWN',
      retryAfterSeconds: secondsUntil(new Date(last.getTime() + RESEND_COOLDOWN_MS), now),
    };
  }
  if (recent.length >= DAILY_SEND_LIMIT) {
    const oldest = recent.reduce((a, b) => (a < b ? a : b));
    return {
      code: 'EMAIL_VERIFICATION_DAILY_LIMIT',
      retryAfterSeconds: secondsUntil(new Date(oldest.getTime() + DAY_MS), now),
    };
  }
  return null;
}

function limitMessage(limit) {
  if (limit.code === 'EMAIL_VERIFICATION_COOLDOWN') {
    return `أرسلنا رسالة قبل قليل. انتظر ${limit.retryAfterSeconds} ثانية ثم حاول مرة أخرى.`;
  }
  const hours = Math.ceil(limit.retryAfterSeconds / 3600);
  return `وصلت إلى حدّ ${DAILY_SEND_LIMIT} رسائل في اليوم. حاول بعد ${hours} ساعة.`;
}

/**
 * Emails a new confirmation link to [email] (the old link stops working).
 * Never throws for mail trouble. Returns
 *   { sent: true, email }                       sent;
 *   { sent: false, code, retryAfterSeconds, error } over a limit;
 *   { sent: false, code: 'EMAIL_VERIFICATION_SEND_FAILED', error } mail down.
 */
async function sendVerificationEmail({ email, name = '', req = null, mailer = null }) {
  const now = Date.now();
  await EmailVerification.updateOne(
    { email },
    { $pull: { sends: { $lt: new Date(now - DAY_MS) } } },
  );

  const token = crypto.randomBytes(32).toString('base64url');
  try {
    await EmailVerification.findOneAndUpdate(
      {
        email,
        sends: { $not: { $gt: new Date(now - RESEND_COOLDOWN_MS) } },
        [`sends.${DAILY_SEND_LIMIT - 1}`]: { $exists: false },
      },
      {
        $set: {
          tokenHash: hashToken(token),
          expiresAt: new Date(now + LINK_TTL_MS),
          usedAt: null,
          purgeAt: new Date(now + PURGE_AFTER_MS),
        },
        $push: { sends: new Date(now) },
      },
      { upsert: true },
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
    // The address has a record that is over a limit.
    const record = await EmailVerification.findOne({ email }).lean();
    const limit = limitOf(record, now) || {
      code: 'EMAIL_VERIFICATION_COOLDOWN',
      retryAfterSeconds: Math.ceil(RESEND_COOLDOWN_MS / 1000),
    };
    return { sent: false, ...limit, error: limitMessage(limit) };
  }

  const link = `${linkBaseUrl(req)}/verify-email?token=${token}`;
  try {
    await (mailer || mailerOverride || getPasswordRecoveryMailer()).sendEmailVerification({
      to: email,
      name,
      link,
    });
  } catch (err) {
    // Why (mail settings missing, the mail server refused…), for whoever
    // runs the server; the person is asked to try again.
    logServerError(err, { source: 'email-verification' });
    return {
      sent: false,
      code: 'EMAIL_VERIFICATION_SEND_FAILED',
      error: 'تعذّر إرسال رسالة التأكيد الآن. حاول مرة أخرى بعد دقيقة.',
    };
  }
  return { sent: true, email };
}

/**
 * A confirmation link the team sends by SMS or WhatsApp, when the email does
 * not arrive (the owner, 2026-12-16). Nothing is sent from here: the
 * dashboard puts the link in the message the owner sends from their phone.
 * It has its own token, so the emailed link keeps working; a newer one
 * replaces it. Same rules as the email: once, for 24 hours.
 */
async function createMessageVerificationLink({ email, req = null }) {
  const now = Date.now();
  const token = crypto.randomBytes(32).toString('base64url');
  await EmailVerification.updateOne(
    { email },
    {
      $set: {
        messageTokenHash: hashToken(token),
        messageExpiresAt: new Date(now + LINK_TTL_MS),
        messageUsedAt: null,
      },
      // Kept at least as long as the link works.
      $max: { purgeAt: new Date(now + PURGE_AFTER_MS) },
      // No email went out: an email token nobody holds.
      $setOnInsert: {
        tokenHash: hashToken(crypto.randomBytes(32).toString('base64url')),
        expiresAt: new Date(now),
      },
    },
    { upsert: true },
  );
  return `${linkBaseUrl(req)}/verify-email?token=${token}`;
}

/**
 * The message link for account [userId] when its email still waits for the
 * link (a new account), or, with [anyUnconfirmed], for any account not
 * confirmed yet (an old one too). '' otherwise.
 */
async function messageLinkForAccount(userId, { req = null, anyUnconfirmed = false } = {}) {
  // Required here, not at the top: oldAccountsEmail is the newer file.
  const { EMAIL_STATE_FIELDS, emailStateOf } = require('./oldAccountsEmail');
  const user = await User.findOne({
    _id: userId,
    deleted: { $ne: true },
    role: { $in: ['customer', 'provider', 'store'] },
  }).select(`email ${EMAIL_STATE_FIELDS}`).lean();
  if (!user) return '';
  const wanted = anyUnconfirmed ? emailStateOf(user) !== 'confirmed' : emailVerificationPending(user);
  return wanted ? createMessageVerificationLink({ email: user.email, req }) : '';
}

/** Marks the link of [field] used; the record, or null with why not. */
async function claimToken(tokenHash, now, fields) {
  const record = await EmailVerification.findOneAndUpdate(
    { [fields.hash]: tokenHash, [fields.used]: null, [fields.expires]: { $gt: now } },
    { $set: { [fields.used]: now } },
  ).lean();
  if (record) return { record };
  const seen = await EmailVerification.findOne({ [fields.hash]: tokenHash }).select(fields.used).lean();
  if (!seen) return { status: null };
  return { status: seen[fields.used] ? 'already' : 'expired' };
}

const EMAIL_TOKEN = { hash: 'tokenHash', used: 'usedAt', expires: 'expiresAt' };
const MESSAGE_TOKEN = { hash: 'messageTokenHash', used: 'messageUsedAt', expires: 'messageExpiresAt' };

/**
 * Opens a link: marks the address's account (or sign-up request) as
 * confirmed. Returns 'verified', 'already' (opened before), 'expired' or
 * 'invalid'.
 */
async function confirmEmailToken(token) {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return 'invalid';
  const tokenHash = hashToken(token);
  const now = new Date();
  let via = 'email';
  let claim = await claimToken(tokenHash, now, EMAIL_TOKEN);
  if (!claim.record && !claim.status) {
    via = 'message';
    claim = await claimToken(tokenHash, now, MESSAGE_TOKEN);
  }
  if (!claim.record) return claim.status || 'invalid';

  const { email } = claim.record;
  const user = await User.updateOne(
    { email, deleted: { $ne: true }, role: { $in: ['customer', 'provider', 'store'] } },
    { $set: { verified: true, emailVerifiedAt: now, emailVerifiedVia: via } },
  );
  if (user.matchedCount > 0) return 'verified';
  // A message link is made only for an account, never a sign-up request.
  if (via === 'message') return 'invalid';
  const pendingSet = { $set: { emailVerified: true, emailVerifiedAt: now } };
  const driver = await PendingProvider.updateOne({ email }, pendingSet);
  if (driver.matchedCount > 0) return 'verified';
  const store = await PendingStore.updateOne({ email }, pendingSet);
  return store.matchedCount > 0 ? 'verified' : 'invalid';
}

const PAGE_TEXT = {
  verified: {
    title: 'تم تأكيد بريدك الإلكتروني',
    body: 'شكراً لك. بريدك مؤكَّد الآن، ارجع إلى تطبيق سويفورا وأكمل استخدامه.',
    ok: true,
  },
  already: {
    title: 'بريدك مؤكَّد من قبل',
    body: 'هذا الرابط استُخدم من قبل، وبريدك مؤكَّد. ارجع إلى تطبيق سويفورا.',
    ok: true,
  },
  expired: {
    title: 'انتهت صلاحية الرابط',
    body: 'صلاحية الرابط 24 ساعة. افتح تطبيق سويفورا واضغط «أعد إرسال رسالة التأكيد» لتصلك رسالة جديدة.',
    ok: false,
  },
  invalid: {
    title: 'الرابط غير صالح',
    body: 'هذا الرابط غير صحيح أو حلّ محلّه رابط أحدث. استخدم آخر رسالة وصلتك، أو اطلب رسالة جديدة من التطبيق.',
    ok: false,
  },
};

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The small page the link opens. */
function verificationPageHtml(status) {
  const text = PAGE_TEXT[status] || PAGE_TEXT.invalid;
  const color = text.ok ? '#16a34a' : '#dc2626';
  const mark = text.ok ? '&#10003;' : '!';
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${text.title} - سويفورا</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #f4f6fb; font-family: Tahoma, Arial, sans-serif; color: #1f2937; }
  .card { background: #fff; max-width: 420px; margin: 24px; padding: 36px 28px; border-radius: 18px;
    box-shadow: 0 8px 30px rgba(0,0,0,.08); text-align: center; }
  .mark { width: 72px; height: 72px; line-height: 72px; margin: 0 auto 18px; border-radius: 50%;
    background: ${color}; color: #fff; font-size: 38px; font-weight: bold; }
  h1 { font-size: 22px; margin: 0 0 12px; }
  p { font-size: 16px; line-height: 1.8; margin: 0; color: #4b5563; }
  .brand { margin-top: 24px; font-size: 14px; color: #9ca3af; }
</style>
</head>
<body>
<main class="card">
  <div class="mark">${mark}</div>
  <h1>${text.title}</h1>
  <p>${text.body}</p>
  <div class="brand">سويفورا</div>
</main>
</body>
</html>`;
}

/** GET /verify-email?token=…: confirms and shows the page. */
async function verifyEmailPage(req, res) {
  let status;
  try {
    status = await confirmEmailToken(req.query?.token);
  } catch (_) {
    return res.status(500).type('text/plain; charset=utf-8').send('حدث خطأ. حاول بعد قليل.');
  }
  res.set('Content-Security-Policy', PAGE_CSP);
  res.set('Cache-Control', 'no-store');
  // The token is in the address: no other site may see it.
  res.set('Referrer-Policy', 'no-referrer');
  return res
    .status(status === 'verified' || status === 'already' ? 200 : 400)
    .type('html')
    .send(verificationPageHtml(status));
}

// What an account waiting for confirmation may still do (method, the end of
// the router's mount path, the path inside it). Everything else that changes
// something is refused; reading (GET) is browsing and always allowed.
const ALLOWED_ACTIONS = [
  ['POST', '/auth', '/logout'],
  ['POST', '/auth', '/renew'],
  ['POST', '/auth', '/email-verification/resend'],
  ['PUT', '/users', '/password'],
  ['PUT', '/users', '/email'],
  ['PUT', '/users', '/location'],
  ['POST', '/users', '/push-token'],
  ['DELETE', '/users', '/push-token'],
  ['POST', '/users', '/deletion-request'],
  ['DELETE', '/users', '/deletion-request'],
  ['POST', '/chat', '/send'],
  ['PUT', '/chat', '/read'],
  // Safety on a trip (the owner, 2026-12-18): never held back.
  ['POST', '/safety', '/sos'],
  ['POST', '/safety', '/share'],
];

function isAllowedWhileUnverified(req) {
  const method = String(req.method || '').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  const baseUrl = req.baseUrl || '';
  const path = req.path || '';
  // Marking notifications read is part of reading them.
  if (method === 'PUT' && baseUrl.endsWith('/notifications')) return true;
  return ALLOWED_ACTIONS.some(([m, base, p]) => m === method && baseUrl.endsWith(base) && path === p);
}

module.exports = {
  LINK_TTL_MS,
  RESEND_COOLDOWN_MS,
  DAILY_SEND_LIMIT,
  NOT_VERIFIED,
  isEmailVerificationOn,
  emailVerificationPending,
  newAccountVerificationFields,
  approvedAccountVerificationFields,
  linkBaseUrl,
  sendVerificationEmail,
  createMessageVerificationLink,
  messageLinkForAccount,
  confirmEmailToken,
  verificationPageHtml,
  verifyEmailPage,
  isAllowedWhileUnverified,
  setEmailVerificationMailerForTests,
};
