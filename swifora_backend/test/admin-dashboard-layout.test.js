// Dashboard layout: Android-matched day/dark themes, the menu of six doors
// (the owner, 2026-12-23) whose options each open in a window of their own,
// one search in the top bar, and a home page that opens on the accounts and
// on what waits for a decision.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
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

/** The heads of the page: { id, door, html, pages }. */
function headsOf(html) {
  return [...html.matchAll(/<section class="subject-head(?: subject-head-bare)?" data-subject="([a-z-]+)"(?: data-door="([a-z]+)")?[\s\S]*?<\/section>/g)]
    .map((match) => ({
      id: match[1],
      door: match[2] || '',
      html: match[0],
      pages: [...match[0].matchAll(/class="subject-tab" data-page="([a-z-]+)"/g)].map((m) => m[1]),
    }));
}

test('six doors, and every option of the dashboard in a window of its own', () => {
  const html = renderDashboard();
  const heads = headsOf(html);
  const doors = Object.fromEntries(heads.filter((head) => !head.door).map((head) => [head.id, head.pages]));
  assert.deepEqual(doors, {
    home: ['home'],
    orders: ['orders', 'store-orders'],
    accounts: ['drivers', 'users', 'stores'],
    money: ['money-due'],
    support: ['support-chat'],
    more: ['more'],
  });
  const options = (door) => Object.fromEntries(heads.filter((head) => head.door === door).map((head) => [head.id, head.pages]));
  // «بوصّلها أنا» (2026-12-25) beside the pickup.
  assert.deepEqual(options('orders'), {
    pickup: ['store-pickup', 'store-own-delivery'], 'order-times': ['order-times'], 'order-types': ['order-types'], 'late-orders': ['late-orders'],
    'cannot-deliver-limit': ['cannot-deliver-limit'], 'store-times': ['store-times'],
  });
  assert.deepEqual(options('accounts'), {
    joining: ['pending-providers', 'store-requests', 'refused-signups'], reps: ['reps'], 'store-changes': ['store-changes'], outside: ['outside-drivers'], 'fake-places': ['fake-places'], 'driver-paper-reviews': ['driver-paper-reviews'], 'driver-papers': ['driver-papers'], 'store-images': ['store-images'],
    'driver-changes': ['driver-changes'], 'driver-licences': ['driver-licences'], stopped: ['stopped-accounts'],
    'store-deals': ['store-deals'], 'store-sections': ['store-sections'], deletion: ['deletion-requests', 'deleted-accounts'], areas: ['areas'],
    places: ['places'],
    'refusal-limit': ['refusal-limit'],
  });
  assert.deepEqual(options('money'), {
    'money-account': ['money-account'],
    commissions: ['commissions'], 'store-billing': ['store-billing'], payment: ['payment-confirmation'], report: ['commission-report'], 'store-sales': ['store-sales'],
    insurance: ['insurance-cases', 'insurance-wallets', 'insurance-settings'], 'commission-amount': ['commission-amount'],
    subscription: ['subscription'], company: ['company-details'],
    'payment-contact': ['payment-contact'], 'offer-pricing': ['offer-pricing'], 'free-days': ['free-days'],
    'payment-code-hours': ['payment-code-hours'],
  });
  assert.deepEqual(options('support'), {
    reports: ['driver-reports', 'user-reports', 'store-reports'], feedback: ['feedback'],
    messages: ['broadcast-drivers', 'broadcast-users', 'broadcast-stores'],
    'support-hours': ['support-hours'], 'support-names': ['support-names'], 'notice-texts': ['notice-texts'],
    'email-texts': ['email-texts'], 'ready-texts': ['ready-texts'],
  });
  assert.deepEqual(options('more'), {
    ads: ['ads'], 'app-update': ['app-update', 'old-apps'], 'code-deadline': ['code-deadline'], legal: ['legal', 'legal-versions'], 'contact-links': ['contact-links'], 'email-confirm': ['email-confirm'], maintenance: ['maintenance'],
    figures: ['dashboard'], 'platform-report': ['platform-report'], server: ['server-health'], backup: ['backup-status'], 'app-features': ['app-features'], 'ad-display': ['ad-display'], problems: ['problems'], demo: ['demo-kits'], staff: ['staff-requests', 'staff-approvals', 'staff', 'staff-activity'],
  });

  // Every page is in exactly one tab, and says what it is for.
  const pages = [...html.matchAll(/id="page-([a-z-]+)" class="page-section/g)].map((m) => m[1]);
  assert.deepEqual(heads.flatMap((head) => head.pages).sort(), [...pages].sort());
  for (const [, page, about] of html.matchAll(/class="subject-tab" data-page="([a-z-]+)"[^>]*data-about="([^"]*)"/g)) assert.ok(about.length > 20, page);

  // Every option has a tile, on its own door, and a line saying what it is.
  const tiles = [...html.matchAll(/class="option-tile" data-pages="([a-z -]+)" title="([^"]+)"/g)].map((m) => m[1].split(' '));
  const optionPages = heads.filter((head) => head.door).flatMap((head) => head.pages);
  assert.deepEqual(tiles.flat().sort(), optionPages.sort());
  for (const head of heads.filter((item) => !item.door && !['home', 'more'].includes(item.id))) {
    const own = [...head.html.matchAll(/class="option-tile" data-pages="([a-z -]+)"/g)].flatMap((m) => m[1].split(' '));
    assert.deepEqual(own.sort(), Object.values(options(head.id)).flat().sort(), head.id);
  }
  // The menu lists the doors; each counts its own page and all its options.
  const menu = [...html.matchAll(/class="subject-item" data-subject="([a-z]+)" data-pages="([a-z -]+)"/g)];
  assert.deepEqual(menu.map((m) => m[1]), Object.keys(doors));
  assert.deepEqual(menu.flatMap((m) => m[2].split(' ')).sort(), [...pages].sort());

  // إضافة سائق: the accounts' button, opening a side panel.
  assert.match(heads.find((head) => head.id === 'accounts').html, /class="option-tile option-tile-add" data-subject-action="add-driver"/);
  assert.match(html, /id="page-add-driver" class="side-panel" role="dialog" aria-modal="true"/);
  // The account's own settings and sign-out are in حسابي.
  assert.match(html, /id="accountPanel"[\s\S]*data-admin-action="openResetPassword"[\s\S]*data-admin-action="manageTwoFactor"[\s\S]*id="timeFormatForm"[\s\S]*class="account-logout"/);
  // الموظفون, حساب عرض, السيرفر and the money settings are the owner's only.
  const staff = renderDashboard({ isOwner: false, permissions: ['drivers.view'] });
  assert.doesNotMatch(staff, /data-subject="(?:staff|demo|server|code-deadline)"|page-code-deadline|code-deadline\.js|page-demo-kits|demo-kits\.js|page-server-health|page-staff|page-(?:legal-versions|payment-contact|offer-pricing|free-days|payment-code-hours|refusal-limit|store-times|contact-links|order-times|order-types|late-orders|cannot-deliver-limit|ad-display|app-features)|money-settings\.js|(?:page-|js\/)backup-status|money-account\.js|page-money-account|حساب المصاري/);
});

test('an option opens in one window over the page, and goes back to it', () => {
  const html = renderDashboard();
  assert.match(html, /<div id="optionWindow" class="modal-overlay option-window" role="dialog" aria-modal="true" aria-labelledby="optionWindowName">/);
  assert.match(html, /<button type="button" class="option-back" data-quick-close-btn>/);
  const main = read('src/public/js/main.js').replace(/\r\n/g, '\n');
  // The heads of the options and their pages move into it.
  assert.match(main, /document\.querySelectorAll\('\.subject-head\[data-door\]'\)\.forEach\(\(head\) => \{\n\s+optionHost\.append\(head, /);

  // navigateTo with the window's own code, on a small fake page.
  const slice = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from)));
  const calls = [];
  const shown = new Set();
  const heads = { orders: '', 'pending-providers': 'accounts', 'store-requests': 'accounts', drivers: '', home: '' };
  const context = {
    calls,
    pages: Object.fromEntries(Object.keys(heads).map((page) => [page, {}])),
    window: { scrollTo() {} },
    location: { hash: '' },
    history: {
      state: null,
      pushState(state, title, hash) { this.state = state; context.location.hash = hash; calls.push(`push ${hash}`); },
      replaceState(state, title, hash) { this.state = state; context.location.hash = hash; calls.push(`replace ${hash}`); },
    },
    CSS: { escape: (value) => value },
    optionWindow: {
      dataset: {},
      classList: { contains: (name) => shown.has(name), add: (name) => shown.add(name), remove: (name) => shown.delete(name) },
      querySelector: () => ({ scrollTop: 0 }),
    },
    optionHost: { querySelectorAll: () => [] },
    document: {
      getElementById: () => ({ scrollTop: 0, textContent: '' }),
      querySelector: () => ({ querySelectorAll: () => [{ dataset: { page: 'drivers' } }] }),
    },
    subjectTabOf: () => null,
    subjectHeadOf: (page) => (page in heads ? { dataset: heads[page] ? { door: heads[page] } : {} } : null),
    adminCanOpenPage: () => true,
    LIVE_PAGE_LOADERS: { drivers: () => calls.push('read drivers again') },
    loadPageData: (page) => calls.push(`load ${page}`),
    pageNameOf: (page) => page,
    switchPage() {}, markActiveNavigation() {}, updatePageTitle() {}, closeAddDriverPanel() {}, closeAddStorePanel() {}, reportAdminActivity() {},
  };
  vm.runInNewContext([
    slice('const MOVED_PAGES', '// ====='),
    'let basePageId = "";',
    slice('/** Whether [pageId] is a part of an option', 'optionWindow.querySelector('),
    slice('/** Opens (or moves) the window', 'function switchPage(pageId) {'),
    slice('function navigateTo(pageId', "window.addEventListener('popstate'"),
    'this.navigateTo = navigateTo;',
  ].join('\n'), context);

  // An address opened directly has its door's list under it.
  context.navigateTo('pending-providers', { push: false });
  assert.deepEqual(calls, ['load drivers', 'load pending-providers']);
  assert.equal(shown.has('show'), true);
  // Its other part stays in the same window, with no step more to go back.
  calls.length = 0;
  context.navigateTo('store-requests');
  assert.deepEqual(calls, ['replace #store-requests', 'load store-requests']);
  // A door closes the window.
  calls.length = 0;
  context.navigateTo('orders');
  assert.equal(shown.has('show'), false);
  assert.deepEqual(calls, ['push #orders', 'load orders']);
  // From a list, an option is one step; the list is not loaded again under it.
  calls.length = 0;
  context.navigateTo('store-requests');
  assert.deepEqual(calls, ['push #store-requests', 'load store-requests']);
  // Addresses from before 2026-12-23 still open.
  calls.length = 0;
  context.navigateTo('follow-up', { push: false });
  assert.deepEqual(calls, ['load home']);
});

test('home: opens on the circle; every waiting count sits on the tab of its page', () => {
  const html = renderDashboard();
  const main = read('src/public/js/main.js');
  assert.match(main, /\} else \{\r?\n\s+\/\/[^\n]*\r?\n\s+navigateTo\('home', \{ push: false \}\);/);

  const badges = {
    pendingBadge: 'pending-providers', chatBadge: 'support-chat', driverReportsBadge: 'driver-reports',
    userReportsBadge: 'user-reports', deletionRequestsBadge: 'deletion-requests', staffActivityBadge: 'staff-activity',
    feedbackBadge: 'feedback', overdueOrdersBadge: 'orders', storeRequestsBadge: 'store-requests', storeReportsBadge: 'store-reports',
    storeImagesBadge: 'store-images', storeChangesBadge: 'store-changes', staffRequestsBadge: 'staff-requests',
    driverChangesBadge: 'driver-changes', driverLicencesBadge: 'driver-licences', driverPapersBadge: 'driver-papers',
    paperReviewsBadge: 'driver-paper-reviews',
  };
  for (const [badge, page] of Object.entries(badges)) {
    assert.match(html, new RegExp(`class="subject-tab" data-page="${page}"[^\\n]*id="${badge}"`), `${badge} belongs to ${page}`);
  }
  // A door and a tile show what waits inside before they are opened.
  assert.match(main, /\(function setUpSubjectCounts\(\)/);
  assert.match(main, /document\.querySelectorAll\('\.subject-item\[data-pages\], \.option-tile\[data-pages\]'\)/);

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
});

test('one search in the top bar: the options of the dashboard, the accounts, and the orders search', () => {
  const html = renderDashboard();
  assert.match(html, /<form class="global-search" id="globalSearchForm" role="search" autocomplete="off">/);
  assert.match(html, /<input id="globalSearchInput" type="search"[^>]*aria-label="[^"]+"[^>]*aria-controls="globalSearchResults"/);
  const main = read('src/public/js/main.js');
  // The same searches as the pages, each kind only with its permission.
  assert.match(main, /permission: 'drivers\.view', url: \(q\) => `\/admin\/drivers\/search\?id=\$\{encodeURIComponent\(q\)\}`/);
  assert.match(main, /permission: 'users\.view', url: \(q\) => `\/admin\/users\/search\?id=\$\{encodeURIComponent\(q\)\}`/);
  assert.match(main, /permission: 'stores\.view', url: \(q\) => `\/admin\/stores\?q=\$\{encodeURIComponent\(q\)\}`/);
  assert.match(main, /GLOBAL_SEARCH_KINDS\.filter\(\(kind\) => adminCan\(kind\.permission\)\)/);
  assert.match(main, /const orders = adminCan\('orders\.view'\)/);
  // An option by its name, and only one this account may open.
  assert.match(main, /function globalSearchOptions\(query\)/);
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

test('each setting has its own window; the forms keep their ids; the report is a page', () => {
  const html = renderDashboard();
  const own = (page) => {
    const from = html.indexOf(`id="page-${page}" class="page-section"`);
    assert.ok(from > 0, page);
    return html.slice(from, html.indexOf('class="page-section"', from + page.length + 40));
  };
  for (const [page, ids] of Object.entries({
    maintenance: ['maintenancePanel', 'maintenanceForm'],
    'email-confirm': ['emailConfirmPanel', 'emailConfirmForm'],
    'commission-amount': ['commissionSettingsForm'],
    subscription: ['commissionPlanSettingsForm'],
    'company-details': ['companyDetailsForm'],
    'insurance-settings': ['insurancePanel', 'insuranceForm'],
    'server-health': ['serverHealth-disk', 'serverHealth-memory', 'serverHealth-cpu'],
    'store-pickup': ['storePickupPanel'],
    'store-own-delivery': ['storeOwnDeliveryPanel'],
  })) {
    for (const id of ids) assert.ok(own(page).includes(`id="${id}"`), `${id} in ${page}`);
  }
  // The banners open the windows they are about.
  assert.match(html, /id="maintenanceBanner"[\s\S]*?data-goto-page="maintenance"/);
  assert.match(html, /id="serverHealthBanner"[\s\S]*?data-goto-page="server-health"/);

  // الفلوس ← تقرير العمولة: today or this month, and the month's file.
  assert.match(html, /id="page-commission-report" class="page-section"/);
  const main = read('src/public/js/main.js');
  assert.match(main, /'commission-report': \['dashboard\.money'\]/);
  assert.match(main, /renderCommissionReport\(commissionReportPeriod, subEl, content, 'commissionExportMonthPage'\)/);
  assert.match(main, /async function downloadCommissionCsv\(selectId = 'commissionExportMonth'\)/);
});

test('on phones every list is cards: the column\'s name beside each value', () => {
  assert.match(renderDashboard(), /\/js\/table-cards\.js\?v=abc123/);
  const js = read('src/public/js/table-cards.js');
  const cell = (text, colSpan = 1) => {
    const classes = new Set();
    return { textContent: text, colSpan, dataset: {}, classes, classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
  };
  const head = { rows: [{ cells: [cell(' السائق '), cell('الجوال'), cell('إجراء')] }] };
  const row = { parentElement: {}, cells: [cell('محمد'), cell('0599'), cell('عرض')] };
  const empty = { parentElement: {}, cells: [cell('ما في نتائج', 3)] };
  const table = { tHead: head, rows: [{ parentElement: head, cells: [] }, row, empty], classes: [], classList: { add: (name) => table.classes.push(name) } };
  vm.runInNewContext(js, {
    document: { body: {}, querySelectorAll: () => [table] },
    MutationObserver: class { observe() {} },
    queueMicrotask,
  });
  assert.deepEqual(table.classes, ['card-table']);
  assert.deepEqual(row.cells.map((item) => item.dataset.label), ['السائق', 'الجوال', 'إجراء']);
  assert.deepEqual(row.cells.map((item) => item.classes.has('card-wide')), [false, false, true]);
  assert.equal(empty.cells[0].classes.has('card-wide'), true);
  assert.match(read('src/public/css/style.css'), /\.card-table td:not\(\.card-wide\)::before \{ content: attr\(data-label\);/);
});

test('every icon the dashboard names is in the icon set it loads', () => {
  // Font Awesome 6.0.0-beta3: these came later and show nothing.
  const files = ['views/admin/index.ejs', 'public/js/main.js', 'public/js/staff.js', 'public/js/quick-access.js', 'public/js/insurance.js'];
  for (const file of files) {
    assert.doesNotMatch(read(`src/${file}`), /shield-halved|chart-simple|envelope-circle-check|mobile-screen(?!-button)/, file);
  }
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
