// The dashboard's tools of 2026-12-24 for drivers and accounts, run as they
// are: the lists' filters, the licence, the ratings, the old names and
// numbers, and a freeze for some days.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { frozenMessage } = require('../src/services/accountFreeze');
const { NOTICES } = require('../src/services/noticeRegistry');
const { formatDateTime } = require('../src/services/displayTime');

const js = (name) => fs.readFileSync(path.join(__dirname, '../src/public/js', name), 'utf8');
const main = js('main.js').replace(/\r\n/g, '\n');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** main.js's own helpers for popups and open files. */
const popupHelpers = ['showPopup', 'accountFileShown'].map((name) => main.match(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}\\n`))[0]).join('');
const settle = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
const reply = (body, ok = true) => ({ ok, json: async () => body });

function element(extra = {}) {
  const listeners = {};
  return {
    value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, dataset: {},
    classList: { add() {}, contains: () => false },
    addEventListener(type, run) { (listeners[type] ||= []).push(run); },
    fire: (type, event = {}) => Promise.all((listeners[type] || []).map((run) => run({ preventDefault() {}, ...event }))),
    querySelector: () => null, querySelectorAll: () => [], setAttribute() {},
    ...extra,
  };
}

/** Runs [files] with the page's helpers; [elements] by id, [selectors] by selector. */
function page(files, { elements = {}, selectors = {}, ...globals } = {}) {
  const document = element({ getElementById: (id) => elements[id] || null, querySelector: (s) => selectors[s] || null });
  class Element {}
  const context = vm.createContext({
    document, Element, escapeHtml, console, encodeURIComponent, setTimeout, clearTimeout,
    formatDisplayDate: (value) => `[${value}]`,
    formatDisplayDateTime: (value) => `[${value}]`,
    arabicDays: (count) => `${count} يوم`,
    adminConfirm: async () => true,
    adminPrompt: async () => 'سبب للتجربة',
    adminAlert: () => {},
    adminCanOpenPage: () => true,
    closeListModal() {},
    navigateTo() {},
    searchDriverById() {},
    refreshDriverWaitingBadges() {},
    accountChip: (text, tone) => `<chip ${tone}>${escapeHtml(text)}</chip>`,
    accountActionButton: (action, args, label) => `<button data-admin-action="${action}" data-args="${escapeHtml(args.join('|'))}">${label}</button>`,
    accountSection: ({ key, fields, actions = [] }) => `<section ${key}>${fields}${actions.join('')}</section>`,
    accountFields: (rows) => rows.filter(Boolean).map((row) => row.join(': ')).join('; '),
    quickAccountLink: (kind, id, name) => `<a ${kind}:${escapeHtml(id)}>${escapeHtml(name)}</a>`,
    fileKey: (account) => account.publicId || '',
    ...globals,
  });
  vm.runInContext(popupHelpers + files.map(js).join('\n'), context);
  const target = (hits) => Object.assign(new Element(), { closest: (asked) => hits[asked] || null });
  return { context, document, target };
}

// ------------------------------------------------------------------
// The filters above the lists
// ------------------------------------------------------------------
function filterPage(globals = {}) {
  const calls = [];
  const box = (list) => {
    const controls = {};
    const control = (name) => { controls[name] ||= element({ dataset: { filter: name } }); return controls[name]; };
    const parts = { '[data-filter-result]': element(), '[data-filter-clear]': element(), '[data-filter-count]': element(), '.list-filters-fields': element({ hidden: true }) };
    return element({
      controls: control,
      parts,
      dataset: { listFilters: list },
      querySelector: (selector) => parts[selector] || control(selector.match(/data-filter="(\w+)"/)[1]),
      querySelectorAll: () => Object.values(controls),
    });
  };
  const boxes = { drivers: box('drivers'), users: box('users'), stores: box('stores') };
  const made = page(['list-filters.js'], {
    selectors: Object.fromEntries(Object.entries(boxes).map(([list, one]) => [`[data-list-filters="${list}"]`, one])),
    VEHICLE_TYPES: ['motorcycle'], vehicleTypeLabel: () => 'دراجة نارية',
    ensureAdminAreasLoaded: async () => {},
    adminAreasByGovernorate: { 'نابلس': ['Huwara'] },
    adminAreaNatives: { 'نابلس|Huwara': 'حوارة' },
    adminFetch: async () => reply([{ id: 's1', name: 'مطاعم' }]),
    loadDriversList: (p) => calls.push(['drivers', p]),
    loadUsersList: (p) => calls.push(['users', p]),
    loadStoresList: (p) => calls.push(['stores', p]),
    navigateTo: (to) => calls.push(['go', to]),
    ...globals,
  });
  const choose = (list, name, value) => {
    const control = boxes[list].controls(name);
    control.value = value;
    control.closest = () => boxes[list];
    return made.document.fire('change', { target: made.target({ '[data-list-filters] select[data-filter]': control }) });
  };
  const press = (list, what) => made.document.fire('click', {
    target: made.target({ '[data-list-filters]': boxes[list], [what]: element() }),
  });
  return { ...made, boxes, calls, choose, press };
}

test('filters: every list has its own, nothing chosen asks as before', () => {
  const { context, boxes } = filterPage();
  const fields = (list) => [...boxes[list].innerHTML.matchAll(/data-filter="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(fields('drivers'), ['q', 'governorate', 'area', 'account', 'availability', 'unreached', 'licence', 'vehicle', 'verified']);
  assert.deepEqual(fields('users'), ['q', 'governorate', 'area', 'account', 'verified', 'joined']);
  assert.deepEqual(fields('stores'), ['governorate', 'area', 'account', 'section']);
  assert.equal(context.chosenListFilters('drivers'), '');
  // Closed until asked for, and no export of any kind.
  assert.match(boxes.drivers.innerHTML, /class="list-filters-fields" hidden/);
  assert.doesNotMatch(js('list-filters.js'), /download|excel|csv/i);
});

test('filters add to each other, start from page 1, and «شيل الفلترة» drops them all', async () => {
  const { context, boxes, calls, choose, press } = filterPage();
  await press('drivers', '[data-filter-toggle]');
  await settle();
  assert.match(boxes.drivers.controls('vehicle').innerHTML, /value="motorcycle"/);
  assert.match(boxes.drivers.controls('governorate').innerHTML, /نابلس/);

  await choose('drivers', 'governorate', 'نابلس');
  assert.match(boxes.drivers.controls('area').innerHTML, /value="Huwara">حوارة/);
  await choose('drivers', 'area', 'Huwara');
  await choose('drivers', 'licence', 'expired');
  assert.equal(context.chosenListFilters('drivers'), `&governorate=${encodeURIComponent('نابلس')}&area=Huwara&licence=expired`);
  assert.equal(context.chosenListFilters('users'), '');
  assert.deepEqual(calls, [['drivers', 1], ['drivers', 1], ['drivers', 1]]);

  context.showListFilterResult('drivers', 1250);
  assert.equal(boxes.drivers.parts['[data-filter-result]'].textContent, 'طلع 1,250');
  assert.equal(boxes.drivers.parts['[data-filter-clear]'].hidden, false);
  assert.equal(boxes.drivers.parts['[data-filter-count]'].textContent, '(3)');

  // Another governorate drops the old one's village.
  await choose('drivers', 'governorate', '');
  assert.equal(context.chosenListFilters('drivers'), '&licence=expired');
  await press('drivers', '[data-filter-clear]');
  assert.equal(context.chosenListFilters('drivers'), '');
  assert.equal(boxes.drivers.controls('licence').value, '');
  context.showListFilterResult('drivers', 1250);
  assert.equal(boxes.drivers.parts['[data-filter-result]'].textContent, '');
  assert.equal(boxes.drivers.parts['[data-filter-clear]'].hidden, true);
});

test('who waits for approval is on the joining page; a customer who waits is in the list', async () => {
  const { context, calls, choose } = filterPage();
  await choose('drivers', 'account', 'waiting');
  await choose('stores', 'account', 'waiting');
  assert.deepEqual(calls, [['go', 'pending-providers'], ['go', 'store-requests']]);
  assert.equal(context.chosenListFilters('drivers'), '');
  await choose('users', 'account', 'waiting');
  assert.equal(context.chosenListFilters('users'), '&account=waiting');
});

test('the drivers list: the mark with its reasons in words, and the last use of the app', () => {
  const { context } = filterPage();
  assert.equal(context.driverReachHtml({ stopped: [], lastSeenAt: 'x' }), '<br><small>آخر مرة فتح التطبيق: [x]</small>');
  const html = context.driverReachHtml({ stopped: ['مسكّر استقبال الطلبات', '<b>'], lastSeenAt: null });
  assert.match(html, /مش عم توصله طلبات/);
  assert.match(html, /مسكّر استقبال الطلبات/);
  assert.match(html, /ولا مرة/);
  assert.doesNotMatch(html, /<b>/);
});

test('an answer to an older question never replaces a newer one', async () => {
  const waiting = [];
  const container = element();
  const loader = main.slice(main.indexOf('// The last question asked of each list'), main.indexOf('async function loadUsersList'));
  const context = vm.createContext({
    document: { getElementById: () => container }, escapeHtml, console,
    listPageToLoad: () => 1, listPagePastEnd: () => false, freeMonthFilter: {}, freeMonthFilterButton: () => '',
    listFilterQuery: () => '&licence=soon', listFiltered: () => true,
    adminFetch: (url) => new Promise((done) => { waiting.push({ url, done }); }),
  });
  vm.runInContext(loader, context);
  context.loadDriversList(1);
  context.loadDriversList(1);
  assert.match(waiting[0].url, /page=1&licence=soon$/);
  waiting[1].done(reply({ drivers: [], total: 0, page: 1, pages: 1 }));
  await settle();
  const shown = container.innerHTML;
  assert.match(shown, /ما في سائقين بهالفلترة/);
  waiting[0].done(reply({ drivers: [{ name: 'old' }], total: 1, page: 1, pages: 1 }));
  await settle();
  assert.equal(container.innerHTML, shown);
});

// ------------------------------------------------------------------
// The licence
// ------------------------------------------------------------------
test('the licence in the file: not written counts for nothing; expired and soon are marked', () => {
  const { context } = page(['driver-licence.js']);
  assert.match(context.licenceField(null)[1], /مش مكتوب/);
  assert.equal(context.licenceChip(null), '');
  assert.equal(context.licenceChip({ day: '2028-01-01', daysLeft: 200, state: 'ok' }), '');
  assert.match(context.licenceChip({ day: 'd', daysLeft: -3, state: 'expired' }), /bad.*رخصته خلصت/);
  assert.match(context.licenceChip({ day: 'd', daysLeft: 0, state: 'soon' }), /warn.*بتخلص اليوم/);
});

test('the licence window sends the new day with the one on the screen; empty is not a save', async () => {
  const sent = [];
  const elements = {
    listModal: element(), listModalTitle: element(), listModalSub: element(), listModalContent: element(),
    licenceForm: element(), licenceDay: element(), licenceError: element(), licenceClear: element(),
  };
  const { context } = page(['driver-licence.js'], {
    elements, adminFetch: async (url, options) => { sent.push([url, options.method, JSON.parse(options.body)]); return reply({ success: true, message: 'تم' }); },
  });
  context.openLicenceWindow('d1', 'سائق', '2027-01-01');
  await elements.licenceForm.fire('submit');
  assert.equal(sent.length, 0);
  assert.match(elements.licenceError.textContent, /اختار التاريخ/);
  elements.licenceDay.value = '2028-01-01';
  await elements.licenceForm.fire('submit');
  await settle();
  await elements.licenceClear.fire('click');
  await settle();
  assert.deepEqual(sent, [
    ['/admin/drivers/d1/licence', 'PUT', { day: '2028-01-01', seen: '2027-01-01' }],
    ['/admin/drivers/d1/licence', 'PUT', { day: '', seen: '2027-01-01' }],
  ]);
});

test('the licences page: who ran out, who will within a month, and «شفتهم» only for something new', async () => {
  const row = (extra) => ({ id: 'd1', name: '<b>سائق</b>', publicId: '81', phone: '0590000001', day: '2027-01-01', daysLeft: -2, state: 'expired', isNew: false, ...extra });
  const list = element();
  let answer = { success: true, expired: [row()], soon: [], unwritten: 7 };
  const sent = [];
  const { context, document, target } = page(['driver-licence.js'], {
    elements: { driverLicencesList: list },
    adminFetch: async (url, options) => { if (options) sent.push([url, JSON.parse(options.body)]); return reply(answer); },
  });
  await context.loadDriverLicences();
  assert.match(list.innerHTML, /خلصت من 2 يوم/);
  assert.match(list.innerHTML, /ما في رخص بتخلص قريب/);
  assert.match(list.innerHTML, /في 7 سائق/);
  assert.doesNotMatch(list.innerHTML, /<b>سائق|data-licences-seen/);
  answer = { ...answer, soon: [row({ id: 'd2', isNew: true, daysLeft: 5, state: 'soon' })] };
  await context.loadDriverLicences();
  assert.match(list.innerHTML, /data-licences-seen/);
  await document.fire('click', { target: target({ '[data-licences-seen]': element() }) });
  assert.deepEqual(sent, [['/admin/drivers/licences/seen', { drivers: ['d2'] }]], 'only those marked new on the screen');
});

// ------------------------------------------------------------------
// The ratings
// ------------------------------------------------------------------
test('a driver\'s ratings: average, each star, the rows by page, the customer only when sent', async () => {
  const box = element({ dataset: { driverRatings: 'd1' } });
  const asked = [];
  const rating = { id: 'r1', orderNumber: '#1234', rating: 4, comment: '<i>منيح</i>', at: 'x' };
  const hidden = { at: 'x', by: 'سامي', reason: '<b>كلام</b>' };
  const { context, document, target } = page(['ratings.js', 'driver-ratings.js'], {
    accountActionButton: (action, args, label) => `<button ${action}:${args.join(':')}>${label}</button>`,
    formatDisplayDateTime: String,
    adminFetch: async (url) => {
      asked.push(url);
      return reply({ success: true, total: 22, count: 21, average: 4.5, stars: { 5: 15, 4: 3, 3: 0, 2: 1, 1: 2 }, page: 1, pages: 2, ratings: [rating, { ...rating, id: 'r2', hidden, customer: { name: 'زبون', publicId: '61' } }] });
    },
  });
  context.loadDriverRatings(element({ querySelector: () => box }));
  await settle();
  assert.match(box.innerHTML, /4\.5 من 5/);
  assert.match(box.innerHTML, /21 تقييم/, 'the hidden one is not counted');
  assert.match(box.innerHTML, /hideRating:driver:d1:r1/);
  assert.match(box.innerHTML, /restoreRating:driver:d1:r2/);
  assert.equal(box.innerHTML.match(/rating-hidden/g).length, 1);
  assert.match(box.innerHTML, /أخفاه سامي/);
  assert.doesNotMatch(box.innerHTML, /<b>كلام/);
  assert.match(box.innerHTML, /5★ <b>15<\/b>/);
  assert.match(box.innerHTML, /★★★★☆/);
  assert.match(box.innerHTML, /[^#]#1234/, 'the number comes with its #');
  assert.doesNotMatch(box.innerHTML, /<i>/);
  assert.equal(box.innerHTML.match(/<a user:61>/g).length, 1);
  const next = element({ dataset: { ratingsPage: '2' } });
  next.closest = () => box;
  await document.fire('click', { target: target({ '[data-ratings-page]': next }) });
  await settle();
  assert.deepEqual(asked, ['/admin/drivers/d1/ratings?page=1', '/admin/drivers/d1/ratings?page=2']);
});

// ------------------------------------------------------------------
// Old names and numbers
// ------------------------------------------------------------------
test('the old names and numbers read in words, with who did it', () => {
  const { context } = page(['account-changes.js']);
  const text = (change) => context.accountChangeText(change);
  assert.match(text({ field: 'name', from: 'أ<b>', to: 'ب' }), /كان «<bdi>أ&#60;b&#62;<\/bdi>» وصار «<bdi>ب<\/bdi>»/);
  assert.match(text({ field: 'phone', from: '1', to: '2' }), /كان .*1.* وصار .*2/);
  assert.match(text({ field: 'phoneAdded', from: '', to: '2' }), /انضاف/);
  assert.match(text({ field: 'phoneRemoved', from: '1', to: '' }), /انشال/);
  assert.equal(context.accountChangeWho({ by: 'team', adminName: 'ميس' }), 'غيّره الفريق: ميس');
  assert.equal(context.accountChangeWho({ by: 'self', adminName: 'ميس' }), 'غيّره هو من التطبيق · وافق ميس');
  assert.equal(context.accountChangeWho({ by: 'self', adminName: '' }), 'غيّره هو من التطبيق');
});

test('a new name is approved, or refused with a reason; «شفتهم» marks what was on the screen', async () => {
  const sent = [];
  const said = [];
  let reason = 'سبب للتجربة';
  const content = element();
  const { context, document, target } = page(['account-changes.js'], {
    elements: { driverChangesContent: content },
    adminAlert: (text) => said.push(text),
    adminPrompt: async () => reason,
    adminFetch: async (url, options) => {
      if (options) sent.push([url, JSON.parse(options.body)]);
      return reply({
        success: true, message: 'تم', readAt: 'T1',
        names: [{ id: 'n1', driverId: 'd1', currentName: 'قديم', name: 'جديد', publicId: '81', createdAt: 'x' }],
        phones: [{ id: 'c1', field: 'phone', from: '1', to: '2', at: 'x', unseen: true, driverId: 'd1', driverName: 'قديم', publicId: '81' }],
      });
    },
  });
  await context.confirmDriverName('d1', 'n1', 'جديد');
  await context.refuseDriverName('d1', 'n1');
  reason = 'x';
  await context.refuseDriverName('d1', 'n1');
  reason = null;
  await context.refuseDriverName('d1', 'n1');
  assert.deepEqual(sent, [
    ['/admin/drivers/d1/name-requests/n1/approve', {}],
    ['/admin/drivers/d1/name-requests/n1/reject', { reason: 'سبب للتجربة' }],
  ]);
  assert.match(said.at(-1), /من 3 إلى 200/);
  await settle();
  assert.match(content.innerHTML, /data-admin-action="approveDriverName" data-args="d1\|n1\|جديد"/);
  assert.match(content.innerHTML, /data-phone-changes-seen/);
  await document.fire('click', { target: target({ '[data-phone-changes-seen]': element() }) });
  assert.deepEqual(sent.at(-1), ['/admin/drivers/changes/seen', { seen: 'T1' }]);
});

// ------------------------------------------------------------------
// A freeze for some days
// ------------------------------------------------------------------
function freezeForm(length, days) {
  const lengthBox = element();
  const radio = { checked: false };
  const form = element({
    querySelector: (selector) => ({
      'input[name="freezeLength"]:checked': { value: length },
      '.freeze-length': lengthBox,
      'input[name="freezeLength"][value="days"]': radio,
    }[selector]),
  });
  return { form, lengthBox, radio, elements: { freezeDays: element({ value: days }) } };
}

test('the length of a freeze: open sends nothing, 1 to 365 days, anything else is refused', () => {
  const chosen = (length, days) => {
    const { form, elements } = freezeForm(length, days);
    return { ...page(['freeze-days.js'], { elements }).context.chosenFreezeLength(form) };
  };
  assert.deepEqual(chosen('open', '5'), { days: '' });
  assert.deepEqual(chosen('days', '5'), { days: 5 });
  assert.deepEqual(chosen('days', '٣٠'), { days: 30 });
  for (const wrong of ['', '0', '366', '1.5', 'abc']) assert.ok(chosen('days', wrong).error, wrong);
});

test('the preview in the freeze window is the notice the server sends, open or for some days', () => {
  const start = main.indexOf('function frozenNoticeText(');
  // The page carries the notice's text as it is now (src/index.js).
  const context = vm.createContext({ document: { body: { dataset: { freezeNotice: NOTICES.account_frozen.body } } } });
  vm.runInContext(main.slice(start, main.indexOf('\n}\n', start) + 2), context);
  const until = new Date('2027-01-13T10:00:00Z');
  assert.equal(context.frozenNoticeText('سبب للتجربة'), frozenMessage('سبب للتجربة'));
  assert.equal(context.frozenNoticeText('سبب للتجربة', formatDateTime(until)), frozenMessage('سبب للتجربة', until));
  const submit = main.slice(main.indexOf('async function submitFreeze'));
  assert.match(submit.slice(0, submit.indexOf('\n}\n')), /\.\.\.\(length\.days \? \{ days: length\.days \} : \{\}\)/);
});

test('the file says since when, until when and by whom; the end is changed with the one on the screen', async () => {
  const { form, elements } = freezeForm('days', '10');
  const sent = [];
  let fresh = null;
  Object.assign(elements, {
    listModal: element(), listModalTitle: element(), listModalSub: element(), listModalContent: element(),
    freezeEndForm: form, freezeEndError: element(), freezeEndSubmit: element(),
  });
  const { context } = page(['freeze-days.js'], {
    elements,
    FREEZE_KINDS: { driver: { path: 'drivers', refresh: (id) => { fresh = id; } } },
    adminFetch: async (url, options) => { sent.push([url, options.method, JSON.parse(options.body)]); return reply({ success: true, message: 'تم' }); },
  });
  assert.equal(context.freezeTimeFields({ freeze: null }).length, 0);
  assert.equal(context.freezeEndButton('driver', 'd1', 'سائق', { freeze: null }), '');
  assert.equal(context.freezeEndButton('driver', 'd1', 'سائق', { freeze: { until: null, canChange: false } }), '', 'stopped the old way: opened by hand only');
  const rows = context.freezeTimeFields({ freeze: { at: 'A', until: 'U', by: '<ميس>' } }).map((row) => row.join(' ')).join('\n');
  assert.match(rows, /مجمّد من \[A\] · &#60;ميس/);
  assert.match(rows, /التجميد لحد \[U\]/);
  assert.match(context.freezeTimeFields({ freeze: { at: null, until: null, by: '' } }).at(-1)[1], /مفتوح/);

  context.openFreezeEndWindow('driver', 'd1', 'سائق', '2027-01-13T10:00:00.000Z');
  await form.fire('submit');
  await settle();
  assert.deepEqual(sent, [['/admin/drivers/d1/freeze-end', 'PUT', { days: 10, seen: '2027-01-13T10:00:00.000Z' }]]);
  assert.equal(fresh, 'd1');
});

// ------------------------------------------------------------------
// Joined to the page
// ------------------------------------------------------------------
test('the new pages and buttons are behind their permissions', () => {
  for (const name of ['driver-changes', 'driver-licences']) {
    assert.ok(main.includes(`\n  '${name}': ['drivers.view'],`), `${name} page`);
    assert.ok(main.includes(`\n  '${name}': 'drivers.view',`), `${name} on the home page`);
    assert.ok(main.includes(`\n  '${name}': () => load`), `${name} refreshes by itself`);
  }
  for (const action of ['approveDriverName', 'rejectDriverName', 'editDriverLicence']) {
    assert.ok(main.includes(`\n  ${action}: 'drivers.edit',`), action);
  }
  assert.match(main, /changeFreezeEnd: \(kind\) => \(\{ driver: 'drivers\.status', user: 'users\.status', store: 'stores\.status' \}\)\[kind\] \|\| 'owner',/);
});
