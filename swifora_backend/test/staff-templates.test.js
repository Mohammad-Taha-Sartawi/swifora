// The form's side of «قوالب الصلاحيات»: a template fills the ticks and saves nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = path.join(__dirname, '..', 'src');
const read = (file) => fs.readFileSync(path.join(src, file), 'utf8');

function page({ governorates = [], withPlaces = false } = {}) {
  const listeners = {};
  const inputs = ['orders.view', 'chat.view', 'stores.view'].map((value) => ({ value, checked: value === 'stores.view', dispatchEvent: () => { counted += 1; } }));
  let counted = 0;
  const box = { innerHTML: '', addEventListener: (_type, run) => { listeners.click = run; }, querySelector: () => ({ open: false, checked: withPlaces }) };
  const from = { hidden: true, textContent: '' };
  const sent = [];
  const places = { shown: null, said: [] };
  class Element {}
  const context = {
    staffPlaces: { read: () => governorates, show: (list) => { places.shown = [...list]; }, label: (list) => list.join('، ') },
    Element,
    Event: class {},
    document: {
      getElementById: (id) => ({ staffTemplates: box, staffPermGroups: { querySelectorAll: () => inputs }, staffPermFrom: from })[id],
      addEventListener: (type, run) => { listeners[type] = run; },
    },
    escapeHtml: (text) => String(text).replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    adminAlert: (text) => places.said.push(text), adminConfirm: async () => true, adminPrompt: async () => 'قالب جديد',
    adminFetch: async (url, init) => { sent.push([init.method, url, JSON.parse(init.body)]); return { ok: true, json: async () => ({ success: true, templates: [] }) }; },
  };
  vm.runInNewContext(read('public/js/staff-templates.js'), context);
  const press = (attribute, value = '') => {
    const button = Object.assign(new Element(), { hasAttribute: (name) => name === attribute, getAttribute: (name) => (name === attribute ? value : null) });
    button.closest = () => button;
    return listeners.click({ target: button });
  };
  return { box, from, inputs, listeners, places, press, sent, counted: () => counted };
}

test('a template may say the governorates, or leave the form\'s own', async () => {
  const load = (p) => p.listeners['admin:staff-loaded']({ detail: { permissionsVersion: 2, templates: [
    { id: 'any', name: 'دعم', permissions: ['chat.view'], ready: false },
    { id: 'north', name: 'دعم الشمال', permissions: ['chat.view'], ready: false, governorates: ['نابلس', 'جنين'] },
  ] } });
  const p = page({ governorates: ['نابلس'], withPlaces: true });
  load(p);
  assert.match(p.box.innerHTML, /دعم الشمال <small>نابلس، جنين<\/small>/);
  await p.press('data-template-use', 'any');
  assert.equal(p.places.shown, null);
  await p.press('data-template-use', 'north');
  assert.deepEqual(p.places.shown, ['نابلس', 'جنين']);
  await p.press('data-template-save');
  assert.deepEqual(p.sent[0][2].governorates, ['نابلس']);

  // «معيّنة» with none ticked: said, and nothing sent.
  const none = page({ governorates: null, withPlaces: true });
  load(none);
  await none.press('data-template-save');
  assert.deepEqual(none.sent, []);
  assert.match(none.places.said[0], /علّم محافظة/);
});

test('choosing one fills the ticks and sends nothing; saving sends what is ticked now', async () => {
  const p = page();
  p.listeners['admin:staff-loaded']({ detail: { permissionsVersion: 2, templates: [{ id: 't1', name: '<b>دعم', permissions: ['chat.view', 'orders.view'], ready: false }] } });
  assert.ok(p.box.innerHTML.includes('&lt;b>دعم') && !p.box.innerHTML.includes('<b>دعم'));
  assert.match(p.box.innerHTML, /الموظفين اللي انعملوا منه بيضلّوا زي ما هم/);
  await p.press('data-template-use', 't1');
  assert.deepEqual(p.inputs.map((input) => input.checked), [true, true, false]);
  assert.equal(p.counted(), 1);
  assert.equal(p.from.hidden, false);
  assert.deepEqual(p.sent, []);

  p.inputs[0].checked = false;
  await p.press('data-template-save');
  assert.deepEqual(p.sent, [['POST', '/admin/staff-templates', { name: 'قالب جديد', permissions: ['chat.view'], permissionsVersion: 2 }]]);
});

test('the ready ones hold only permissions that exist', () => {
  const { ALL_PERMISSIONS } = require('../src/services/adminPermissions');
  const named = [...read('services/permissionTemplates.js').matchAll(/'([a-zA-Z]+\.[a-zA-Z_]+)'/g)].map((match) => match[1]).filter((key) => key !== 'staff.permissionTemplates');
  assert.ok(named.length > 40);
  assert.deepEqual(named.filter((key) => !ALL_PERMISSIONS.includes(key)), []);
});
