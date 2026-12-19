// «حساب عرض» form (the owner, 2026-12-18): a wrong box gets a red line under
// it saying what is wrong, before anything is sent; what the server refuses
// lands under its box too; the general line is shown, never left hidden.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const main = read('src/public/js/main.js').replace(/\r\n/g, '\n');
const fn = (name) => {
  const start = main.indexOf(`function ${name}(`);
  const end = main.indexOf('\n}\n', start);
  return main.slice(start, end + 3);
};

function fakeElement(id, tag = 'input') {
  const attributes = new Map();
  const classes = new Set();
  const listeners = {};
  const el = {
    id, tagName: tag.toUpperCase(), value: '', hidden: false, disabled: false, textContent: '', children: [], parent: null,
    className: '', dataset: {},
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
    },
    setAttribute: (k, v) => attributes.set(k, String(v)),
    getAttribute: (k) => (attributes.has(k) ? attributes.get(k) : null),
    removeAttribute: (k) => attributes.delete(k),
    addEventListener: (type, handler) => { listeners[type] = handler; },
    listeners,
    focus: () => { el.focused = true; },
    appendChild: (child) => { child.parent = el; el.children.push(child); return child; },
    remove: () => { if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el); },
    closest: (selector) => (selector === '.form-group' ? el.group : null),
    querySelector: (selector) => {
      if (selector === '.demo-field-error') return el.children.find((c) => c.className === 'demo-field-error') || null;
      if (selector === 'button[type="submit"]') return el.submitButton || null;
      return null;
    },
  };
  return el;
}

function page() {
  const ids = ['page-demo-kits', 'demoKitList', 'demoKitStatus', 'demoKitForm', 'demoKitNewToggle', 'demoKitFormError', 'demoKitFormCancel', 'demoKitSection',
    'demoKitName', 'demoKitLogin', 'demoKitPassword', 'demoKitDays', 'demoKitStoreName', 'demoGovernorateSelect', 'demoAreaSelect', 'demoKitPhone', 'demoKitLocation'];
  const els = Object.fromEntries(ids.map((id) => [id, fakeElement(id)]));
  const names = { demoKitName: 'name', demoKitLogin: 'login', demoKitPassword: 'password', demoKitDays: 'days', demoKitStoreName: 'storeName',
    demoKitSection: 'sectionId', demoGovernorateSelect: 'governorate', demoAreaSelect: 'area', demoKitPhone: 'phone', demoKitLocation: 'location' };
  for (const id of Object.keys(names)) els[id].group = fakeElement(`${id}-group`, 'div');
  els.demoKitForm.submitButton = fakeElement('submit', 'button');
  const fetches = [];
  let answer = { ok: true, body: { success: true, username: 'x@demo.swifora.com' } };
  const context = {
    document: {
      getElementById: (id) => els[id] || null,
      createElement: (tag) => fakeElement('', tag),
      addEventListener: () => {},
    },
    FormData: class { constructor() { this.form = els.demoKitForm; } entries() { return Object.entries(names).map(([id, key]) => [key, els[id].value]); } },
    adminFetch: async (url, options) => { fetches.push({ url, body: options?.body ? JSON.parse(options.body) : null }); return { ok: answer.ok, json: async () => answer.body }; },
    adminConfirm: async () => true, adminPrompt: async () => null,
    escapeHtml: (v) => String(v ?? ''), formatDisplayDateTime: (v) => String(v),
  };
  vm.createContext(context);
  vm.runInContext(`${fn('storeLocationPoint')}\n${read('src/public/js/demo-kits.js')}`, context);
  const fill = (values) => { for (const [id, key] of Object.entries(names)) els[id].value = values[key] ?? ''; };
  const submit = async () => { await els.demoKitForm.listeners.submit({ preventDefault() {} }); };
  const lineUnder = (id) => els[id].group.children.find((c) => c.className === 'demo-field-error')?.textContent || '';
  return { els, fill, submit, lineUnder, fetches, setAnswer: (a) => { answer = a; } };
}

const yasmeen = {
  name: 'ياسمين', login: 'yasmeen', password: 'short', days: '31', storeName: 'ياسمين كوزمتكس', sectionId: 's1',
  governorate: 'سلفيت', area: 'Sarta', phone: '0569000000', location: 'https://maps.app.goo.gl/NZPM2RjRKeYB3fFj9?g_st=aw',
};

test('what failed for the owner: each wrong box says why, nothing is sent', async () => {
  const p = page();
  p.fill(yasmeen);
  await p.submit();
  assert.equal(p.fetches.length, 0);
  assert.match(p.lineUnder('demoKitPassword'), /12 حرفاً على الأقل \(كتبت 5\)/);
  assert.match(p.lineUnder('demoKitLocation'), /الرابط القصير/);
  assert.equal(p.lineUnder('demoKitDays'), '', '31 days is fine now');
  assert.equal(p.els.demoKitPassword.getAttribute('aria-invalid'), 'true');
  assert.equal(p.els.demoKitFormError.classList.contains('show'), true);
  assert.match(p.els.demoKitFormError.textContent, /في 2 خانات غلط/);
  assert.equal(p.els.demoKitPassword.focused, true);

  // Typing in a marked box takes its line away.
  p.els.demoKitForm.listeners.input({ target: p.els.demoKitPassword });
  assert.equal(p.lineUnder('demoKitPassword'), '');
});

test('the full username, an empty choice and a bad phone are named too', async () => {
  const p = page();
  p.fill({ ...yasmeen, password: 'LongEnough#2026x', location: '32.10, 35.07', login: 'yasmeen@demo.swifora.com', area: '', phone: '12', days: '91' });
  await p.submit();
  assert.match(p.lineUnder('demoKitLogin'), /بدون @/);
  assert.match(p.lineUnder('demoAreaSelect'), /القرية أو المدينة/);
  assert.match(p.lineUnder('demoKitPhone'), /رقم الجوال/);
  assert.match(p.lineUnder('demoKitDays'), /90/);
  assert.equal(p.fetches.length, 0);
});

test('right: sent; what the server refuses lands under its box', async () => {
  const p = page();
  p.fill({ ...yasmeen, password: 'LongEnough#2026x', location: 'https://www.google.com/maps/place/x/@32.1093632,35.07768425,17z' });
  p.setAnswer({ ok: false, body: { success: false, message: 'اسم المستخدم مستعمل.', field: 'login' } });
  await p.submit();
  assert.equal(p.fetches.length, 1);
  assert.equal(p.fetches[0].url, '/admin/demo-kits');
  assert.equal(p.fetches[0].body.days, 31);
  assert.equal(p.lineUnder('demoKitLogin'), 'اسم المستخدم مستعمل.');
  assert.equal(p.els.demoKitFormError.classList.contains('show'), true);

  // A refusal with no box: the general line, shown.
  p.setAnswer({ ok: false, body: { success: false, message: 'ما في قسم متاجر شغّال.' } });
  await p.submit();
  assert.equal(p.els.demoKitFormError.textContent, 'ما في قسم متاجر شغّال.');
  assert.equal(p.els.demoKitFormError.classList.contains('show'), true);
});
