// The dashboard's order controls of 2026-12-24, run as they are: the owner's
// numbers with «رجّع للعادي», a driver's «لا أستطيع التوصيل» count, and one
// kind of order stopped in the governorates that are ticked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const js = (name) => fs.readFileSync(path.join(__dirname, '../src/public/js', name), 'utf8').replace(/\r\n/g, '\n');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
const reply = (body, ok = true) => ({ ok, status: ok ? 200 : 409, json: async () => body });

class Element {
  constructor(extra = {}) {
    this.listeners = {};
    Object.assign(this, {
      value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, dataset: {}, className: '', children: [], attributes: {}, checked: false,
    }, extra);
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  get childElementCount() { return this.children.length; }
  append(...items) { this.children.push(...items); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(type, run) { (this.listeners[type] ||= []).push(run); }
  async fire(type, event = {}) { for (const run of this.listeners[type] || []) await run({ preventDefault() {}, target: this, ...event }); await settle(); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
}

function page(name, { elements = {}, panels = [], ...globals } = {}) {
  const document = new Element({
    getElementById: (id) => elements[id] || null,
    querySelectorAll: (selector) => (selector.includes('pause') ? panels : []),
    createElement: () => new Element(),
    dispatchEvent: () => {},
  });
  const context = vm.createContext({
    document, Element, escapeHtml, console,
    CustomEvent: class { constructor(type, init) { Object.assign(this, { type }, init); } },
    formatDisplayDateTime: (value) => `[${new Date(value).toISOString()}]`,
    palestineInputValue: (value) => value || '',
    accountSection: ({ fields }) => fields,
    adminCan: () => true, adminConfirm: async () => true, adminAlert: async () => {}, adminDialog: async () => true,
    ...globals,
  });
  vm.runInContext(js(name), context);
  return { context, document };
}

test('a driver’s count: what is used, when it comes back, and it starts over only with a reason', async () => {
  const box = new Element({ dataset: { cannotDeliver: 'd1' } });
  const container = new Element({ querySelector: () => box });
  box.parentElement = container;
  const at = '2026-12-20T10:00:00.000Z';
  const calls = [];
  let answer = { success: true, used: 3, limit: 3, days: 7, at: [at], backAt: '2026-12-27T10:00:00.000Z' };
  let reason = null;
  const { context, document } = page('cannot-deliver.js', {
    adminPrompt: async () => reason,
    adminFetch: async (url, options = {}) => { calls.push([url, options.method || 'GET', options.body]); return reply(answer); },
  });
  await context.loadCannotDeliver(container);
  assert.match(box.innerHTML, /استعمل 3 من 3/);
  assert.match(box.innerHTML, /بيرجعله لحاله \[2026-12-27/);
  assert.match(box.innerHTML, /بتنزل من العدّ \[2026-12-27/);

  const button = new Element({ dataset: { cannotDeliverRestart: 'd1' } });
  button.closest = (selector) => (selector === '[data-cannot-deliver]' ? box : button);
  await document.fire('click', { target: button });
  assert.equal(calls.length, 1, 'closed without a reason: nothing is sent');
  reason = ' معه حق ';
  answer = { success: true, used: 0, limit: 3, days: 7, at: [], backAt: null };
  await document.fire('click', { target: button });
  assert.deepEqual(calls[1], ['/admin/drivers/d1/cannot-deliver/restart', 'POST', '{"reason":"معه حق"}']);
  assert.doesNotMatch(box.innerHTML, /صفّر العدّاد/, 'nothing to start over');
});

test('a kind of order: the ticked governorates are asked about and sent', async () => {
  const pieces = {};
  const where = new Element();
  where.querySelectorAll = () => where.children.map((label) => label.children[0]);
  const panel = new Element({ dataset: { pausePart: 'types/people', pauseName: 'طلبات توصيل الأشخاص' } });
  panel.querySelector = (selector) => (selector === '[data-pause-where]' ? where : (pieces[selector] ||= new Element()));
  const state = (extra = {}) => ({ name: 'طلبات توصيل الأشخاص', governorates: ['نابلس'], enabled: false, active: false, startsAt: null, endsAt: null, text: '', defaultText: 'متوقفة', ...extra });
  const [calls, asked] = [[], []];
  const { document } = page('app-pauses.js', {
    panels: [panel],
    elements: { pausesBanner: new Element({ querySelector: () => new Element() }), pausesBannerText: new Element() },
    adminFetch: async (url, options) => {
      calls.push([url, JSON.parse(options.body)]);
      return reply({ success: true, message: 'تم', parts: { 'types/people': state({ enabled: true, active: true, governorates: ['جنين'] }) } });
    },
    adminDialog: async (options) => { asked.push(JSON.stringify(options)); return true; },
    adminConfirm: async (text) => { asked.push(String(text)); return true; },
  });
  await document.fire('admin:stops-state', { detail: { data: { parts: { 'types/people': state() }, places: [], governorates: ['نابلس', 'جنين'] }, fill: true } });
  const boxes = where.querySelectorAll();
  assert.deepEqual(boxes.map((box) => [box.value, box.checked]), [['نابلس', true], ['جنين', false]]);
  boxes[0].checked = false;
  boxes[1].checked = true;
  await pieces['.feature-switch'].fire('click');
  assert.match(asked[0], /طلبات توصيل الأشخاص بـ: جنين/);
  assert.deepEqual(calls[0], ['/admin/maintenance/types/people', { paused: true, text: '', startsAt: '', endsAt: '', governorates: ['جنين'] }]);
});
