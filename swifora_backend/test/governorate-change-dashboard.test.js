// The governorate of a driver or a store in the dashboard
// (src/public/js/governorate-change.js), run as it is on a small page: the
// reason and the warning in an edit form, the window «غيّر المحافظة», and
// «المحافظة والمندوب» of a file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { Node, openPage } = require('./pageDom');

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const SAMER = { id: 'r1', name: 'سامر <b>', governorate: 'نابلس', since: '2026-09-15T00:00:00.000Z' };
const NOW = { success: true, name: 'عمر', governorate: 'نابلس', area: 'Huwara', rep: SAMER, changes: [] };

function open({ now = NOW, put = () => ({ body: { success: true, message: 'تغيّرت.' } }), owner = true, rights = ['reps.view'], governorates = [] } = {}) {
  const seen = { read: [], given: [], popup: null };
  const state = { now };
  let page;
  page = openPage({
    files: ['governorate-change.js'],
    ids: ['formBox', 'file'],
    answers: (url, init) => (init.method ? put(JSON.parse(init.body)) : state.now),
    globals: {
      escapeHtml,
      adminFetch: async (url, init = {}) => {
        page.asked.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined });
        const { status = 200, body } = init.method ? put(JSON.parse(init.body)) : { body: state.now };
        return { ok: status < 400, status, json: async () => structuredClone(body) };
      },
      adminAccount: { isOwner: owner, governorates },
      adminCan: (right) => rights.includes(right),
      adminAreaNatives: { 'نابلس|Huwara': 'حوارة' },
      ensureAdminAreasLoaded: async () => {},
      inlineGovernorateOptions: () => '<option value="">-</option>',
      inlineAreaOptions: () => '<option value="">-</option>',
      formatDisplayDateTime: (value) => `[${value}]`,
      accountFields: (rows) => rows.map(([label, value]) => `<p>${label}: ${value}</p>`).join(''),
      accountSection: ({ fields }) => fields,
      accountActionButton: (action, args, label) => `<button data-admin-action="${action}" data-args="${args.join('|')}">${label}</button>`,
      accountFileShown: () => true,
      searchDriverById: (id) => seen.read.push(`driver:${id}`),
      afterStoreChange: (id) => seen.read.push(`store:${id}`),
      giveToRep: async (...given) => { seen.given.push(given); return true; },
      openRep() {},
      openActionPopup: (title, html) => {
        const overlay = new Node();
        const content = new Node();
        content.innerHTML = html;
        overlay.append(content);
        page.document.body.append(overlay);
        content.querySelector('form').isConnected = true;
        seen.popup = { title, content, overlay, closed: false, close() { this.closed = true; } };
        return seen.popup;
      },
    },
  });
  const get = (id) => page.document.getElementById(id);
  return {
    page, seen, state, get,
    /** The edit form of an account in نابلس, its governorate box already there. */
    form() {
      get('formBox').innerHTML = `<select id="xGovernorate"></select>${page.context.governorateChangeBox('x')}`;
      get('xGovernorate').value = 'نابلس';
      page.context.watchGovernorateChange('x', { side: 'driver', id: 'd1', from: 'نابلس' });
    },
    async choose(governorate) {
      get('xGovernorate').value = governorate;
      await get('xGovernorate').fire('change');
      await page.settle();
    },
    async save(values) {
      for (const [id, value] of Object.entries(values)) get(id).value = value;
      await seen.popup.content.querySelector('form').fire('submit');
      await page.settle();
      return seen.popup.content.querySelector('.form-error').textContent;
    },
    puts: () => page.asked.filter((one) => one.method === 'PUT').map(({ url, body }) => [url, body]),
  };
}

test('an edit form: nothing more is asked for until another governorate is chosen', async () => {
  const { page, get, form, choose } = open();
  form();
  assert.equal(get('xGovernorateChange').hidden, true);
  assert.deepEqual({ ...page.context.governorateChangeSent('x') }, {});
  await choose('جنين');
  assert.equal(get('xGovernorateChange').hidden, false);
  assert.match(get('xGovernorateWarning').textContent, /تابع للمندوب سامر <b>.*لحد اليوم بس/);
  assert.equal(page.context.governorateChangeSent('x').error, 'اكتب سبب تغيير المحافظة.');
  get('xGovernorateReason').value = ' نقل سكنه ';
  assert.deepEqual({ ...page.context.governorateChangeSent('x') }, { governorateReason: 'نقل سكنه', leaveRep: true });
  await choose('نابلس');
  assert.equal(get('xGovernorateChange').hidden, true);
  assert.deepEqual({ ...page.context.governorateChangeSent('x') }, {});
});

