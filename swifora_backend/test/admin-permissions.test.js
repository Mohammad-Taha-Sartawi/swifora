// Staff permissions: every dashboard route has a rule, every rule names a
// permission the owner can give, and the dashboard page hides what an
// account may not use (the server refuses it anyway).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

// Loading the chat routes loads the security config, which needs these.
// Set here so the test does not depend on a local .env (CI has none).
process.env.JWT_SECRET = 'swifora-admin-permissions-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET = 'swifora-admin-permissions-test-session-secret-2026-m7';

const {
  ALL_PERMISSIONS,
  PERMISSION_GROUPS,
  ROUTE_RULES,
  adminCan,
  normalizePermissions,
  requiredPermission,
  ruleFor,
} = require('../src/services/adminPermissions');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const SPECIAL = new Set(['self', 'always', 'owner']);

/** Every gated dashboard mount in src/index.js: [mount path, route file]. */
function gatedMounts() {
  const index = read('src/index.js');
  const files = Object.fromEntries(
    [...index.matchAll(/const (\w+) = require\('\.\/routes\/(\w+)'\);/g)].map((m) => [m[1], m[2]]),
  );
  return [...index.matchAll(/app\.use\('(\/admin\/[a-z-]+)', requireAdminSession, adminCsrfProtection, requireAdminPermission, (\w+)\);/g)]
    .map((m) => [m[1], files[m[2]]]);
}

/** A sample path for an Express route path ('/:id' -> '/507f...'). */
function samplePath(mount, routePath) {
  const filled = String(routePath).replace(/:(\w+)/g, (match, name) => {
    if (name === 'target') return 'drivers';
    if (name === 'kind') return 'driver';
    if (name === 'type') return 'driver';
    return '507f1f77bcf86cd799439011';
  });
  return `${mount}${filled === '/' ? '' : filled}`;
}

