// Quick access (the owner, 2026-12-18): «اكبر سهولة وصول من اي مكان».
// Every popup closes by a click outside it, Esc or the × on top; a name, a
// number or an order anywhere opens its file in a popup; the search in the
// top bar opens what it finds in a popup and finds orders by number; the
// menu is five sections and «المزيد»; the home page is «بتستناك» with four
// counters that open popups. (The popups' behaviour in a page: checked with
// a DOM while building; these keep the wiring in place.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');
const { ROUTE_RULES } = require('../src/services/adminPermissions');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function renderDashboard(adminAccount) {
  return ejs.render(read('src/views/admin/index.ejs'), {
    csrfToken: 'test-token',
    assetVersion: 'abc123',
    adminTimeFormat: '12h',
    adminAccount,
  }, { filename: path.join(root, 'src/views/admin/index.ejs') });
}

test('quick-access.js is loaded before main.js', () => {
  const html = renderDashboard();
  const quick = html.indexOf('/js/quick-access.js?v=abc123');
  const main = html.indexOf('/js/main.js?v=abc123');
  assert.ok(quick > 0 && main > quick);
});

test('the links escape what they show and carry what they open', () => {
  const context = vm.createContext({
    escapeHtml: (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    document: { readyState: 'loading', addEventListener: () => {} },
    window: {},
  });
  vm.runInContext(read('src/public/js/quick-access.js'), context);
  const link = context.quickAccountLink('driver', '7001', '<img src=x onerror=alert(1)>');
  assert.match(link, /^<button type="button" class="qa-link" data-open-account="driver:7001"/);
  assert.doesNotMatch(link, /<img/);
  assert.equal(context.quickAccountLink('driver', '', 'Khaled'), 'Khaled', 'no key: the name only');
  assert.equal(context.quickAccountLink('admin', '1', 'X'), 'X', 'only drivers, customers and stores');
  assert.match(context.quickAccountLink('store', '"><x', 'S'), /data-open-account="store:&quot;&gt;&lt;x"/);
  assert.match(context.quickOrderLink('abcdef0123456789abcdef01'), /data-open-order="abcdef0123456789abcdef01"[^>]*>abcdef01</);
  assert.match(context.quickStoreOrderLink('abcdef0123456789abcdef01'), /data-open-store-order="abcdef0123456789abcdef01"[^>]*>طلب <bdi dir="ltr" class="qa-order">abcdef01<\/bdi></);
});

test('closing and stacking are popup-close.js\'s alone (test/admin-popup-close.test.js)', () => {
  const quick = read('src/public/js/quick-access.js');
  const html = renderDashboard();
  assert.ok(html.indexOf('/js/popup-close.js?v=abc123') < html.indexOf('/js/quick-access.js?v=abc123'));
  // No second outside-click, Esc or × here.
  assert.doesNotMatch(quick, /addEventListener\('pointerdown'|key === 'Escape'|'modal-x'/);
  // A popup already open that shows something new comes to the top again.
  assert.match(quick, /window\.popupToTop\(overlay\)/);
  // Its popups close through their own close button.
  assert.equal((quick.match(/data-quick-close-btn>/g) || []).length, 2);
});

test('names and order numbers open their popups across the dashboard', () => {
  const main = read('src/public/js/main.js');
  for (const pattern of [
    /<td>\$\{quickOrderLink\(id, id\.slice\(-8\)\)\}<\/td>/, // orders list
    /quickAccountLink\('user', fileKey\(customer\), customer\.name\)/,
    /quickAccountLink\('driver', fileKey\(provider\), provider\.name\)/,
    /quickAccountLink\('store', order\.storeId, order\.storeName \|\| '—'\)/, // store orders
    /quickStoreOrderLink\(order\.id\)/,
    /quickAccountLink\('store', store\.id, store\.name\)/, // stores list
    /quickAccountLink\('store', row\.id, row\.name\)/, // store billing
    /quickAccountLink\('driver', driver\._id, driver\.name\)/, // commissions
    /function reportReporterLink\(report\)/, // reports
    /quickAccountLink\(kind, userPublicId \|\| userId, userName\)/, // support chat
  ]) {
    assert.match(main, pattern);
  }
  // A list's row opens the file in a popup, not at the top of the page.
  assert.match(main, /function selectDriverFromList\(id\) \{\r?\n\s+openAccountPopup\('driver', id\);\r?\n\}/);
  assert.match(main, /function selectUserFromList\(id\) \{\r?\n\s+openAccountPopup\('user', id\);\r?\n\}/);
  assert.match(main, /function selectStoreFromList\(id\) \{\r?\n\s+openAccountPopup\('store', id\);\r?\n\}/);
});

test('an order by its number: a rule with its permission', () => {
  const rule = ROUTE_RULES.find((item) => item.method === 'GET' && item.path === '/admin/api/order-lookup');
  assert.ok(rule, 'the route has a rule');
  assert.equal(rule.permission, 'orders.view');
  // Store orders only for an account that may see stores.
  assert.match(read('src/routes/adminApi.js'), /adminCan\(req\.adminUser, 'stores\.view'\)\r?\n\s+\? StoreOrder\.find\(endsWith\)/);
});

test('the menu: six doors, «المزيد» last', () => {
  const html = renderDashboard({ isOwner: true });
  const nav = html.slice(html.indexOf('<ul class="subject-nav">'), html.indexOf('</ul>', html.indexOf('<ul class="subject-nav">')));
  const names = [...nav.matchAll(/class="subject-item" data-subject="([a-z]+)"[\s\S]*?class="subject-name">([^<]+)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(names, [
    ['home', 'الرئيسية'], ['orders', 'الطلبات'], ['accounts', 'الحسابات'], ['money', 'الفلوس'], ['support', 'الدعم'], ['more', 'المزيد'],
  ]);
});

test('«بتستناك هلأ»: each kind opens its list; a sign-up is decided on its row', () => {
  const main = read('src/public/js/main.js');
  assert.match(main, /data-admin-action="openFollowUpList" data-admin-arg-count="1" data-admin-arg-1="\$\{escapeHtml\(group\.key\)\}"/);
  assert.match(main, /followUpQuickButton\('approveProvider', item\.papers \? \[item\.id, 'papers'\] : \[item\.id\], 'قبول', 'ok'\)/);
  assert.match(main, /followUpQuickButton\('rejectProvider', \[item\.id\], 'رفض', 'no'\)/);
  assert.match(main, /followUpQuickButton\('approveStoreRequest', \[item\.id\], 'قبول', 'ok'\)/);
  assert.doesNotMatch(main, /HOME_ALERT|home-alert|'sos'/);
  // Every waiting kind names a page of the dashboard.
  const html = renderDashboard({ isOwner: true });
  const groups = main.slice(main.indexOf('const FOLLOW_UP_GROUPS'), main.indexOf('});', main.indexOf('const FOLLOW_UP_GROUPS')));
  const kinds = [...groups.matchAll(/^ {2}'?([a-z-]+)'?: \{ title:.* page: '([a-z-]+)'/gm)];
  assert.ok(kinds.length >= 10, String(kinds.length));
  for (const [, key, page] of kinds) assert.ok(html.includes(`id="page-${page}"`), `${key} opens ${page}`);
});

test('the reports lists: what is open first; chips with counts', () => {
  const main = read('src/public/js/main.js');
  const start = main.indexOf('const REPORT_OPEN_STATUSES');
  const code = main.slice(start, main.indexOf('async function loadStoreReports()', start));
  const context = vm.createContext({ escapeHtml: (value) => String(value).replace(/[&<>"']/g, ''), document: { addEventListener: () => {} }, isMyReport: (report) => report.holderId === 'me' });
  vm.runInContext(`${code}\nthis.REPORT_CHIPS = REPORT_CHIPS; this.sortReportsForAttention = sortReportsForAttention; this.reportRowOpen = reportRowOpen;`, context);
  const reports = [
    { reportId: 1, status: 'resolved', category: 'x' },
    { reportId: 2, status: 'in-review', category: 'x' },
    { reportId: 3, status: 'in-progress', category: 'طوارئ' },
    { reportId: 4, status: 'rejected', category: 'طوارئ' },
  ];
  // A report once called «طوارئ» is an ordinary report now.
  assert.deepEqual([...context.sortReportsForAttention(reports)].map((report) => report.reportId), [2, 3, 1, 4]);
  assert.equal(context.reportRowOpen(reports[2]), '<tr data-report-status="in-progress">');
  assert.equal(context.reportRowOpen(reports[3]), '<tr data-report-status="rejected">');
  // «بلاغاتي»: the open ones that are mine (2026-12-24).
  assert.equal(context.reportRowOpen({ status: 'in-review', holderId: 'me' }), '<tr data-report-status="in-review" data-report-mine>');
  const [, , mine] = context.REPORT_CHIPS.find(([key]) => key === 'mine');
  assert.deepEqual([mine('in-review', true), mine('in-review', false), mine('resolved', true)], [true, false, false]);
  // Every list (drivers, customers, stores) is ordered and gets its chips.
  assert.equal((main.match(/sortReportsForAttention\(data\.reports\)/g) || []).length, 3);
  assert.equal((main.match(/addReportChips\(document\.getElementById\(/g) || []).length, 3);
});