test('an account without a rep: the reason only; one linked meanwhile is said when the server refuses', async () => {
  const { page, get, form, choose } = open({ now: { ...NOW, rep: null } });
  form();
  await choose('جنين');
  get('xGovernorateReason').value = 'نقل سكنه';
  assert.equal(get('xGovernorateWarning').textContent, '');
  assert.deepEqual({ ...page.context.governorateChangeSent('x') }, { governorateReason: 'نقل سكنه' });
  page.context.governorateRefused('x', { code: 'LEAVES_REP', rep: { id: 'r1', name: 'سامر' } });
  assert.match(get('xGovernorateWarning').textContent, /سامر/);
  assert.equal(page.context.governorateChangeSent('x').leaveRep, true);
});

test('the form opened on the next account does not keep the reason of the last', async () => {
  const { page, get, form, choose } = open();
  form();
  await choose('جنين');
  get('xGovernorateReason').value = 'نقل سكنه';
  get('xGovernorate').value = 'الخليل';
  page.context.watchGovernorateChange('x', { side: 'store', id: 's1', from: 'الخليل' });
  assert.equal(get('xGovernorateReason').value, '');
  assert.equal(get('xGovernorateChange').hidden, true);
});

test('«غيّر المحافظة»: the place and the reason are needed, the rep is named, and the file is read again', async () => {
  const { page, seen, save, puts } = open();
  await page.context.openGovernorateChange('driver', 'd1');
  assert.equal(seen.popup.title, 'غيّر محافظة عمر');
  assert.match(seen.popup.content.textContent, /تابع للمندوب سامر <b>/);
  assert.equal(await save({}), 'اختار المحافظة والقرية أو المدينة.');
  assert.equal(await save({ govMoveGovernorate: 'جنين', govMoveArea: 'Jenin' }), 'اكتب السبب.');
  assert.deepEqual(puts(), []);
  await save({ govMoveReason: 'نقل سكنه' });
  assert.deepEqual(puts(), [['/admin/drivers/d1/governorate', { governorate: 'جنين', area: 'Jenin', governorateReason: 'نقل سكنه', leaveRep: true }]]);
  assert.equal(seen.popup.closed, true);
  assert.deepEqual(seen.read, ['driver:d1']);
  assert.deepEqual(page.said, ['تغيّرت.']);
});

test('linked to a rep since it opened: said first, and only the second save leaves him', async () => {
  const { page, seen, save, puts, get } = open({
    now: { ...NOW, rep: null },
    put: (body) => (body.leaveRep ? { body: { success: true, message: 'تغيّرت.' } } : { status: 409, body: { success: false, code: 'LEAVES_REP', rep: { id: 'r1', name: 'سامر' }, message: 'تابع للمندوب سامر.' } }),
  });
  await page.context.openGovernorateChange('store', 's1');
  assert.equal(await save({ govMoveGovernorate: 'جنين', govMoveArea: 'Jenin', govMoveReason: 'نقل المحل' }), 'تابع للمندوب سامر.');
  assert.equal(seen.popup.closed, false);
  assert.match(get('govMoveWarning').textContent, /سامر/);
  await save({});
  assert.deepEqual(puts().map(([url, body]) => [url, body.leaveRep]), [['/admin/stores/s1/governorate', undefined], ['/admin/stores/s1/governorate', true]]);
  assert.deepEqual(seen.read, ['store:s1']);
});

