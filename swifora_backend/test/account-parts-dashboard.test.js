// The parts of a driver's or a store's file (js/account-parts.js), run as
// they are, and the badge's press in main.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { SAID_IT } = require('../src/services/badgeConditions');

const js = (name) => fs.readFileSync(path.join(__dirname, '../src/public/js', name), 'utf8').replace(/\r\n/g, '\n');
const main = js('main.js');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const AT = '2027-03-01T10:00:00.000Z';

/** The script with one open file whose parts are read from [answer](url, options). */
function openFile(kind, answer, globals = {}) {
  const calls = [];
  const alerts = [];
  const questions = [];
  const listeners = {};
  const places = [];
  const file = { dataset: { account: kind, accountId: 'a1' }, querySelectorAll: () => places };
  const context = vm.createContext({
    escapeHtml, encodeURIComponent, console, adminTimeFormat: '24h',
    document: { addEventListener: (type, run) => { (listeners[type] ||= []).push(run); }, querySelectorAll: () => [file] },
    formatDisplayDate: (value) => `[${value}]`,
    formatDisplayDateTime: (value) => `[${value}]`,
    accountChip: (text, tone) => `<chip ${tone}>${escapeHtml(text)}</chip>`,
    accountFields: (rows) => rows.filter(Boolean).map((row) => row.join(': ')).join('; '),
    accountSection: ({ key, title, fields }) => `<section ${key}>${title}${fields}</section>`,
    adminAccount: { isOwner: true },
    arabicDays: (days) => `${days} أيام`,
    accountListPage: () => async () => {},
    refreshDriverWaitingBadges: () => {},
    adminAlert: async (text) => { alerts.push(text); },
    adminConfirm: async (text) => { questions.push(text); return globals.agree !== false; },
    adminFetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      calls.push([options.method || 'GET', url, body]);
      const reply = answer(url, options);
      return { ok: reply.success !== false, json: async () => reply };
    },
    ...globals,
  });
  // driver-papers.js adds its buttons to those of account-parts.js.
  vm.runInContext(['account-parts.js', 'driver-papers.js'].map(js).join('\n'), context);
  const html = context.accountFileParts(kind, 'a1', 'سامي');
  for (const [, key] of html.matchAll(/data-file-part="([a-z-]+)"/g)) {
    places.push({ dataset: { filePart: key, fileKind: kind, fileId: 'a1', fileName: 'سامي' }, innerHTML: '' });
  }
  const part = (key) => places.find((place) => place.dataset.filePart === key);
  const press = (key, dataset) => {
    const button = { dataset, disabled: false, closest: () => part(key) };
    return Promise.all(listeners.click.map((run) => run({ target: { closest: () => button } })));
  };
  return { context, file, part, press, calls, alerts, questions, html };
}

const condition = (extra) => ({ key: 'email', label: 'الإيميل', ok: true, hand: false, note: '', ...extra });
const OUTSIDE = { on: true, since: AT, home: 'سلفيت', now: 'نابلس', forbidden: null };
const PAPERS = {
  kinds: [
    { kind: 'driver_license', label: 'رخصة القيادة', required: true, state: 'expired' },
    { kind: 'vehicle_license', label: 'رخصة المركبة', required: true, state: 'missing' },
    { kind: 'personal_photo', label: 'صورة شخصية', required: false, state: 'missing' },
  ],
  missing: 2, sentByHim: 1, isNew: true, hasPage: false, due: null,
  vehicle: { type: 'private_car', label: 'خصوصي' }, missingLabels: ['رخصة القيادة'], review: null,
};
const BADGE = {
  given: false,
  missing: ['قيّم التطبيق'],
  conditions: [
    condition(),
    condition({ key: 'page', label: 'تابع', hand: true, at: AT, by: 'سعاد <b>' }),
    condition({ key: 'said', label: 'كتب «تم»', ok: false, hand: true, at: null, by: '', saidAt: AT }),
  ],
};

