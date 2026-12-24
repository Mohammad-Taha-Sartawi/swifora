// The last day of the old driver apps («رمز الاستلام»), for the owner only:
// when it is, how many drivers it touches, and putting it off, stopping it or
// starting it again (services/codeDeadlineSettings.js). Mounted at
// /admin/code-deadline behind the admin session, CSRF and permission checks.
const express = require('express');
const {
  DeadlineError,
  MAX_AHEAD_DAYS,
  changeDeadline,
  daysLeft,
  deadlineState,
  driverAppCounts,
} = require('../services/codeDeadlineSettings');
const { formatDate } = require('../services/displayTime');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

async function payload(state) {
  return {
    enabled: state.enabled,
    deadline: state.deadline ? state.deadline.toISOString() : null,
    passed: Boolean(state.deadline) && state.deadline <= new Date(),
    daysLeft: state.deadline ? daysLeft(state.deadline) : null,
    maxAheadDays: MAX_AHEAD_DAYS,
    drivers: await driverAppCounts(),
  };
}

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await payload(await deadlineState()));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

function doneMessage(action, { state, told }, tell) {
  if (action === 'stop') return 'توقّف الإلزام: كل السائقين بيقدّموا عروض، حتى اللي نسختهم قديمة.';
  const day = formatDate(state.deadline);
  const said = action === 'start' ? `اشتغل الإلزام من جديد، والموعد ${day}.` : `تأجّل الموعد إلى ${day}.`;
  return tell ? `${said} وصل الخبر لـ ${told} سائق.` : said;
}

router.put('/', async (req, res) => {
  try {
    const { action, day, seen } = req.body || {};
    const tell = req.body?.tell === true;
    const result = await changeDeadline({ action, day, seen, tell, io: req.app.get('io') });
    return res.json({ success: true, ...(await payload(result.state)), message: doneMessage(action, result, tell) });
  } catch (err) {
    if (err instanceof DeadlineError) return res.status(err.status).json({ success: false, message: err.message });
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
