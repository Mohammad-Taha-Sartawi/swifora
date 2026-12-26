// Dashboard findings of the audit of 2026-12-23: what a button says happened
// is what happened. Each function of main.js runs here with a page and a
// server made for the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const labels = require('../src/services/adminUiLabels');

function fn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}
function constant(name) {
  const match = main.match(new RegExp(`const ${name} = [\\s\\S]*?;\\n`));
  assert.ok(match, name);
  return match[0];
}

/** Runs the named pieces; [server](url, options) answers { status, data }. */
function run(pieces, { server = () => ({ status: 200, data: { success: true } }), confirm = true, elements = {}, extra = {} } = {}) {
  const calls = [];
  const alerts = [];
  const asked = [];
  const context = {
    console: { error() {} },
    escapeHtml: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    adminAlert: (text) => { alerts.push(text); },
    adminConfirm: async (text) => { asked.push(text); return typeof confirm === 'function' ? confirm(text) : confirm; },
    adminFetch: async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', body: options.body });
      const { status = 200, data = {} } = await server(url, options);
      return { ok: status < 400, status, json: async () => data };
    },
    loadDashboardStats: () => {},
    formatDisplayDateTime: (value) => String(value),
    formatDisplayDate: (value) => String(value),
    document: {
      getElementById: (id) => elements[id] || null,
      querySelector: (selector) => elements[selector] || null,
      querySelectorAll: () => [],
    },
    ...extra,
  };
  vm.createContext(context);
  vm.runInContext(pieces.join('\n'), context);
  return { context, calls, alerts, asked };
}

const button = (action, args, label) => `[${action}:${args.join(',')}:${label}]`;
const REPORTS = ['reportStatusButtons', 'changeReport', 'setReportStatus', 'resolveReport', 'rejectReport', 'reopenReport', 'deleteReport'];

test('reports: an open one is solved or refused, a closed one goes back to open', () => {
  const { context } = run([constant('REPORT_OPEN_STATUSES'), fn('reportStatusButtons')], { extra: { accountActionButton: button } });
  assert.equal(context.reportStatusButtons('store', { reportId: 'R1', status: 'in-review' }), '[resolveReport:store,R1:تم الحل][rejectReport:store,R1:ارفض الشكوى]');
  assert.equal(context.reportStatusButtons('user', { reportId: 'R1', status: 'in-progress' }), '[resolveReport:user,R1:تم الحل][rejectReport:user,R1:ارفض الشكوى]');
  assert.equal(context.reportStatusButtons('user', { reportId: 'R1', status: 'resolved' }), '[reopenReport:user,R1:رجّعها مفتوحة]');
  assert.equal(context.reportStatusButtons('driver', { reportId: 'R1', status: 'rejected' }), '[reopenReport:driver,R1:رجّعها مفتوحة]');
  for (const type of ['driver', 'user', 'store']) assert.ok(main.includes(`\${reportStatusButtons('${type}', report)}`), type);
  for (const action of ['rejectReport', 'reopenReport']) {
    assert.deepEqual(labels.ACTIONS[action]?.[1], 'reports.status');
    assert.match(main, new RegExp(`\\n  ${action}: 'reports\\.status',`));
    assert.match(main, new RegExp(`const adminActionHandlers = Object\\.freeze\\(\\{[\\s\\S]*?\\n  ${action},\\n[\\s\\S]*?\\n\\}\\);`));
  }
});

