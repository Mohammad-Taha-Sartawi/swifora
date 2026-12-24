// A staff member's hours in the dashboard and his last day, on the clock in
// Palestine (services/staffWorkTime.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET ||= 'swifora-staff-work-time-test-jwt-secret-2026-q1';
process.env.SESSION_SECRET ||= 'swifora-staff-work-time-test-session-secret-2026-w2';

const { palestineMoment } = require('../src/services/displayTime');
const { endsSoon, hoursText, outsideWork, parseWorkTime, refusalText, workTimeChanges } = require('../src/services/staffWorkTime');

const at = (text) => palestineMoment(text);
// Saturday first: Sunday 08:00-16:00, Thursday 18:00-02:00.
const HOURS = [[], [{ from: '08:00', to: '16:00' }], [], [], [], [{ from: '18:00', to: '02:00' }], []];
const staff = (extra = {}) => ({ isOwner: false, workHours: HOURS, lastWorkDay: '', ...extra });

test('nothing written: always open, as before; and never for the owner', () => {
  const night = at('2026-12-27T03:00');
  for (const account of [{ isOwner: false }, staff({ workHours: null }), staff({ isOwner: true, lastWorkDay: '2020-01-01' })]) {
    assert.equal(outsideWork(account, night), null);
    assert.equal(endsSoon(account, night), null);
  }
});

test('his days and hours, over midnight, summer and winter', () => {
  // 2026-12-27 is a Sunday, 2026-12-24 a Thursday; 2026-07-05 a Sunday.
  const cases = {
    '2026-12-27T07:59': 'hours', '2026-12-27T08:00': null, '2026-12-27T15:59': null, '2026-12-27T16:00': 'hours',
    '2026-12-24T18:00': null, '2026-12-25T01:59': null, '2026-12-25T02:00': 'hours', '2026-12-26T10:00': 'hours',
    '2026-07-05T08:00': null, '2026-07-05T07:59': 'hours',
  };
  for (const [when, expected] of Object.entries(cases)) assert.equal(outsideWork(staff(), at(when)), expected, when);
});

test('the last day is his to its midnight, then the account stops, hours or not', () => {
  const account = staff({ workHours: null, lastWorkDay: '2026-12-27' });
  assert.equal(outsideWork(account, at('2026-12-27T23:59')), null);
  assert.equal(outsideWork(account, at('2026-12-28T00:00')), 'ended');
  assert.equal(outsideWork(staff({ lastWorkDay: '2026-12-24' }), at('2026-12-25T01:00')), 'ended');
  assert.match(refusalText(account, at('2026-12-28T09:00')), /آخر يوم إلك كان 27\/12\/2026/);
});

test('the warning comes 10 minutes before, for the hours and for the last day', () => {
  assert.equal(endsSoon(staff(), at('2026-12-27T15:49')), null);
  assert.equal(endsSoon(staff(), at('2026-12-27T15:50')).getTime(), at('2026-12-27T16:00').getTime());
  assert.equal(endsSoon(staff(), new Date(at('2026-12-27T15:59').getTime() + 30000)).getTime(), at('2026-12-27T16:00').getTime());
  assert.equal(endsSoon(staff(), at('2026-12-27T16:00')), null);
  // Two times that touch at noon are one: no warning between them.
  const whole = Array.from({ length: 7 }, () => [{ from: '00:00', to: '12:00' }, { from: '12:00', to: '00:00' }]);
  assert.equal(endsSoon(staff({ workHours: whole }), at('2026-12-27T11:55')), null);
  assert.equal(endsSoon(staff({ workHours: whole }), at('2026-12-27T23:55')), null);
  assert.equal(outsideWork(staff({ workHours: whole }), at('2026-12-27T00:00')), null);
  assert.equal(endsSoon(staff({ workHours: null, lastWorkDay: '2026-12-27' }), at('2026-12-27T23:55')).getTime(), at('2026-12-28T00:00').getTime());
});

test('he is told when he may come in', () => {
  assert.match(refusalText(staff(), at('2026-12-27T07:00')), /اليوم الساعة 8:00 AM/);
  assert.match(refusalText(staff(), at('2026-12-26T23:30')), /بكرا الساعة 8:00 AM/);
  assert.match(refusalText(staff(), at('2026-12-27T17:00')), /يوم الخميس الساعة 6:00 PM/);
  // His next hours are after his last day: there are none.
  assert.match(refusalText(staff({ lastWorkDay: '2026-12-28' }), at('2026-12-27T17:00')), /آخر يوم إلك كان 28\/12\/2026/);
});

test('what the owner may write', () => {
  const now = at('2026-12-24T12:00');
  const parse = (body, current = { workHours: null, lastWorkDay: '' }) => parseWorkTime(body, current, now);
  assert.deepEqual(parse({ workHours: HOURS, lastWorkDay: '2026-12-24' }).value, { workHours: HOURS, lastWorkDay: '2026-12-24' });
  assert.deepEqual(parse({}).value, { workHours: null, lastWorkDay: '' });
  // A day already past stays when only the hours are changed.
  assert.deepEqual(parse({ workHours: HOURS, lastWorkDay: '2026-12-01' }, { workHours: null, lastWorkDay: '2026-12-01' }).value.lastWorkDay, '2026-12-01');
  for (const body of [
    { workHours: HOURS.map(() => []) }, { workHours: HOURS.slice(1) }, { workHours: 'x' }, { lastWorkDay: '2026-12-23' },
    { lastWorkDay: '2026-02-31' }, { lastWorkDay: '2032-01-01' }, { lastWorkDay: 5 }, { lastWorkDay: { $gt: '' } },
  ]) assert.ok(parse(body).error, JSON.stringify(body));
  assert.equal(hoursText(HOURS), 'الأحد: 8:00 AM لـ4:00 PM، الخميس: 6:00 PM لـ2:00 AM');
  assert.deepEqual(workTimeChanges({ workHours: null, lastWorkDay: '' }, { workHours: null, lastWorkDay: '2026-12-27' }), [
    { field: 'lastWorkDay', label: 'آخر يوم', from: 'بدون', to: '27/12/2026' },
  ]);
});

test('the open dashboard warns him, and leaves when his time is over', () => {
  const listeners = {};
  const warning = { hidden: true, textContent: '' };
  const left = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/public/js/work-time.js'), 'utf8'), {
    document: { getElementById: () => warning, addEventListener: (type, run) => { listeners[type] = run; } },
    setInterval: () => {},
    formatDisplayTime: () => '4:00 PM',
    signOutForIdle: (reason) => left.push(reason),
  });
  const tell = (detail) => listeners['admin:work-time']({ detail });
  tell({ endsAt: new Date(Date.now() + 9.5 * 60000).toISOString() });
  assert.equal(warning.hidden, false);
  assert.match(warning.textContent, /4:00 PM \(بعد 10 دقايق\)/);
  tell({ endsAt: null });
  assert.equal(warning.hidden, true);
  tell({ over: 'hours' });
  assert.deepEqual(left, ['hours']);
});
