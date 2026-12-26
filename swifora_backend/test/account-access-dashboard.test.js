// The dashboard's «تطبيقه وإشعاراته», «منع من إشي واحد» and «خرّجه من كل
// أجهزته» in a person's file (js/account-access.js), and the page «المجمّدين
// والمحظورين» (js/stopped-accounts.js), run as they are.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8').replace(/\r\n/g, '\n');
const js = (name) => read(`public/js/${name}`);
const main = js('main.js');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };
const reply = (body, ok = true) => ({ ok, json: async () => body });

function element(extra = {}) {
  const listeners = {};
  return {
    value: '', textContent: '', innerHTML: '', disabled: false, dataset: {},
    classList: { add() {}, toggle() {}, contains: () => false },
    addEventListener(type, run) { (listeners[type] ||= []).push(run); },
    fire: (type, event = {}) => Promise.all((listeners[type] || []).map((run) => run({ preventDefault() {}, ...event }))),
    querySelector: () => null, querySelectorAll: () => [], setAttribute() {},
    ...extra,
  };
}

function page(files, { elements = {}, ...globals } = {}) {
  const alerts = [];
  const document = element({ getElementById: (id) => elements[id] || null });
  const context = vm.createContext({
    document, escapeHtml, console, encodeURIComponent, URLSearchParams, Date,
    formatDisplayDateTime: (value) => `[${value}]`,
    adminAlert: (text) => alerts.push(text),
    adminConfirm: async () => true,
    adminCan: () => true,
    closeListModal() {},
    showPopup() {},
    accountChip: (text, tone) => `<chip ${tone}>${escapeHtml(text)}</chip>`,
    accountActionButton: (action, args, label) => `<button ${action} ${args.map((arg) => escapeHtml(arg)).join('|')}>${label}</button>`,
    accountSection: ({ key, title, fields }) => `<section ${key}>${title}${fields}</section>`,
    accountFields: (rows) => rows.filter(Boolean).map((row) => row.join(': ')).join('; '),
    quickAccountLink: (kind, id, name) => `<a ${kind}:${escapeHtml(id)}>${escapeHtml(name)}</a>`,
    listPageToLoad: (list, asked) => asked || 1,
    listPagePastEnd: () => false,
    readyTexts: (list) => [{ text: `سبب من ${list}` }],
    rememberListPage: (list, data) => data,
    ...globals,
  });
  vm.runInContext(files.map(js).join('\n'), context);
  return { context, document, alerts };
}

const AT = '2027-03-01T10:00:00.000Z';
const access = (extra = {}) => ({
  success: true,
  app: { state: 'new', platform: 'android', build: 3202, newest: 3202 },
  onWeb: false,
  lastSeenAt: AT,
  signIn: { password: true, google: false, apple: false, demo: false },
  push: { state: 'ok', at: AT },
  stops: { chat: null, rating: null },
  signedOut: null,
  runningOrders: 0,
  ...extra,
});

/** A file on the screen with the two sections, answered by [answer]. */
function openFile(answer, { kind = 'driver', ...globals } = {}) {
  const calls = [];
  const part = (name) => element({ dataset: { accessPart: name, accessKind: kind, accessId: 'd1', accessName: 'سامي' } });
  const parts = [part('app'), part('stops')];
  const file = element({ dataset: { account: kind, accountId: 'd1' }, querySelectorAll: () => parts });
  const made = page(['freeze-days.js', 'account-access.js'], {
    adminFetch: async (url, options) => {
      calls.push([options?.method || 'GET', url, options?.body ? JSON.parse(options.body) : null]);
      return answer(url, options);
    },
    ...globals,
  });
  made.document.querySelectorAll = (selector) => (selector === '.acct-page' ? [file] : []);
  return { ...made, calls, parts, file };
}