test('every route behind the permission check has a rule with a known permission', () => {
  const mounts = gatedMounts();
  assert.ok(mounts.length >= 16, `found ${mounts.length} gated mounts`);
  const missing = [];
  let routes = 0;
  for (const [mount, file] of mounts) {
    assert.ok(file, `route file for ${mount}`);
    const router = require(path.join(root, 'src', 'routes', file));
    for (const layer of router.stack) {
      if (!layer.route) continue;
      for (const method of Object.keys(layer.route.methods)) {
        routes += 1;
        const fullPath = samplePath(mount, layer.route.path);
        const matched = ruleFor(method.toUpperCase(), fullPath);
        if (!matched) {
          missing.push(`${method.toUpperCase()} ${mount}${layer.route.path}`);
          continue;
        }
        const permission = requiredPermission(matched);
        assert.ok(SPECIAL.has(permission) || ALL_PERMISSIONS.includes(permission),
          `${method.toUpperCase()} ${fullPath}: ${permission}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'routes without a permission rule (they are owner-only until added)');
  assert.ok(routes > 90, `checked ${routes} routes`);
});

test('the support inbox under /api/chat/admin goes through the permission check too', () => {
  const chat = read('src/routes/chat.js');
  assert.match(chat, /router\.use\(\s*'\/admin',\s*requireAdminSession,\s*adminCsrfProtection,\s*requireAdminPermission,\s*\);/);
  const router = require(path.join(root, 'src', 'routes', 'chat'));
  const adminRoutes = router.stack
    .filter((layer) => layer.route && String(layer.route.path).startsWith('/admin/'))
    .flatMap((layer) => Object.keys(layer.route.methods).map((method) => [method.toUpperCase(), layer.route.path]));
  assert.ok(adminRoutes.length >= 5);
  for (const [method, routePath] of adminRoutes) {
    const matched = ruleFor(method, samplePath('/api/chat', routePath));
    assert.ok(matched, `${method} /api/chat${routePath}`);
    // «باسم مين بترد» is the owner's alone (services/supportVoice.js).
    // Taking a conversation from an employee too (services/supportLock.js).
    if (['/admin/voice/:userId', '/admin/lock/:userId/take'].includes(routePath)) assert.equal(requiredPermission(matched), 'owner');
    else assert.match(requiredPermission(matched), /^chat\./);
  }
  assert.equal(requiredPermission(ruleFor('DELETE', '/api/chat/admin/resolve/507f1f77bcf86cd799439011')), 'chat.resolve');
});

test('the dashboard page itself is mounted behind the permission check', () => {
  const index = read('src/index.js');
  assert.match(index, /app\.get\('\/admin', requireAdminSession, adminCsrfProtection, requireAdminPermission,/);
  assert.match(index, /app\.use\('\/admin\/staff', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminStaffRoutes\);/);
});

test('every permission the owner can give is used by at least one route', () => {
  const used = new Set();
  for (const rule of ROUTE_RULES) {
    if (typeof rule.permission === 'function') {
      ['drivers', 'users', 'stores'].forEach((target) => used.add(rule.permission({ target })));
    } else {
      used.add(rule.permission);
    }
  }
  // Checked inside a route, not by a rule: the driver profile form
  // (adminDrivers) and the home page counters (adminApi /stats).
  ['drivers.status', 'drivers.availability', 'dashboard.view'].forEach((key) => used.add(key));
  const unused = ALL_PERMISSIONS.filter((key) => !used.has(key));
  assert.deepEqual(unused, []);
});

test('the catalog: unique keys, an Arabic label each, nothing else kept', () => {
  assert.equal(new Set(ALL_PERMISSIONS).size, ALL_PERMISSIONS.length);
  assert.equal(ALL_PERMISSIONS.length, PERMISSION_GROUPS.reduce((sum, group) => sum + group.permissions.length, 0));
  for (const group of PERMISSION_GROUPS) {
    assert.match(group.label, /[؀-ۿ]/);
    for (const permission of group.permissions) assert.match(permission.label, /[؀-ۿ]/, permission.key);
  }
  assert.deepEqual(normalizePermissions(['users.view', 'nope', 'drivers.view', 'users.view', 7]), ['drivers.view', 'users.view']);
  assert.deepEqual(normalizePermissions('drivers.view'), []);
});

test('adminCan: the owner can do everything, staff only what they were given', () => {
  const owner = { isOwner: true, permissions: [] };
  const staff = { isOwner: false, permissions: ['drivers.view'] };
  assert.equal(adminCan(owner, 'owner'), true);
  assert.equal(adminCan(owner, 'drivers.delete'), true);
  assert.equal(adminCan(staff, 'drivers.view'), true);
  assert.equal(adminCan(staff, 'drivers.delete'), false);
  assert.equal(adminCan(staff, 'owner'), false);
  assert.equal(adminCan(staff, 'self'), true);
  assert.equal(adminCan(staff, 'always'), true);
  assert.equal(adminCan(null, 'drivers.view'), false);
  // A route without a rule is the owner's.
  assert.equal(requiredPermission(ruleFor('GET', '/admin/not-a-route')), 'owner');
  // The more specific invoice route wins over the account statement one.
  assert.equal(requiredPermission(ruleFor('GET', '/admin/account-reports/invoices/507f1f77bcf86cd799439011')), 'invoices.view');
  assert.equal(requiredPermission(ruleFor('GET', '/admin/account-reports/driver/507f1f77bcf86cd799439011')), 'statements.view');
  assert.equal(requiredPermission(ruleFor('POST', '/admin/broadcast/users')), 'broadcast.users');
  assert.equal(requiredPermission(ruleFor('POST', '/admin/broadcast/drivers')), 'broadcast.drivers');
});

test('the page hides what the account may not use, and every permission it names exists', () => {
  const main = read('src/public/js/main.js');
  const block = main.slice(main.indexOf('const adminAccount = Object.freeze'), main.indexOf('function adminActionArgs'));
  const named = new Set([...block.matchAll(/'([a-z][A-Za-z]+\.[a-z][A-Za-z]+)'/g)].map((m) => m[1]));
  assert.ok(named.size > 40, `found ${named.size}`);
  for (const key of named) assert.ok(ALL_PERMISSIONS.includes(key), key);

  // Every button that changes something has a permission.
  const handlers = main.match(/const adminActionHandlers = Object\.freeze\(\{([\s\S]*?)\}\);/)[1]
    .split(',').map((name) => name.trim()).filter(Boolean);
  const open = new Set([
    'closeChat', 'closeDocuments', 'closeDriverReport', 'closeListModal', 'closeOrderDetails', 'closeReport',
    'closeReportDetail', 'closeResetPassword', 'closeUserOrders', 'closeUserEdit', 'closeFeedbackDetail',
    'showAdTab', 'handleResetPassword', 'manageTwoFactor', 'openResetPassword',
    'closeDeletedAccount', 'showDeletedAccountsTab', 'closeStoreEdit',
  ]);
  const actionMap = main.match(/const ACTION_PERMISSIONS = Object\.freeze\(\{([\s\S]*?)\n\}\);/)[1];
  for (const handler of handlers) {
    if (open.has(handler)) continue;
    assert.match(actionMap, new RegExp(`\\n  ${handler}:`), `${handler} needs a permission`);
  }

  // A refused click says so and is logged; an address of a page it may
  // not open falls back to the home page (test/admin-activity-log.test.js
  // runs these).
  assert.match(main, /if \(!adminActionAllowed\(action, args\)\) \{\s+const permission = adminActionPermission\(action, args\);/);
  assert.match(main, /if \(!adminCanAskOwner\(permission\)\) \{\s+refuseAdminAttempt\('action', action, args\[0\]\);/);
  assert.match(main, /const page = pages\[pageId\] && adminCanOpenPage\(pageId\) \? pageId : 'dashboard';/);
  assert.match(main, /supportSocket\.on\('admin_permissions_changed'/);
  assert.match(read('src/public/css/style.css'), /\.perm-hidden \{ display: none !important; \}/);
});

function renderDashboard(adminAccount) {
  return ejs.render(read('src/views/admin/index.ejs'), {
    csrfToken: 'test-token',
    assetVersion: 'abc123',
    adminTimeFormat: '12h',
    adminAccount,
  }, { filename: path.join(root, 'src/views/admin/index.ejs') });
}

test('only the owner gets the staff pages and their script', () => {
  const owner = renderDashboard({ fullName: 'المدير', isOwner: true, permissions: [], mustChangePassword: false });
  assert.match(owner, /data-admin-owner="1"/);
  for (const marker of ['id="page-staff"', 'id="page-staff-activity"', 'data-page="staff"', 'data-page="staff-activity"', '/js/staff.js?v=abc123']) {
    assert.ok(owner.includes(marker), marker);
  }

  const staff = renderDashboard({ fullName: 'موظف', isOwner: false, permissions: ['drivers.view', 'users.view'], mustChangePassword: true });
  assert.match(staff, /data-admin-owner="0"/);
  assert.match(staff, /data-admin-permissions="drivers\.view users\.view"/);
  assert.match(staff, /data-must-change-password="1"/);
  for (const marker of ['page-staff', 'data-page="staff', 'staff.js']) assert.equal(staff.includes(marker), false, marker);
  // Home page parts carry what they need.
  assert.match(staff, /aria-labelledby="dashAccountsTitle" data-perm="dashboard\.view"/);
  assert.match(staff, /aria-labelledby="dashMoneyTitle" data-perm="dashboard\.money"/);
  // Platform settings carry what they need; the account's own settings do not.
  assert.match(staff, /<button type="submit" class="btn-action reset" data-perm-disable="commissions\.settings">/);
  assert.match(staff, /data-perm-disable="settings\.legal"/);
});

test('the staff script follows the dashboard CSP: no inline handlers or styles', () => {
  const staff = read('src/public/js/staff.js');
  assert.doesNotMatch(staff, /\son[a-z]+=/i);
  assert.doesNotMatch(staff, /style=/);
  assert.doesNotMatch(staff, /\.style\./);
  // Uses the dashboard's own CSRF-aware fetch.
  assert.doesNotMatch(staff, /[^n]fetch\(/);
});

test('a path in other letter case needs the same permission, as Express serves it the same', () => {
  const id = '5f0000000000000000000001';
  const permission = (path) => ruleFor('GET', path)?.rule.permission;
  assert.equal(permission('/admin/stores/BILLING'), 'storeBilling.view');
  assert.equal(permission(`/admin/account-reports/INVOICES/${id}`), 'invoices.view');
  assert.equal(permission(`/Admin/Stores/${id}/Billing/`), permission(`/admin/stores/${id}/billing`));
  // The id itself is kept as sent.
  assert.equal(ruleFor('GET', `/admin/account-reports/INVOICES/${id.toUpperCase()}`).params.id, id.toUpperCase());
});