test('reports: each button sends its state, and «تم» only when the server did it', async () => {
  const reloaded = [];
  const extra = { reloadReports: (type) => reloaded.push(type) };
  const pieces = [constant('REPORT_OPEN_STATUSES'), ...REPORTS.map(fn)];
  const good = run(pieces, { extra });
  await good.context.resolveReport('user', 'R1');
  await good.context.rejectReport('user', 'R1');
  await good.context.reopenReport('user', 'R1');
  await good.context.deleteReport('user', 'R1');
  assert.deepEqual(good.calls.map((c) => [c.method, c.url, c.body && JSON.parse(c.body).status]), [
    ['PUT', '/admin/reports/R1/status', 'resolved'],
    ['PUT', '/admin/reports/R1/status', 'rejected'],
    ['PUT', '/admin/reports/R1/status', 'in-review'],
    ['DELETE', '/admin/reports/R1', undefined],
  ]);
  assert.equal(good.alerts.length, 4);
  assert.equal(reloaded.length, 4);

  const bad = run(pieces, { extra, server: () => ({ status: 403, data: { success: false, message: 'أنت غير مخوّل.' } }) });
  await bad.context.resolveReport('user', 'R1');
  await bad.context.deleteReport('user', 'R1');
  assert.deepEqual(bad.alerts, ['أنت غير مخوّل.', 'أنت غير مخوّل.']);
  const down = run(pieces, { extra, server: () => { throw new Error('offline'); } });
  await down.context.rejectReport('user', 'R1');
  assert.match(down.alerts[0], /الشكوى ضلّت زي ما هي/);
  const cancelled = run(pieces, { extra, confirm: false });
  await cancelled.context.rejectReport('user', 'R1');
  assert.equal(cancelled.calls.length, 0);
});

test('suggestions: «الكل مقروء» that failed says so', async () => {
  const { context, alerts } = run([fn('markAllFeedbackRead')], {
    server: () => ({ status: 500, data: { success: false } }), extra: { loadFeedback: () => {} },
  });
  await context.markAllFeedbackRead();
  assert.match(alerts[0], /ما قدرنا نحدّث الاقتراحات/);
});

function broadcast(options) {
  const elements = {
    title: { value: 'عرض اليوم' }, body: { value: 'التوصيل مجاني' }, result: {},
  };
  return {
    elements,
    ...run([
      constant('BROADCAST_GROUP_NAMES'), 'const broadcastCounts = {}; const broadcastsSending = new Set();',
      ...['broadcastPeople', 'broadcastCountText', 'loadBroadcastCounts', 'sendBroadcast'].map(fn),
    ], {
      ...options,
      elements,
      extra: {
        BROADCAST_TARGETS: { drivers: { title: 'title', body: 'body', result: 'result' } },
        broadcastAudienceBox: () => ({}),
        renderBroadcastAudience: () => {},
        selectedBroadcastAudience: () => 'verified',
        setBroadcastButtonBusy: () => {},
        loadBroadcastArchive: () => {},
        // js/place-picks.js: everywhere.
        broadcastPlace: () => null,
        broadcastPlaceMissing: () => false,
        broadcastPlaceText: () => '',
        broadcastPlaceQuery: () => '',
        // js/broadcast-form.js: no picture, no button, now.
        broadcastExtras: () => ({ fields: {}, file: null }),
        broadcastExtrasText: () => '',
        broadcastCall: async (target, fields) => [`/admin/broadcast/${target}`, { method: 'POST', body: JSON.stringify(fields) }],
      },
    }),
  };
}

test('a message to a whole group asks first: the group, how many, and the text', async () => {
  const server = (url) => (url.includes('/counts/')
    ? { data: { all: 73, verified: 24, unverified: 49 } }
    : { data: { success: true, count: 24, sentAt: 'now' } });
  const no = broadcast({ server, confirm: false });
  await no.context.sendBroadcast('drivers');
  assert.equal(no.asked.length, 1);
  for (const part of ['السائقين اللي عليهم العلامة الزرقا', '24 سائق', 'عرض اليوم', 'التوصيل مجاني']) assert.ok(no.asked[0].includes(part), part);
  assert.ok(!no.calls.some((call) => call.method === 'POST'), 'nothing was sent');
  assert.equal(no.elements.body.value, 'التوصيل مجاني');
  // Asked again the next time (the button is not stuck).
  await no.context.sendBroadcast('drivers');
  assert.equal(no.asked.length, 2);

  const yes = broadcast({ server });
  await yes.context.sendBroadcast('drivers');
  assert.equal(yes.calls.filter((call) => call.method === 'POST').length, 1);

  const unknown = broadcast({ server: () => ({ status: 500 }), confirm: false });
  await unknown.context.sendBroadcast('drivers');
  assert.match(unknown.asked[0], /العدد ما قدرنا نعرفه/);
});

