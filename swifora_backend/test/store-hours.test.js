// A store's working hours (ساعات الدوام, 2026-12-12): checking what the store
// sends, and when a closed store opens next, on the wall clock in Palestine
// (Asia/Hebron), across midnight and the daylight-saving changes; and
// whether a moment is inside them (services/workHours.js switches by it).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeHours, publicHours, nextOpening, isWithinHours } = require('../src/services/storeHours');

const ZONE = 'Asia/Hebron';
const CLOSED = [];
const range = (from, to) => ({ from, to });
/** 7 days, Saturday first, each [] unless given in [days] by index. */
const week = (days = {}) => Array.from({ length: 7 }, (_, index) => days[index] || CLOSED);
const at = (iso) => new Date(iso);

test('valid hours are kept, sorted by start, without anything else', () => {
  const sent = week({
    0: [{ from: '16:00', to: '22:00', note: 'x' }, range('09:00', '13:00')],
    3: [range('18:00', '02:00')],
    6: [range('20:00', '00:00')],
  });
  const { hours, error } = normalizeHours(sent);
  assert.equal(error, undefined);
  assert.deepEqual(hours[0], [range('09:00', '13:00'), range('16:00', '22:00')]);
  assert.deepEqual(hours[3], [range('18:00', '02:00')]);
  assert.deepEqual(hours[6], [range('20:00', '00:00')]);
  assert.deepEqual(hours[1], []);
});

test('null clears the hours', () => {
  assert.deepEqual(normalizeHours(null), { hours: null });
});

test('anything else is refused with INVALID_HOURS', () => {
  const refused = [
    undefined,
    {},
    'everyday',
    week().slice(0, 6),
    [...week(), []],
    week({ 0: 'closed' }),
    week({ 0: [null] }),
    week({ 0: [range('9:00', '17:00')] }),
    week({ 0: [range('24:00', '02:00')] }),
    week({ 0: [range('09:60', '17:00')] }),
    week({ 0: [range('09:00', '09:00')] }),
    week({ 0: [{ from: 900, to: 1700 }] }),
    week({ 0: [range('06:00', '08:00'), range('09:00', '11:00'), range('12:00', '14:00')] }),
  ];
  for (const value of refused) {
    const result = normalizeHours(value);
    assert.equal(result.code, 'INVALID_HOURS', JSON.stringify(value));
    assert.equal(result.hours, undefined);
    assert.match(result.error, /ساعات الدوام|متداخلتان/);
  }
});

test('the two ranges of a day may not overlap; only the later one may pass midnight', () => {
  const overlapping = [
    [range('09:00', '14:00'), range('13:00', '18:00')],
    [range('09:00', '12:00'), range('09:00', '13:00')],
    [range('18:00', '02:00'), range('20:00', '23:00')],
    [range('23:00', '23:30'), range('22:00', '02:00')],
  ];
  for (const day of overlapping) {
    const result = normalizeHours(week({ 2: day }));
    assert.equal(result.code, 'INVALID_HOURS', JSON.stringify(day));
    assert.match(result.error, /متداخلتان/);
  }
  // Back to back, and a later range past midnight, are fine.
  assert.ok(normalizeHours(week({ 2: [range('09:00', '13:00'), range('13:00', '18:00')] })).hours);
  assert.ok(normalizeHours(week({ 2: [range('01:00', '03:00'), range('22:00', '04:00')] })).hours);
});

test('publicHours: null when not set or not valid', () => {
  assert.equal(publicHours(null), null);
  assert.equal(publicHours(undefined), null);
  assert.equal(publicHours({ broken: true }), null);
  assert.deepEqual(publicHours(week({ 1: [range('08:00', '16:00')] }))[1], [range('08:00', '16:00')]);
});

test('nextOpening: nothing without hours, or when every day is closed', () => {
  const now = at('2026-01-10T08:00:00Z');
  assert.equal(nextOpening(null, now, ZONE), null);
  assert.equal(nextOpening(undefined, now, ZONE), null);
  assert.equal(nextOpening(week(), now, ZONE), null);
});

test('nextOpening: later today, tomorrow, a weekday, or the same day next week', () => {
  // Saturday 10 January 2026, 10:00 in Palestine (winter, UTC+2).
  const saturday10 = at('2026-01-10T08:00:00Z');
  const split = week({ 0: [range('09:00', '13:00'), range('16:00', '22:00')] });
  assert.deepEqual(nextOpening(split, saturday10, ZONE), { day: 0, daysAhead: 0, time: '16:00' });

  // Closed inside its own hours: the next start, tomorrow.
  const daily = week({ 0: [range('09:00', '17:00')], 1: [range('09:00', '17:00')] });
  assert.deepEqual(nextOpening(daily, saturday10, ZONE), { day: 1, daysAhead: 1, time: '09:00' });

  // Only on Wednesdays (index 4): four days on.
  const wednesday = week({ 4: [range('08:30', '15:00')] });
  assert.deepEqual(nextOpening(wednesday, saturday10, ZONE), { day: 4, daysAhead: 4, time: '08:30' });

  // Only on Saturdays, and today's start has passed: next Saturday.
  const saturdays = week({ 0: [range('09:00', '12:00')] });
  assert.deepEqual(nextOpening(saturdays, saturday10, ZONE), { day: 0, daysAhead: 7, time: '09:00' });

  // A start exactly now is not "later today".
  const at10 = week({ 0: [range('10:00', '12:00')], 1: [range('11:00', '12:00')] });
  assert.deepEqual(nextOpening(at10, saturday10, ZONE), { day: 1, daysAhead: 1, time: '11:00' });
});

