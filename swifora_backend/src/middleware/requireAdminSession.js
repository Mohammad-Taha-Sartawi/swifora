const Admin = require('../models/Admin');
const mongoose = require('mongoose');
const {
  ADMIN_SESSION_COOKIE,
} = require('./adminSession');
const {
  isActiveAdminAccount,
  adminSessionVersionMatches,
  mustSetupTwoFactor,
} = require('../services/adminAccounts');
const { PERMISSIONS_VERSION, permissionsOf } = require('../services/permissionVersions');
const adminDevices = require('../services/adminDevices');
const { outsideWork } = require('../services/staffWorkTime');

// Longest an admin stays signed in, counted from sign-in.
const ADMIN_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
// Signed out after this long without the person using the dashboard.
const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
// A device saved at sign-in («احفظ هذا الجهاز»; the owner, 2026-12-16;
// 7 days since 2026-12-18): open 7 days from sign-in, and not signed out
// for being idle. Then a new sign-in (with its two-factor code) for
// another 7 days.
const REMEMBERED_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** How long [sessionAdmin] lives: { maxAgeMs, idleMs } (idleMs null: no idle sign-out). */
function adminSessionLimits(sessionAdmin) {
  return sessionAdmin?.remembered === true
    ? { maxAgeMs: REMEMBERED_SESSION_MAX_AGE_MS, idleMs: null }
    : { maxAgeMs: ADMIN_SESSION_MAX_AGE_MS, idleMs: ADMIN_IDLE_TIMEOUT_MS };
}

/** For the dashboard page (main.js): a saved device, and when the session ends (ms). */
function adminSessionView(sessionAdmin) {
  const loginAt = Number(sessionAdmin?.loginAt);
  return {
    remembered: sessionAdmin?.remembered === true,
    endsAt: Number.isFinite(loginAt) && loginAt > 0 ? loginAt + adminSessionLimits(sessionAdmin).maxAgeMs : 0,
  };
}
// The last activity is saved when it moved on by at least this much.
const ACTIVITY_SAVE_STEP_MS = 60 * 1000;
// The dashboard sends how long its user has been away (main.js); its own
// background refreshes therefore do not count as activity.
const IDLE_HEADER = 'x-admin-idle-seconds';

/**
 * A page the person opened in the browser (an address, a link, a form),
 * as opposed to a request made by the page's own code.
 */
function isPageNavigation(req) {
  const header = (name) => (typeof req.get === 'function' ? String(req.get(name) || '') : '');
  const mode = header('sec-fetch-mode').toLowerCase();
  if (mode) return mode === 'navigate';
  // Browsers without Sec-Fetch-*: a GET for an HTML page.
  return String(req.method || 'GET').toUpperCase() === 'GET'
    && /text\/html/i.test(header('accept'));
}

/**
 * When the person last used the dashboard, as this request reports it; 0
 * when it says nothing about that. The dashboard's own requests report the
 * idle time (main.js); opening a page is use. A request with neither (a
 * script holding the cookie) does not keep the session alive.
 */
function reportedActivityAt(req, now) {
  const raw = typeof req.get === 'function' ? req.get(IDLE_HEADER) : undefined;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return isPageNavigation(req) ? now : 0;
  }
  // Only a plain count of seconds, as main.js sends: anything else says
  // nothing about use, so it no longer keeps the session alive (2026-12-18).
  if (!/^\d{1,9}$/.test(String(raw).trim())) return 0;
  const seconds = Number(String(raw).trim());
  return now - Math.min(seconds, ADMIN_SESSION_MAX_AGE_MS / 1000) * 1000;
}

function isAdminSession(req) {
  return req.session?.admin?.id
    && req.session.admin.role === 'admin';
}

async function loadAdminById(id) {
  return Admin.findOne({
    _id: id,
    role: 'admin',
    status: 'active',
    deleted: { $ne: true },
  })
    .select('_id email fullName role status deleted sessionVersion timeFormat isOwner permissions permissionsVersion governorates mustChangePassword adminTotpEnabled signedIn signedOutBefore workHours lastWorkDay alertsOff quietHours approvalExempt')
    .lean();
}

function isApiRequest(req) {
  const path = String(req.originalUrl || '');

  return path.startsWith('/api/')
    || path.startsWith('/admin/api/');
}

function rejectAdminSession(req, res, reason = 'invalid') {
  const adminId = req.session?.admin?.id;
  const io = req.app?.get?.('io');

  if (io && adminId) {
    // One browser signed out from the list: the account's others stay open.
    const room = reason === 'signed-out' ? adminDevices.roomOf(adminDevices.sessionKey(req.sessionID)) : `admin:${adminId}`;
    io.in(room).disconnectSockets(true);
  }

  if (req.session && typeof req.session.destroy === 'function') {
    req.session.destroy(() => {});
  }

  if (typeof res.clearCookie === 'function') {
    res.clearCookie(ADMIN_SESSION_COOKIE);
  }

  if (typeof res.set === 'function') {
    res.set('Cache-Control', 'no-store');
  }

  if (isApiRequest(req)) {
    return res.status(401).json({
      error: 'Unauthorized',
      code: reason === 'idle' ? 'ADMIN_SESSION_IDLE' : 'ADMIN_SESSION_INVALID',
    });
  }

  // The sign-in page says why (routes/adminAuth.js).
  return res.redirect(['idle', 'hours', 'ended'].includes(reason) ? `/admin/login?reason=${reason}` : '/admin/login');
}

