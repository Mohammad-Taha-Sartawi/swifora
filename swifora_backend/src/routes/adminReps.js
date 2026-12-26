// «المندوبين» of the dashboard (the owner, 2026-12-25). Seeing is for whoever
// has reps.view, in his own governorates; every change is the owner's.
//   GET  /admin/reps                                the page: every rep and the sums
//   POST /admin/reps                                { name, governorate, driverPercent, storePercent, months }
//   GET  /admin/reps/:id                            one rep: accounts, payments, terms
//   PUT  /admin/reps/:id                            the same fields and { version }
//   POST /admin/reps/:id/stop, /start               { version }
//   POST /admin/reps/:id/link                       { version }: a new private link
//   GET  /admin/reps/:id/candidates?side=&search=   accounts of his governorate without a rep
//   POST /admin/reps/:id/accounts                   { side, accountId }
//   POST /admin/reps/:id/accounts/:linkId/remove    { reason }
//   POST /admin/reps/:id/payments                   { amount, day, payVia, note, left, confirmMore, requestId }
//   POST /admin/reps/:id/payments/:paymentId/undo
//   GET  /admin/reps/:id/statement?month= or ?from=&to=   (and /statement.xlsx, /statement/print)
//   GET  /admin/reps/:id/invoices                   the issued ones
//   POST /admin/reps/:id/invoices                   { month } or { from, to }, { again, requestId }
//   GET  /admin/reps/:id/invoices/:invoiceId        (and /export.xlsx, /print)
// The full contract of each is told in its service.
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { linkBaseUrl } = require('../services/emailVerification');
const { sendMoneyFailure } = require('../services/moneyFailure');
const { actorOf } = require('../services/orderEvents');
const { candidates } = require('../services/repCandidates');
const { repInvoiceDocument, repInvoiceFileName, repInvoiceWorkbook } = require('../services/repInvoiceFile');
const { issueInvoice, listInvoices, openInvoice, readInvoice, repStatement } = require('../services/repInvoices');
const { SIDE_NAMES, addAccount, removeAccount } = require('../services/repLinks');
const { payRep, undoPayment } = require('../services/repPayments');
const { addRep, editRep, renewLink, repById, repDetails, repsList, setStopped } = require('../services/reps');
const displayTime = require('../services/displayTime');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id', 'linkId', 'paymentId', 'invoiceId']);

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A read of the page. */
const show = (read) => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...await read(req) });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
};

/** A change; [story]: what the staff log says beside the message. */
const change = (work) => async (req, res) => {
  try {
    const { story = {}, ...answer } = await work(req, req.body || {}, actorOf(req));
    req.activityStory = { changes: [], details: [], ...story };
    return res.json({ success: true, ...answer });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
};

/** A printed page or an Excel file of a statement or an issued invoice. */
const paper = (read, send) => async (req, res) => {
  try {
    const figures = await read(req);
    const doc = repInvoiceDocument(figures, { timeFormat: req.adminUser?.timeFormat });
    res.set('Cache-Control', 'no-store');
    req.activityStory = { changes: [], details: [{ key: 'document', label: 'شو طلع', value: `${doc.title} · ${doc.number} · ${doc.about}` }] };
    return await send(res, doc, figures);
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
};
const print = (res, doc) => res.render('rep-invoice-print', { doc, time: displayTime });
const excel = (res, doc, figures) => res.type(XLSX)
  .set('Content-Disposition', `attachment; filename="${repInvoiceFileName(figures)}"`)
  .send(repInvoiceWorkbook(doc));

const detail = (label, value) => ({ key: label, label, value: String(value) });
// Whose account it was, not shown (services/staffActivity.js): the line is of
// the rep, and names a driver whose name goes when he is deleted for good
// (services/staffRequestPurge.js forgetFormLines).
const about = (userId) => ({ key: 'userId', label: 'userId', value: String(userId) });

router.get('/', show((req) => repsList({ base: linkBaseUrl(req) })));
router.post('/', change((req, input, admin) => addRep({ input, admin })));
router.get('/:id', show((req) => repDetails(req.params.id, { base: linkBaseUrl(req) })));
router.put('/:id', change(async (req, input, admin) => {
  const { changes, ...answer } = await editRep({ id: req.params.id, input, admin });
  return { ...answer, story: { changes } };
}));
router.post('/:id/stop', change((req, { version }, admin) => setStopped({ id: req.params.id, version, stopped: true, admin })));
router.post('/:id/start', change((req, { version }, admin) => setStopped({ id: req.params.id, version, stopped: false, admin })));
router.post('/:id/link', change((req, { version }) => renewLink({ id: req.params.id, version, base: linkBaseUrl(req) })));

router.get('/:id/candidates', show(async (req) => ({
  accounts: await candidates({ rep: await repById(req.params.id), side: req.query.side, search: req.query.search }),
})));
router.post('/:id/accounts', change(async (req, { side, accountId }, admin) => {
  const { rep, name, userId, ...answer } = await addAccount({ repId: req.params.id, side: String(side || ''), accountId, admin });
  return { ...answer, story: { details: [detail('الحساب', `${SIDE_NAMES[side]} ${name}`), about(userId)] } };
}));
router.post('/:id/accounts/:linkId/remove', change(async (req, { reason }, admin) => {
  const { link, message } = await removeAccount({ repId: req.params.id, linkId: req.params.linkId, reason, admin });
  return { message, story: { details: [detail('الحساب', `${SIDE_NAMES[link.side]} ${link.name}`), detail('السبب', link.ended.reason), about(link.userId)] } };
}));

router.post('/:id/payments', change((req, input, admin) => payRep({ id: req.params.id, input, admin })));
router.post('/:id/payments/:paymentId/undo', change((req, input, admin) => undoPayment({ repId: req.params.id, paymentId: req.params.paymentId, admin })));

const statementOf = (req) => repStatement(req.params.id, req.query);
router.get('/:id/statement', show(statementOf));
router.get('/:id/statement.xlsx', paper(statementOf, excel));
router.get('/:id/statement/print', paper(statementOf, print));

const invoiceOf = (req) => readInvoice(req.params.id, req.params.invoiceId);
router.get('/:id/invoices', show(async (req) => ({ invoices: await listInvoices(req.params.id) })));
router.post('/:id/invoices', change((req, input, admin) => issueInvoice({ id: req.params.id, input, admin })));
router.get('/:id/invoices/:invoiceId', show((req) => openInvoice(req.params.id, req.params.invoiceId)));
router.get('/:id/invoices/:invoiceId/export.xlsx', paper(invoiceOf, excel));
router.get('/:id/invoices/:invoiceId/print', paper(invoiceOf, print));

module.exports = router;
