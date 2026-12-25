// Asking for an account deletion from the web, without the app (Google Play
// asks every app for such a page): https://api.swifora.com/delete-account.
//
// 1. GET  /delete-account          a form: the account's email.
// 2. POST /delete-account          if a customer, driver or store account has
//    that email, a link is emailed to it (24 hours, one use, a newer email
//    replaces it). The answer is the same whether or not one exists, so the
//    page never tells who has an account.
// 3. GET  /delete-account/confirm  the link: a page with an optional reason
//    and a "تأكيد طلب الحذف" button (opening the link alone changes
//    nothing, so a mail scanner that follows links does no harm).
// 4. POST /delete-account/confirm  the same deletion request as from the app
//    (AccountDeletionRequest, via 'web'): the team reviews it in the
//    dashboard, and the account is kept 3 months after the deletion.
//
// No password is asked: Google and Apple accounts have none, and only the
// owner of the mailbox can open the link.
const crypto = require('crypto');
const express = require('express');
const { ipKeyGenerator, rateLimit } = require('express-rate-limit');
const User = require('../models/User');
const WebDeletionLink = require('../models/WebDeletionLink');
const AccountDeletionRequest = require('../models/AccountDeletionRequest');
const { deletionReasonFrom } = require('./deletionReasons');
const { getPasswordRecoveryMailer } = require('./passwordRecoveryMailer');
const { linkBaseUrl } = require('./emailVerification');
const { customerDebt } = require('./insurance');
const { isWorthAsking } = require('./wholeShekels');
const { logServerError } = require('./errorLog');
const { normalizeMobileEmail, isValidMobileEmail } = require('../security/mobileEmail');

const DAY_MS = 24 * 60 * 60 * 1000;
const LINK_TTL_MS = DAY_MS;
const RESEND_COOLDOWN_MS = 2 * 60 * 1000;
const DAILY_SEND_LIMIT = 3;
const PURGE_AFTER_MS = 2 * DAY_MS;
const REASON_MAX = 300;
const ROLES = ['customer', 'provider', 'store'];

let mailerOverride = null;

