// Dashboard layout: Android-matched day/dark themes, the menu by job whose
// sections are tabs (layout B, approved 2026-12-12; the same job for
// drivers, customers and stores is one tab with a kind switch), one search
// in the top bar, and a home page that opens on what waits for a decision.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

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

test('the menu is by job; every page is one tab, or one kind of a tab', () => {
  const html = renderDashboard();
  const subjects = [...html.matchAll(/<section class="subject-head(?: subject-head-bare)?" data-subject="([a-z-]+)"[\s\S]*?<\/section>/g)]
    .map((match) => ({
      id: match[1],
      html: match[0],
      tabs: [...match[0].matchAll(/class="subject-tab" data-page="([a-z-]+)" data-pages="([a-z -]+)"/g)]
        .map((m) => ({ page: m[1], pages: m[2].split(' ') })),
    }));
  const byId = Object.fromEntries(subjects.map((subject) => [subject.id, subject.tabs.map((tab) => tab.pages)]));

  assert.deepEqual(Object.keys(byId), ['home', 'orders', 'accounts', 'money', 'support', 'insurance', 'overview', 'messages', 'settings', 'staff', 'demo']);
  // الرئيسية is the circle alone (the owner, 2026-12-21); what it showed
  // before is «المتابعة والأرقام» under المزيد.
  assert.deepEqual(byId.home, [['home']]);
  assert.match(html, /<section class="subject-head subject-head-bare" data-subject="home"/);
  assert.deepEqual(byId.overview, [['follow-up'], ['dashboard'], ['areas']]);
  assert.deepEqual(byId.orders, [['orders'], ['store-orders']]);
  assert.deepEqual(byId.accounts, [['drivers', 'users', 'stores'], ['pending-providers', 'store-requests', 'store-changes'], ['store-images'], ['store-deals'], ['deletion-requests'], ['deleted-accounts']]);
  assert.deepEqual(byId.money, [['money-due'], ['commissions'], ['store-billing'], ['payment-confirmation'], ['commission-report']]);
  // «التأمين» on its own (the owner, 2026-12-18).
  assert.deepEqual(byId.insurance, [['insurance-cases'], ['insurance-wallets'], ['insurance-settings']]);
  assert.deepEqual(byId.support, [['support-chat'], ['driver-reports', 'user-reports', 'store-reports'], ['feedback']]);
  assert.deepEqual(byId.messages, [['broadcast-drivers', 'broadcast-users', 'broadcast-stores']]);
  assert.deepEqual(byId.settings, [['settings'], ['app-update'], ['ads'], ['legal'], ['store-sections']]);
  // «طلبات الموظفين» first: what waits for the owner (2026-12-12).
  assert.deepEqual(byId.staff, [['staff-requests'], ['staff'], ['staff-activity']]);
  assert.deepEqual(byId.demo, [['demo-kits']]);

  // The menu lists the same subjects, each with what it is for.
  const menu = [...html.matchAll(/class="subject-item" data-subject="([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(menu, Object.keys(byId));
  assert.equal((html.match(/class="subject-desc"/g) || []).length, menu.length);

  // Every page is in exactly one tab, and says what it is for: a tab of one
  // page on the tab, a tab with kinds on each kind of its switch.
  const pages = [...html.matchAll(/id="page-([a-z-]+)" class="page-section/g)].map((m) => m[1]);
  const inTabs = subjects.flatMap((subject) => subject.tabs.flatMap((tab) => tab.pages));
  assert.deepEqual([...inTabs].sort(), [...pages].sort());
  for (const subject of subjects) {
    for (const tab of subject.tabs) {
      if (tab.pages.length === 1) {
        const about = subject.html.match(new RegExp(`class="subject-tab" data-page="${tab.page}"[^>]*data-about="([^"]*)"`))[1];
        assert.ok(about.length > 20, tab.page);
        continue;
      }
      assert.equal(tab.page, tab.pages[0], 'a tab with kinds opens its first kind');
      const row = subject.html.match(new RegExp(`<div class="subject-kinds" role="group" aria-label="[^"]+" data-kinds-of="${tab.page}" hidden>([\\s\\S]*?)</div>`));
      assert.ok(row, `${tab.page} has its kind switch`);
      const kinds = [...row[1].matchAll(/class="subject-kind" data-page="([a-z-]+)" aria-pressed="false" data-about="([^"]*)"/g)];
      assert.deepEqual(kinds.map((m) => m[1]), tab.pages);
      for (const kind of kinds) assert.ok(kind[2].length > 20, kind[1]);
    }
  }

  // إضافة سائق: the accounts' button, opening a side panel.
  assert.match(byId.accounts && subjects.find((s) => s.id === 'accounts').html, /class="subject-action" data-subject-action="add-driver"/);
  assert.match(html, /id="page-add-driver" class="side-panel" role="dialog" aria-modal="true"/);
  // The account's own settings and sign-out are in حسابي.
  assert.match(html, /id="accountPanel"[\s\S]*data-admin-action="openResetPassword"[\s\S]*data-admin-action="manageTwoFactor"[\s\S]*id="timeFormatForm"[\s\S]*class="account-logout"/);
  // الموظفون is the owner's only.
  const staff = renderDashboard({ isOwner: false, permissions: ['drivers.view'] });
  assert.doesNotMatch(staff, /data-subject="staff"/);
  assert.doesNotMatch(staff, /data-subject="demo"|page-demo-kits|demo-kits\.js/);

  const main = read('src/public/js/main.js');
  assert.match(main, /return document\.querySelector\(`\.subject-tab\[data-pages~="\$\{CSS\.escape\(pageId\)\}"\]`\);/);
  assert.match(main, /function openSubjectTab\(tab\)/);
  assert.match(main, /row\.hidden = !tab \|\| row\.dataset\.kindsOf !== tab\.dataset\.page;/);
  assert.match(main, /button\.setAttribute\('aria-pressed', String\(button === kind\)\);/);
  // A tab with kinds is hidden only when all of its kinds are.
  assert.match(main, /if \(pagesOfTab\.every\(\(page\) => pageHidden\(page\)\)\) hide\(element\);/);
  assert.match(main, /each\('\.subject-kind\[data-page\]', \(element\) => \{ if \(pageHidden\(element\.dataset\.page\)\) hide\(element\); \}\);/);
});

test('home: opens on the circle; every waiting count sits on the tab or kind of its page', () => {
  const html = renderDashboard();
  // One list of what waits (بانتظارك) instead of the old cards.
  assert.doesNotMatch(html, /attention-card/);
  assert.match(html, /class="subject-tab" data-page="follow-up"/);
  const main = read('src/public/js/main.js');
  assert.match(main, /\} else \{\r?\n\s+\/\/[^\n]*\r?\n\s+navigateTo\('home', \{ push: false \}\);/);

  const badges = {
    pendingBadge: 'pending-providers', chatBadge: 'support-chat', driverReportsBadge: 'driver-reports',
    userReportsBadge: 'user-reports', deletionRequestsBadge: 'deletion-requests', staffActivityBadge: 'staff-activity',
    feedbackBadge: 'feedback', overdueOrdersBadge: 'orders', storeRequestsBadge: 'store-requests', storeReportsBadge: 'store-reports',
    storeImagesBadge: 'store-images', storeChangesBadge: 'store-changes',
  };
  for (const [badge, page] of Object.entries(badges)) {
    assert.match(html, new RegExp(`class="subject-(?:tab|kind)" data-page="${page}"[^\\n]*id="${badge}"`), `${badge} belongs to ${page}`);
  }
  // A tab with kinds shows their total before it is opened.
  assert.match(html, /data-pages="pending-providers store-requests store-changes"[^\n]*class="subject-tab-sum"/);
  assert.match(html, /data-pages="driver-reports user-reports store-reports"[^\n]*class="subject-tab-sum"/);
  assert.match(main, /\(function setUpKindTabCounts\(\)/);
  // The menu is the way to every service: no second grid of links.
  assert.doesNotMatch(html, /class="quick-link"/);

  // The figures keep their ids (filled by main.js).
  for (const id of ['totalDrivers', 'activeDrivers', 'inactiveDrivers', 'totalUsers', 'activeUsers', 'inactiveUsers',
    'prodAccepted', 'passAccepted', 'cargoAccepted', 'totalCommission', 'monthCommission', 'topDriver', 'pendingDrivers',
    'totalStores', 'openStores', 'closedStores']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }

  assert.match(main, /closest\('\[data-goto-page\]'\)/);
  assert.match(main, /navigateTo\(target\.dataset\.gotoPage\)/);
  assert.match(main, /function visibleBadgeCount\(badge\)/);
  assert.match(main, /function openSubject\(subjectId\)/);
  assert.match(main, /\(function setUpSubjectCounts\(\)/);
});

test('one search in the top bar: drivers, customers and stores, and the orders search', () => {
  const html = renderDashboard();
  assert.match(html, /<form class="global-search" id="globalSearchForm" role="search" data-perm-any="drivers\.view users\.view stores\.view orders\.view"/);
  assert.match(html, /<input id="globalSearchInput" type="search"[^>]*aria-label="[^"]+"[^>]*aria-controls="globalSearchResults"/);
  const main = read('src/public/js/main.js');
  // The same searches as the pages, each kind only with its permission.
  assert.match(main, /permission: 'drivers\.view', url: \(q\) => `\/admin\/drivers\/search\?id=\$\{encodeURIComponent\(q\)\}`/);
  assert.match(main, /permission: 'users\.view', url: \(q\) => `\/admin\/users\/search\?id=\$\{encodeURIComponent\(q\)\}`/);
  assert.match(main, /permission: 'stores\.view', url: \(q\) => `\/admin\/stores\?q=\$\{encodeURIComponent\(q\)\}`/);
  assert.match(main, /GLOBAL_SEARCH_KINDS\.filter\(\(kind\) => adminCan\(kind\.permission\)\)/);
  assert.match(main, /const orders = adminCan\('orders\.view'\)/);
  // Enter, or a short pause while typing (the owner, 2026-12-18).
  assert.match(main, /form\.addEventListener\('submit', \(event\) => \{\r?\n\s+event\.preventDefault\(\);\r?\n\s+clearTimeout\(typing\);\r?\n\s+search\(\);/);
  assert.match(main, /typing = setTimeout\(search, 350\);/);
  // A result opens in a popup, on the page you are on (quick-access.js).
  assert.match(main, /if \(item\.dataset\.globalKind === 'driver'\) \{ openAccountPopup\('driver', id\); return; \}/);
  assert.match(main, /if \(item\.dataset\.globalKind === 'user'\) \{ openAccountPopup\('user', id\); return; \}/);
  assert.match(main, /if \(item\.dataset\.globalKind === 'store'\) \{ openAccountPopup\('store', id\); return; \}/);
  // An order by its number.
  assert.match(main, /\/admin\/api\/order-lookup\?q=/);
});

test('settings: one row per setting; the forms keep their ids; the report is a page', () => {
  const html = renderDashboard();
  const settings = html.slice(html.indexOf('id="page-settings"'), html.indexOf('id="page-legal"'));
  const rows = [...settings.matchAll(/<details class="settings-row"[^>]*>\s*<summary>[\s\S]*?<strong>([^<]+)<\/strong>/g)].map((m) => m[1]);
  assert.deepEqual(rows, ['وضع الصيانة', 'تأكيد بريد الحسابات القديمة', 'عمولة المنصة على كل طلب', 'الاشتراك الشهري', 'بيانات الشركة على الفواتير', 'السيرفر']);
  for (const id of ['maintenancePanel', 'maintenanceForm', 'emailConfirmPanel', 'emailConfirmForm', 'commissionSettingsForm', 'commissionPlanSettingsForm', 'companyDetailsForm']) {
    assert.match(settings, new RegExp(`id="${id}"`), id);
  }
  // The maintenance banner opens its row.
  // The insurance setup is its own page now (2026-12-18), same form ids.
  assert.match(html, /id="page-insurance-settings" class="page-section">[\s\S]*?id="insurancePanel"[\s\S]*?id="insuranceForm"/);
  assert.match(html, /data-goto-page="settings" data-open-row="maintenanceRow"/);
  assert.match(settings, /<details class="settings-row" id="maintenanceRow"/);

  // المال ← تقرير العمولة: today or this month, and the month's CSV.
  assert.match(html, /id="page-commission-report" class="page-section"/);
  const main = read('src/public/js/main.js');
  assert.match(main, /'commission-report': \['dashboard\.money'\]/);
  assert.match(main, /renderCommissionReport\(commissionReportPeriod, subEl, content, 'commissionExportMonthPage'\)/);
  assert.match(main, /async function downloadCommissionCsv\(selectId = 'commissionExportMonth'\)/);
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
