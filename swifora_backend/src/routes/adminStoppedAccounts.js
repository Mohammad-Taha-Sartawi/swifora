// GET /admin/stopped-accounts?role=&kind=&search=&page= : «المجمّدين
// والمحظورين» (services/stoppedAccounts.js). Open to whoever may see one kind
// of account, and shows those kinds only; what is money is said only to who
// may see money.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { adminCan } = require('../services/adminPermissions');
const { pageRequest } = require('../services/listPage');
const { canSeeMoney } = require('../services/moneyVisibility');
const { KINDS, ROLES, stoppedAccountsPage } = require('../services/stoppedAccounts');

const router = express.Router();
const SEARCH_MAX = 100;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

router.get('/', async (req, res) => {
  try {
    const allowed = Object.keys(ROLES).filter((role) => adminCan(req.adminUser, ROLES[role]));
    const role = text(req.query.role);
    const kind = text(req.query.kind);
    if (allowed.length === 0 || (role && !allowed.includes(role))) {
      return res.status(403).json({ success: false, message: 'أنت غير مخوّل لعرض هالحسابات.' });
    }
    const seesMoney = canSeeMoney(req.adminUser);
    if (kind && (!KINDS.includes(kind) || kind === (seesMoney ? 'held' : 'dues'))) {
      return res.status(400).json({ success: false, message: 'اختار نوع من القائمة.' });
    }
    const page = await stoppedAccountsPage({
      roles: role ? [role] : allowed,
      kind,
      search: text(req.query.search).slice(0, SEARCH_MAX),
      seesMoney,
      paging: pageRequest(req.query),
    });
    return res.json({ success: true, roles: allowed, ...page });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
