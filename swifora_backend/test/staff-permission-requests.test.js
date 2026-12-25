// Any permission a staff member lacks can be asked of the owner (owner,
// 2026-12-14): which refusals may be asked, what a view approval can open,
// the server's private copy of the routes that runs an approved change, and
// the dashboard's side (integration/staff-permission-requests.integration.js
// runs the whole of it).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET = 'swifora-permission-requests-test-jwt-secret-2026';
process.env.SESSION_SECRET = 'swifora-permission-requests-test-session-secret-2026';

const { ROUTE_RULES, ruleFor } = require('../src/services/adminPermissions');
const {
  VIEW_PERMISSIONS,
  canAskOwner,
  requestablePermission,
} = require('../src/services/permissionRequests');
const { ADMIN_ROUTES, SELF_GUARDED_ROUTES } = require('../src/services/staffRequestRunner');
const { createRequireAdminSession } = require('../src/middleware/requireAdminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { PAGES } = require('../src/services/adminUiLabels');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const main = read('src/public/js/main.js');

// ------------------------------------------------------------------
// Server
// ------------------------------------------------------------------
test('the runner knows every dashboard route src/index.js mounts', () => {
  const index = read('src/index.js');
  const mounted = [...index.matchAll(/app\.use\('([^']+)', requireAdminSession, adminCsrfProtection, requireAdminPermission, (?:require\('\.\/routes\/(\w+)'\)|(\w+))\);/g)]
    .map(([, base, inPlace, variable]) => {
      const file = inPlace || index.match(new RegExp(`const ${variable} = require\\('\\./routes/(\\w+)'\\);`))[1];
      return [base, file];
    });
  assert.ok(mounted.length > 20, `found ${mounted.length}`);
  assert.deepEqual([...ADMIN_ROUTES].map((route) => [...route]).sort(), mounted.sort());
  // The support inbox checks the account itself, under /api/chat/admin.
  assert.match(index, /app\.use\('\/api\/chat', chatRoutes\);/);
  assert.deepEqual(SELF_GUARDED_ROUTES.map((route) => [...route]), [['/api/chat', 'chat']]);
});

test('a view approval opens what a page or a list shows, never a change or the owner\'s pages', () => {
  for (const permission of ['orders.view', 'drivers.view', 'users.view', 'stores.view', 'drivers.documents', 'chat.view', 'settings.view']) {
    assert.ok(VIEW_PERMISSIONS.includes(permission), permission);
  }
  for (const permission of ['drivers.delete', 'orders.cancel', 'owner', 'self', 'always', 'dashboard.view', 'settings.legal']) {
    assert.equal(VIEW_PERMISSIONS.includes(permission), false, permission);
  }
  // Each comes from a GET rule.
  for (const permission of VIEW_PERMISSIONS) {
    assert.ok(ROUTE_RULES.some((rule) => rule.method === 'GET' && rule.permission === permission), permission);
  }
  assert.equal(requestablePermission('drivers.delete'), true);
  assert.equal(requestablePermission('owner'), false);
  assert.equal(requestablePermission('self'), false);
  assert.equal(requestablePermission('nothing.real'), false);
});

test('which refusals a staff member may send to the owner', () => {
  const staff = { id: '507f1f77bcf86cd799439011', isOwner: false, permissions: ['drivers.view'] };
  const ask = (method, url, adminUser = staff, extra = {}) => {
    const matched = ruleFor(method, url);
    const permission = typeof matched?.rule?.permission === 'function'
      ? matched.rule.permission(matched.params)
      : matched?.rule?.permission || 'owner';
    return canAskOwner({ method, adminUser, ...extra }, { matched, permission });
  };
  const id = '507f1f77bcf86cd799439012';
  // Any change of the catalog, and seeing a page or a list.
  assert.equal(ask('PUT', `/admin/drivers/${id}/status`), true);
  assert.equal(ask('DELETE', `/admin/drivers/${id}`), true);
  assert.equal(ask('POST', '/admin/broadcast/users'), true);
  assert.equal(ask('PUT', '/admin/maintenance'), true);
  assert.equal(ask('GET', '/admin/orders'), true);
  // The owner's own pages, and the sensitive actions with their own request.
  assert.equal(ask('POST', '/admin/staff'), false);
  assert.equal(ask('GET', '/admin/staff/activity'), false);
  assert.equal(ask('POST', `/admin/staff-requests/${id}/approve`), false);
  assert.equal(ask('PUT', '/admin/commissions/reset-all'), false);
  assert.equal(ask('PUT', `/admin/commissions/reset/${id}`), false);
  assert.equal(ask('POST', `/admin/stores/${id}/billing/adjustments`), false);
  // Not the owner, not before the temporary password or two-factor, not
  // while an approved request runs.
  assert.equal(ask('PUT', `/admin/drivers/${id}/status`, { ...staff, isOwner: true }), false);
  assert.equal(ask('PUT', `/admin/drivers/${id}/status`, { ...staff, mustChangePassword: true }), false);
  assert.equal(ask('PUT', `/admin/drivers/${id}/status`, { ...staff, mustSetupTwoFactor: true }), false);
  assert.equal(ask('PUT', `/admin/drivers/${id}/status`, staff, { staffRun: { _id: id } }), false);
});

test('only a request the server runs itself skips the sign-in and the form token', async () => {
  const requireAdminSession = createRequireAdminSession({ loadAdmin: async () => null });
  const answer = () => {
    const res = { statusCode: 200, headers: {} };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (body) => { res.body = body; return res; };
    res.set = () => res;
    res.clearCookie = () => res;
    res.redirect = (to) => { res.redirectedTo = to; return res; };
    return res;
  };
  const adminUser = { id: '507f1f77bcf86cd799439011', isOwner: false, permissions: [] };

  let passed = false;
  await requireAdminSession({ staffRun: { _id: 'x' }, adminUser, originalUrl: '/admin/drivers' }, answer(), () => { passed = true; });
  assert.equal(passed, true);

  // A browser's request (no staffRun) needs its session, whatever it sends.
  passed = false;
  const refused = answer();
  await requireAdminSession({
    adminUser, originalUrl: '/admin/api/x', headers: { 'x-staff-run': 'guess' }, get: () => '',
  }, refused, () => { passed = true; });
  assert.equal(passed, false);
  assert.equal(refused.statusCode, 401);

  passed = false;
  adminCsrfProtection({ staffRun: { _id: 'x' }, adminUser, method: 'POST' }, answer(), () => { passed = true; });
  assert.equal(passed, true);
  const forged = answer();
  passed = false;
  adminCsrfProtection({ adminUser, method: 'POST', session: {}, get: () => '', body: {} }, forged, () => { passed = true; });
  assert.equal(passed, false);
  assert.equal(forged.statusCode, 403);
});

test('the runner answers one call with its key only, on 127.0.0.1', () => {
  const runner = read('src/services/staffRequestRunner.js');
  assert.match(runner, /crypto\.randomBytes\(32\)/);
  assert.match(runner, /server\.listen\(0, '127\.0\.0\.1'/);
  assert.match(runner, /if \(used \|\| !sameKey\(req\.get\(RUN_HEADER\), key\)\) return res\.status\(403\)/);
  assert.match(runner, /crypto\.timingSafeEqual/);
  assert.match(runner, /server\.close\(\);/);
});

// ------------------------------------------------------------------
// Dashboard
// ------------------------------------------------------------------
class FakeElement {
  constructor(tag, attributes = {}) {
    this.tagName = tag.toUpperCase();
    this.attributes = { ...attributes };
    this.classes = new Set();
    this.classList = {
      add: (name) => this.classes.add(name),
      contains: (name) => this.classes.has(name),
      toggle: (name, on) => (on ? this.classes.add(name) : this.classes.delete(name)),
    };
    this.dataset = {};
    for (const [name, value] of Object.entries(attributes)) {
      if (name.startsWith('data-')) {
        this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
      }
    }
    this.readOnly = false;
    this.disabled = false;
  }

  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }

  setAttribute(name, value) { this.attributes[name] = value; }

  matches(selector) {
    const [, tag, className, attribute] = selector.match(/^(\w+)?(?:\.([\w-]+))?\[([\w-]+)\]$/);
    return (!tag || tag.toUpperCase() === this.tagName)
      && (!className || String(this.attributes.class || '').split(/\s+/).includes(className))
      && Object.hasOwn(this.attributes, attribute);
  }

  get hidden() { return this.classes.has('perm-hidden'); }

  get locked() { return this.classes.has('perm-locked'); }
}

function slice(from, to) {
  const start = main.indexOf(from);
  const end = main.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return main.slice(start, end);
}

function dashboard({ permissions = [], prompt = null } = {}) {
  const calls = { alerts: [], prompts: [], posts: [], opened: [] };
  const pageIds = Object.keys(PAGES).filter((page) => !['staff', 'staff-activity'].includes(page));
  const activePages = new Set();
  const context = {
    Element: FakeElement,
    document: {
      body: {
        dataset: {
          adminOwner: '0',
          adminPermissions: permissions.join(' '),
          viewPermissions: VIEW_PERMISSIONS.join(' '),
        },
      },
      getElementById: () => null,
    },
    window: { scrollTo() {} },
    location: { hash: '' },
    history: { pushState(state, title, hash) { context.location.hash = hash; } },
    pages: Object.fromEntries(pageIds.map((page) => [page, {
      classList: { contains: (name) => name === 'active-page' && activePages.has(page) },
    }])),
    switchPage: (page) => { activePages.clear(); activePages.add(page); calls.opened.push(page); },
    markActiveNavigation() {},
    updatePageTitle() {},
    subjectTabOf: () => null,
    basePageId: '',
    isOptionPage: () => false,
    hideOptionWindow() {},
    loadPageData() {},
    openAddDriverPanel: () => calls.opened.push('add-driver panel'),
    closeAddDriverPanel() {},
    openAddStorePanel: () => calls.opened.push('add-store panel'),
    closeAddStorePanel() {},
    adminAlert: (message) => { calls.alerts.push(message); return Promise.resolve(); },
    adminPrompt: (message) => { calls.prompts.push(message); return Promise.resolve(prompt); },
    adminFetch: (url, init) => {
      calls.posts.push({ url, method: init.method, body: JSON.parse(init.body) });
      return Promise.resolve({ ok: true, json: async () => ({ success: true, existing: false, request: { summary: 'ملخص' } }) });
    },
  };
  const code = [
    slice('const adminAccount = Object.freeze', 'if (!adminAccount.isOwner) {'),
    slice('const MOVED_PAGES', '// ====='),
    slice('/** Shows a door\'s page', 'function switchPage(pageId) {'),
    slice('function navigateTo(pageId', "window.addEventListener('popstate'"),
    `this.api = {
      adminCanAskOwner, adminCanAskToView, applyPermissionVisibility, askableChange, navigateTo, pageViewPermission,
    };`,
  ].join('\n');
  vm.runInNewContext(code, context);
  return { api: context.api, calls };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a page the staff member cannot open: they may ask the owner to see it', async () => {
  const { api, calls } = dashboard({ permissions: ['drivers.view'], prompt: 'أتابع طلباً عالقاً' });
  assert.equal(api.pageViewPermission('orders'), 'orders.view');
  // Any of the page's permissions that shows something.
  assert.equal(api.pageViewPermission('broadcast-users'), 'broadcast.view');
  assert.equal(api.pageViewPermission('staff-requests'), '');

  api.navigateTo('orders');
  await tick();
  await tick();
  assert.deepEqual(calls.opened, []);
  assert.equal(calls.prompts.length, 1);
  assert.match(calls.prompts[0], /للقراءة فقط، لمدة 24 ساعة/);
  assert.deepEqual(calls.posts, [
    { url: '/admin/activity/attempt', method: 'POST', body: { kind: 'page', name: 'orders', arg: '' } },
    {
      url: '/admin/staff-requests',
      method: 'POST',
      body: { kind: 'view', permission: 'orders.view', page: '', reason: 'أتابع طلباً عالقاً' },
    },
  ]);
  assert.deepEqual(calls.alerts, ['وصل طلبك للمدير:\nملخص']);
});

test('cancelling the question sends nothing; the owner\'s pages are refused as before', async () => {
  const { api, calls } = dashboard({ permissions: ['drivers.view'], prompt: null });
  api.navigateTo('orders');
  await tick();
  assert.deepEqual(calls.posts.map((post) => post.url), ['/admin/activity/attempt']);
  assert.deepEqual(calls.alerts, []);
  assert.equal(api.adminCanAskOwner('owner'), false);
  assert.equal(api.adminCanAskToView('drivers.delete'), false);
});

test('a form for a change the staff member lacks opens; saving it asks the owner', () => {
  const { api, calls } = dashboard({ permissions: ['drivers.view'] });
  api.navigateTo('add-driver');
  assert.deepEqual(calls.opened, ['drivers', 'add-driver panel']);
  assert.deepEqual(calls.alerts, []);

  const legal = new FakeElement('textarea', { 'data-perm-disable': 'settings.legal' });
  const commission = new FakeElement('input', { 'data-perm-disable': 'commissions.settings' });
  const sections = new FakeElement('form', { 'data-perm': 'stores.sections' });
  const figures = new FakeElement('section', { 'data-perm': 'dashboard.view' });
  const root = new FakeElement('div', {});
  root.querySelectorAll = (selector) => [legal, commission, sections, figures].filter((element) => element.matches(selector));
  api.applyPermissionVisibility(root);
  assert.equal(legal.locked, false);
  assert.equal(sections.hidden, false);
  // Money stays locked or hidden; what only shows things stays hidden.
  assert.equal(commission.locked, true);
  assert.equal(figures.hidden, true);
  assert.equal(api.askableChange('drivers.status'), true);
  assert.equal(api.askableChange('orders.view'), false);
  assert.equal(api.askableChange('storeBilling.pay'), false);
});

test('the dashboard sends a refused change to the owner, and hears the decision', () => {
  // adminFetch: a refused change the server calls requestable is offered.
  assert.match(main, /return nativeFetch\(input, sentInit\)\s+\.then\(\(response\) => offerOwnerRequest\(response, input, sentInit\)\);/);
  assert.match(main, /if \(data\?\.code !== 'ADMIN_PERMISSION_DENIED' \|\| data\.requestable !== true \|\| data\.change !== true\) return response;/);
  assert.match(main, /headers\.set\('X-Owner-Request', '1'\);/);
  assert.match(main, /headers\.set\('X-Owner-Request-Reason', encodeURIComponent\(/);
  // A click on a change the account lacks goes on to the server.
  assert.match(main, /if \(!CHANGE_ACTIONS\.has\(action\) && adminCanAskToView\(permission\)\) \{\s+askOwnerToView\(permission, '', \{ kind: 'action', name: action, arg: args\[0\] \}\);\s+return;\s+\}\s+if \(!adminCanAskOwner\(permission\)\) \{/);
  // The staff member hears the owner's decision.
  assert.match(main, /supportSocket\.on\('staff_request_decided', onMyRequestDecided\);/);
  assert.match(main, /document\.addEventListener\('DOMContentLoaded', \(\) => checkMyDecisions\(\)\);/);
  // The owner's card for these requests, and approving runs it.
  assert.match(main, /if \(request\.kind === 'action' \|\| request\.kind === 'view'\) return permissionRequestFacts\(request\);/);
  assert.ok(main.includes('سيُنفَّذ الإجراء الآن باسمه، كما طلبه بالضبط.'));
});

test('the dashboard page carries what may be asked to see', () => {
  const view = read('src/views/admin/index.ejs');
  assert.match(view, /data-view-permissions="<%= \(account\.viewPermissions \|\| \[\]\)\.join\(' '\) %>"/);
  const { dashboardAccount } = require('../src/services/dashboardAccount');
  assert.deepEqual(dashboardAccount({ id: '1', permissions: ['orders.view'] }).viewPermissions, [...VIEW_PERMISSIONS]);
});

test('a request still waiting: the staff member may withdraw it (owner, 2026-12-17)', async () => {
  const code = slice('async function offerWithdrawMyRequest(request)', '// After a request was sent to the owner');
  const run = async (answer) => {
    const calls = { confirms: [], alerts: [], fetches: [] };
    const context = {
      formatDisplayDateTime: () => '17/12/2026 9:00 م',
      adminConfirm: (message) => { calls.confirms.push(message); return Promise.resolve(answer); },
      adminAlert: (message) => { calls.alerts.push(message); return Promise.resolve(); },
      adminFetch: (url, init) => {
        calls.fetches.push({ url, method: init.method });
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) });
      },
      encodeURIComponent,
    };
    vm.runInNewContext(`${code}\nthis.result = offerWithdrawMyRequest({ id: 'r1', summary: 'ملخص', createdAt: '2026-12-17T19:00:00Z' });`, context);
    return { withdrawn: await context.result, calls };
  };

  const kept = await run(false);
  assert.equal(kept.withdrawn, false);
  assert.match(kept.calls.confirms[0], /ما زال بانتظار قرار المدير \(أرسلته 17\/12\/2026 9:00 م\):\nملخص/);
  assert.match(kept.calls.confirms[0], /بدك تسحب الطلب؟/);
  assert.deepEqual(kept.calls.fetches, []);

  const withdrawn = await run(true);
  assert.equal(withdrawn.withdrawn, true);
  assert.deepEqual(withdrawn.calls.fetches, [{ url: '/admin/staff-requests/r1/cancel', method: 'POST' }]);
  assert.deepEqual(withdrawn.calls.alerts, ['سحبت طلبك، وما عاد يظهر عند المدير.']);
});

test('every «still waiting» answer offers the withdraw', () => {
  assert.doesNotMatch(main, /adminAlert\([^;]*ما زال بانتظار قرار المدير/);
  assert.equal(main.match(/offerWithdrawMyRequest\(/g).length, 5, 'the function and its four callers');
});
