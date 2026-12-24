// The arrows of «أقسام المتاجر»: what each press sends, one press at a time,
// and that the keyboard stays on the section that moved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function page(answer = { success: true, message: 'قسم «مخابز» صار رقم 1 من 3.' }) {
  const state = { sent: [], alerts: [], loads: 0, status: { textContent: '' }, arrows: [], release: null };
  const context = vm.createContext({
    adminActionCapability: 'cap',
    escapeHtml: (value) => String(value ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    storeSectionsCache: [{ id: 'a', name: 'مطاعم' }, { id: 'b', name: 'مخابز' }, { id: 'c', name: 'صيدليات' }],
    adminAlert: (text) => state.alerts.push(text),
    adminFetch: async (url, options) => {
      state.sent.push([url, options.method, JSON.parse(options.body)]);
      await new Promise((resolve) => { state.release = resolve; });
      return { ok: answer.success, json: async () => answer };
    },
    loadStoreSections: async () => {
      state.loads += 1;
      await new Promise((resolve) => { state.drawn = resolve; if (!state.slowList) resolve(); });
    },
    document: {
      activeElement: null,
      getElementById: () => state.status,
      querySelectorAll: () => state.arrows,
    },
  });
  vm.runInContext(read('src/public/js/store-section-order.js'), context);
  return { context, state };
}

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

test('a press sends the places on the screen, once, and says what happened', async () => {
  const { context, state } = page();
  const saving = context.saveStoreSectionMove('b', 'up');
  context.saveStoreSectionMove('b', 'up');
  context.saveStoreSectionMove('c', 'up');
  await settle();
  assert.deepEqual(state.sent, [['/admin/stores/sections/b/order', 'PUT', { rankNow: 2, rankNew: 1, rankPast: 'مطاعم' }]]);
  state.release();
  await saving;
  assert.deepEqual([state.status.textContent, state.alerts, state.loads], ['قسم «مخابز» صار رقم 1 من 3.', [], 1]);
  const down = context.saveStoreSectionMove('b', 'down');
  await settle();
  assert.deepEqual(state.sent[1][2], { rankNow: 2, rankNew: 3, rankPast: 'صيدليات' });
  state.release();
  await down;
});

test('at the ends nothing is sent, and a refusal is said and the list read again', async () => {
  const { context, state } = page({ success: false, message: 'ترتيب الأقسام تغيّر قبل شوي.' });
  await context.saveStoreSectionMove('a', 'up');
  await context.saveStoreSectionMove('c', 'down');
  await context.saveStoreSectionMove('gone', 'up');
  assert.equal(state.sent.length, 0);
  const saving = context.saveStoreSectionMove('a', 'down');
  await settle();
  state.release();
  await saving;
  assert.deepEqual([state.alerts, state.status.textContent, state.loads], [['ترتيب الأقسام تغيّر قبل شوي.'], '', 1]);
});

test('a second press before the new list is drawn is not sent with the old places', async () => {
  const { context, state } = page();
  state.slowList = true;
  const saving = context.saveStoreSectionMove('a', 'down');
  await settle();
  state.release();
  await settle();
  assert.equal(state.loads, 1);
  context.saveStoreSectionMove('a', 'down');
  await settle();
  assert.equal(state.sent.length, 1);
  state.drawn();
  await saving;
  context.saveStoreSectionMove('b', 'down');
  await settle();
  assert.equal(state.sent.length, 2, 'the next press goes');
});

test('its arrows: named, off at the ends, and the keyboard follows the section', () => {
  const { context, state } = page();
  const first = context.storeSectionOrderHtml({ id: 'a', name: '<b>مطاعم' }, 0, 2);
  assert.match(first, /<strong>1<\/strong>/);
  assert.match(first, /data-admin-arg-2="up"[^>]* aria-label="لفوق: &lt;b>مطاعم" disabled/);
  assert.doesNotMatch(first.split('data-admin-arg-2="down"')[1], /disabled/);
  assert.match(context.storeSectionOrderHtml({ id: 'b', name: 'ب' }, 1, 2).split('data-admin-arg-2="down"')[1], /disabled/);

  const arrow = (id, way, disabled = false) => ({
    disabled, focused: 0, focus() { this.focused += 1; }, closest() { return this; },
    getAttribute: (name) => ({ 'data-admin-arg-1': id, 'data-admin-arg-2': way })[name],
  });
  context.document.activeElement = arrow('b', 'up');
  const back = context.keepStoreSectionArrow();
  state.arrows = [arrow('b', 'up', true), arrow('b', 'down'), arrow('a', 'up'), arrow('a', 'down')];
  back();
  assert.deepEqual(state.arrows.map((item) => item.focused), [0, 1, 0, 0], 'first now: its other arrow');
  context.document.activeElement = { closest: () => null };
  context.keepStoreSectionArrow()();
  assert.deepEqual(state.arrows.map((item) => item.focused), [0, 1, 0, 0]);
});

test('the page has it', () => {
  const main = read('src/public/js/main.js');
  assert.match(main, /function moveStoreSection\(id, way\) \{ saveStoreSectionMove\(id, way\); \}/);
  const view = read('src/views/admin/index.ejs');
  assert.match(view, /id="storeSectionOrderStatus"[^>]*role="status"/);
  assert.match(view, /\/js\/store-section-order\.js/);
});