test('the three files draw the two sections, load them, and list them under «البيانات والحساب»', () => {
  for (const kind of ['driver', 'user', 'store']) assert.match(main, new RegExp(`accountAccessParts\\('${kind}', id, \\w+\\.name\\)`));
  assert.match(main, /loadAccountAccess\(container\)/);
  assert.match(js('account-page.js'), /key: 'account'[^\n]*'app'[^\n]*'stops'/);
  const view = read('views/admin/index.ejs');
  for (const name of ['account-access', 'stopped-accounts']) assert.match(view, new RegExp(`/js/${name}\\.js`));
  const { context } = page(['freeze-days.js', 'account-access.js']);
  assert.match(context.accountAccessSections('store', 's1', '<b>'), /<section app>[\s\S]*<section stops>/);
  assert.doesNotMatch(context.accountAccessSections('store', 's1', '<b>'), /<b>/);
});

test('«تطبيقه وإشعاراته»: plain words, and what to tell him', async () => {
  const { context, file, parts, calls } = openFile(async () => reply(access({
    app: { state: 'old', platform: 'ios', build: 9, newest: 16 },
    signIn: { password: true, google: false, apple: true, demo: false },
    push: { state: 'dropped', at: AT },
    signedOut: { at: AT, by: 'سعاد <i>' },
    legal: [
      { title: 'شروط الاستخدام', accepted: { number: 1, at: AT, via: 'signup' }, owes: 2 },
      { title: 'سياسة الخصوصية', accepted: null, owes: null },
    ],
  })));
  await context.loadAccountAccess(file);
  assert.deepEqual(calls[0].slice(0, 2), ['GET', '/admin/drivers/d1/access']);
  const text = parts[0].innerHTML;
  assert.match(text, /نسخة قديمة[^;]*9[^;]*الأحدث 16/);
  assert.match(text, /آيفون/);
  assert.match(text, /Apple · بالإيميل وكلمة السر \(إذا عمل وحدة\)/);
  assert.match(text, /الإشعارات ما بتوصله/);
  assert.match(text, /خليه يحدّث التطبيق من App Store/);
  assert.match(text, /خليه يشغّل الإشعارات/);
  assert.match(text, /آخر مرة خرّجناه من كل أجهزته/);
  assert.match(text, /لسا ما وافق على نسخة 2[\s\S]*وافق على نسخة 1 [\s\S]*لما فتح حسابه/);
  assert.match(text, /ما في موافقة مسجّلة/);
  assert.doesNotMatch(text, /<i>/);

  // Every state the server may send has its words.
  for (const state of ['ok', 'registered', 'failed', 'dropped', 'none']) assert.ok(context.pushText({ state, at: AT }).value, state);
  for (const state of ['new', 'old', 'unknown']) assert.ok(context.appVersionText({ state, platform: 'android', build: 1, newest: 2 }).value, state);
  assert.equal(context.appVersionText({ state: 'new', platform: 'android', build: 2, newest: 2 }).advice, '');
});

test('«منع من إشي واحد»: allowed, stopped with its why, and over', async () => {
  const stop = { at: AT, until: null, reason: 'كلام <غير> لائق', by: 'سعاد', on: true };
  const { context } = openFile(async () => reply(access()));
  const html = (stops) => context.accountStopsHtml('user', 'u1', 'سامي', stops);
  assert.match(html({ chat: null, rating: null }), /مسموحة[\s\S]*stopAccountThing user\|u1\|سامي\|chat\|>وقّف عنه المحادثة[\s\S]*وقّف عنه التقييم/);
  const stopped = html({ chat: stop, rating: null });
  assert.match(stopped, /ممنوع لحد ما نرجّعه/);
  assert.match(stopped, new RegExp(`giveBackAccountThing user\\|u1\\|سامي\\|chat\\|${AT}`));
  assert.match(stopped, /غيّر السبب أو المدة/);
  assert.doesNotMatch(stopped, /<غير>/);
  // Its days are over: allowed again, and a new stop starts from what the screen shows.
  assert.match(html({ chat: { ...stop, until: AT, on: false }, rating: null }), new RegExp(`مسموحة[\\s\\S]*خلص الوقف[\\s\\S]*stopAccountThing user\\|u1\\|سامي\\|chat\\|${AT}`));
});

