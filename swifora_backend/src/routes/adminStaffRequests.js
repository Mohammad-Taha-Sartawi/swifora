// «طلبات الموظفين»: a staff member asks the owner for a sensitive action,
// the owner approves or rejects it (services/staffRequests.js). Every call
// here is in the staff activity log, with a readable message.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const {
  APPROVAL_HOURS,
  StaffRequestError,
  cancelRequest,
  createRequest,
  decideRequest,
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
        : `طلب من المدير الموافقة على: ${request.summary} السبب: ${request.reason}`,
    });
  } catch (error) {
    failure(res, error);
  }
});

router.post('/:id/approve', async (req, res) => {
  try {
    const request = await decideRequest(req.adminUser, req.params.id, { approve: true, note: req.body?.note });
    tellOwners(req);
    res.json({
      success: true,
      request: present(request),
      message: `قبل المدير طلب ${request.adminName || 'موظف'}: ${request.summary} (يستطيع تنفيذه مرة واحدة خلال ${APPROVAL_HOURS} ساعة)`,
    });
  } catch (error) {
    failure(res, error);
  }
});

router.post('/:id/reject', async (req, res) => {
  try {
    const request = await decideRequest(req.adminUser, req.params.id, { approve: false, note: req.body?.note });
    tellOwners(req);
    res.json({
      success: true,
      request: present(request),
      message: `رفض المدير طلب ${request.adminName || 'موظف'}: ${request.summary}${request.decisionNote ? ` ملاحظة المدير: ${request.decisionNote}` : ''}`,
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
