// «حساب المصاري» (the owner, 2026-12-24): all the platform's money for a
// period, his expenses, withdrawals and additions, and the partners' shares
// (services/moneyAccount.js, moneyEntries.js, moneyShare.js). Mounted at
// /admin/money-account behind the admin session, CSRF and permission checks:
// the owner only.
//   GET  /                       ?range=today|month|lastMonth|all or ?from&to
//   POST /entries                { kind, amount, purpose, purposeText, day, payVia, note, requestId }
//   PUT  /entries/:id            the same fields and { version }
//   POST /entries/:id/cancel     { version }
//   POST /entries/:id/restore    { version }
//   PUT  /share                  { percent, fromDay, ownerName, partnerName, version }
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { moneyAccount } = require('../services/moneyAccount');
const { addEntry, editEntry, setCancelled } = require('../services/moneyEntries');
const { sendMoneyFailure } = require('../services/moneyFailure');
const { saveShare } = require('../services/moneyShare');
const { actorOf } = require('../services/orderEvents');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

/** Answers with what [work] did; the staff log keeps its message and changes. */
const change = (work) => async (req, res) => {
  try {
    const { changes = [], ...done } = await work(req, actorOf(req));
    req.activityStory = { changes, details: [] };
    return res.json({ success: true, ...done });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
};

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const answer = await moneyAccount(req.query);
    if (answer.error) return res.status(400).json({ success: false, message: answer.error });
    return res.json({ success: true, ...answer });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
});

router.post('/entries', change((req, admin) => addEntry({ input: req.body, admin })));
router.put('/entries/:id', change((req, admin) => editEntry({ id: req.params.id, input: req.body, admin })));
router.post('/entries/:id/cancel', change((req, admin) => (
  setCancelled({ id: req.params.id, version: req.body?.version, cancelled: true, admin }))));
router.post('/entries/:id/restore', change((req, admin) => (
  setCancelled({ id: req.params.id, version: req.body?.version, cancelled: false, admin }))));
router.put('/share', change((req, admin) => saveShare({ input: req.body, admin })));

module.exports = router;
