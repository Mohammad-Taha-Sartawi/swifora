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
  assert.equal(context.reportStatusButtons('store', { reportId: 'R1', status: 'in-review' }), '[resolveReport:store,R1:حل][rejectReport:store,R1:ارفض البلاغ]');
  assert.equal(context.reportStatusButtons('user', { reportId: 'R1', status: 'in-progress' }), '[resolveReport:user,R1:حل][rejectReport:user,R1:ارفض البلاغ]');
  assert.equal(context.reportStatusButtons('user', { reportId: 'R1', status: 'resolved' }), '[reopenReport:user,R1:رجّعه مفتوح]');
  assert.equal(context.reportStatusButtons('driver', { reportId: 'R1', status: 'rejected' }), '[reopenReport:driver,R1:رجّعه مفتوح]');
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
  assert.match(down.alerts[0], /البلاغ ضل زي ما هو/);
  const cancelled = run(pieces, { extra, confirm: false });
  await cancelled.context.rejectReport('user', 'R1');
  assert.equal(cancelled.calls.length, 0);
});

test('suggestions: «الكل مقروء» that failed says so', async () => {
  const { context, alerts } = run([fn('markAllFeedbackRead')], {
    server: () => ({ status: 500, data: { success: false } }), extra: { loadFeedback: () => {} },
  });
  await context.markAllFeedbackRead();
  assert.match(alerts[0], /تعذر تحديث الاقتراحات/);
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
  for (const part of ['السائقين الموثّقين', '24 سائق', 'عرض اليوم', 'التوصيل مجاني']) assert.ok(no.asked[0].includes(part), part);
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
      adsCache: [], adLinkFromForm: () => '', setAdFormMessage: () => {},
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
    extra: { adminActionCapability: 'c', setInlineDisplay: () => {}, banMatchNote: () => '', emailConfirmNote: () => '', timeCell: () => '<td></td>' },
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
