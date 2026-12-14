// «طلبات الموظفين»: a staff member asks the owner for a sensitive action,
// or for anything their permissions do not allow, and the owner approves or
// rejects it (services/staffRequests.js, services/permissionRequests.js).
// An approved action runs right away (services/staffRequestRunner.js). The
// staff member hears the decision («staff_request_decided»). Every call here
// is in the staff activity log, with a readable message.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const {
  APPROVAL_HOURS,
  StaffRequestError,
  cancelRequest,
  createRequest,
  decideRequest,
  finishAction,
  listRequests,
  myRequests,
  pendingCount,
  present,
} = require('../services/staffRequests');

const router = express.Router();

function failure(res, error) {
  if (error instanceof StaffRequestError) {
    return res.status(error.status).json({ success: false, message: error.message, code: error.code });
  }
  return sendInternalServerFailure(res, error);
}

// The owner's dashboard updates its list and badge.
function tellOwners(req) {
  try {
    req.app.get('io')?.to('owners').emit('staff_requests', {});
  } catch (_) {
    // The page catches up on its next load.
  }
}

// The staff member's dashboard says what the owner decided.
function tellStaff(req, request) {
  try {
    req.app.get('io')?.to(`admin:${request.adminId}`).emit('staff_request_decided', present(request));
  } catch (_) {
    // Their requests list shows it on the next load.
  }
}

/** The owner's decision, in words (the log, and the owner's own alert). */
function decisionMessage(request) {
  const who = request.adminName || 'موظف';
  if (request.status === 'rejected') {
    return `رفض المدير طلب ${who}: ${request.summary}${request.decisionNote ? ` ملاحظة المدير: ${request.decisionNote}` : ''}`;
  }
  if (request.kind === 'view') {
    return `قبل المدير طلب ${who}: ${request.summary}`;
  }
  if (request.kind === 'action' && request.status === 'used') {
    return `قبل المدير طلب ${who} ونُفِّذ: ${request.summary}${request.result?.message ? ` النتيجة: ${request.result.message}` : ''}`;
  }
  if (request.kind === 'action' && request.status === 'failed') {
    return `قبل المدير طلب ${who} لكن تعذّر تنفيذه: ${request.summary}${request.result?.message ? ` السبب: ${request.result.message}` : ''}`;
  }
  return `قبل المدير طلب ${who}: ${request.summary} (يستطيع تنفيذه مرة واحدة خلال ${APPROVAL_HOURS} ساعة)`;
}

router.get('/', async (req, res) => {
  try {
    const status = req.query.status === 'pending' ? 'pending' : '';
    res.json({ success: true, requests: await listRequests({ status }) });
  } catch (error) {
    failure(res, error);
  }
});

router.get('/count', async (req, res) => {
  try {
    res.json({ success: true, count: await pendingCount() });
  } catch (error) {
    failure(res, error);
  }
});

router.get('/mine', async (req, res) => {
  try {
    res.json({ success: true, requests: await myRequests(req.adminUser) });
  } catch (error) {
    failure(res, error);
  }
});

router.post('/', async (req, res) => {
  try {
    const { request, existing } = await createRequest(req.adminUser, req.body || {});
    if (!existing) tellOwners(req);
    res.json({
      success: true,
      existing,
      request: present(request),
      // For the staff activity log.
      message: existing
        ? `طلب مكرر (ما زال بانتظار المدير): ${request.summary}`
        : `طلب من المدير الموافقة على: ${request.summary}${request.reason ? ` السبب: ${request.reason}` : ''}`,
    });
  } catch (error) {
    failure(res, error);
  }
});

router.post('/:id/approve', async (req, res) => {
  try {
    let request = await decideRequest(req.adminUser, req.params.id, { approve: true, note: req.body?.note });
    // A change kept by the server: it runs now, as the staff member asked it.
    if (request.kind === 'action' && request.status === 'using') {
      // eslint-disable-next-line global-require
      const { runApprovedAction } = require('../services/staffRequestRunner');
      let result;
      try {
        result = await runApprovedAction(req.app, request);
      } catch (error) {
        console.error('Approved staff request failed:', String(error?.message || error).split('\n')[0]);
        result = { ok: false, statusCode: 0, message: 'حدث خطأ في الخادم أثناء التنفيذ.' };
      }
      request = await finishAction(request, result);
    }
    tellOwners(req);
    tellStaff(req, request);
    res.json({
      success: true,
      request: present(request),
      message: decisionMessage(request),
    });
  } catch (error) {
    failure(res, error);
  }
});

router.post('/:id/reject', async (req, res) => {
  try {
    const request = await decideRequest(req.adminUser, req.params.id, { approve: false, note: req.body?.note });
    tellOwners(req);
    tellStaff(req, request);
    res.json({
      success: true,
      request: present(request),
      message: decisionMessage(request),
    });
  } catch (error) {
    failure(res, error);
  }
});

router.post('/:id/cancel', async (req, res) => {
  try {
    const request = await cancelRequest(req.adminUser, req.params.id);
    tellOwners(req);
    res.json({ success: true, request: present(request), message: `ألغى الموظف طلبه: ${request.summary}` });
  } catch (error) {
    failure(res, error);
  }
});

module.exports = router;
