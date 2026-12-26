// المزيد ← الأعطال: the server's errors, grouped (services/serverProblems.js),
// and the emails that did not go out (services/failedMails.js). The owner
// only, behind the admin session and permission checks at /admin/problems.
const express = require('express');
const mongoose = require('mongoose');
const { problemsList, solveProblem } = require('../services/serverProblems');
const { failedMailsList } = require('../services/failedMails');
const { resendFailedMail } = require('../services/failedMailResend');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

const refuse = (res, status, message) => res.status(status).json({ success: false, error: message, message });

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const [server, mails] = await Promise.all([problemsList(), failedMailsList()]);
    return res.json({ ...server, mails });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/server/:id/solved', async (req, res) => {
  try {
    const { state, name } = await solveProblem(req.params.id, req.body?.lastAt);
    if (state === 'missing') return refuse(res, 404, 'هالعطل ما عاد موجود. افتح الشاشة من جديد.');
    if (state === 'changed') return refuse(res, 409, 'صار مرة ثانية بعد ما فتحت الشاشة. افتحها من جديد وشوفه.');
    return res.json({ success: true, message: `انحلّ: ${name}. بيرجع يظهر إذا صار مرة ثانية.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/mails/:id/resend', async (req, res) => {
  try {
    const result = mongoose.isValidObjectId(req.params.id)
      ? await resendFailedMail(req.params.id, req) : { state: 'missing' };
    if (result.state === 'missing') return refuse(res, 404, 'هالإيميل ما عاد هون: وصل أو راح وقته.');
    if (result.state === 'wait') return refuse(res, 429, result.message);
    if (result.state === 'failed') return refuse(res, 502, `${result.name}: ما انبعت هالمرة كمان. السبب مكتوب تحته.`);
    return res.json({
      success: true,
      message: result.state === 'sent'
        ? `انبعت: ${result.name}.`
        : `${result.name}: ما عاد إله لزوم، فما بعتناه وشلناه من هون.`,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
