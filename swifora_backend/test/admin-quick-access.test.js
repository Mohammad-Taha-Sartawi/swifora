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
  assert.match(context.quickStoreOrderLink('abcdef0123456789abcdef01'), /data-open-store-order="abcdef0123456789abcdef01"[^>]*>طلب abcdef01</);
});

test('every popup: outside click, Esc and the × close it; a forced step stays', () => {
  const quick = read('src/public/js/quick-access.js');
  // The click must start and end on the dark area (not a text selection).
  assert.match(quick, /if \(!overlay\.classList\.contains\('show'\) \|\| pressedOn !== overlay\) return;/);
  assert.match(quick, /if \(event\.key !== 'Escape' \|\| event\.defaultPrevented\) return;/);
  assert.match(quick, /button\.className = 'modal-x';/);
  // Without a visible close button (the forced 2FA step) nothing closes it.
  assert.match(quick, /if \(!overlay \|\| !overlay\.classList\.contains\('show'\) \|\| !closable\(overlay\)\) return;/);
  // Unsaved changes ask first; a once-only password too.
  assert.match(quick, /في تعديلات ما انحفظت\. بدك تسكّر بدون حفظ؟/);
  assert.match(renderDashboard({ isOwner: true }), /id="staffPasswordModal" class="modal-overlay staff-modal" data-quick-confirm="[^"]+"/);
  // Popups made later are watched too.
  assert.match(quick, /\}\)\.observe\(document\.body, \{ childList: true \}\);/);
  // The × stays at the top of a long popup.
  assert.match(read('src/public/css/style.css'), /\.modal-x \{ position: sticky; top: 0;/);
});

test('names and order numbers open their popups across the dashboard', () => {
  const main = read('src/public/js/main.js');
  for (const pattern of [
    /<td>\$\{quickOrderLink\(id, id\.slice\(-8\)\)\}<\/td>/, // orders list
    /quickAccountLink\('user', customer\.publicId \|\| customer\.id, customer\.name\)/,
    /quickAccountLink\('driver', provider\.publicId \|\| provider\.id, provider\.name\)/,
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

test('the menu: five sections, then «المزيد»', () => {
  const html = renderDashboard({ isOwner: true });
  const nav = html.slice(html.indexOf('<ul class="subject-nav">'), html.indexOf('</ul>', html.indexOf('<ul class="subject-nav">')));
  const names = [...nav.matchAll(/<li( class="subject-more")?><button type="button" class="subject-item" data-subject="([a-z]+)"[\s\S]*?class="subject-name">([^<]+)</g)]
    .map((m) => [m[2], m[3], Boolean(m[1])]);
  assert.deepEqual(names, [
    ['home', 'الرئيسية', false], ['orders', 'الطلبات', false], ['accounts', 'الحسابات', false],
    ['money', 'الفلوس', false], ['support', 'الدعم', false],
    ['messages', 'الرسائل', true], ['settings', 'الإعدادات', true], ['staff', 'الموظفون', true],
  ]);
  assert.equal(nav.split('class="subject-more-label"').length - 1, 1);
  assert.ok(nav.indexOf('subject-more-label') > nav.indexOf('data-subject="support"'));
});

test('«بتستناك»: four counters that open popups; a sign-up is decided on its row', () => {
  const html = renderDashboard({ isOwner: true });
  assert.match(html, /<span class="subject-tab-name">بتستناك<\/span>/);
  assert.match(html, /<div class="home-counters" id="homeCounters"/);
  const main = read('src/public/js/main.js');
  assert.match(main, /const HOME_COUNTERS = Object\.freeze\(\[/);
  assert.equal((main.match(/^ {2}\{ key: '[a-z]+', title: '[^']+', icon: 'fa-[a-z-]+', tone: 'tone-[a-z]+', groups: \[/gm) || []).length, 4);
  assert.match(main, /followUpQuickButton\('approveProvider', \[item\.id\], 'قبول', 'ok'\)/);
  assert.match(main, /followUpQuickButton\('rejectProvider', \[item\.id\], 'رفض', 'no'\)/);
  assert.match(main, /followUpQuickButton\('approveStoreRequest', \[item\.id\], 'قبول', 'ok'\)/);
  // Every waiting kind is under one counter; «طوارئ» is the red bar on top.
  const counters = main.slice(main.indexOf('const HOME_COUNTERS'), main.indexOf('let followUpGroupsShown'));
  assert.match(counters, /const HOME_ALERT = Object\.freeze\(\{ key: 'sos',[^\n]*groups: \['sos'\] \}\);/);
  const groups = main.slice(main.indexOf('const FOLLOW_UP_GROUPS'), main.indexOf('});', main.indexOf('const FOLLOW_UP_GROUPS')));
  for (const [, key] of groups.matchAll(/^ {2}'?([a-z-]+)'?: \{ title:/gm)) {
    assert.ok(counters.includes(`'${key}'`), `${key} has a counter`);
  }
});
