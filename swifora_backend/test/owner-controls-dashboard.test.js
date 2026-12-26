// The dashboard pages of 2026-12-24: «موعد رمز الاستلام», «مين على نسخة
// قديمة», a part of the app stopped alone with its banner, and «القرى
// والمدن». Who gets each page and button, and what each script sends. The
// server's side: integration/owner-stops-and-places.integration.js,
// code-required.integration.js, app-update.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const { ruleFor, requiredPermission } = require('../src/services/adminPermissions');
const { describeActivity } = require('../src/services/activitySentence');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const scripts = Object.fromEntries(['app-pauses', 'code-deadline', 'old-apps', 'places']
  .map((name) => [name, read(`src/public/js/${name}.js`)]));
const render = (adminAccount) => ejs.render(read('src/views/admin/index.ejs'), {
  csrfToken: 't', assetVersion: 'v1', adminTimeFormat: '12h', adminAccount,
}, { filename: path.join(root, 'src/views/admin/index.ejs') });

test('who may do what: the owner alone moves the deadline and stops a place', () => {
  const need = (method, url) => requiredPermission(ruleFor(method, url));
  assert.equal(need('GET', '/admin/code-deadline'), 'owner');
  assert.equal(need('PUT', '/admin/code-deadline'), 'owner');
  assert.equal(need('PUT', '/admin/places/stop'), 'owner');
  assert.equal(need('PUT', '/admin/places/open'), 'owner');
  assert.equal(need('GET', '/admin/places'), 'areas.view');
  assert.equal(need('POST', '/admin/places'), 'areas.places');
  assert.equal(need('PUT', '/admin/places'), 'areas.places');
  assert.equal(need('PUT', '/admin/maintenance/stores'), 'settings.pause');
  assert.equal(need('PUT', '/admin/maintenance/orders'), 'settings.pause');
  assert.equal(need('GET', '/admin/app-update/old-apps'), 'appUpdate.view');
});

test('the owner gets every page; staff never get the deadline page or its script', () => {
  const owner = render();
  for (const page of ['places', 'old-apps', 'code-deadline', 'maintenance']) assert.match(owner, new RegExp(`id="page-${page}" class="page-section`));
  for (const name of Object.keys(scripts)) {
    assert.ok(owner.indexOf(`/js/${name}.js?v=v1`) > owner.indexOf('/js/main.js'), `${name} after main.js`);
  }
  assert.ok(owner.indexOf('/js/app-pauses.js') < owner.indexOf('/js/maintenance.js'), 'listens before the state is read');
  const staff = render({ isOwner: false, permissions: ['areas.view', 'appUpdate.view'] });
  assert.doesNotMatch(staff, /code-deadline/);
  assert.match(staff, /id="page-places"/);
  assert.match(owner, /data-pause-part="stores"[\s\S]*data-pause-part="orders"/);
  assert.match(owner, /خبّر الناس بنسخة جديدة/);
});

test('no inline style or markup from text: the new scripts stay within the page policy', () => {
  for (const [name, source] of Object.entries(scripts)) {
    assert.doesNotMatch(source, /\.style\.|style=|\son[a-z]+=/, name);
  }
  assert.doesNotMatch(scripts['app-pauses'] + scripts['code-deadline'], /innerHTML/);
});

test('the staff log says it in plain words', () => {
  const line = (method, url, details) => {
    const { rule } = ruleFor(method, url);
    return describeActivity({ action: rule.action, method, path: url, details, target: null, status: 200 });
  };
  const said = JSON.stringify(line('PUT', '/admin/maintenance/orders', [{ label: 'موقوف', key: 'paused', value: 'نعم' }]));
  assert.match(said, /وقف الطلبات الجديدة/);
  const place = JSON.stringify(line('POST', '/admin/places', [
    { label: 'الاسم', key: 'name', value: 'خربة التجربة' }, { label: 'المحافظة', key: 'governorate', value: 'نابلس' },
  ]));
  assert.match(place, /خربة التجربة/);
  const answered = (url, message, extra = {}) => {
    const { rule } = ruleFor('PUT', url);
    return describeActivity({ action: rule.action, method: 'PUT', path: url, message, success: true, ...extra }).headline;
  };
  assert.equal(answered('/admin/places/stop', 'وقفت الطلبات الجديدة في محافظة نابلس. الطلبات الجارية بتكمل عادي.'), 'وقفت الطلبات الجديدة في محافظة نابلس');
  assert.equal(answered('/admin/code-deadline', 'تأجّل الموعد إلى 10/01/2027.'), 'موعد رمز الاستلام: تأجّل الموعد إلى 10/01/2027');
  assert.doesNotMatch(answered('/admin/places/stop', '«بيتا» موقوفة من قبل.', { success: false }), /بيتا/);
});