test('an ad is sent once while its pictures go up', async () => {
  const submit = { disabled: false };
  let sent = 0;
  let release;
  const { context } = run([fn('saveAd')], {
    elements: {
      ...Object.fromEntries(['adTitle', 'adBody', 'adAudience', 'adStartsAt', 'adEndsAt', 'adSortOrder', 'adIsActive']
        .map((id) => [id, { value: id === 'adEndsAt' ? '2027-01-01' : id === 'adTitle' ? 'إعلان' : '' }])),
      adImages: { files: [] },
      adForm: { dataset: {} },
      '#adForm button[type="submit"]': submit,
    },
    extra: {
      adsCache: [], adLinkFromForm: () => '', adGovernoratesFromForm: () => '', setAdFormMessage: () => {},
      sendAdForm: () => { sent += 1; return new Promise((resolve) => { release = resolve; }); },
    },
  });
  const event = { preventDefault() {} };
  const first = context.saveAd(event);
  await context.saveAd(event);
  assert.equal(sent, 1);
  assert.equal(submit.disabled, true);
  release();
  await first;
  assert.equal(submit.disabled, false);
});

test('an applicant\'s documents are not read by opening the list', async () => {
  const content = {};
  const { context, calls } = run([fn('loadPendingProviders')], {
    server: () => ({ data: [{ _id: 'p1', fullName: 'سامر <b>', createdAt: 'x' }, { _id: 'p2', fullName: 'رامي', licenseNotAvailable: true }] }),
    elements: { pendingBadge: {}, pendingProvidersContent: content },
    // The papers' cell: test/paper-reviews-dashboard.test.js.
    extra: { signupPapersCell: ({ licenseNotAvailable }) => (licenseNotAvailable ? 'لا يملك رخصة' : ''), requestRepHtml: () => '', adminActionCapability: 'c', setInlineDisplay: () => {}, banMatchNote: () => '', emailConfirmNote: () => '', timeCell: () => '<td></td>' },
  });
  await context.loadPendingProviders();
  assert.deepEqual(calls.map((call) => call.url), ['/admin/drivers/pending']);
  assert.match(content.innerHTML, /viewPendingProviderDocuments/);
  assert.match(content.innerHTML, /لا يملك رخصة/);
  assert.match(content.innerHTML, /سامر &lt;b>/);
});

test('the store orders pager asks for what the list itself needs', () => {
  assert.match(constant('LIST_PAGER_PERMISSIONS'), /'store-orders': 'stores\.view'/);
  const loaders = main.match(/const LIST_PAGER_LOADERS = Object\.freeze\(\{([\s\S]*?)\n\}\);/)[1];
  const permitted = constant('LIST_PAGER_PERMISSIONS');
  for (const [, quoted, plain] of loaders.matchAll(/\n {2}(?:'([\w-]+)'|(\w+)):/g)) {
    assert.match(permitted, new RegExp(`\\n {2}'?${quoted || plain}'?:`), quoted || plain);
  }
});