test('stopping: a reason and the days are asked for; the open file shows it after', async () => {
  const answers = { ok: true };
  const radio = { value: 'open' };
  const form = element({ querySelector: (selector) => (selector.includes(':checked') ? radio : element()) });
  const elements = {
    listModal: element(), listModalTitle: element(), listModalSub: element(), listModalContent: element(),
    stopThingForm: form, stopThingReason: element(), stopThingError: element(), stopThingSubmit: element(), freezeDays: element(),
  };
  const { context, calls, alerts } = openFile(async (url, options) => (options?.method === 'PUT'
    ? reply(answers.ok ? { success: true, message: 'تم' } : { success: false, message: 'تغيّر هالإشي قبل شوي. حدّث الصفحة.' }, answers.ok)
    : reply(access())), { elements });
  context.openStopWindow('driver', 'd1', 'سامي', 'chat', '');
  assert.match(elements.listModalContent.innerHTML, /محادثة الدعم ما بتتأثر/);
  assert.match(elements.listModalContent.innerHTML, /data-stop-reason="سبب من stop-chat"/);
  await form.fire('submit');
  assert.match(elements.stopThingError.textContent, /اكتب السبب/);
  elements.stopThingReason.value = '  كلام   غير لائق ';
  radio.value = 'days';
  await form.fire('submit');
  assert.match(elements.stopThingError.textContent, /عدد الأيام/);
  assert.equal(calls.length, 0);
  elements.freezeDays.value = '٧';
  answers.ok = false;
  await form.fire('submit');
  assert.match(elements.stopThingError.textContent, /حدّث الصفحة/);
  assert.equal(elements.stopThingSubmit.disabled, false);
  answers.ok = true;
  await form.fire('submit');
  await settle();
  assert.deepEqual(calls[1], ['PUT', '/admin/drivers/d1/stops/chat', { stopped: true, reason: 'كلام غير لائق', days: 7, seen: '' }]);
  assert.deepEqual(calls[2].slice(0, 2), ['GET', '/admin/drivers/d1/access'], 'the open file is drawn again');
  assert.deepEqual(alerts, ['تم']);
});

test('giving it back asks first, and sends what the screen showed', async () => {
  let yes = false;
  const { context, calls } = openFile(async () => reply({ ...access(), message: 'رجع' }), { adminConfirm: async () => yes });
  await context.giveBackThing('driver', 'd1', 'سامي', 'rating', AT);
  assert.equal(calls.length, 0);
  yes = true;
  await context.giveBackThing('driver', 'd1', 'سامي', 'rating', AT);
  assert.deepEqual(calls[0], ['PUT', '/admin/drivers/d1/stops/rating', { stopped: false, seen: AT }]);
});

test('out of every phone: says what happens; a driver with an order is warned of first', async () => {
  const asked = [];
  let running = 1;
  let yes = false;
  const { context, calls, alerts } = openFile(async (url, options) => reply(options?.method === 'POST' ? { success: true, message: 'طلع' } : access({ runningOrders: running })), {
    adminConfirm: async (text) => { asked.push(text); return yes; },
  });
  await context.confirmSignOut('driver', 'd1', 'سامي');
  assert.match(asked[0], /^انتبه: السائق معه طلب هلأ/);
  assert.match(asked[0], /حسابه ما بيتجمّد/);
  assert.ok(!calls.some(([method]) => method === 'POST'));
  yes = true;
  await context.confirmSignOut('driver', 'd1', 'سامي');
  assert.deepEqual(calls.find(([method]) => method === 'POST'), ['POST', '/admin/drivers/d1/sign-out', { seen: '', force: true }]);
  running = 0;
  await context.confirmSignOut('driver', 'd1', 'سامي');
  assert.doesNotMatch(asked.at(-1), /انتبه/);
  assert.deepEqual(alerts, ['طلع', 'طلع']);
});

test('freezing a store for some days: the server\'s answer, which names the day, is shown', () => {
  assert.match(main, /adminAlert\(data\.message \|\| config\.done\)/);
});