// ---- the scripts, against a stand-in for the page ----

function element() {
  const listeners = {};
  return {
    dataset: {}, attributes: {}, textContent: '', innerHTML: '', value: '', className: '', hidden: false, disabled: false, checked: false,
    classList: { contains: () => false, toggle() {} },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    addEventListener(name, handler) { listeners[name] = handler; },
    fire(name, event = {}) { return listeners[name]?.({ preventDefault() {}, target: this, ...event }); },
    scrollIntoView() {}, focus() {},
  };
}
const settle = async () => { for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** Runs one script; [answer](method, url, body) is the server. */
function run(name, { answer, elements = {}, panels = [], can = () => true, confirm = true, typed = '' }) {
  const els = new Map(Object.entries(elements));
  const calls = [];
  const dialogs = [];
  const listeners = {};
  const context = vm.createContext({
    URLSearchParams,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    document: {
      getElementById(id) { if (!els.has(id)) els.set(id, element()); return els.get(id); },
      querySelectorAll: () => panels,
      addEventListener: (type, handler) => { (listeners[type] ||= []).push(handler); },
      dispatchEvent: (event) => { (listeners[event.type] || []).forEach((handler) => handler(event)); calls.push({ event: event.type }); },
    },
    adminCan: can,
    adminAccount: { governorates: [] },
    adminCanAskOwner: () => false,
    adminConfirm: async (message) => { dialogs.push(message); return confirm; },
    adminDialog: async (options) => { dialogs.push(options.message); return options.kind === 'prompt' ? (confirm ? typed : null) : confirm; },
    adminFetch: async (url, init = {}) => {
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method, url: String(url), body });
      const { status = 200, ...data } = answer(method, String(url), body);
      return { ok: status < 400, status, json: async () => data };
    },
    formatDisplayDate: (value) => `[d ${value}]`,
    formatDisplayDateTime: (value) => (value ? `[dt ${value}]` : ''),
    palestineInputValue: (value) => (value ? `box ${value}` : ''),
    normalizeAreaSearch: (value) => String(value || '').trim(),
    loadAreasForDropdown: () => calls.push({ reload: true }),
    listPageToLoad: (_key, page) => page || 1,
    listPagePastEnd: () => false,
    listPagerHtml: () => '<pager>',
  });
  vm.runInContext(main.match(/function escapeHtml\([\s\S]*?\n\}\n/)[0], context);
  vm.runInContext(scripts[name], context);
  return {
    el: (id) => context.document.getElementById(id),
    calls,
    dialogs,
    open: async (page) => { (listeners['admin:page-open'] || []).forEach((handler) => handler({ detail: { page } })); await settle(); },
    emit: async (type, detail) => { (listeners[type] || []).forEach((handler) => handler({ detail })); await settle(); },
  };
}

const STATE = {
  enabled: true, deadline: '2026-12-29T22:00:00.000Z', passed: false, daysLeft: 6, maxAheadDays: 90,
  drivers: { total: 62, old: 20, unknown: 5, new: 37 },
};

test('the deadline: shown, put off with the day typed and the tick, and stopped', async () => {
  let state = { ...STATE };
  const page = run('code-deadline', {
    answer: (method, _url, body) => {
      if (method === 'PUT') state = { ...state, enabled: body.action !== 'stop' };
      return { ...state, message: 'تمام' };
    },
  });
  assert.deepEqual(page.calls, [], 'nothing is asked before the page opens');
  await page.open('code-deadline');
  assert.match(page.el('codeDeadlineState').textContent, /ضايل 6 أيام/);
  assert.match(page.el('codeDeadlineCounts').textContent, /السائقين: 62\. نسخة قديمة: 20 · نسخة جديدة: 37 · مش معروفة: 5/);

  page.el('codeDeadlineDay').value = 'بكرا';
  await page.el('codeDeadlineForm').fire('submit');
  assert.equal(page.calls.length, 1, 'a wrong day is not sent');
  page.el('codeDeadlineDay').value = '5/1/2027';
  page.el('codeDeadlineTell').checked = true;
  await page.el('codeDeadlineForm').fire('submit');
  await settle();
  assert.match(page.dialogs[0], /بيوصل إشعار/);
  assert.deepEqual(page.calls.at(-1).body, {
    action: 'postpone', day: '2027-01-05', tell: true, seen: { enabled: true, deadline: STATE.deadline },
  });
  assert.equal(page.el('codeDeadlineTell').checked, false, 'the tick is off again');

  await page.el('codeDeadlineStop').fire('click');
  await settle();
  assert.equal(page.calls.at(-1).body.action, 'stop');
  assert.match(page.el('codeDeadlineState').textContent, /الموعد موقوف/);
  assert.equal(page.el('codeDeadlineSubmitText').textContent, 'شغّله من جديد');
  assert.equal(page.el('codeDeadlineStop').hidden, true);
});