test('the file: the village by its name, whose he is, and every change with who and why', async () => {
  const changes = [{ id: 'c1', at: 'T1', from: 'نابلس', fromArea: 'Huwara', to: 'جنين', toArea: 'Jenin', reason: '<i>نقل', byName: 'شهيناز', repName: 'سامر' }];
  const world = open({ now: { ...NOW, changes } });
  const file = world.get('file');
  const read = async () => {
    file.innerHTML = world.page.context.governorateSection('driver', 'd1');
    await world.page.context.loadGovernorate(file);
    return file.textContent;
  };
  let text = await read();
  for (const words of ['نابلس · حوارة', 'سامر <b>', 'من نابلس إلى جنين', 'غيّرها شهيناز', 'السبب: <i>نقل', 'انتهت تبعيته للمندوب سامر']) assert.ok(text.includes(words), words);
  assert.equal(file.querySelector('[data-open-rep]').dataset.openRep, 'r1');
  assert.equal(file.querySelector('[data-admin-action="giveAccountRep"]'), null, 'he has a rep');
  world.state.now = { ...NOW, rep: null };
  text = await read();
  assert.ok(text.includes('ما إله مندوب') && file.querySelector('[data-admin-action="giveAccountRep"]'));
});

test('staff: a rep is a name without a link when they may not see the reps, and giving one is the owner’s', async () => {
  const { page, get, state } = open({ owner: false, rights: [] });
  const file = get('file');
  file.innerHTML = page.context.governorateSection('driver', 'd1');
  await page.context.loadGovernorate(file);
  assert.ok(file.textContent.includes('سامر') && !file.querySelector('[data-open-rep]'));
  state.now = { ...NOW, rep: null };
  file.innerHTML = page.context.governorateSection('driver', 'd1');
  await page.context.loadGovernorate(file);
  assert.equal(file.querySelector('[data-admin-action="giveAccountRep"]'), null);
});

test('staff of some governorates: moving is offered only when they have another to move to', async () => {
  for (const [governorates, offered] of [[[], true], [['نابلس'], false], [['نابلس', 'جنين'], true]]) {
    const { page, get } = open({ owner: false, governorates });
    get('file').innerHTML = page.context.governorateSection('driver', 'd1');
    await page.context.loadGovernorate(get('file')); // eslint-disable-line no-await-in-loop
    assert.equal(get('file').querySelector('[data-admin-action="changeGovernorate"]') !== null, offered, governorates.join());
  }
});

test('«ضيفه لمندوب»: the account and its governorate as they are now', async () => {
  const { page, seen } = open({ now: { ...NOW, rep: null } });
  await page.context.openGiveAccountRep('driver', 'd1');
  assert.deepEqual(JSON.parse(JSON.stringify(seen.given)), [[{ side: 'driver', accountId: 'd1', name: 'عمر' }, 'نابلس']]);
  assert.deepEqual(seen.read, ['driver:d1']);
});

const main = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
const cut = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from)) + to.length);

/** The lists of places of main.js, for staff of [governorates]. */
function places(governorates) {
  const context = vm.createContext({
    escapeHtml, adminAccount: { governorates },
    adminAreasByGovernorate: { 'نابلس': ['Huwara', 'Aqraba'], 'جنين': ['Yabad'], 'الخليل': ['Dura'] },
    adminAreaNatives: { 'نابلس|Huwara': 'حوارة', 'نابلس|Aqraba': 'عقربا' },
  });
  for (const name of ['governoratesToPick', 'villagesToPick', 'inlineOption', 'inlineGovernorateOptions', 'inlineAreaOptions']) vm.runInContext(cut(`function ${name}(`, '\n}\n'), context);
  return context;
}
const optionsOf = (html) => [...html.matchAll(/value="([^"]*)"[^>]*>([^<]*)</g)].map(([, value, label]) => [value, label]).slice(1);


test('the places to choose: villages by their Arabic names, and only the governorates staff have', () => {
  const all = places([]);
  assert.deepEqual(optionsOf(all.inlineAreaOptions('نابلس', 'Huwara')).slice(1), [['Huwara', 'حوارة'], ['Aqraba', 'عقربا']]);
  assert.match(all.inlineAreaOptions('نابلس', 'Huwara'), /value="Huwara" selected/);
  // One without a name in the list is shown as it is stored.
  assert.deepEqual(optionsOf(all.inlineAreaOptions('جنين', '')).at(-1), ['Yabad', 'Yabad']);
  const names = (context, ...args) => optionsOf(context.inlineGovernorateOptions(...args)).map(([value]) => value);
  assert.deepEqual(names(all, '', 'نابلس'), ['الخليل', 'جنين']);
  const some = places(['نابلس', 'جنين']);
  assert.deepEqual(names(some, '', 'نابلس'), ['جنين']);
  // The account's own stays in its form.
  assert.deepEqual(names(some, 'الخليل'), ['الخليل', 'جنين', 'نابلس']);
});

