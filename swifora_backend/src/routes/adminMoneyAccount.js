// «حساب المصاري» (the owner, 2026-12-24): all the platform's money for a
// period, his expenses, withdrawals and additions, the partners' shares, the
// months he closed and the file for the accountant (services/moneyAccount.js,
// moneyEntries.js, moneyRules.js, moneyShare.js, moneyMonths.js,
// moneyAccountFile.js). Mounted at /admin/money-account behind the admin
// session, CSRF and permission checks: the owner only.
//   GET  /                       ?range=today|month|lastMonth|all, ?month=2026-11 or ?from&to
//   GET  /export.xlsx            the same period, as an Excel file
//   GET  /print                  the same period, as a page to print
//   POST /entries                { kind, amount, purpose, purposeText, day, payVia, note, requestId, monthly }
//   PUT  /entries/:id            the same fields and { version }
//   POST /entries/:id/cancel     { version }
//   POST /entries/:id/restore    { version }
//   PUT  /rules/:id              { amount, purpose, purposeText, payVia, note, dayOfMonth, version }
//   POST /rules/:id/stop         { version }
//   POST /months/:month/close    { check }
//   POST /months/:month/open     { version }
//   PUT  /share                  { percent, fromDay, ownerName, partnerName, version }
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const time = require('../services/displayTime');
const { moneyAccount } = require('../services/moneyAccount');
const { fileName, moneyDocument, moneyWorkbook } = require('../services/moneyAccountFile');
const { addEntry, editEntry, setCancelled } = require('../services/moneyEntries');
const { sendMoneyFailure } = require('../services/moneyFailure');
const { closeMonth, openMonth } = require('../services/moneyMonths');
const { addMonthlyExpense, editRule, stopRule } = require('../services/moneyRules');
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

/** The period of the page as a file or a printed page; the staff log says which. */
const paper = (send) => async (req, res) => {
  try {
    const now = new Date();
    const answer = await moneyAccount(req.query, now, { allEntries: true });
    if (answer.error) return res.status(400).json({ success: false, message: answer.error });
    const doc = moneyDocument(answer, { now, timeFormat: req.adminUser?.timeFormat });
    req.activityStory = { changes: [], details: [{ key: 'period', label: 'الفترة', value: doc.period }] };
    res.set('Cache-Control', 'no-store');
    return await send(res, doc, answer);
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
};

router.get('/export.xlsx', paper((res, doc, answer) => {
  res.set('Content-Disposition', `attachment; filename="${fileName(answer)}"`);
  return res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(moneyWorkbook(doc));
}));
router.get('/print', paper((res, doc) => res.render('money-account-print', { doc, time })));

router.post('/entries', change((req, admin) => (
  (req.body?.monthly === true && req.body.kind === 'expense' ? addMonthlyExpense : addEntry)({ input: req.body, admin }))));
router.put('/entries/:id', change((req, admin) => editEntry({ id: req.params.id, input: req.body, admin })));
router.post('/entries/:id/cancel', change((req, admin) => (
  setCancelled({ id: req.params.id, version: req.body?.version, cancelled: true, admin }))));
router.post('/entries/:id/restore', change((req, admin) => (
  setCancelled({ id: req.params.id, version: req.body?.version, cancelled: false, admin }))));
router.put('/rules/:id', change((req, admin) => editRule({ id: req.params.id, input: req.body, admin })));
router.post('/rules/:id/stop', change((req, admin) => stopRule({ id: req.params.id, version: req.body?.version, admin })));
router.post('/months/:month/close', change((req, admin) => closeMonth({ month: req.params.month, check: req.body?.check, admin })));
router.post('/months/:month/open', change((req, admin) => openMonth({ month: req.params.month, version: req.body?.version, admin })));
router.put('/share', change((req, admin) => saveShare({ input: req.body, admin })));

module.exports = router;