test('the old apps: counts, escaped names that open the right file, and whose names are hidden', async () => {
  const page = run('old-apps', {
    answer: () => ({
      builds: { android: 3300, ios: null },
      counts: { customer: { new: 3, old: 1, unknown: 2 }, provider: { new: 0, old: 1, unknown: 0 } },
      namesOf: ['customer', 'provider'],
      rows: [
        { id: 'a1', fileId: 'a1', role: 'customer', name: '<b>سارة</b>', publicId: '50001', platform: 'android', build: 3100, lastSeen: 'T1' },
        { id: 'b2', fileId: 'b2', role: 'provider', name: '', publicId: '', platform: 'ios', build: null, lastSeen: null },
        { id: 'c3', fileId: 's3', role: 'store', name: 'مخبز', publicId: '', platform: 'ios', build: 11, lastSeen: null },
      ],
    }),
  });
  await page.open('old-apps');
  assert.equal(page.calls[0].url, '/admin/app-update/old-apps?page=1');
  const html = page.el('oldAppsList').innerHTML;
  assert.match(html, /data-open-account="user:a1"[^>]*>&lt;b&gt;سارة/);
  assert.match(html, /data-open-account="driver:b2"[^>]*>بدون اسم/);
  assert.match(html, /data-open-account="store:s3"/, 'a store opens by its own id');
  assert.match(html, /نسخة 3100/);
  assert.match(html, /نسخة قديمة بدون رقم/);
  assert.match(html, /أسماء المتاجر مش مسموحة لحسابك/);
  assert.match(html, /<pager>/);
  assert.match(page.el('oldAppsNewest').textContent, /أندرويد: 3300 · آيفون: مش معروفة/);
  page.el('oldApps-android').value = '3202';
  await page.el('oldAppsForm').fire('submit');
  await settle();
  assert.match(page.calls.at(-1).url, /android=3202/);
});

const PLACES_ANSWER = {
  governorate: 'نابلس',
  governorates: [{ governorate: 'نابلس', places: 2 }],
  stopped: [{ governorate: 'نابلس', area: 'Asira', name: 'عصيرة', since: 'T0', message: '<i>مسكّرة</i>' }],
  places: [
    { key: 'Nablus', name: 'نابلس', main: true, fixable: true, stopped: false },
    { key: 'Asira', name: 'عصيرة', main: false, fixable: true, stopped: true },
  ],
};
/** A click on a button of a row, as the page's one listener sees it. */
const press = (page, action, place) => page.el('page-places').fire('click', {
  target: { closest: (selector) => (selector === '[data-place-action]' ? { dataset: { placeAction: action, place } } : null) },
});

test('the places: the owner stops the governorate or a place with a message; «إلغاء» sends nothing', async () => {
  const setup = (options) => run('places', { answer: (method) => (method === 'GET' ? PLACES_ANSWER : { success: true, message: 'تم' }), ...options });
  const page = setup({ typed: 'الطرق مسكّرة' });
  await page.open('places');
  assert.match(page.el('placesWhole').innerHTML, /محافظة نابلس كاملة[\s\S]*data-place-action="stop" data-place=""/);
  assert.match(page.el('placesList').innerHTML, /data-place-action="open" data-place="Asira"/);
  assert.match(page.el('placesStopped').innerHTML, /من \[dt T0\][\s\S]*&lt;i&gt;مسكّرة/);
  await press(page, 'stop', '');
  await settle();
  const sent = page.calls.find((call) => call.method === 'PUT');
  assert.deepEqual([sent.url, sent.body], ['/admin/places/stop', { governorate: 'نابلس', place: '', message: 'الطرق مسكّرة' }]);
  assert.ok(page.calls.some((call) => call.event === 'admin:stops-changed'), 'the banner is refreshed');

  const declined = setup({ confirm: false });
  await declined.open('places');
  await press(declined, 'stop', 'Nablus');
  await press(declined, 'open', 'Asira');
  await settle();
  assert.equal(declined.calls.filter((call) => call.method === 'PUT').length, 0);

  // Staff see what is stopped, without the owner's buttons.
  const staff = setup({ can: (permission) => permission !== 'owner' });
  await staff.open('places');
  assert.doesNotMatch(staff.el('placesList').innerHTML, /data-place-action="(?:stop|open)"/);
  assert.match(staff.el('placesList').innerHTML, /موقوفة/);
});

