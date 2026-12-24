// «مهل طلبات المتاجر» in the dashboard (the owner, 2026-12-24): the page's
// form as js/money-settings.js fills, resets and saves it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { DEFAULT } = require('../src/services/storeOrderTimes');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');

test('the usual times go back in the boxes; only «حفظ» saves them, after saying what changes', async () => {
  const heard = {};
  const parts = {};
  const part = (id) => {
    parts[id] ||= {
      id, value: '', textContent: '', className: '', disabled: false,
      addEventListener: (name, work) => { heard[`${id}:${name}`] = work; },
      querySelector: () => part(`${id} submit`),
      get parentElement() { return { querySelector: () => part(`${id} message`) }; },
    };
    return parts[id];
  };
  const asked = [];
  const sent = [];
  const saved = { storeMinutes: 20, customerMinutes: 45, prepChoices: [5, 25] };
  const context = vm.createContext({
    document: {
      getElementById: (id) => (id.startsWith('storeTimes') ? part(id) : null),
      addEventListener: (name, work) => { heard[name] = work; },
    },
    minutesCount: (minutes) => `${minutes} دقيقة`,
    adminConfirm: async (text) => { asked.push(text); return true; },
    adminFetch: async (url, options) => {
      if (options) sent.push(JSON.parse(options.body));
      const value = options ? DEFAULT : saved;
      return { ok: true, json: async () => ({ success: true, value, defaultValue: DEFAULT, version: options ? 2 : 1, message: 'تم' }) };
    },
  });
  vm.runInContext(read('public/js/money-settings.js'), context);
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  heard['admin:page-open']({ detail: { page: 'store-times' } });
  await settle();
  const boxes = () => [part('storeTimesStore').value, part('storeTimesCustomer').value, ...[1, 2, 3, 6, 7].map((n) => part(`storeTimesPrep${n}`).value)];
  assert.deepEqual(boxes(), [20, 45, 5, 25, '', '', '']);
  assert.match(part('storeTimesUsual').textContent, /^العادي: مهلة رد المتجر 10 دقيقة\. مهلة موافقة الزبون 30 دقيقة\. .*10، 15، 20، 30، 45، 60\.$/);

  heard['storeTimesReset:click']();
  assert.deepEqual(boxes(), [10, 30, 10, 15, 20, 60, '']);
  assert.equal(sent.length, 0);
  heard['storeTimesForm:submit']({ preventDefault() {}, currentTarget: part('storeTimesForm') });
  await settle();
  assert.match(asked[0], /مهلة رد المتجر: من «20 دقيقة» إلى «10 دقيقة»/);
  assert.deepEqual(sent, [{ storeMinutes: '10', customerMinutes: '30', prepChoices: ['10', '15', '20', '30', '45', '60'], version: 1 }]);
});
