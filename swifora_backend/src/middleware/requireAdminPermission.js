// Runs after requireAdminSession on every dashboard request: refuses what
// the account's permissions do not allow (services/adminPermissions.js) and
// logs every change, and a few sensitive reads, to the staff activity log.
// A staff member may ask the owner for what it refuses
// (services/permissionRequests.js).
const {
  adminCan,
  requiredPermission,
  ruleFor,
} = require('../services/adminPermissions');
const { NEEDS_YES_MESSAGE, actionNeedsYes, kindNeedsYes } = require('../services/approvalRules');
const { placeGate } = require('../services/routePlaces');
const { logOnFinish, snapshot } = require('../services/staffActivity');
const { StaffRequestError, matchFor, requireApproval } = require('../services/staffRequests');
const {
  DENIED_MESSAGE,
  OWNER_REQUEST_HEADER,
  denyOrAsk,
  isChange,
  refuse,
  withViewGrants,
} = require('../services/permissionRequests');

const PASSWORD_CHANGE_MESSAGE = 'يجب تغيير كلمة المرور المؤقتة أولاً.';
const TWO_FACTOR_MESSAGE = 'يجب تفعيل المصادقة الثنائية أولاً.';

function fullPathOf(req) {
  const path = `${req.baseUrl || ''}${req.path || ''}`.replace(/\/+$/, '');
  return path || '/';
}

async function requireAdminPermission(req, res, next) {
  try {
    let admin = req.adminUser;
    if (!admin) return refuse(req, res, 403, DENIED_MESSAGE, 'ADMIN_PERMISSION_DENIED');

    const matched = ruleFor(req.method, fullPathOf(req));
    const permission = requiredPermission(matched);
    const changes = isChange(req.method);

    if (admin.mustChangePassword && permission !== 'always') {
      return refuse(req, res, 403, PASSWORD_CHANGE_MESSAGE, 'ADMIN_PASSWORD_CHANGE_REQUIRED');
    }

    // Two-factor sign-in is required: nothing else until it is turned on.
    if (admin.mustSetupTwoFactor && permission !== 'always') {
      return refuse(req, res, 403, TWO_FACTOR_MESSAGE, 'ADMIN_TWO_FACTOR_REQUIRED');
    }

    // A member of some governorates only: what is not his is not there,
    // before anything can be asked of the owner, and also when an action the
    // owner approved runs later (services/routePlaces.js).
    const place = await placeGate(admin, matched, req);
    if (place.refusal) {
      logOnFinish(req, res, { matched, permission, before: null, denied: true });
      return refuse(req, res, place.refusal.status, place.refusal.message, place.refusal.code);
    }

    // Reading: what the owner let this staff member see for now counts as
    // a permission (for this request, and for the route's own checks).
    if (!changes && !admin.isOwner && !req.staffRun) {
      admin = await withViewGrants(admin);
      req.adminUser = admin;
    }

    if (!adminCan(admin, permission)) {
      // A refused attempt, to change or to open, is worth knowing about
      // (repeats within a few minutes are logged once).
      // (A request sent to the owner is always logged.)
      const asked = req.get?.(OWNER_REQUEST_HEADER) === '1';
      logOnFinish(req, res, { matched, permission, before: null, denied: true, asked });
      return denyOrAsk(req, res, { matched, permission });
    }
    admin = req.adminUser;

    req.adminPermission = { matched, permission };

    // A sensitive action: a staff member needs the owner's approval of this
    // exact action (services/staffRequests.js), while it is on his list
    // (services/approvalRules.js); the owner goes on. (One he just approved
    // runs as req.staffRun.)
    const approval = matched?.rule?.approval;
    const asksOwner = !admin.isOwner && !req.staffRun;
    if (approval && asksOwner && await kindNeedsYes(admin, approval, () => matchFor(approval, req, matched.params || {}))) {
      let match;
      try {
        match = await matchFor(approval, req, matched.params || {});
      } catch (error) {
        if (!(error instanceof StaffRequestError)) throw error;
        return res.status(error.status).json({ success: false, message: error.message, code: error.code });
      }
      if (!await requireApproval(req, res, approval, match)) return undefined;
    }
    // An action the owner added to that list: the press becomes a request.
    if (changes && !approval && asksOwner && await actionNeedsYes(admin, matched, { method: req.method, path: req.originalUrl })) {
      if (req.get?.(OWNER_REQUEST_HEADER) === '1') logOnFinish(req, res, { matched, permission, before: null, asked: true });
      return denyOrAsk(req, res, { matched, permission, message: NEEDS_YES_MESSAGE, byRule: true });
    }

    if ((changes && !matched?.rule?.quiet) || matched?.rule?.log) {
      const [kind, param] = matched?.rule?.target || [];
      const id = kind && param !== 'created' ? matched.params[param] : '';
      const before = changes && id ? await snapshot(kind, id) : null;
      logOnFinish(req, res, { matched, permission, before });
    }

    return place.run(next);
  } catch (error) {
    return next(error);
  }
}

requireAdminPermission.DENIED_MESSAGE = DENIED_MESSAGE;
requireAdminPermission.PASSWORD_CHANGE_MESSAGE = PASSWORD_CHANGE_MESSAGE;
requireAdminPermission.TWO_FACTOR_MESSAGE = TWO_FACTOR_MESSAGE;
requireAdminPermission.fullPathOf = fullPathOf;

module.exports = requireAdminPermission;