test('amounts: always two decimals and the sign', () => {
  const { context } = run([fn('shekels')]);
  assert.deepEqual([12.5, 0, '3', 1234.567, null, 'x', -2].map(context.shekels),
    ['12.50 ₪', '0.00 ₪', '3.00 ₪', '1,234.57 ₪', '0.00 ₪', '0.00 ₪', '-2.00 ₪']);
  // No amount beside «شيكل» or a bare «₪» of its own in the dashboard's scripts.
  for (const file of ['main.js', 'quick-access.js', 'insurance.js', 'account-page.js']) {
    assert.doesNotMatch(read(`src/public/js/${file}`).replace(fn('shekels'), ''), /\}[^`'\n]{0,3} (?:شيكل|₪)/, file);
  }
});

function statsPage(server) {
  const elements = Object.fromEntries(['dashStatsProblem', 'homeCircleNote', 'totalDrivers', 'pendingAmount', 'homeCircleDrivers']
    .map((id) => [id, { textContent: '0', hidden: true }]));
  const drawn = [];
  const { context, calls } = run([
    main.match(/let dashboardStatsShown = false;\n/)[0].replace('let', 'var'), constant('DASHBOARD_FIGURES'), fn('showDashboardStatsProblem'), fn('loadDashboardStats'),
  ], {
    server,
    elements,
    extra: { adminAccountRestricted: () => false, adminAlertsReady: () => {}, renderHomeCircle: (data) => drawn.push(data) },
  });
  return { context, calls, elements, drawn };
}

test('figures the server could not give are neither zero nor «مش ضمن صلاحيات حسابك»', async () => {
  const first = statsPage(() => ({ status: 500, data: { error: 'x' } }));
  await first.context.loadDashboardStats();
  assert.deepEqual(first.drawn, []);
  assert.equal(first.elements.dashStatsProblem.hidden, false);
  assert.match(first.elements.homeCircleNote.textContent, /ما قدرنا نحمّل الأرقام/);
  for (const id of ['totalDrivers', 'pendingAmount', 'homeCircleDrivers']) assert.equal(first.elements[id].textContent, '—');

  // Figures already on screen stay, said to be the last ones.
  const later = statsPage(() => ({ status: 503 }));
  later.context.dashboardStatsShown = true;
  later.elements.totalDrivers.textContent = '62';
  await later.context.loadDashboardStats();
  assert.equal(later.elements.totalDrivers.textContent, '62');
  assert.match(later.elements.dashStatsProblem.textContent, /آخر أرقام وصلت/);
});

test('a live notice shares the figures; an action here reads them again', async () => {
  const { context, calls } = statsPage(() => ({ status: 500 }));
  await context.loadDashboardStats({ live: true });
  await context.loadDashboardStats();
  assert.deepEqual(calls.map((call) => call.url), ['/admin/api/stats', '/admin/api/stats?fresh=1']);
});

test('the figures are computed once for everybody, and again after a while or when asked fresh', async () => {
  const { createStatsCache, CACHE_MS } = require('../src/services/dashboardStats');
  assert.ok(CACHE_MS >= 30000 && CACHE_MS <= 60000);
  let now = 0;
  let computed = 0;
  const stats = createStatsCache({ compute: async () => { computed += 1; return computed; }, clock: () => now });
  assert.deepEqual(await Promise.all([stats(), stats(), stats()]), [1, 1, 1]);
  now = CACHE_MS - 1;
  assert.equal(await stats(), 1);
  assert.equal(await stats({ fresh: true }), 2);
  assert.equal(await stats(), 2);
  now = CACHE_MS * 3;
  assert.equal(await stats(), 3);

  // A failure is not kept.
  let fail = true;
  const shaky = createStatsCache({ compute: async () => { if (fail) throw new Error('db'); return 'ok'; }, clock: () => now });
  await assert.rejects(shaky(), /db/);
  fail = false;
  assert.equal(await shaky(), 'ok');
});

function areasPage(server) {
  const detail = { innerHTML: '' };
  const status = { textContent: '' };
  const input = { value: '' };
  const { context, calls } = run([
    "var governorateStats = {}; var shownGovernorate = ''; var areaSearchAsked = 0;",
    fn('selectGovernorate'), fn('searchAreas'),
  ], {
    server,
    elements: { areasContainer: { querySelectorAll: () => [] }, areasDetail: detail, areaSearchStatus: status, areaSearchInput: input },
    extra: {
      buildGovernorateDetail: (gov, stats) => `${gov}:${stats.names ? 'أسماء' : 'أرقام'}`,
      renderAreaHits: (hits, text) => { status.textContent = `${hits.length}|${text}`; },
    },
  });
  context.governorateStats = { نابلس: { total: 3 }, جنين: { total: 2 } };
  return { context, calls, detail, status };
}

test('areas: the numbers at once, the names of the governorate that is still open', async () => {
  const waiting = {};
  const page = areasPage((url) => new Promise((resolve) => { waiting[decodeURIComponent(url)] = resolve; }));
  const first = page.context.selectGovernorate('نابلس');
  assert.equal(page.detail.innerHTML, 'نابلس:أرقام');
  const second = page.context.selectGovernorate('جنين');
  waiting['/admin/areas/accounts?governorate=جنين']({ data: { stats: { names: true } } });
  await second;
  waiting['/admin/areas/accounts?governorate=نابلس']({ data: { stats: { names: true } } });
  await first;
  assert.equal(page.detail.innerHTML, 'جنين:أسماء');

  const broken = areasPage(() => ({ status: 500 }));
  await broken.context.selectGovernorate('نابلس');
  assert.match(broken.detail.innerHTML, /ما قدرنا نحمّل الأسماء/);
  await broken.context.searchAreas('سامر');
  assert.match(broken.status.textContent, /^0\|ما قدرنا نبحث/);
});

function moneyDuePage(server) {
  const list = { innerHTML: '' };
  const totals = { innerHTML: '' };
  const context = run([
    'var moneyDueRows = []; var moneyDueSums = {}; var moneyDueChip = "all"; var moneyDueFailed = [];',
    fn('shekels'), fn('moneyAmount'), fn('storeBillingDeadline'), constant('MONEY_DUE_CHIPS').replace('const', 'var'),
    fn('loadMoneyDue'), fn('renderMoneyDueTotals'), fn('renderMoneyDue'),
  ], {
    server,
    elements: { moneyDueList: list, moneyDueTotals: totals },
    extra: { adminCan: () => true, quickAccountLink: (_kind, _id, name) => name, followUpQuickButton: () => '' },
  }).context;
  return { context, list, totals };
}

test('«مين عليه»: what could not be read is said, never «ما في حدا عليه فلوس»', async () => {
  const down = moneyDuePage(() => ({ status: 500, data: { error: 'x' } }));
  await down.context.loadMoneyDue();
  assert.match(down.list.innerHTML, /ما قدرنا نحمّل اللي على السائقين والمتاجر/);
  assert.doesNotMatch(down.list.innerHTML, /ما في حدا/);

  // One of the two: the other's people still show.
  const half = moneyDuePage((url) => (url === '/admin/commissions'
    ? { status: 503 }
    : { data: { stores: [{ id: 's1', name: 'مخبز', owed: 12, stage: 'cycle' }], totalOwed: 12 } }));
  await half.context.loadMoneyDue();
  assert.match(half.list.innerHTML, /اللي على السائقين\./);
  assert.match(half.list.innerHTML, /مخبز[\s\S]*12\.00 ₪/);

  const none = moneyDuePage(() => ({ data: { driverRows: [], stores: [] } }));
  await none.context.loadMoneyDue();
  assert.match(none.list.innerHTML, /ما في حدا عليه فلوس/);
});

test('«مين عليه»: a driver frozen or in his days to pay says so; a server without it still works', async () => {
  const row = (extra) => ({ _id: extra.name, driverId: '1', commission: 5, ...extra });
  const page = moneyDuePage((url) => ({ data: url === '/admin/commissions'
    ? { totalUnpaid: 15, driverRows: [
      row({ name: 'عادي', commission: 90 }),
      row({ name: 'لازم يدفع قريب', billingStage: 'grace', graceEndsAt: '2026-12-30' }),
      row({ name: 'مجمد', billingStage: 'frozen' }),
    ] }
    : { stores: [], totalOwed: 0 } }));
  await page.context.loadMoneyDue();
  assert.ok(page.list.innerHTML.indexOf('مجمد') < page.list.innerHTML.indexOf('لازم يدفع قريب'));
  assert.ok(page.list.innerHTML.indexOf('لازم يدفع قريب') < page.list.innerHTML.indexOf('عادي'));
  assert.match(page.list.innerHTML, /money-due-state frozen/);
  assert.match(page.list.innerHTML, /آخر موعد للدفع: 2026-12-30/);
  assert.match(page.totals.innerHTML, /مجمّدين لعدم الدفع/);
});

test('«تصفير العداد» with nothing due says nothing changed', async () => {
  const reset = (data) => run([fn('shekels'), fn('resetDriverCommission')], {
    server: () => ({ data }),
    extra: { askOwnerFirst: async () => false, loadCommissions: () => {}, refreshPayoutsModal: () => {} },
  });
  const nothing = reset({ success: true, changed: false, amount: 0 });
  await nothing.context.resetDriverCommission('d1');
  assert.match(nothing.alerts[0], /ما تغيّر إشي/);
  const done = reset({ success: true, changed: true, amount: 7.5 });
  await done.context.resetDriverCommission('d1');
  assert.match(done.alerts[0], /تصفّر اللي عليه وإرجاع 7\.50 ₪/);
});

test('a request to the owner: every kind and every detail the server sends is readable', () => {
  const { context } = run([
    fn('shekels'), fn('shekelSigns'),
    main.match(/const STAFF_REQUEST_TARGETS = [\s\S]*?(?=\nfunction staffRequestMoreFacts)/)[0],
    fn('staffRequestMoreFacts'), fn('staffRequestFacts'),
  ]);
  const facts = (request) => Object.fromEntries(context.staffRequestFacts({ createdAt: '-', details: {}, ...request }));

  const email = facts({
    kind: 'customerEmail', kindLabel: 'تغيير إيميل حساب زبون', target: { kind: 'customer', label: 'سارة' },
    details: { from: 'old@example.test', to: 'new@example.test' }, summary: 'من … إلى …',
  });
  assert.equal(email['شو بده'], 'تغيير إيميل حساب زبون');
  assert.equal(email['الزبون'], 'سارة');
  assert.equal(email['هلأ'], 'old@example.test');
  assert.equal(email['بده يصير'], 'new@example.test');

  const pay = facts({
    kind: 'storePay', kindLabel: 'دفعة', target: { kind: 'store', label: 'مخبز' },
    details: { amount: 20, graceDays: 5, note: 'دفع نقداً' }, summary: 'دفع 20 شيكل من 1,250.5 شيكل',
  });
  assert.equal(pay['المتجر'], 'مخبز');
  assert.equal(pay['المبلغ'], '20.00 ₪');
  assert.equal(pay['كم يوم معه ليدفع الباقي'], '5 يوم');
  assert.equal(pay['ملاحظة التعديل'], 'دفع نقداً');
  assert.equal(pay['بالتفصيل'], 'دفع 20.00 ₪ من 1,250.50 ₪');

  const due = facts({ kind: 'driverDueAdjust', target: { kind: 'driver', label: 'خالد' }, details: { from: 5, to: 2 } });
  assert.equal(due['اللي عليه هلأ'], '5.00 ₪');
  assert.equal(due['السائق'], 'خالد');

  // A kind this page has never heard of.
  const unknown = facts({
    kind: 'somethingNew', target: { kind: 'planet', label: 'هدف' },
    details: { colour: 'أحمر', urgent: true, actionId: 'hidden', nested: { a: 1 }, empty: '', graceDays: null },
  });
  assert.equal(unknown['شو بده'], 'somethingNew');
  assert.equal(unknown['لمين'], 'هدف');
  assert.equal(unknown.colour, 'أحمر');
  assert.equal(unknown.urgent, 'نعم');
  for (const key of ['actionId', 'nested', 'empty', 'كم يوم معه ليدفع الباقي', 'المبلغ', 'بالتفصيل']) assert.equal(key in unknown, false, key);
});

test('a save refused for its new email asks the owner for it, and nothing else does', async () => {
  const sent = [];
  const { context } = run([constant('EMAIL_APPROVAL_KINDS'), fn('askForEmailApproval')], {
    extra: { requestOwnerApproval: async (...args) => sent.push(args) },
  });
  await context.askForEmailApproval({ code: 'OWNER_APPROVAL_REQUIRED', kind: 'storeEmail' }, 's1', 'new@example.test');
  await context.askForEmailApproval({ code: 'OWNER_APPROVAL_REQUIRED', kind: 'driverDueAdjust' }, 'd1', 'x');
  await context.askForEmailApproval({ message: 'مستخدم' }, 'd1', 'x');
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].slice(0, 2))), ['storeEmail', { targetId: 's1', to: 'new@example.test' }]);
});

test('a home card opens its own people: the customers by state, the open and the closed stores', async () => {
  const page = read('src/views/admin/index.ejs');
  assert.match(page, /data-store-state="open">[\s\S]{0,120}id="openStores"/);
  assert.match(page, /data-store-state="closed">[\s\S]{0,120}id="closedStores"/);
  assert.match(page, /<option value="cancelled">انلغى<\/option>/);

  const content = { innerHTML: '' };
  const { context, calls } = run([
    'var usersModalFilter = "all";', fn('openListModal'), fn('loadUsersModalPage'),
  ], {
    server: () => ({ data: { users: [{ _id: 'u1', publicId: '70001', fullName: 'سارة <b>', status: 'frozen' }], pages: 1, total: 1 } }),
    elements: {
      listModal: { classList: { add() {} } }, listModalTitle: {}, listModalSub: {}, listModalContent: content,
    },
    extra: {
      listPageToLoad: (_list, n) => n || 1, listPagePastEnd: () => false, listPagerHtml: (list) => `[pager:${list}]`,
      quickAccountLink: (kind, id, name) => `[${kind}:${id}]${context.escapeHtml(name)}`, verifiedBadge: () => '', adminAccountStatusBadge: (s) => s,
    },
  });
  await context.openListModal('users', 'inactive', 'زبائن حسابهم موقوف');
  assert.equal(calls[0].url, '/admin/users?state=inactive&page=1');
  assert.match(content.innerHTML, /\[user:70001\]سارة &lt;b>/);
  assert.match(content.innerHTML, /\[pager:usersModal\]/);
});

test('hiding a store\'s item needs a reason, and the list is read again', async () => {
  const opened = [];
  const items = (answer, server) => run([fn('setStoreItemHidden'), fn('hideStoreItem'), fn('showStoreItem')], {
    server, extra: { adminPrompt: async () => answer, openStoreItems: (id) => opened.push(id) },
  });
  const short = items('لا', () => ({}));
  await short.context.hideStoreItem('s1', 'i1');
  assert.deepEqual(short.calls, []);
  assert.match(short.alerts[0], /اكتب السبب/);

  const hidden = items('  صنف ممنوع ', () => ({ data: { success: true } }));
  await hidden.context.hideStoreItem('s1', 'i1');
  assert.deepEqual([hidden.calls[0].method, hidden.calls[0].url, JSON.parse(hidden.calls[0].body)],
    ['PUT', '/admin/stores/s1/catalog/items/i1/hidden', { hidden: true, reason: 'صنف ممنوع' }]);
  await hidden.context.showStoreItem('s1', 'i1');
  assert.deepEqual(JSON.parse(hidden.calls[1].body), { hidden: false });
  assert.deepEqual(opened, ['s1', 's1']);

  const failed = items('صنف ممنوع', () => ({ status: 409, data: { message: 'ما زبطت' } }));
  await failed.context.hideStoreItem('s1', 'i1');
  assert.deepEqual(failed.alerts, ['ما زبطت']);
  assert.equal(opened.length, 2);
});

test('popups follow what was done in them: a deleted store closes, a cancelled order is read again', async () => {
  const popup = (shown) => {
    const state = { shown, clicked: 0 };
    return {
      state,
      classList: { contains: () => state.shown, remove: () => { state.shown = false; } },
      querySelector: () => ({ click: () => { state.clicked += 1; state.shown = false; } }),
    };
  };
  const file = popup(true);
  const order = popup(true);
  const waiting = popup(true);
  const again = [];
  const { context } = run([fn('closeStorePopups'), fn('cancelStoreOrderByAdmin')], {
    server: () => ({ data: { success: true, message: 'أُلغي' } }),
    elements: { 'quickAccount-store': file, quickStoreOrder: order, storeOrdersPopup: waiting },
    extra: {
      adminPrompt: async () => 'المتجر سكّر', loadStoreOrders: () => again.push('page'), activePageKeys: () => ['orders'],
      loadOrders: () => again.push('orders'), window: { openStoreOrderPopup: (id) => again.push(id) },
    },
  });
  context.closeStorePopups();
  assert.equal(file.state.clicked, 1);
  await context.cancelStoreOrderByAdmin('o1');
  assert.deepEqual(again, ['page', 'o1', 'orders']);
  assert.equal(waiting.state.shown, false);
});

test('reports that could not be read are said, never an empty page', async () => {
  for (const [name, box] of [['loadDriverReports', 'driverReportsContent'], ['loadUserReports', 'userReportsContent'], ['loadStoreReports', 'storeReportsContent']]) {
    for (const answer of [{ status: 500, data: { error: 'x' } }, { status: 200, data: {} }]) {
      const page = { innerHTML: '' };
      const { context } = run([constant('REPORT_LISTS'), fn('showReportsProblem'), fn(name)], {
        server: () => answer, elements: { [box]: page }, extra: { console: { error() {} } },
      });
      await context[name]();
      assert.match(page.innerHTML, /ما قدرنا نحمّل الشكاوى/, name);
    }
  }
});
