// Dashboard layout: Android-matched day/dark themes, the menu's eight
// subjects whose sections are tabs (layout A, approved 2026-12-09), and a
// home page with "needs attention" cards.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function renderDashboard() {
  return ejs.render(read('src/views/admin/index.ejs'), {
    csrfToken: 'test-token',
    assetVersion: 'abc123',
    adminTimeFormat: '12h',
  }, { filename: path.join(root, 'src/views/admin/index.ejs') });
}

test('the menu has the eight subjects; every page is one tab of one subject', () => {
  const html = renderDashboard();
  const subjects = [...html.matchAll(/<section class="subject-head" data-subject="([a-z-]+)"[\s\S]*?<\/section>/g)]
    .map((match) => ({
      id: match[1],
      pages: [...match[0].matchAll(/class="subject-tab" data-page="([a-z-]+)"/g)].map((m) => m[1]),
    }));
  const byId = Object.fromEntries(subjects.map((subject) => [subject.id, subject.pages]));

  assert.deepEqual(Object.keys(byId), ['home', 'orders', 'drivers', 'customers', 'stores', 'support', 'settings', 'staff']);
  assert.deepEqual(byId.home, ['dashboard', 'follow-up', 'areas']);
  assert.deepEqual(byId.orders, ['orders', 'commissions', 'payment-confirmation']);
  assert.deepEqual(byId.drivers, ['drivers', 'pending-providers', 'driver-reports', 'broadcast-drivers']);
  assert.deepEqual(byId.customers, ['users', 'user-reports', 'broadcast-users']);
  assert.deepEqual(byId.stores, ['stores', 'store-requests', 'store-orders', 'store-billing', 'store-sections', 'store-reports', 'broadcast-stores']);
  assert.deepEqual(byId.support, ['support-chat', 'feedback', 'deletion-requests', 'deleted-accounts']);
  assert.deepEqual(byId.settings, ['settings', 'ads', 'legal', 'app-update']);
  assert.deepEqual(byId.staff, ['staff', 'staff-activity']);

  // The menu lists the same subjects, each with what it is for.
  const menu = [...html.matchAll(/class="subject-item" data-subject="([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(menu, Object.keys(byId));
  assert.equal((html.match(/class="subject-desc"/g) || []).length, menu.length);

  // Every page is a tab exactly once, and every tab says what it is for.
  const pages = [...html.matchAll(/id="page-([a-z-]+)" class="page-section/g)].map((m) => m[1]);
  const tabs = subjects.flatMap((subject) => subject.pages);
  assert.deepEqual([...tabs].sort(), [...pages].sort());
  const abouts = [...html.matchAll(/class="subject-tab" data-page="[a-z-]+"[^>]*data-about="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(abouts.length, tabs.length);
  for (const about of abouts) assert.ok(about.length > 20, about);

  // إضافة سائق: the drivers' button, opening a side panel.
  assert.match(html, /class="subject-action" data-subject-action="add-driver"/);
  assert.match(html, /id="page-add-driver" class="side-panel" role="dialog" aria-modal="true"/);
  // The account's own settings and sign-out are in حسابي.
  assert.match(html, /id="accountPanel"[\s\S]*data-admin-action="openResetPassword"[\s\S]*data-admin-action="manageTwoFactor"[\s\S]*id="timeFormatForm"[\s\S]*class="account-logout"/);
});

test('home page: attention cards follow the sections\' badges and open their page', () => {
  const html = renderDashboard();
  const cards = [...html.matchAll(/class="attention-card[^"]*" data-goto-page="([a-z-]+)" data-attention-source="([A-Za-z]+)"/g)]
    .map((m) => ({ page: m[1], badge: m[2] }));
  // Six for every account, and the owner's new staff activity.
  assert.equal(cards.length, 9);
  for (const card of cards) {
    // The badge exists, and it sits on the tab of the same page.
    const item = html.match(new RegExp(`class="subject-tab" data-page="${card.page}"[^\\n]*id="${card.badge}"`));
    assert.ok(item, `${card.badge} belongs to ${card.page}`);
  }
  // The menu is the way to every service: no second grid of links.
  assert.doesNotMatch(html, /class="quick-link"/);

  // The figures keep their ids (filled by main.js).
  for (const id of ['totalDrivers', 'activeDrivers', 'inactiveDrivers', 'totalUsers', 'activeUsers', 'inactiveUsers',
    'prodAccepted', 'passAccepted', 'cargoAccepted', 'totalCommission', 'monthCommission', 'topDriver', 'pendingDrivers',
    'totalStores', 'openStores', 'closedStores']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }

  const main = read('src/public/js/main.js');
  assert.match(main, /closest\('\[data-goto-page\]'\)/);
  assert.match(main, /navigateTo\(target\.dataset\.gotoPage\)/);
  assert.match(main, /function visibleBadgeCount\(badge\)/);
  assert.match(main, /function openSubject\(subjectId\)/);
  assert.match(main, /\(function setUpSubjectCounts\(\)/);
});

test('day and dark themes use the Android palette and only theme tokens', () => {
  const css = read('src/public/css/style.css');
  const tokens = css.slice(0, css.indexOf('* { margin: 0;'));
  const components = css.slice(css.indexOf('* { margin: 0;')).replace(/\/\*[\s\S]*?\*\//g, '');

  // Same values as lib/services/theme_service.dart.
  for (const value of ['#061624', '#102838', '#0bcbd0', '#f5fafc', '#e9b35b']) assert.match(tokens, new RegExp(value));
  assert.match(tokens, /:root\[data-theme="day"\]/);
  for (const value of ['#f8f8f5', '#00838f', '#10273b', '#c8872c']) assert.match(tokens, new RegExp(value));

  // Components never hard-code a colour, so both themes cover everything.
  assert.deepEqual(components.match(/#[0-9a-fA-F]{3,8}\b/g) || [], []);
  assert.doesNotMatch(components, /rgba?\((?!127, 127, 127)/);

  // The theme is applied before the first paint and switched from the app bar.
  for (const view of ['src/views/admin/index.ejs', 'src/views/admin/login.ejs']) {
    const source = read(view);
    assert.ok(source.indexOf('/js/theme.js') < source.indexOf('</head>'), view);
  }
  assert.match(read('src/views/admin/index.ejs'), /class="theme-toggle" data-theme-toggle/);
  const theme = read('src/public/js/theme.js');
  assert.match(theme, /prefers-color-scheme: light/);
  assert.match(theme, /localStorage\.setItem\(KEY, next\)/);
  assert.match(theme, /setAttribute\('aria-pressed'/);
});
