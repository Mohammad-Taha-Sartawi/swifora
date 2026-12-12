// Runs after requireAdminSession on every dashboard request: refuses what
// the account's permissions do not allow (services/adminPermissions.js) and
// logs every change, and a few sensitive reads, to the staff activity log.
const {
  adminCan,
  requiredPermission,
  ruleFor,
} = require('../services/adminPermissions');
const { logOnFinish, snapshot } = require('../services/staffActivity');
const { StaffRequestError, matchFor, requireApproval } = require('../services/staffRequests');

const DENIED_MESSAGE = 'أنت غير مخوّل للقيام بهذا الإجراء.';
const PASSWORD_CHANGE_MESSAGE = 'يجب تغيير كلمة المرور المؤقتة أولاً.';
const TWO_FACTOR_MESSAGE = 'يجب تفعيل المصادقة الثنائية أولاً.';

function fullPathOf(req) {
  const path = `${req.baseUrl || ''}${req.path || ''}`.replace(/\/+$/, '');
  return path || '/';
}

function refuse(req, res, status, message, code) {
  res.set('Cache-Control', 'no-store');
  const wantsPage = req.method === 'GET'
    && typeof req.accepts === 'function'
    && req.accepts(['json', 'html']) === 'html';
  if (wantsPage) {
    return res
      .status(status)
      .type('html')
      .send(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>غير مسموح</title><body><p>${message}</p></body></html>`);
  }
  return res.status(status).json({ success: false, message, code });
}

async function requireAdminPermission(req, res, next) {
  try {
    const admin = req.adminUser;
    if (!admin) return refuse(req, res, 403, DENIED_MESSAGE, 'ADMIN_PERMISSION_DENIED');

    const matched = ruleFor(req.method, fullPathOf(req));
    const permission = requiredPermission(matched);
    const changes = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';

    if (admin.mustChangePassword && permission !== 'always') {
      return refuse(req, res, 403, PASSWORD_CHANGE_MESSAGE, 'ADMIN_PASSWORD_CHANGE_REQUIRED');
    }

    // Two-factor sign-in is required: nothing else until it is turned on.
    if (admin.mustSetupTwoFactor && permission !== 'always') {
      return refuse(req, res, 403, TWO_FACTOR_MESSAGE, 'ADMIN_TWO_FACTOR_REQUIRED');
    }

    if (!adminCan(admin, permission)) {
      // A refused attempt, to change or to open, is worth knowing about
      // (repeats within a few minutes are logged once).
      logOnFinish(req, res, { matched, permission, before: null, denied: true });
      return refuse(req, res, 403, DENIED_MESSAGE, 'ADMIN_PERMISSION_DENIED');
    }

    req.adminPermission = { matched, permission };

    // A sensitive action: a staff member needs the owner's approval of this
    // exact action (services/staffRequests.js); the owner goes on.
    const approval = matched?.rule?.approval;
    if (approval && !admin.isOwner) {
      let match;
      try {
        match = await matchFor(approval, req, matched.params || {});
      } catch (error) {
        if (!(error instanceof StaffRequestError)) throw error;
        return res.status(error.status).json({ success: false, message: error.message, code: error.code });
      }
      if (!await requireApproval(req, res, approval, match)) return undefined;
    }

    if ((changes && !matched?.rule?.quiet) || matched?.rule?.log) {
      const [kind, param] = matched?.rule?.target || [];
      const id = kind && param !== 'created' ? matched.params[param] : '';
      const before = changes && id ? await snapshot(kind, id) : null;
      logOnFinish(req, res, { matched, permission, before });
    }

    return next();
  } catch (error) {
    return next(error);
  }
}

requireAdminPermission.DENIED_MESSAGE = DENIED_MESSAGE;
requireAdminPermission.PASSWORD_CHANGE_MESSAGE = PASSWORD_CHANGE_MESSAGE;
requireAdminPermission.TWO_FACTOR_MESSAGE = TWO_FACTOR_MESSAGE;
requireAdminPermission.fullPathOf = fullPathOf;

module.exports = requireAdminPermission;