function stoppedPage(answer, globals = {}) {
  const calls = [];
  const elements = Object.fromEntries(['stoppedAccountsList', 'stoppedRoles', 'stoppedKinds', 'stoppedSearchForm', 'stoppedSearch', 'page-stopped-accounts'].map((id) => [id, element()]));
  const made = page(['stopped-accounts.js'], {
    elements,
    adminFetch: async (url) => { calls.push(Object.fromEntries(new URL(url, 'http://x').searchParams)); return reply(answer()); },
    ...globals,
  });
  const press = (selector, dataset) => elements['page-stopped-accounts'].fire('click', { target: { closest: (asked) => (asked === selector ? { dataset } : null) } });
  return { ...made, elements, calls, press };
}

const ROW = { role: 'provider', kind: 'open', since: AT, until: null, why: 'كثرة <b>', by: 'سعاد', name: 'سامي', publicId: '71', phone: '0590000001', fileId: 'd1' };
const list = (rows, extra = {}) => ({ success: true, roles: ['provider', 'customer', 'store'], counts: { all: rows.length }, rows, page: 1, pages: 1, total: rows.length, ...extra });

test('«المجمّدين والمحظورين»: every kind in words, a name opens its file, a deleted account opens nothing', async () => {
  const rows = [
    ROW,
    { ...ROW, kind: 'timed', until: AT },
    { ...ROW, role: 'store', kind: 'dues', fileId: 's1', why: 'ما دفع المستحق عليه للمنصة', by: 'تلقائي' },
    { ...ROW, kind: 'partial', what: 'المحادثة' },
    { ...ROW, kind: 'licence' },
    { ...ROW, kind: 'blocked', name: '', publicId: '', phone: '', fileId: '', since: null, by: '', blocks: [{ kind: 'phone', label: '590000009' }, { kind: 'device', label: 'Android' }] },
  ];
  const { document, elements } = stoppedPage(() => list(rows));
  await document.fire('admin:page-open', { detail: { page: 'stopped-accounts' } });
  await settle();
  const html = elements.stoppedAccountsList.innerHTML;
  for (const words of ['تجميد مفتوح', 'تجميد لأيام', 'مجمّد لأنه ما دفع', 'ممنوع: المحادثة', 'رخصته خلصت', 'رقمه أو تلفونه ممنوع', 'حساب محذوف', 'من وقت مش مسجّل', 'مش مسجّل مين']) {
    assert.ok(html.includes(words), words);
  }
  assert.match(html, /<a driver:d1>سامي<\/a>/);
  assert.match(html, /<a store:s1>/);
  assert.match(html, /رقم <bdi dir="ltr">590000009<\/bdi>، جهاز/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(elements.stoppedKinds.innerHTML, /مجمّد لأنه ما دفع/);
  assert.doesNotMatch(elements.stoppedKinds.innerHTML, /موقوفة عنه الطلبات/);
});

test('its filters start from page 1, add to each other, and money has other words without its permission', async () => {
  const { document, elements, calls, press } = stoppedPage(() => list([ROW], { roles: ['provider'], pages: 3, total: 60 }), { adminCan: () => false });
  await document.fire('admin:page-open', { detail: { page: 'stopped-accounts' } });
  await settle();
  assert.equal(elements.stoppedRoles.innerHTML, '', 'one kind of account: nothing to choose');
  assert.doesNotMatch(elements.stoppedKinds.innerHTML, /المستحقات/);
  assert.match(elements.stoppedKinds.innerHTML, /موقوفة عنه الطلبات/);
  assert.match(elements.stoppedAccountsList.innerHTML, /data-stopped-page="2">التالي/);
  await press('[data-stopped-page]', { stoppedPage: '2' });
  await press('[data-stopped-field]', { stoppedField: 'kind', stoppedValue: 'partial' });
  elements.stoppedSearch.value = ' سامي ';
  await elements.stoppedSearchForm.fire('submit');
  elements.stoppedSearch.value = '';
  await elements.stoppedSearch.fire('input', { target: elements.stoppedSearch });
  assert.deepEqual(calls, [{ page: '1' }, { page: '2' }, { page: '1', kind: 'partial' }, { page: '1', kind: 'partial', search: 'سامي' }, { page: '1', kind: 'partial' }]);
});
