// Dashboard v3 layout: Android-matched day/dark themes, menu grouped by kind
// of service, and a home page with "needs attention" cards and every
// service one click away.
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

test('the menu groups similar services; every page appears once', () => {
  const html = renderDashboard();
  const groups = [...html.matchAll(/data-nav-group="([a-z-]+)"[\s\S]*?<\/ul>/g)]
    .map((match) => ({
      id: match[1],
      pages: [...match[0].matchAll(/data-page="([a-z-]+)"/g)].map((m) => m[1]),
    }));
  const byId = Object.fromEntries(groups.map((group) => [group.id, group.pages]));

  assert.deepEqual(byId.orders, ['orders', 'commissions', 'payment-confirmation']);
  assert.deepEqual(byId.drivers, ['drivers', 'pending-providers', 'add-driver', 'driver-reports', 'broadcast-drivers']);
  assert.deepEqual(byId.users, ['users', 'user-reports', 'broadcast-users']);
  assert.deepEqual(byId.support, ['support-chat', 'feedback', 'deletion-requests', 'deleted-accounts']);
  assert.deepEqual(byId.system, ['ads', 'areas', 'settings']);

  const pages = [...html.matchAll(/id="page-([a-z-]+)" class="page-section/g)].map((m) => m[1]);
  const menu = [...html.matchAll(/<li[^>]*data-page="([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...menu].sort(), [...pages].sort());

  // Each group folds from a real button that says whether it is open.
  for (const group of groups) {
    assert.match(html, new RegExp(`aria-controls="navGroup-${group.id}"`));
    assert.match(html, new RegExp(`<ul id="navGroup-${group.id}">`));
  }
});

test('home page: attention cards follow the sidebar badges and open their page', () => {
  const html = renderDashboard();
  const cards = [...html.matchAll(/class="attention-card[^"]*" data-goto-page="([a-z-]+)" data-attention-source="([A-Za-z]+)"/g)]
    .map((m) => ({ page: m[1], badge: m[2] }));
  // Six for every account, and the owner's new staff activity.
  assert.equal(cards.length, 7);
  for (const card of cards) {
    // The badge exists, and it sits on the menu item of the same page.
    const item = html.match(new RegExp(`<li data-page="${card.page}">[^\\n]*id="${card.badge}"`));
    assert.ok(item, `${card.badge} belongs to ${card.page}`);
  }

  // Every quick link opens an existing page; every page but the home page has one.
  const pages = [...html.matchAll(/id="page-([a-z-]+)" class="page-section/g)].map((m) => m[1]);
  const quick = [...html.matchAll(/class="quick-link" data-goto-page="([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(quick)].sort(), pages.filter((page) => page !== 'dashboard').sort());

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
  assert.match(main, /unfoldNavGroupOf\(pageId\)/);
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
