// The accounts' extra lists (js/account-lists.js) and the pages drawn with
// it: «طلبات مرفوضة» (js/refused-signups.js), run as they are.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { refusedQuery } = require('../src/services/refusedSignups');

const js = (name) => fs.readFileSync(path.join(__dirname, '../src/public/js', name), 'utf8').replace(/\r\n/g, '\n');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };
const AT = '2027-03-01T10:00:00.000Z';

function element(extra = {}) {
  const listeners = {};
  return {
    value: '', innerHTML: '', disabled: false, dataset: {},
    addEventListener(type, run) { (listeners[type] ||= []).push(run); },
    fire: (type, event = {}) => Promise.all((listeners[type] || []).map((run) => run({ preventDefault() {}, ...event }))),
    querySelector: () => null,
    ...extra,
  };
}

/** The page [name] with the scripts [files], its answers from [answer](url, options). */
function listPage(name, files, answer, globals = {}) {
  const calls = [];
  const alerts = [];
  const input = element();
  const parts = {
    '[data-list-rows]': element(), '[data-list-chips]': element(), '[data-list-summary]': element(),
    '[data-list-search]': element({ querySelector: () => input }),
  };
  const host = element({ querySelector: (selector) => parts[selector] || null });
  const document = element({ getElementById: (id) => (id === `page-${name}` ? host : null) });
  const context = vm.createContext({
    document, escapeHtml, URLSearchParams, encodeURIComponent, console,
    formatDisplayDate: (value) => `[${value}]`,
    formatDisplayDateTime: (value) => `[${value}]`,
    adminAlert: async (text) => { alerts.push(text); },
    adminConfirm: async () => true,
    listPageToLoad: (list, asked) => asked || 1,
    listPagePastEnd: () => false,
    rememberListPage: (list, data) => data,
    adminFetch: async (url, options = {}) => {
      calls.push([options.method || 'GET', url]);
      const body = answer(url, options);
      return { ok: body.success !== false, json: async () => body };
    },
    ...globals,
  });
  vm.runInContext(['account-lists.js', ...files].map(js).join('\n'), context);
  return {
    context, calls, alerts, input,
    rows: parts['[data-list-rows]'], chips: parts['[data-list-chips]'], summary: parts['[data-list-summary]'],
    form: parts['[data-list-search]'],
    open: async () => { await document.fire('admin:page-open', { detail: { page: name } }); await settle(); },
    press: async (selector, dataset) => {
      await host.fire('click', { target: { closest: (asked) => (asked === selector ? { dataset } : null) } });
      await settle();
    },
  };
}

const list = (rows, extra = {}) => ({ success: true, rows, page: 1, pages: 1, total: rows.length, ...extra });
const REFUSED = {
  id: 'r1', role: 'provider', name: 'سامي <b>', storeName: '', email: 'a@example.test', phone: '0590000001', place: ['Nablus', 'نابلس'],
  reason: 'صورة <i>', rejectedAt: AT, by: 'سعاد', keptUntil: '2027-03-31', canReturn: true, lostFiles: 0,
};

test('«طلبات مرفوضة»: who, why, by whom and until when; an old one cannot go back', async () => {
  const page = listPage('refused-signups', ['refused-signups.js'], () => list([
    REFUSED,
    { ...REFUSED, id: 'r2', role: 'store', storeName: 'متجر', lostFiles: 1 },
    { ...REFUSED, id: 'r3', name: '', by: '', phone: '', place: [], canReturn: false },
  ], { roles: ['provider', 'store'], pages: 2, total: 60 }));
  await page.open();
  const html = page.rows.innerHTML;
  assert.doesNotMatch(html, /<b>|<i>/);
  for (const words of ['سعاد', 'بيختفي [2027-03-31]', 'متجر (صاحبه', 'وانمسحت وقت الرفض', 'مش مسجّل مين', 'يسجّل من جديد']) assert.ok(html.includes(words), words);
  assert.deepEqual([...html.matchAll(/data-refused-return="(r\d)"/g)].map((m) => m[1]), ['r1', 'r2']);
  assert.match(html, /data-list-page="2">التالي/);
  assert.match(page.chips.innerHTML, /data-list-value="store"/);
});

test('its search and filter start from page 1 and add to each other; an emptied box shows all', async () => {
  const page = listPage('refused-signups', ['refused-signups.js'], () => list([REFUSED], { roles: ['provider'] }));
  await page.open();
  assert.equal(page.chips.innerHTML, '', 'one kind: nothing to choose');
  await page.press('[data-list-page]', { listPage: '2' });
  await page.press('[data-list-filter]', { listFilter: 'role', listValue: 'store' });
  page.input.value = ' سامي ';
  await page.form.fire('submit');
  await settle();
  await page.form.fire('input', { target: { value: '' } });
  await settle();
  const query = (url) => Object.fromEntries(new URL(url, 'http://x').searchParams);
  assert.deepEqual(page.calls.map(([, url]) => query(url)), [
    { page: '1' }, { page: '2' }, { page: '1', role: 'store' },
    { page: '1', role: 'store', search: 'سامي' }, { page: '1', role: 'store' },
  ]);
});

test('«رجّعه» asks first, sends once and reads the list again', async () => {
  const press = { refusedReturn: 'r1', refusedRole: 'store', refusedName: 'متجر' };
  const page = listPage('refused-signups', ['refused-signups.js'], (url) => (url.endsWith('/return') ? { success: true, message: 'رجع' } : list([], { roles: [] })));
  await page.press('[data-refused-return]', press);
  assert.deepEqual(page.calls, [['POST', '/admin/refused-signups/stores/r1/return'], ['GET', '/admin/refused-signups?page=1']]);
  assert.deepEqual(page.alerts, ['رجع']);
  assert.match(page.rows.innerHTML, /ما في طلبات مرفوضة/);
  const kept = listPage('refused-signups', ['refused-signups.js'], () => list([]), { adminConfirm: async () => false });
  await kept.press('[data-refused-return]', press);
  assert.deepEqual(kept.calls, []);
});