test('the places: a name is fixed against the one on the screen, and a refusal is shown by the form', async () => {
  let refuse = false;
  const page = run('places', {
    answer: (method) => {
      if (method === 'GET') return PLACES_ANSWER;
      return refuse ? { status: 409, success: false, message: 'موجودة من قبل' } : { success: true, message: 'تصلّح الاسم' };
    },
  });
  await page.open('places');
  await press(page, 'fix', 'Asira');
  assert.equal(page.el('placeName').value, 'عصيرة');
  assert.equal(page.el('placeLocationGroup').hidden, true);
  page.el('placeName').value = 'عصيرة الشمالية';
  await page.el('placeForm').fire('submit');
  await settle();
  const sent = page.calls.find((call) => call.method === 'PUT');
  assert.deepEqual(sent.body, {
    governorate: 'نابلس', name: 'عصيرة الشمالية', englishName: 'Asira', place: 'Asira', seenName: 'عصيرة',
  });
  assert.ok(page.calls.some((call) => call.reload), 'the forms read the list again');
  assert.equal(page.el('placeForm').hidden, true);

  refuse = true;
  await page.el('placeAdd').fire('click');
  page.el('placeName').value = 'عصيرة';
  await page.el('placeForm').fire('submit');
  await settle();
  assert.equal(page.calls.filter((call) => call.method).at(-1).method, 'POST');
  assert.equal(page.el('placeFormError').textContent, 'موجودة من قبل');
  assert.equal(page.el('placeForm').hidden, false);
});

const part = (name, extra = {}) => ({ name, enabled: false, active: false, startsAt: null, endsAt: null, text: '', defaultText: 'افتراضي', ...extra });

test('the banner says what is off and until when, and hides with nothing stopped', async () => {
  const links = { maintenance: element(), places: element() };
  const banner = { ...element(), querySelector: (selector) => (selector.includes('places') ? links.places : links.maintenance) };
  const page = run('app-pauses', { answer: () => ({}), elements: { pausesBanner: banner } });
  const state = (data) => page.emit('admin:stops-state', { data: { enabled: false, active: false, parts: {}, places: [], ...data }, fill: true });
  await state({ parts: { stores: part('المتاجر') } });
  assert.equal(banner.hidden, true);
  await state({
    parts: { stores: part('المتاجر', { enabled: true, active: true, endsAt: 'E' }), orders: part('الطلبات الجديدة', { enabled: true, startsAt: 'S' }) },
    places: [{ governorate: 'نابلس', area: 'Asira', name: 'عصيرة' }, { governorate: 'غزة', area: '', name: 'محافظة غزة' }],
  });
  assert.equal(banner.hidden, false);
  assert.equal(page.el('pausesBannerText').textContent, 'موقوف هلأ: المتاجر حتى [dt E]، عصيرة (نابلس)، محافظة غزة. بيوقف بموعده: الطلبات الجديدة من [dt S].');
  assert.equal(links.places.hidden, false);
});

/** One part's panel, as app-pauses.js looks it up. */
function pausePanel(name) {
  const pieces = {};
  const piece = (selector) => { pieces[selector] ||= element(); return pieces[selector]; };
  return { dataset: { pausePart: name }, querySelector: piece, piece };
}

test('a part is stopped after a question, with its message and times; switched back on without one', async () => {
  const panel = pausePanel('orders');
  let saved = part('الطلبات الجديدة');
  const page = run('app-pauses', {
    panels: [panel],
    elements: { pausesBanner: { ...element(), querySelector: element } },
    answer: (_method, _url, body) => {
      saved = part('الطلبات الجديدة', { enabled: body.paused, active: body.paused, text: body.text });
      return { success: true, parts: { orders: saved }, message: 'تم' };
    },
  });
  await page.emit('admin:stops-state', { data: { parts: { orders: saved }, places: [] }, fill: true });
  panel.piece('textarea').value = ' الجو عاصف ';
  panel.piece('[name="endsAt"]').value = '2026-12-24T22:00';
  await panel.piece('.feature-switch').fire('click');
  await settle();
  assert.match(page.dialogs[0], /بدك توقف الطلبات الجديدة/);
  const puts = () => page.calls.filter((call) => call.method === 'PUT');
  assert.equal(puts()[0].url, '/admin/maintenance/orders');
  assert.deepEqual(puts()[0].body, { paused: true, text: 'الجو عاصف', startsAt: '', endsAt: '2026-12-24T22:00' });
  // Green and «شغّال» is a part that works (the owner, 2026-12-26).
  assert.equal(panel.piece('.feature-switch').attributes['aria-checked'], 'false');
  await panel.piece('.feature-switch').fire('click');
  await settle();
  assert.equal(page.dialogs.length, 1);
  assert.equal(puts()[1].body.paused, false);
});
