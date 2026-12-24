// «طلبات مرفوضة» (services/refusedSignups.js):
//   GET  /admin/refused-signups?role=&search=&page=   shows the kinds this
//        account may see (drivers' sign-ups, stores' sign-ups);
//   POST /admin/refused-signups/drivers/:id/return, …/stores/:id/return
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { adminCan } = require('../services/adminPermissions');
const { pageRequest } = require('../services/listPage');
const { KINDS, RefusedSignupError, refusedSignupsPage, returnRefusedSignup } = require('../services/refusedSignups');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);
const SEARCH_MAX = 100;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

router.get('/', async (req, res) => {
  try {
    const allowed = Object.keys(KINDS).filter((role) => adminCan(req.adminUser, KINDS[role].view));
    const role = text(req.query.role);
    if (allowed.length === 0 || (role && !allowed.includes(role))) {
      return res.status(403).json({ success: false, message: 'أنت غير مخوّل لعرض هالطلبات.' });
    }
    const page = await refusedSignupsPage({
      roles: role ? [role] : allowed,
      search: text(req.query.search).slice(0, SEARCH_MAX),
      paging: pageRequest(req.query),
    });
    return res.json({ success: true, roles: allowed, ...page });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

const goBack = (role) => async (req, res) => {
  try {
    const result = await returnRefusedSignup({ id: req.params.id, role, admin: req.adminUser });
    return res.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof RefusedSignupError) return res.status(err.status).json({ success: false, message: err.message });
    if (err?.code === 11000) return res.status(409).json({ success: false, message: 'إله طلب انضمام جديد بيستنى. حدّث الصفحة.' });
    return sendInternalServerFailure(res, err);
  }
};
router.post('/drivers/:id/return', goBack('provider'));
router.post('/stores/:id/return', goBack('store'));

module.exports = router;
