// «ثبّته أول القائمة» in the store's file: until which day, the window that
// asks for the day, and what each press sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function page({ confirm = true } = {}) {
  const sent = [];
  const popups = [];
  const form = { elements: { day: { value: '2027-01-03' } }, querySelector: () => ({ disabled: false }), addEventListener: (type, run) => { form.submit = () => run({ preventDefault() {} }); } };
  const context = vm.createContext({
    escapeHtml: (value) => String(value ?? '').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    formatDisplayDate: (value) => `[${value}]`,
    palestineInputValue: () => '2027-01-01T10:00',
    accountChip: (text, tone, icon) => `<chip ${tone} ${icon}>${text}</chip>`,
    adminConfirm: async () => confirm,
    storeRequest: async (id, url, options) => { sent.push([id, url, options.method, options.body]); return true; },
    openActionPopup: (title, body) => {
      const popup = { title, body, closed: false, content: { querySelector: () => form }, close: () => { popup.closed = true; } };
      popups.push(popup);
      return popup;
    },
  });
  vm.runInContext(read('src/public/js/store-pin.js'), context);
  return { context, sent, popups, form };
}

test('the window asks for the last day, says how it works, and sends that day', async () => {
  const { context, popups, sent, form } = page();
  context.openStorePin('s1', '<b>الزيتون</b>', '');
  assert.equal(popups[0].title, 'ثبّته أول القائمة');
  assert.match(popups[0].body, /type="date" min="2027-01-01" value="2027-01-01"/);
  assert.match(popups[0].body, /بيخلص لحاله/);
  assert.doesNotMatch(popups[0].body, /<b>الزيتون/);
  await form.submit();
  assert.deepEqual(sent, [['s1', '/pin', 'PUT', '{"day":"2027-01-03"}']]);
  assert.equal(popups[0].closed, true);
  context.openStorePin('s1', 'الزيتون', '2027-01-02');
  assert.equal(popups[1].title, 'غيّر يوم التثبيت');
});

test('taking it off asks first', async () => {
  const kept = page({ confirm: false });
  await kept.context.removeStorePin('s1', 'الزيتون');
  assert.equal(kept.sent.length, 0);
  const off = page();
  await off.context.removeStorePin('s1', 'الزيتون');
  assert.deepEqual(off.sent, [['s1', '/pin', 'DELETE', undefined]]);
});

test('its label says until when, and who pinned it only in the file', () => {
  const { context } = page();
  assert.match(context.storePinnedChip({ until: 5, by: 'سامي' }), /مثبّت لحد \[5\]/);
  assert.match(context.storePinText({ until: 5, by: '<i>' }), /لحد آخر يوم \[5\] · ثبّته &lt;i>/);
  const main = read('src/public/js/main.js');
  assert.match(main, /function pinStore\(id, name, until\) \{ openStorePin\(id, name, until\); \}/);
  assert.match(main, /store\.pin \? accountActionButton\('unpinStore'/);
  const view = read('src/views/admin/index.ejs');
  assert.ok(view.indexOf('/js/order-window.js') < view.indexOf('/js/store-pin.js'));
});