test('a driver with no governorate yet: the first one asks for no reason', async () => {
  const { page, get } = open();
  for (const [governorate, from] of [['غير محدد', ''], ['', ''], ['نابلس', 'نابلس']]) {
    const watched = [];
    const box = new Node();
    const context = vm.createContext({
      console, escapeHtml, VEHICLE_TYPES: [], document: { getElementById: (id) => (id === 'driverResult' ? box : new Node()) },
      vehicleTypeOptions: () => '', inlineOption: () => '', billingFormFields: () => '', bindBillingFormFields() {}, renderHoursEditor() {}, governorateChangeBox: () => '', saveInlineDriverEdits() {}, searchDriver() {},
      inlineGovernorateOptions: (selected) => `<option value="${selected}" selected></option>`, inlineAreaOptions: () => '',
      watchGovernorateChange: (_, about) => watched.push(about.from),
    });
    vm.runInContext(cut('function renderInlineDriverEditor(', '\n}\n'), context);
    context.renderInlineDriverEditor({ _id: 'd1', name: 'عمر', governorate });
    assert.deepEqual(watched, [from]);
    get('formBox').innerHTML = `<select id="xGovernorate"></select>${page.context.governorateChangeBox('x')}`;
    page.context.watchGovernorateChange('x', { side: 'driver', id: 'd1', from: watched[0] });
    get('xGovernorate').value = 'جنين';
    assert.equal(Boolean(page.context.governorateChangeSent('x').error), from !== '');
  }
});

const EDITORS = [
  { prefix: 'inlineDriver', code: `${cut('async function saveInlineDriverEdits(', '\n}\n')};save = saveInlineDriverEdits;` },
  // The store's form is the one of its change requests too.
  { prefix: 'storeEdit', code: cut("document.getElementById('storeEditForm')?.addEventListener('submit'", '\n});\n') },
];

/** Presses the save of an edit form whose governorate part says [moved]. */
async function saveEditor({ prefix, code }, moved, answer = { success: true }) {
  const seen = { sent: [], refused: [], message: '' };
  const boxes = {};
  const box = (id) => (boxes[id] ||= { value: id === 'storeEditRequestId' ? 'q1' : `[${id}]`, checked: false, classList: { add() {}, remove() {} }, addEventListener: (_, run) => { context.save = run; } });
  const context = vm.createContext({
    save: null, console, encodeURIComponent,
    document: { getElementById: box },
    adminAccount: { isOwner: true },
    readHoursEditor: () => ({ hours: null }),
    hoursEditorAuto: () => false,
    otherPhonesFromInputs: () => [],
    readBillingFormFields: () => null,
    governorateChangeSent: (form) => { assert.equal(form, prefix); return moved; },
    governorateRefused: (form, data) => seen.refused.push([form, data.code]),
    askForEmailApproval: async () => {},
    adminAlert() {}, closeStoreEdit() {}, afterStoreChange() {}, loadStoreChanges() {}, searchDriver() {}, searchDriverById() {}, loadDrivers() {},
    adminFetch: async (_, init) => { seen.sent.push(JSON.parse(init.body)); return { ok: answer.success, json: async () => answer }; },
  });
  vm.runInContext(code, context);
  await context.save({ preventDefault() {} });
  seen.message = box(`${prefix}Msg`).textContent;
  return seen;
}

test('the edit forms of a driver and of a store: no reason sends nothing, a reason goes with the save, a refusal comes back to the form', async () => {
  for (const editor of EDITORS) {
    const without = await saveEditor(editor, { error: 'اكتب سبب تغيير المحافظة.' });
    assert.deepEqual([without.sent, without.message], [[], 'اكتب سبب تغيير المحافظة.'], editor.prefix);
    const same = await saveEditor(editor, {}, { success: false, code: 'LEAVES_REP', message: 'تابع لمندوب' });
    assert.ok(!('governorateReason' in same.sent[0]), 'the same governorate needs nothing');
    assert.deepEqual([same.refused, same.message], [[[editor.prefix, 'LEAVES_REP']], 'تابع لمندوب']);
    const moved = await saveEditor(editor, { governorateReason: 'نقل سكنه', leaveRep: true }, { success: false });
    assert.deepEqual([moved.sent[0].governorateReason, moved.sent[0].leaveRep], ['نقل سكنه', true]);
  }
});
