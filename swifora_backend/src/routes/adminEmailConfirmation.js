// Old accounts' email confirmation in the dashboard (services/oldAccountsEmail.js):
// how many have not confirmed, the owner's day from which they must, and the
// link emailed to one account from its card. Mounted at
// /admin/email-confirmation behind the admin session, CSRF and permission
// checks (settings.view reads; settings.emailConfirmation sets the day and
// sends a link); every change is in the staff activity log.
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const {
  deadlineInput,
  EMAIL_STATE_FIELDS,
  emailStateOf,
  oldAccountsEmailState,
  oldUnconfirmedCounts,
  setOldAccountsDeadline,
} = require('../services/oldAccountsEmail');
const { sendVerificationEmail, messageLinkForAccount } = require('../services/emailVerification');
const { signupContact } = require('../services/signupContact');
const { primaryPhoneOf } = require('../services/phoneNumbers');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

async function payload(state) {
  return {
    deadline: state.deadline ? state.deadline.toISOString() : null,
    counts: await oldUnconfirmedCounts(),
    updatedAt: state.updatedAt,
  };
}

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await payload(await oldAccountsEmailState({ fresh: true })));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/', async (req, res) => {
  try {
    const input = deadlineInput(req.body);
    if (input.error) return res.status(400).json({ success: false, message: input.error });
    const state = await setOldAccountsDeadline(input.deadline);
    return res.json({
      success: true,
      ...(await payload(state)),
      message: state.deadline
        ? 'تم حفظ الموعد. من بدايته، الحساب القديم الذي لم يؤكّد بريده يتصفّح فقط حتى يؤكّده.'
        : 'تم إلغاء الموعد. الحسابات القديمة يُطلب منها التأكيد بلطف فقط، بدون منع.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The confirmation link, emailed to one account (its card's button).
router.post('/send/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const user = mongoose.isValidObjectId(id)
      ? await User.findOne({ _id: id, deleted: { $ne: true }, role: { $in: ['customer', 'provider', 'store'] } })
        .select(`fullName email ${EMAIL_STATE_FIELDS}`)
        .lean()
      : null;
    if (!user) return res.status(404).json({ success: false, message: 'الحساب غير موجود.' });
    if (emailStateOf(user) === 'none') {
      return res.status(409).json({ success: false, message: 'هذا الحساب ما إله إيميل (بيدخل باسم دخول من رقمه)، فما في إشي نأكّده.' });
    }
    if (emailStateOf(user) === 'confirmed') {
      return res.status(409).json({ success: false, message: 'بريد هذا الحساب مؤكَّد من قبل.' });
    }
    const result = await sendVerificationEmail({ email: user.email, name: user.fullName, req });
    if (!result.sent) {
      const status = result.code === 'EMAIL_VERIFICATION_SEND_FAILED' ? 503 : 429;
      return res.status(status).json({ success: false, code: result.code, message: result.error });
    }
    return res.json({ success: true, message: `أُرسل رابط التأكيد إلى ${user.email}. صلاحيته 24 ساعة.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// A confirmation link to send by SMS or WhatsApp from the owner's phone, when
// the email does not arrive (the owner, 2026-12-16). Nothing is sent from
// here; the dashboard opens the message box with the link in the text.
router.post('/message-link/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const user = mongoose.isValidObjectId(id)
      ? await User.findOne({ _id: id, deleted: { $ne: true }, role: { $in: ['customer', 'provider', 'store'] } })
        .select('fullName phoneNumbers role')
        .lean()
      : null;
    if (!user) return res.status(404).json({ success: false, message: 'الحساب غير موجود.' });
    const link = await messageLinkForAccount(user._id, { req, anyUnconfirmed: true });
    if (!link) {
      return res.status(409).json({ success: false, message: 'بريد هذا الحساب مؤكَّد من قبل.' });
    }
    const phone = primaryPhoneOf(user);
    return res.json({
      success: true,
      message: 'جهّزنا رابط تأكيد يعمل مرة واحدة خلال 24 ساعة. ابعته لصاحب الحساب برسالة، وبضغطة عليه يتأكد بريده.',
      contact: { ...signupContact({ name: user.fullName, phone, role: user.role, outcome: 'confirm' }), confirmLink: link },
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