test('the badge list: ✓ or ✗ for each, who ticked by hand and when, and a button only for those', async () => {
  const { context, file, part } = openFile('driver', () => ({ success: true, badge: BADGE, papers: PAPERS, outside: OUTSIDE, fake: { count: 3, first: AT, last: AT } }));
  await context.loadAccountParts(file);
  assert.match(part('fake').innerHTML, /<chip warn>3 مرة<\/chip>.*\[2027/s);
  const html = part('badge').innerHTML;
  assert.match(html, /ناقصه 1/);
  assert.match(html, /<chip ok>موجود<\/chip>\s*<span>الإيميل<\/span><\/li>/);
  assert.match(html, /علّمها سعاد &#60;b&#62; \[2027/);
  assert.match(html, /لقينا «تم» منه بالدعم \[2027/);
  assert.deepEqual([...html.matchAll(/data-part-key="(\w+)" data-part-done="(\w+)"/g)].map((m) => m.slice(1).join()), ['page,false', 'said,true']);
});

test('who has the badge keeps it, whatever is missing', async () => {
  const { context, file, part } = openFile('store', () => ({ success: true, badge: { ...BADGE, given: true } }));
  await context.loadAccountParts(file);
  assert.match(part('badge').innerHTML, /وبتضل عنده/);
});

test('a tick is sent once and the file reads itself again', async () => {
  const { press, calls, alerts } = openFile('driver', (url) => (url.endsWith('/parts') ? { success: true, badge: BADGE } : { success: true, message: 'انعلّم' }));
  await press('badge', { partAction: 'badge-tick', partKey: 'rated', partDone: 'true' });
  assert.deepEqual(calls, [
    ['PUT', '/admin/drivers/a1/badge-conditions/rated', { done: true }],
    ['GET', '/admin/drivers/a1/parts', undefined],
  ]);
  assert.deepEqual(alerts, ['انعلّم']);
});

test('orders outside his governorate: on, off or forbidden, with the buttons that fit', async () => {
  const show = async (outside) => {
    const opened = openFile('driver', () => ({ success: true, badge: BADGE, papers: PAPERS, outside: { ...OUTSIDE, ...outside } }));
    await opened.context.loadAccountParts(opened.file);
    const html = opened.part('outside').innerHTML;
    return { html, actions: [...html.matchAll(/data-part-action="([a-z-]+)"/g)].map((m) => m[1]).join() };
  };
  const on = await show({});
  assert.match(on.html, /شغّالة.*محافظة نابلس/s);
  assert.equal(on.actions, 'outside-off,outside-forbid');
  assert.equal((await show({ on: false, since: null, now: '' })).actions, 'outside-forbid');
  const forbidden = await show({ on: false, forbidden: { at: AT, reason: '<تأخير>', by: 'سعاد' } });
  assert.match(forbidden.html, /السبب: &#60;تأخير&#62; · من \[2027.*منعه سعاد/s);
  assert.equal(forbidden.actions, 'outside-allow');
});

test('switching it off or allowing it asks first; a no sends nothing', async () => {
  const answer = (url) => (url.endsWith('/parts') ? { success: true, badge: BADGE, outside: OUTSIDE } : { success: true, message: 'تم' });
  const yes = openFile('driver', answer);
  await yes.press('outside', { partAction: 'outside-off' });
  await yes.press('outside', { partAction: 'outside-allow' });
  assert.deepEqual(yes.calls.filter(([method]) => method !== 'GET').map(([method, url]) => `${method} ${url}`), ['POST /admin/drivers/a1/outside/off', 'DELETE /admin/drivers/a1/outside/ban']);
  const no = openFile('driver', answer, { agree: false });
  await no.press('outside', { partAction: 'outside-off' });
  assert.deepEqual([no.calls.length, no.questions.length], [0, 1]);
});

test('his papers: each one\'s state, the day, and the owner\'s buttons only for the owner', async () => {
  const show = async (papers, isOwner = true) => {
    const opened = openFile('driver', () => ({ success: true, badge: BADGE, outside: OUTSIDE, papers: { ...PAPERS, ...papers } }), { adminAccount: { isOwner } });
    await opened.context.loadAccountParts(opened.file);
    const html = opened.part('papers').innerHTML;
    return { html, actions: [...html.matchAll(/data-part-action="([a-z-]+)"/g)].map((m) => m[1]).join() };
  };
  const none = await show({});
  assert.match(none.html, /<chip bad>منتهية<\/chip>.*رخصة القيادة.*مطلوبة.*<chip warn>ناقصة<\/chip>.*<chip >مش موجودة<\/chip>/s);
  assert.match(none.html, /تطبيقه لسا بدون صفحة/);
  assert.equal(none.actions, 'papers-seen,papers-due');
  const due = { day: '2027-03-10', daysLeft: 4, by: 'سعاد <b>', told: true, frozenAt: null, asked: ['رخصة المركبة'] };
  const waiting = await show({ due, isNew: false, hasPage: true });
  assert.match(waiting.html, /آخر يوم \[2027-03-10\] \(باقي 4 أيام\).*سعاد &#60;b&#62;/s);
  assert.equal(waiting.actions, 'papers-due,papers-cancel');
  assert.match((await show({ due: { ...due, frozenAt: AT } })).html, /موقوف من/);
  assert.equal((await show({ due }, false)).actions, 'papers-seen');
  // His vehicle, and the last one he sent with its papers.
  assert.match(none.html, /نوع المركبة: خصوصي.*ناقص بملفه: رخصة القيادة/s);
  const sent = { status: 'waiting', vehicleLabel: 'دراجة نارية', wayLabel: 'هويته', sentAt: AT, decidedAt: null, decidedBy: '', reason: '' };
  const review = await show({ vehicle: { type: '', label: '' }, isNew: false, review: sent }, false);
  assert.match(review.html, /<chip warn>مش محدد<\/chip>.*<chip warn>بتستنى مراجعة<\/chip>.*دراجة نارية، وبعت هويته.*بيتعبّى لما تقبلوا/s);
  assert.doesNotMatch(review.html, /لسا بدون صفحة/);
  assert.equal(review.actions, 'papers-review');
  const refused = await show({ review: { ...sent, status: 'refused', decidedAt: AT, decidedBy: 'سعاد', reason: 'مش <واضحة>' } });
  assert.match(refused.html, /<chip bad>انرفضت<\/chip>.*رفضها سعاد \[2027.*السبب: مش &#60;واضحة&#62;/s);
  assert.match((await show({ missingLabels: [], review: { ...sent, status: 'accepted', decidedAt: AT, decidedBy: 'سعاد' } })).html, /انقبلت.*قبلها سعاد.*ملفه كامل/s);
});

test('a file that cannot be read says so', async () => {
  const { context, file, part } = openFile('driver', () => ({ success: false }));
  await context.loadAccountParts(file);
  assert.match(part('badge').innerHTML, /ما قدرنا نحمّل/);
});

test('giving the badge: one line names what is missing; nothing missing, no question', async () => {
  const missing = openFile('driver', () => ({ success: true, badge: BADGE }));
  assert.equal(await missing.context.badgeMayBeGiven('driver', 'a1'), true);
  assert.deepEqual(missing.questions, ['ناقصه: قيّم التطبيق. تعطيه الشارة الزرقاء على كل حال؟']);
  const refused = openFile('driver', () => ({ success: true, badge: BADGE }), { agree: false });
  assert.equal(await refused.context.badgeMayBeGiven('driver', 'a1'), false);
  const full = openFile('store', () => ({ success: true, badge: { ...BADGE, missing: [] } }));
  assert.equal(await full.context.badgeMayBeGiven('store', 'a1'), true);
  assert.deepEqual(full.questions, []);

  // In main.js: asked only when giving, for a driver or a store.
  const at = main.indexOf('async function toggleAccountVerified(');
  const code = main.slice(at, main.indexOf('\nasync function toggleDriverAvailability', at));
  for (const [kind, current, asks] of [['driver', 'false', 1], ['store', 'false', 1], ['user', 'false', 0], ['driver', 'true', 0]]) {
    const sent = [];
    let asked = 0;
    const context = vm.createContext({
      encodeURIComponent, adminAlert() {}, searchDriver() {}, loadDriversList() {}, searchUser() {}, loadUsersList() {}, openStoreFile() {}, loadStoresList() {},
      badgeMayBeGiven: async () => { asked += 1; return false; },
      adminFetch: async (url) => { sent.push(url); return { json: async () => ({ success: true }) }; },
    });
    vm.runInContext(code, context);
    await context.toggleAccountVerified(kind, 'a1', current);
    assert.equal(asked, asks, `${kind} ${current}`);
    assert.equal(sent.length, asks ? 0 : 1);
  }
});

test('«تم» is read only when it is the whole message', () => {
  for (const text of ['تم', ' تم. ', 'تم ✅', 'تم👍']) assert.match(text, SAID_IT);
  for (const text of ['تم الدفع', 'ما تم', 'تمام']) assert.doesNotMatch(text, SAID_IT);
});
