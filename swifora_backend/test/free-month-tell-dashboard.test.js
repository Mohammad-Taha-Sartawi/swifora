// «تعديل المجاني» asks whether the account is told of it (the owner,
// 2026-12-26): the windows of src/public/js/main.js, run as they are.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
const from = source.indexOf('// The tick box of the windows below');
const part = source.slice(from, source.indexOf('/** The filters chosen above a list', from));
const plain = (value) => JSON.parse(JSON.stringify(value));

/** The windows with the answers given to them, one after the other. */
function load({ mode = 'extend', answer = null, told = 'extended', owner = true, total = 4, reply = {} } = {}) {
  const seen = { sent: [], alerts: [], windows: [], asked: [] };
  const say = (kind) => async (message, options = {}) => { seen.windows.push([kind, message, options.checkbox || '', options.checked]); return kind === 'prompt' || options.checkbox ? answer : true; };
  const context = vm.createContext({
    freeMonthFilter: { drivers: false, stores: false },
    adminSelect: async () => mode,
    adminConfirm: say('confirm'),
    adminPrompt: say('prompt'),
    adminAlert: (message) => seen.alerts.push(message),
    askOwnerFirst: async (...asked) => { if (owner) return false; seen.asked.push(asked); return true; },
    adminFetch: async (url, options) => { if (!options) { seen.read = url; return { ok: true, json: async () => ({ total }) }; } seen.sent.push([url, JSON.parse(options.body)]); return { ok: true, json: async () => ({ success: true, told, count: 4, ...reply, freeMonth: { freeUntil: 'x' } }) }; },
    formatDisplayDate: () => '05/01/2027',
    loadDriversList: () => {}, loadStoresList: () => {},
  });
  vm.runInContext(`${part}\nthis.run = { editFreeMonth, editAllFreeMonths };`, context);
  return { run: context.run, seen };
}

test('each change offers the notice, ticked, and sends the choice', async () => {
  for (const [mode, told, what] of [['extend', 'extended', 'زاد'], ['shorten', 'changed', 'نقص'], ['end', 'ended', 'خلص']]) {
    for (const checked of [true, false]) {
      const { run, seen } = load({ mode, told, answer: { text: '٥', checked } });
      await run.editFreeMonth(checked ? 'driver' : 'store', 'id1', 'on'); // eslint-disable-line no-await-in-loop
      assert.deepEqual(plain(seen.windows.map(([, , box, ticked]) => [box, ticked])), [[`وصّله إشعار إنه شهره المجاني ${what}`, true]]);
      assert.deepEqual(seen.sent, [[`/admin/${checked ? 'drivers' : 'stores'}/id1/free-month`, mode === 'end' ? { mode, tell: checked } : { mode, days: 5, tell: checked }]]);
      assert.match(seen.alerts[0], checked ? /ووصله إشعار\.$/ : /بدون إشعار\.$/);
    }
  }
});

test('closing the window changes nothing', async () => {
  for (const [mode, answer] of [['extend', null], ['shorten', null], ['end', false]]) {
    const { run, seen } = load({ mode, answer });
    await run.editFreeMonth('driver', 'id1', 'on'); // eslint-disable-line no-await-in-loop
    assert.deepEqual([seen.sent, seen.alerts], [[], []], mode);
  }
});

test('all of them at once: the same choice, said again before it is done', async () => {
  for (const checked of [true, false]) {
    const { run, seen } = load({ answer: { text: '10', checked } });
    await run.editAllFreeMonths('drivers'); // eslint-disable-line no-await-in-loop
    assert.deepEqual(plain(seen.windows[0].slice(2)), ['وصّلهم إشعار إنه شهرهم المجاني زاد', true]);
    assert.match(seen.windows[1][1], checked ? /كل واحد فيهم بيوصله إشعار/ : /ما بيوصل إشعار لحدا/);
    assert.deepEqual(seen.sent, [['/admin/drivers/free-month', { mode: 'extend', days: 10, tell: checked }]]);
  }
});

test('ended for all of them at once: how many there are is said first, and nothing to end is said too', async () => {
  for (const checked of [true, false]) {
    const { run, seen } = load({ mode: 'end', answer: { checked } });
    await run.editAllFreeMonths('stores'); // eslint-disable-line no-await-in-loop
    assert.equal(seen.read, '/admin/stores?page=1&free=on');
    assert.equal(seen.windows.length, 1);
    assert.match(seen.windows[0][1], /عن كل المتاجر اللي عندهم مجاني \(4\)؟/);
    assert.deepEqual(plain(seen.windows[0].slice(2)), ['وصّلهم إشعار إنه شهرهم المجاني خلص', true]);
    assert.deepEqual(seen.sent, [['/admin/stores/free-month', { mode: 'end', tell: checked }]]);
    assert.match(seen.alerts[0], checked ? /^خلص الشهر المجاني اليوم عن 4 من المتاجر، ووصلهم إشعار\.$/ : /بدون إشعار\.$/);
  }
  const closed = load({ mode: 'end', answer: false });
  await closed.run.editAllFreeMonths('drivers');
  assert.deepEqual([closed.seen.sent, closed.seen.alerts], [[], []]);
  const none = load({ mode: 'end', total: 0, answer: { checked: true } });
  await none.run.editAllFreeMonths('drivers');
  assert.deepEqual([none.seen.sent, none.seen.windows, none.seen.alerts], [[], [], ['ما في حدا من السائقين بالشهر المجاني هلأ.']]);
});

test('days taken from all of them at once: how many there are, what ends, and what did not work', async () => {
  for (const checked of [true, false]) {
    const { run, seen } = load({ mode: 'shorten', answer: { text: '٧', checked }, reply: { ended: 2, failed: checked ? 0 : 1 } });
    await run.editAllFreeMonths('drivers'); // eslint-disable-line no-await-in-loop
    assert.match(seen.windows[0][1], /^كم يوم بدك تنقص من الشهر المجاني عن كل السائقين اللي عندهم مجاني \(4\)؟/);
    assert.deepEqual(plain(seen.windows[0].slice(2)), ['وصّلهم إشعار إنه شهرهم المجاني نقص', true]);
    assert.match(seen.windows[1][1], /^أكيد بدك تنقص 7 يوم من المجاني عن كل السائقين اللي عندهم مجاني \(4\)؟/);
    assert.deepEqual(seen.sent, [['/admin/drivers/free-month', { mode: 'shorten', days: 7, tell: checked }]]);
    assert.match(seen.alerts[0], checked ? /^نقص الشهر المجاني 7 يوم عن 4 من السائقين، ومنهم 2 خلص مجانيهم اليوم، ووصلهم إشعار\.$/ : /بدون إشعار\.\nوما زبط مع 1،/);
  }
});

test('a staff member asks the owner for it with the choice', async () => {
  const all = load({ mode: 'end', answer: { checked: true }, owner: false });
  await all.run.editAllFreeMonths('drivers');
  assert.deepEqual(plain(all.seen.asked), [['driversFreeMonthAll', { targetId: '', mode: 'end', days: 0, tell: true }, 'إنهاء الشهر المجاني اليوم عن كل السائقين.']]);
  assert.deepEqual(all.seen.sent, []);
  const { run, seen } = load({ mode: 'end', answer: { checked: false }, owner: false });
  await run.editFreeMonth('driver', 'id1', 'on');
  assert.deepEqual(plain(seen.asked), [['driverFreeMonth', { targetId: 'id1', mode: 'end', days: 0, tell: false }, 'إنهاء الشهر المجاني اليوم لهذا السائق، بدون إشعار.']]);
  assert.deepEqual(seen.sent, []);
});
