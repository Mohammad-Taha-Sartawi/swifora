// Runs a change the owner approved (services/permissionRequests.js), as the
// staff member asked it: the same method, address and body, through the
// same route, its checks and the staff activity log, as that staff member,
// who for this one request holds the permission the owner approved.
//
// The request goes to a private copy of the dashboard's routes listening on
// 127.0.0.1 for this one call only, with a one-time random key: nothing
// else can reach it, and nothing reaches the real sign-in or session.
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const Admin = require('../models/Admin');
const emptyBody = require('../middleware/emptyBody');
const requireAdminPermission = require('../middleware/requireAdminPermission');

const RUN_HEADER = 'x-staff-run';
const RUN_TIMEOUT_MS = 30 * 1000;

// The dashboard's routes as src/index.js mounts them behind
// requireAdminSession, adminCsrfProtection and requireAdminPermission
// (test/staff-permission-requests.test.js checks the two lists agree).
const ADMIN_ROUTES = Object.freeze([
  ['/admin/drivers', 'adminDrivers'],
  ['/admin/users', 'adminUsers'],
  ['/admin/reports', 'adminReports'],
  ['/admin/commissions', 'adminCommissions'],
  ['/admin/payment-confirmation', 'adminPaymentConfirmation'],
  ['/admin/account-reports', 'adminAccountReports'],
  ['/admin/areas', 'adminAreas'],
  ['/admin/broadcast', 'adminBroadcast'],
  ['/admin/app-update', 'adminAppUpdate'],
  ['/admin/chat', 'adminChat'],
  ['/admin/orders', 'adminOrders'],
  ['/admin/ads', 'adminAds'],
  ['/admin/stores', 'adminStores'],
  ['/admin/deletion-requests', 'adminDeletionRequests'],
  ['/admin/deleted-accounts', 'adminDeletedAccounts'],
  ['/admin/feedback', 'adminFeedback'],
  ['/admin/push', 'adminPush'],
  ['/admin/api', 'adminApi'],
  ['/admin/staff-requests', 'adminStaffRequests'],
  ['/admin/staff', 'adminStaff'],
  ['/admin/activity', 'adminActivity'],
  ['/admin/maintenance', 'adminMaintenance'],
  ['/admin/email-confirmation', 'adminEmailConfirmation'],
  ['/admin/insurance', 'adminInsurance'],
]);
// Routers that check the dashboard account themselves (routes/chat.js:
// the support inbox under /api/chat/admin).
const SELF_GUARDED_ROUTES = Object.freeze([
  ['/api/chat', 'chat'],
]);

function routerOf(name) {
  // eslint-disable-next-line global-require, import/no-dynamic-require
  return require(`../routes/${name}`);
}

function sameKey(supplied, expected) {
  const a = Buffer.from(String(supplied || ''));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** The private copy of the routes, open to one call with [key]. */
function runnerApp(app, { key, staff, request }) {
  let used = false;
  const runner = express();
  runner.disable('x-powered-by');
  runner.set('io', app?.get?.('io'));
  runner.use((req, res, next) => {
    if (used || !sameKey(req.get(RUN_HEADER), key)) return res.status(403).json({ success: false });
    used = true;
    // Read by requireAdminSession, adminCsrfProtection and the log.
    req.staffRun = {
      _id: request._id,
      summary: request.summary,
      reason: request.reason,
      decidedByName: request.decidedByName,
    };
    req.adminUser = {
      id: String(staff._id),
      email: staff.email || '',
      fullName: staff.fullName || '',
      role: 'admin',
      sessionVersion: staff.sessionVersion,
      timeFormat: staff.timeFormat === '24h' ? '24h' : '12h',
      isOwner: false,
      permissions: [...new Set([...(Array.isArray(staff.permissions) ? staff.permissions : []), request.permission])],
      mustChangePassword: false,
      mustSetupTwoFactor: false,
    };
    req.session = { admin: { id: String(staff._id), role: 'admin', email: staff.email || '', fullName: staff.fullName || '' } };
    return next();
  });
  runner.use(express.json({ limit: '1mb' }));
  runner.use(emptyBody);
  ADMIN_ROUTES.forEach(([base, name]) => runner.use(base, requireAdminPermission, routerOf(name)));
  SELF_GUARDED_ROUTES.forEach(([base, name]) => runner.use(base, routerOf(name)));
  runner.use((req, res) => res.status(404).json({ success: false, message: 'لم يعد هذا الإجراء موجوداً.' }));
  // eslint-disable-next-line no-unused-vars
  runner.use((error, req, res, next) => {
    console.error('Approved staff request failed:', String(error?.message || error).split('\n')[0]);
    res.status(500).json({ success: false, message: 'حدث خطأ في الخادم أثناء التنفيذ.' });
  });
  return runner;
}

function send({ port, method, path, body, key }) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(body || '{}');
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
        Accept: 'application/json',
        [RUN_HEADER]: key,
      },
      timeout: RUN_TIMEOUT_MS,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ statusCode: res.statusCode, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * Runs an approved action ([request], status 'using') as its staff member:
 * { ok, statusCode, message }.
 */
async function runApprovedAction(app, request) {
  const staff = await Admin.findOne({
    _id: request.adminId, role: 'admin', status: 'active', deleted: { $ne: true },
  }).select('_id email fullName isOwner permissions timeFormat sessionVersion').lean();
  if (!staff) {
    return { ok: false, statusCode: 0, message: 'حساب الموظف لم يعد فعّالاً، فلم يُنفَّذ الإجراء.' };
  }
  const method = String(request.call?.method || '').toUpperCase();
  const path = String(request.call?.path || '');
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || !/^\/(admin|api\/chat\/admin)\//.test(path)) {
    return { ok: false, statusCode: 0, message: 'لا يمكن تنفيذ هذا الطلب.' };
  }
  const key = crypto.randomBytes(32).toString('base64url');
  const server = http.createServer(runnerApp(app, { key, staff, request }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const { port } = server.address();
    const { statusCode, json } = await send({ port, method, path, body: request.call?.body, key });
    const ok = statusCode < 400 && json?.success !== false;
    const message = typeof json?.message === 'string' ? json.message
      : typeof json?.error === 'string' ? json.error : '';
    return { ok, statusCode, message: message || (ok ? 'تم التنفيذ.' : 'تعذّر التنفيذ.') };
  } catch (error) {
    console.error('Approved staff request failed:', String(error?.message || error).split('\n')[0]);
    return { ok: false, statusCode: 0, message: 'تعذّر الوصول إلى الإجراء لتنفيذه.' };
  } finally {
    server.close();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }
}

module.exports = {
  ADMIN_ROUTES,
  RUN_HEADER,
  SELF_GUARDED_ROUTES,
  runApprovedAction,
};
