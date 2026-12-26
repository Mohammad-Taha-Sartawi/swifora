// POST /api/reps/check { code, governorate, area }: whether a rep's code works
// for the place of a sign-up, asked as it is typed. Public, so guesses are
// few; the sign-up itself asks again (routes/auth.js, routes/stores.js), and
// the approval once more (services/repLinks.js).
const express = require('express');
const { createIpActionLimiter } = require('../security/actionRateLimit');
const { sendInternalServerError } = require('../security/errorResponse');
const { canonicalArea } = require('../services/registrationLocation');
const { repOfCode, shownCode } = require('../services/repCodes');

const router = express.Router();
const checkLimiter = createIpActionLimiter({ prefix: 'rep-code-check', windowMs: 15 * 60 * 1000, limit: 30 });

const text = (value) => (typeof value === 'string' ? value.trim().slice(0, 100) : '');

router.post('/check', checkLimiter, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const governorate = text(req.body?.governorate);
    const { rep, problem } = await repOfCode(req.body?.code, { governorate, area: canonicalArea(governorate, text(req.body?.area)) });
    if (problem) return res.status(400).json(problem);
    return res.json({ ok: true, code: shownCode(rep.code), governorate: rep.governorate, message: `تمام، الكود صحيح لمحافظة ${rep.governorate}.` });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
