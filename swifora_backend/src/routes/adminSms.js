// SMS to sign-ups from the owner's phone, in the dashboard's settings
// (services/signupSms.js): the switch, whether the phone is set up on the
// server, and a test message. Mounted at /admin/sms behind the admin
// session, CSRF and permission checks: "settings.view" reads it,
// "settings.sms" switches it and sends a test; every change is in the staff
// activity log (middleware/requireAdminPermission.js).
const express = require('express');
const {
  sendSms,
  setSignupSms,
  signupSmsState,
  smsConfigured,
  toInternational,
} = require('../services/signupSms');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

const TEST_TEXT = 'سويفورا: رسالة تجربة من لوحة التحكم. إذا وصلتك، الرسائل من جوالك شغّالة ✅';

function payload(state) {
  return { enabled: state.enabled, configured: smsConfigured(), updatedAt: state.updatedAt };
}

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(payload(await signupSmsState()));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/', async (req, res) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'قيمة غير صحيحة.' });
    }
    const state = await setSignupSms(req.body.enabled);
    return res.json({
      success: true,
      ...payload(state),
      message: state.enabled
        ? 'تم التشغيل: كل قبول أو رفض لسائق أو متجر بتطلع معه رسالة من جوالك.'
        : 'تم الإيقاف: ما بتطلع رسائل عند القبول أو الرفض.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/test', async (req, res) => {
  try {
    if (!smsConfigured()) {
      return res.status(409).json({ success: false, message: 'الجوال لسا مش مربوط بالسيرفر.' });
    }
    const phone = typeof req.body?.phone === 'string' ? req.body.phone : '';
    if (!toInternational(phone)) {
      return res.status(400).json({ success: false, message: 'اكتب رقم جوال صحيح، مثل 0599123456.' });
    }
    const result = await sendSms({ phone, text: TEST_TEXT });
    if (!result.sent) {
      return res.status(502).json({
        success: false,
        message: 'ما قدرنا نوصل للجوال. تأكد إنه شغّال وعليه إنترنت، وإن تطبيق SMS Gateway شغّال.',
      });
    }
    return res.json({ success: true, message: 'انبعتت رسالة التجربة. إذا ما وصلت خلال دقيقة، افحص تطبيق SMS Gateway على الجوال.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