test('a request that came back says so on its card', () => {
  const { context } = listPage('refused-signups', ['refused-signups.js'], () => list([]));
  const returned = { at: AT, byName: 'سعاد', reason: '<b>' };
  assert.match(context.returnedRequestNote(returned), /انرفض قبل \(«&#60;b&#62;»\) ورجّعه سعاد/);
  assert.doesNotMatch(context.returnedRequestNote(returned), /انمسحت/);
  assert.match(context.returnedRequestNote({ ...returned, lostFiles: 2 }), /انمسحت وقت الرفض: اطلبها منه/);
});

test('the page has one query: the kinds, the 30 days and the search', () => {
  const query = refusedQuery({ roles: ['store'], search: '0599 123 456' });
  assert.deepEqual(query.role, { $in: ['store'] });
  const days = (Date.now() - query.rejectedAt.$gt.getTime()) / 86400000;
  assert.ok(Math.abs(days - 30) < 0.01);
  assert.deepEqual(query.$or.at(-1), { phone: { $regex: '599123456' } });
  assert.equal(refusedQuery({ roles: ['store'], search: '' }).$or, undefined);
  assert.equal(refusedQuery({ roles: ['store'], search: 'أحمد' }).$or.length, 3);
});

test('who works outside his governorate: since when, where now, and who is forbidden and why', async () => {
  const row = { id: 'd1', name: 'سامي', publicId: '77', phone: '0590000001', area: 'سلفيت', home: 'سلفيت', on: true, since: AT, now: 'نابلس', forbidden: null };
  const page = listPage('outside-drivers', ['outside-drivers.js'], () => list([
    row, { ...row, id: 'd2', on: false, forbidden: { at: AT, reason: 'تأخير <كثير>', by: 'سعاد' } },
  ], { counts: { on: 1, forbidden: 1 } }), { quickAccountLink: (kind, id, name) => `<a ${kind} ${id}>${name}</a>` });
  await page.open();
  assert.match(page.rows.innerHTML, /<a driver d1>سامي<\/a>/);
  assert.match(page.rows.innerHTML, /شغّله \[2027[^<]*هلأ بمحافظة نابلس/);
  assert.match(page.rows.innerHTML, /السبب: تأخير &#60;كثير&#62;/);
  assert.match(page.chips.innerHTML, /مشغّلينه \(1\).*ممنوعين منه \(1\)/s);
});

test('papers of drivers: who misses what, and the owner\'s buttons only for the owner', async () => {
  const due = { day: '2027-03-10', daysLeft: 4, frozenAt: null, asked: [] };
  const row = { id: 'd1', name: 'سامي <b>', publicId: '77', phone: '0590000001', missing: ['رخصة المركبة'], newAt: null, hasPage: false, due };
  const open = async (isOwner, extra = {}) => {
    const page = listPage('driver-papers', ['driver-papers.js'], () => list([row], { counts: { missing: 1, new: 0, due: 1, frozen: 0 }, anyRequired: true, ...extra }), {
      quickAccountLink: (kind, id, name) => `<a ${kind} ${id}>${escapeHtml(name)}</a>`, adminAccount: { isOwner }, arabicDays: (days) => `${days} أيام`, PART_ACTIONS: {},
    });
    await page.open();
    return page;
  };
  const page = await open(true);
  assert.match(page.rows.innerHTML, /<a driver d1>سامي &#60;b&#62;<\/a>.*ناقصه: رخصة المركبة.*آخر يوم \[2027-03-10\] \(باقي 4 أيام\).*لسا بدون صفحة/s);
  assert.match(page.chips.innerHTML, /ناقصهم \(1\).*رفعوا جديد \(0\).*إلهم موعد \(1\).*موقوفين \(0\)/s);
  const actions = (html) => [...html.matchAll(/data-papers-action="(\w+)"/g)].map((m) => m[1]).join();
  assert.equal(actions(page.summary.innerHTML), 'rule,due,cancel');
  // The rule is for everybody to read; the day is the owner's.
  assert.equal(actions((await open(false)).summary.innerHTML), 'rule');
  assert.equal(actions((await open(true, { counts: { missing: 0, new: 0, due: 0, frozen: 0 } })).summary.innerHTML), 'rule,due');
  // Who waits for the team is on the page of the reviews: one press away.
  assert.doesNotMatch(page.summary.innerHTML, /data-goto-page/);
  assert.match((await open(false, { waiting: 3 })).summary.innerHTML, /data-goto-page="driver-paper-reviews".*3 بيستنوا المراجعة/s);
});

test('made-up places: how many times, the first and the last', async () => {
  const page = listPage('fake-places', ['fake-places.js'], () => list([
    { id: 'd1', name: 'سامي <b>', publicId: '77', phone: '0590000001', governorate: 'سلفيت', count: 4, first: AT, last: AT },
  ]), { quickAccountLink: (kind, id, name) => `<a ${kind} ${id}>${escapeHtml(name)}</a>` });
  await page.open();
  assert.match(page.rows.innerHTML, /<a driver d1>سامي &#60;b&#62;<\/a>.*4 مرة.*آخر مرة \[2027.*أول مرة \[2027/s);
});