function createRequireAdminSession({
  loadAdmin = loadAdminById,
  clock = Date.now,
  noteSession = loadAdmin === loadAdminById ? adminDevices.noteSession : null,
} = {}) {
  return async function requireAdminSession(req, res, next) {
    // A request the owner approved, run by the server itself as the staff
    // member (services/staffRequestRunner.js; never set from a browser).
    if (req.staffRun && req.adminUser) return next();

    const sessionAdmin = req.session?.admin;

    if (!isAdminSession(req)) {
      return rejectAdminSession(req, res);
    }

    if (!mongoose.isValidObjectId(sessionAdmin.id)) {
      return rejectAdminSession(req, res);
    }

    // A session lives at most ADMIN_SESSION_MAX_AGE_MS from sign-in, however
    // often it is used: a stolen cookie cannot be kept alive forever.
    // Sessions from before this rule get their clock started now.
    const now = clock();
    const limits = adminSessionLimits(sessionAdmin);
    const loginAt = Number(sessionAdmin.loginAt);
    if (!Number.isFinite(loginAt) || loginAt <= 0) {
      sessionAdmin.loginAt = now;
    } else if (now - loginAt > limits.maxAgeMs) {
      return rejectAdminSession(req, res);
    }

    // Left unused for ADMIN_IDLE_TIMEOUT_MS: signed out, so a dashboard
    // left open on an unattended computer does not stay usable.
    let lastActiveAt = Number(sessionAdmin.lastActiveAt);
    if (!Number.isFinite(lastActiveAt) || lastActiveAt <= 0) {
      lastActiveAt = now;
      sessionAdmin.lastActiveAt = now;
    } else if (limits.idleMs !== null && now - lastActiveAt > limits.idleMs) {
      return rejectAdminSession(req, res, 'idle');
    }
    const activityAt = Math.min(reportedActivityAt(req, now), now);
    const used = activityAt - lastActiveAt >= ACTIVITY_SAVE_STEP_MS;
    if (used) {
      sessionAdmin.lastActiveAt = activityAt;
    }

    try {
      const admin = await loadAdmin(sessionAdmin.id);

      if (
        !isActiveAdminAccount(admin)
        || !adminSessionVersionMatches(
          admin,
          sessionAdmin.sessionVersion,
        )
      ) {
        return rejectAdminSession(req, res);
      }
      if (adminDevices.wasSignedOut(admin, sessionAdmin, req.sessionID)) {
        return rejectAdminSession(req, res, 'signed-out');
      }
      // Not his hours, or after his last day.
      const outside = outsideWork(admin, new Date(now));
      if (outside) return rejectAdminSession(req, res, outside);
      if (noteSession) await noteSession(req, admin, { used });

      req.adminUser = {
        id: admin._id.toString(),
        email: admin.email || '',
        fullName: admin.fullName || '',
        role: 'admin',
        sessionVersion: admin.sessionVersion,
        timeFormat: admin.timeFormat === '24h' ? '24h' : '12h',
        isOwner: admin.isOwner === true,
        permissions: permissionsOf(admin),
        // Already in today's: not to be split a second time.
        permissionsVersion: PERMISSIONS_VERSION,
        // «كل المحافظات» is an empty list (services/staffPlaces.js).
        governorates: admin.governorates || [],
        mustChangePassword: admin.mustChangePassword === true,
        mustSetupTwoFactor: mustSetupTwoFactor(admin),
        alertsOff: admin.alertsOff || [],
        quietHours: admin.quietHours || null,
        approvalExempt: admin.approvalExempt || [],
      };

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

const requireAdminSession =
  createRequireAdminSession();

requireAdminSession.isAdminSession =
  isAdminSession;
requireAdminSession.createRequireAdminSession =
  createRequireAdminSession;
requireAdminSession.loadAdminById =
  loadAdminById;

requireAdminSession.ADMIN_SESSION_MAX_AGE_MS =
  ADMIN_SESSION_MAX_AGE_MS;
requireAdminSession.ADMIN_IDLE_TIMEOUT_MS =
  ADMIN_IDLE_TIMEOUT_MS;
requireAdminSession.REMEMBERED_SESSION_MAX_AGE_MS =
  REMEMBERED_SESSION_MAX_AGE_MS;
requireAdminSession.adminSessionLimits =
  adminSessionLimits;
requireAdminSession.adminSessionView =
  adminSessionView;
requireAdminSession.IDLE_HEADER =
  IDLE_HEADER;

module.exports = requireAdminSession;