/** Tests: the mailer used for these emails (null: the real one). */
function setWebDeletionMailerForTests(mailer) {
  mailerOverride = mailer;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Emails a confirmation link to the account with [email], if there is one
 * and it is under the limits: 'sent', 'gone' (no account), 'wait' (over a
 * limit) or 'failed'. The web page never says which.
 */
async function sendDeletionLink(email, req, now = Date.now()) {
  const user = await User.findOne({ email, role: { $in: ROLES }, deleted: { $ne: true } })
    .select('fullName email role').lean();
  if (!user) return 'gone';

  await WebDeletionLink.updateOne({ userId: user._id }, { $pull: { sends: { $lt: new Date(now - DAY_MS) } } });
  const token = crypto.randomBytes(32).toString('base64url');
  try {
    await WebDeletionLink.findOneAndUpdate(
      {
        userId: user._id,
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
  } catch (error) {
    // Over a limit: the record exists, so the upsert ran into it.
    if (error?.code === 11000) return 'wait';
    throw error;
  }

  const link = `${linkBaseUrl(req)}/delete-account/confirm?token=${token}`;
  try {
    await (mailerOverride || getPasswordRecoveryMailer()).sendDeletionConfirmation({
      to: user.email,
      name: user.fullName || '',
      link,
    });
    return 'sent';
  } catch (error) {
    logServerError(error, { source: 'web-deletion', problem: false });
    return 'failed';
  }
}

/** The link record of [token] if it still works, or null. */
async function liveLink(token, now = new Date()) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  return WebDeletionLink.findOne({ tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: now } }).lean();
}

/**
 * Uses [token] once and sends the deletion request of its account. Returns
 * 'sent', 'already' (a request is waiting already), 'debt' (the customer
 * owes an insurance debt; the link still works once it is paid) or 'invalid'.
 */
async function confirmDeletion(token, reasonText, now = new Date()) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return 'invalid';
  const waiting = await liveLink(token, now);
  if (waiting && isWorthAsking(await customerDebt(waiting.userId))) return 'debt';
  const link = await WebDeletionLink.findOneAndUpdate(
    { tokenHash: hashToken(token), usedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!link) return 'invalid';
  const user = await User.findOne({ _id: link.userId, role: { $in: ROLES }, deleted: { $ne: true } }).lean();
  if (!user) return 'invalid';
  if (await AccountDeletionRequest.exists({ userId: user._id, status: 'pending' })) return 'already';

  const text = String(reasonText ?? '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX);
  const { reason, reasonText: savedText } = text
    ? deletionReasonFrom(user.role, { reason: 'other', reasonText: text })
    : { reason: '', reasonText: '' };
  try {
    await AccountDeletionRequest.create({
      userId: user._id,
      role: user.role,
      via: 'web',
      fullName: user.fullName || '',
      email: user.email || '',
      publicId: user.publicId || '',
      reason: reason || '',
      reasonText: savedText || '',
    });
  } catch (error) {
    // Sent at the same moment from the app or another tab.
    if (error?.code === 11000) return 'already';
    throw error;
  }
  const { alertAdmins } = require('./adminAlerts');
  alertAdmins('deletion-request', [['account', user._id]]);
  return 'sent';
}

// ---- The pages ------------------------------------------------------------

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} - سويفورا</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    background: #f4f6fb; font-family: Tahoma, Arial, sans-serif; color: #1f2937; }
  .card { background: #fff; width: 100%; max-width: 460px; margin: 24px; padding: 32px 26px; border-radius: 18px;
    box-shadow: 0 8px 30px rgba(0,0,0,.08); box-sizing: border-box; }
  h1 { font-size: 22px; margin: 0 0 14px; }
  p, li { font-size: 15px; line-height: 1.8; margin: 0 0 10px; color: #4b5563; }
  ol { padding-inline-start: 20px; margin: 0 0 16px; }
  .en { margin-top: 24px; padding-top: 16px; border-top: 1px solid #e3e8ee; text-align: left; }
  .en h2 { font-size: 17px; margin: 0 0 8px; }
  label { display: block; font-weight: bold; margin: 16px 0 6px; }
  input, textarea { width: 100%; box-sizing: border-box; padding: 12px; font-size: 16px; border: 1px solid #cbd5e1;
    border-radius: 10px; font-family: inherit; }
  textarea { min-height: 90px; resize: vertical; }
  button { width: 100%; margin-top: 18px; padding: 14px; font-size: 16px; font-weight: bold; color: #fff;
    background: #dc2626; border: 0; border-radius: 10px; cursor: pointer; font-family: inherit; }
  .note { font-size: 13px; color: #6b7280; margin-top: 14px; }
  .ok { color: #15803d; }
  .bad { color: #b91c1c; }
  .brand { margin-top: 24px; font-size: 14px; color: #9ca3af; text-align: center; }
  a { color: #0e7490; }
</style>
</head>
<body>
<main class="card">
${body}
  <div class="brand">سويفورا</div>
</main>
</body>
</html>`;
}

function formPage(problem = '') {
  return page('طلب حذف الحساب', `
  <h1>طلب حذف حسابك في سويفورا</h1>
  <p>يمكنك طلب حذف حسابك (زبون أو سائق أو متجر) من هذه الصفحة دون التطبيق:</p>
  <ol>
    <li>اكتب البريد الإلكتروني المسجّل في حسابك.</li>
    <li>يصلك على بريدك رابط تأكيد صالح لمدة 24 ساعة.</li>
    <li>افتح الرابط واضغط «تأكيد طلب الحذف».</li>
    <li>يراجع فريق سويفورا الطلب، ثم يُحذف الحساب.</li>
  </ol>
  <p>ويمكنك ذلك أيضاً من التطبيق: «حسابي» ثم «حذف الحساب».</p>
  <p><strong>يُحذف:</strong> الاسم، والبريد، ورقم الهاتف، وصورة الحساب، والعناوين والمواقع المحفوظة، ورسائل المحادثات وصورها، والتقييمات، ووثائق السائق.</p>
  <p><strong>مدة الاحتفاظ:</strong> بعد الموافقة على الحذف تُحفظ بيانات الحساب 3 أشهر (90 يوماً) يمكن خلالها استرجاعه، ثم تُحذف نهائياً. وتبقى سجلات الطلبات والمدفوعات والعمولات دون أي بيانات تدل على صاحبها، لأغراض محاسبية وقانونية. ولا يُحذف الحساب ما دام عليه طلب لم ينتهِ أو مبلغ مستحق للمنصة. التفاصيل في <a href="/privacy">سياسة الخصوصية</a>.</p>
  ${problem ? `<p class="bad">${escapeHtml(problem)}</p>` : ''}
  <form method="post" action="/delete-account">
    <label for="email">البريد الإلكتروني</label>
    <input id="email" name="email" type="email" dir="ltr" autocomplete="email" maxlength="254" required>
    <button type="submit">أرسل رابط التأكيد</button>
  </form>
  <section lang="en" dir="ltr" class="en">
    <h2>Delete your Swifora account</h2>
    <p>Enter the email registered on your account above (customer, driver or store). We email you a confirmation link, valid for 24 hours; open it and press the confirm button. You can also do this in the app: Account, then Delete account. The Swifora team reviews the request, then deletes the account.</p>
    <p><strong>Deleted:</strong> your name, email, phone number, profile photo, addresses and saved locations, chat messages and photos, ratings, and driver documents.</p>
    <p><strong>Retention:</strong> once approved, the account data is kept for 3 months (90 days), during which it can be restored, and is then permanently deleted. Order, payment and commission records are kept with nothing that identifies you, for accounting and legal purposes. An account with an unfinished order or an amount owed to the platform is not deleted until that is settled. See the <a href="/privacy">privacy policy</a>.</p>
  </section>`);
}

const SENT_PAGE = page('تحقق من بريدك', `
  <h1 class="ok">تحقق من بريدك</h1>
  <p>إن كان هناك حساب في سويفورا بهذا البريد، فقد أُرسل إليه رابط تأكيد طلب الحذف. افتحه خلال 24 ساعة واضغط «تأكيد طلب الحذف».</p>
  <p class="note">لم تصلك الرسالة؟ راجع مجلد الرسائل غير المرغوب فيها، أو حاول بعد دقيقتين. ويمكنك التواصل مع الدعم من التطبيق.</p>`);

function confirmPage(token) {
  return page('تأكيد طلب الحذف', `
  <h1>تأكيد طلب حذف الحساب</h1>
  <p>بالضغط على الزر يصل طلب حذف حسابك إلى فريق سويفورا للمراجعة. بعد الموافقة تُحفظ بيانات الحساب 3 أشهر ثم تُحذف نهائياً.</p>
  <form method="post" action="/delete-account/confirm">
    <input type="hidden" name="token" value="${escapeHtml(token)}">
    <label for="reason">لماذا تريد حذف حسابك؟ (اختياري)</label>
    <textarea id="reason" name="reason" maxlength="${REASON_MAX}"></textarea>
    <button type="submit">تأكيد طلب الحذف</button>
  </form>
  <p class="note">غيّرت رأيك؟ أغلق هذه الصفحة ولن يتغير شيء.</p>`);
}

const RESULT_PAGES = Object.freeze({
  sent: page('وصل طلبك', `
  <h1 class="ok">وصل طلب حذف حسابك</h1>
  <p>يراجع فريق سويفورا الطلب، ويحذف الحساب بعد التأكد من أنه ليس عليه طلبات جارية أو مبالغ مستحقة. وإلى أن يتم ذلك يمكنك التراجع عن الطلب من التطبيق: «حسابي» ثم «حذف الحساب».</p>`),
  already: page('طلبك قيد المراجعة', `
  <h1>طلب حذف حسابك قيد المراجعة</h1>
  <p>وصل طلب حذف لحسابك من قبل، ويراجعه فريق سويفورا الآن.</p>`),
  debt: page('على حسابك دين', `
  <h1 class="bad">لا يمكن حذف حسابك الآن</h1>
  <p>على حسابك دين تأمين. ادفعه مع طلبك القادم من التطبيق أو تواصل مع الدعم، ثم اطلب الحذف. المبلغ في التطبيق: «حسابي» ثم «محفظة التأمين».</p>`),
  invalid: page('الرابط غير صالح', `
  <h1 class="bad">الرابط غير صالح أو انتهت مدته</h1>
  <p>يعمل الرابط مرة واحدة فقط ولمدة 24 ساعة. اطلب رابطاً جديداً من <a href="/delete-account">صفحة طلب حذف الحساب</a>.</p>`),
});

function sendPage(res, status, html) {
  res.set('Content-Security-Policy', PAGE_CSP);
  res.set('Cache-Control', 'no-store');
  // The token may be in the address: no other site may see it. same-origin,
  // not no-referrer: with no-referrer the browser sends the form's Origin as
  // "null", and the origin guard (security/originPolicy.js) refuses it.
  res.set('Referrer-Policy', 'same-origin');
  return res.status(status).type('html').send(html);
}

function ipLimiter(prefix, limit) {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `${prefix}:ip:${ipKeyGenerator(typeof req.ip === 'string' && req.ip ? req.ip : 'unknown')}`,
    handler: (req, res) => sendPage(res, 429, page('محاولات كثيرة', `
  <h1 class="bad">محاولات كثيرة</h1>
  <p>حاول مرة أخرى بعد ساعة.</p>`)),
  });
}

function webDeletionRouter() {
  const router = express.Router();
  const sendLimiter = ipLimiter('web-deletion-send', 10);
  const confirmLimiter = ipLimiter('web-deletion-confirm', 30);

  router.get('/', (req, res) => sendPage(res, 200, formPage()));

  router.post('/', sendLimiter, async (req, res) => {
    const email = normalizeMobileEmail(req.body?.email);
    if (!isValidMobileEmail(email)) {
      return sendPage(res, 400, formPage('اكتب بريداً إلكترونياً صحيحاً.'));
    }
    try {
      await sendDeletionLink(email, req);
    } catch (error) {
      logServerError(error, { source: 'web-deletion' });
    }
    return sendPage(res, 200, SENT_PAGE);
  });

  router.get('/confirm', confirmLimiter, async (req, res) => {
    try {
      const token = typeof req.query?.token === 'string' ? req.query.token : '';
      if (!await liveLink(token)) return sendPage(res, 400, RESULT_PAGES.invalid);
      return sendPage(res, 200, confirmPage(token));
    } catch (error) {
      logServerError(error, { source: 'web-deletion' });
      return res.status(500).type('text/plain; charset=utf-8').send('حدث خطأ. حاول بعد قليل.');
    }
  });

  router.post('/confirm', confirmLimiter, async (req, res) => {
    try {
      const status = await confirmDeletion(req.body?.token, req.body?.reason);
      return sendPage(res, { invalid: 400, debt: 409 }[status] || 200, RESULT_PAGES[status]);
    } catch (error) {
      logServerError(error, { source: 'web-deletion' });
      return res.status(500).type('text/plain; charset=utf-8').send('حدث خطأ. حاول بعد قليل.');
    }
  });

  return router;
}

module.exports = {
  LINK_TTL_MS,
  RESEND_COOLDOWN_MS,
  DAILY_SEND_LIMIT,
  confirmDeletion,
  sendDeletionLink,
  setWebDeletionMailerForTests,
  webDeletionRouter,
};
