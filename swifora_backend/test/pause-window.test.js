// The times of a stop (maintenance, one part of the app): Palestine's wall
// clock from the dashboard, and «is it on now?» answered at request time.
const test = require('node:test');
const assert = require('node:assert/strict');

const { palestineMoment } = require('../src/services/displayTime');
const { isOnNow, isSwitchedOn, windowInput } = require('../src/services/pauseWindow');
const { pauseInput } = require('../src/services/appPauses');

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-12-24T10:00:00Z');
const at = (hours) => new Date(NOW + hours * HOUR);

test('a wall-clock time of Palestine, winter and summer; anything else is refused', () => {
  assert.equal(palestineMoment('2026-12-24T22:00').toISOString(), '2026-12-24T20:00:00.000Z');
  assert.equal(palestineMoment('2026-07-01T22:00').toISOString(), '2026-07-01T19:00:00.000Z');
  for (const bad of ['', null, '24/12/2026', '2026-12-24', '2026-02-30T10:00', '2026-12-24T25:00', '2026-12-24T10:61']) {
    assert.equal(palestineMoment(bad), null, String(bad));
  }
});

test('on from its start to its end, by itself', () => {
  assert.equal(isOnNow({ enabled: true }, NOW), true, 'no times: on until switched off');
  assert.equal(isOnNow({ enabled: false }, NOW), false);
  assert.equal(isOnNow(null, NOW), false);
  const later = { enabled: true, startsAt: at(1), endsAt: at(2) };
  assert.equal(isOnNow(later, NOW), false);
  assert.equal(isSwitchedOn(later, NOW), true, 'waiting');
  assert.equal(isOnNow(later, at(1).getTime()), true, 'at its minute');
  assert.equal(isOnNow(later, at(2).getTime()), false);
  assert.equal(isSwitchedOn(later, at(2).getTime()), false, 'over');
});

test('the times the dashboard may save', () => {
  assert.deepEqual(windowInput({}, NOW), { startsAt: null, endsAt: null });
  assert.deepEqual(windowInput({ startsAt: '', endsAt: '2026-12-24T14:00' }, NOW), { startsAt: null, endsAt: at(2) });
  assert.match(windowInput({ endsAt: '2026-12-24T11:00' }, NOW).error, /النهاية مرّ/);
  assert.match(windowInput({ startsAt: '2026-12-24T15:00', endsAt: '2026-12-24T14:00' }, NOW).error, /بعد وقت البداية/);
  assert.match(windowInput({ startsAt: 'بكرا' }, NOW).error, /البداية غير صحيح/);
  assert.match(windowInput({ endsAt: '2028-12-24T14:00' }, NOW).error, /بعيد/);
  assert.match(windowInput({ endsAt: { $gt: '' } }, NOW).error, /النهاية غير صحيح/);
});

test('a part of the app: a clear yes or no, and switching off forgets the times', () => {
  assert.ok(pauseInput(undefined).error);
  assert.ok(pauseInput({ paused: 1 }).error);
  assert.ok(pauseInput({ paused: true, text: 5 }).error);
  assert.deepEqual(pauseInput({ paused: false, text: ' نرجع بكرا ', endsAt: 'x' }), {
    paused: false, text: 'نرجع بكرا', startsAt: null, endsAt: null,
  });
});
