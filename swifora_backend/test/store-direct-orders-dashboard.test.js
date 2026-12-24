// «امنعه من طلب سائق مباشرة» in the store's file: who blocked it and why, the
// window that asks for the reason, and what each press sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function page({ confirm = true, saved = true } = {}) {
  const state = { sent: [], popup: null, button: { disabled: false } };
  const form = {
    elements: { reason: { value: '  طلبات وهمية ' } },
    querySelector: () => state.button,
    prepend: (node) => { state.reasons = node; },
    addEventListener: (type, run) => { form.submit = () => run({ preventDefault() {} }); },
  };
  const context = vm.createContext({
    escapeHtml: (value) => String(value ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    formatDisplayDateTime: (value) => `[${value}]`,
    accountActionButton: (action, args, label) => `<${action}|${args.join(',')}|${label}>`,
    adminConfirm: async () => confirm,
    readyReasonButtons: (list) => (list === 'direct-orders' ? 'ready' : null),
    storeRequest: async (id, url, options) => { state.sent.push([id, url, options.method, options.body]); return saved; },
    openActionPopup: (title, body) => {
      state.popup = { title, body, closed: false, content: { querySelector: () => form }, close: () => { state.popup.closed = true; } };
      return state.popup;
    },
  });
  vm.runInContext(read('src/public/js/store-direct-orders.js'), context);
  return { context, state, form };
}

test('its file says who, when and why, and has the one button that fits', () => {
  const { context } = page();
  assert.equal(context.storeDirectOrdersText(null), 'مسموح');
  assert.match(context.storeDirectOrdersText({ at: 5, reason: '<b>', by: 'سامي' }), /ممنوع.*السبب: &lt;b>.*من \[5\] · منعه سامي/);
  assert.match(context.storeDirectOrdersButton('s1', { name: 'ز' }), /^<blockStoreDirectOrders\|s1,ز\|امنعه/);
  assert.match(context.storeDirectOrdersButton('s1', { name: 'ز', directOrdersBlock: {} }), /^<allowStoreDirectOrders\|s1,ز\|اسمحله/);
});

test('the reason is sent once, and the window stays when the server refuses', async () => {
  const { context, state, form } = page();
  context.openStoreDirectOrdersBlock('s1', '<b>الزيتون');
  assert.match(state.popup.body, /بيوصل للمتجر/);
  assert.equal(state.reasons, 'ready');
  assert.doesNotMatch(state.popup.body, /<b>الزيتون/);
  await Promise.all([form.submit(), form.submit()]);
  assert.deepEqual(state.sent, [['s1', '/direct-orders-block', 'PUT', '{"reason":"طلبات وهمية"}']]);
  assert.equal(state.popup.closed, true);
  const refused = page({ saved: false });
  refused.context.openStoreDirectOrdersBlock('s1', 'ز');
  await refused.form.submit();
  assert.deepEqual([refused.state.popup.closed, refused.state.button.disabled], [false, false]);
});

test('allowing it asks first', async () => {
  const kept = page({ confirm: false });
  await kept.context.allowStoreDirectOrdersAgain('s1', 'ز');
  assert.equal(kept.state.sent.length, 0);
  const done = page();
  await done.context.allowStoreDirectOrdersAgain('s1', 'ز');
  assert.deepEqual(done.state.sent, [['s1', '/direct-orders-block', 'DELETE', undefined]]);
});