test('nextOpening around midnight follows the day in Palestine, not in UTC', () => {
  const hours = week({ 0: [range('09:00', '17:00')], 6: [range('09:00', '17:00')] });
  // Friday 10 July 2026, 23:59 in Palestine (summer, UTC+3): tomorrow.
  assert.deepEqual(nextOpening(hours, at('2026-07-10T20:59:00Z'), ZONE), { day: 0, daysAhead: 1, time: '09:00' });
  // 00:30 on Saturday in Palestine, still Friday 21:30 in UTC: today.
  assert.deepEqual(nextOpening(hours, at('2026-07-10T21:30:00Z'), ZONE), { day: 0, daysAhead: 0, time: '09:00' });
  // A range past midnight: Saturday 18:00–02:00; at 01:00 on Sunday the
  // next start is Saturday's, six days on.
  const lateNights = week({ 0: [range('18:00', '02:00')] });
  assert.deepEqual(nextOpening(lateNights, at('2026-07-11T22:00:00Z'), ZONE), { day: 0, daysAhead: 6, time: '18:00' });
});

test('nextOpening across the daylight-saving changes (Asia/Hebron, 2026)', () => {
  const hours = week({ 0: [range('02:30', '05:00'), range('09:00', '17:00')] });
  // Saturday 28 March 2026: 01:59 jumps to 03:00. At 01:30 (UTC+2) the
  // 02:30 start is still ahead, as the store wrote it.
  assert.deepEqual(nextOpening(hours, at('2026-03-27T23:30:00Z'), ZONE), { day: 0, daysAhead: 0, time: '02:30' });
  // At 03:30 (UTC+3; 01:30 had the offset not changed) it is 09:00.
  assert.deepEqual(nextOpening(hours, at('2026-03-28T00:30:00Z'), ZONE), { day: 0, daysAhead: 0, time: '09:00' });
  // Saturday 24 October 2026: 01:59 goes back to 01:00, so 01:30 comes
  // twice (UTC+3, then UTC+2): the same answer both times.
  const first = nextOpening(hours, at('2026-10-23T22:30:00Z'), ZONE);
  const second = nextOpening(hours, at('2026-10-23T23:30:00Z'), ZONE);
  assert.deepEqual(first, { day: 0, daysAhead: 0, time: '02:30' });
  assert.deepEqual(second, first);
  // After the change, 02:45 (UTC+2) is past 02:30: 09:00.
  assert.deepEqual(nextOpening(hours, at('2026-10-24T00:45:00Z'), ZONE), { day: 0, daysAhead: 0, time: '09:00' });
});

test('nextOpening ignores hours that are not valid', () => {
  assert.equal(nextOpening({ 0: 'always' }, at('2026-01-10T08:00:00Z'), ZONE), null);
  assert.equal(nextOpening(week({ 0: [range('25:00', '26:00')] }), at('2026-01-10T08:00:00Z'), ZONE), null);
});

test('isWithinHours: inside a range, not at its end; nothing without hours', () => {
  // 2026-12-16 is a Wednesday (index 4); 10:00 in Palestine is 08:00 UTC.
  const hours = week({ 4: [range('09:00', '13:00'), range('16:00', '22:00')] });
  assert.equal(isWithinHours(hours, at('2026-12-16T08:00:00Z'), ZONE), true);
  assert.equal(isWithinHours(hours, at('2026-12-16T06:59:00Z'), ZONE), false);
  assert.equal(isWithinHours(hours, at('2026-12-16T07:00:00Z'), ZONE), true);
  // 13:00 is the end: out.
  assert.equal(isWithinHours(hours, at('2026-12-16T11:00:00Z'), ZONE), false);
  assert.equal(isWithinHours(hours, at('2026-12-16T15:00:00Z'), ZONE), true);
  // Another day is closed.
  assert.equal(isWithinHours(hours, at('2026-12-17T08:00:00Z'), ZONE), false);
  assert.equal(isWithinHours(null, at('2026-12-16T08:00:00Z'), ZONE), false);
  assert.equal(isWithinHours('every day', at('2026-12-16T08:00:00Z'), ZONE), false);
});

test('isWithinHours: a range past midnight goes on into the next day', () => {
  // Wednesday 18:00 to 02:00.
  const hours = week({ 4: [range('18:00', '02:00')] });
  // Wednesday 23:30 in Palestine.
  assert.equal(isWithinHours(hours, at('2026-12-16T21:30:00Z'), ZONE), true);
  // Thursday 01:30: still in.
  assert.equal(isWithinHours(hours, at('2026-12-16T23:30:00Z'), ZONE), true);
  // Thursday 02:00: out.
  assert.equal(isWithinHours(hours, at('2026-12-17T00:00:00Z'), ZONE), false);
  // Until midnight exactly: in at 23:59, out at 00:00.
  const late = week({ 4: [range('20:00', '00:00')] });
  assert.equal(isWithinHours(late, at('2026-12-16T21:59:00Z'), ZONE), true);
  assert.equal(isWithinHours(late, at('2026-12-16T22:00:00Z'), ZONE), false);
});
