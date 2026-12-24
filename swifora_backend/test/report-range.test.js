// The days a dashboard report is for (services/reportRange.js): the ready
// periods in Palestine time, any two days, and what they are compared with.
const test = require('node:test');
const assert = require('node:assert/strict');

const { previousRange, rangeView, reportRange, sameDaysLastMonth } = require('../src/services/reportRange');

// Thursday 24/12/2026, 00:30 in Palestine: still the 23rd in UTC.
const NOW = new Date('2026-12-23T22:30:00Z');
const days = (range) => range && [range.fromDay, range.toDay, range.days];
const ready = (range, now = NOW) => reportRange({ range }, now).range;

test('the ready periods, by the Palestine day and a week that starts on Saturday', () => {
  assert.deepEqual(days(ready('today')), ['2026-12-24', '2026-12-24', 1]);
  assert.deepEqual(days(ready('week')), ['2026-12-19', '2026-12-24', 6]);
  assert.deepEqual(days(ready('week', new Date('2026-12-19T10:00:00Z'))), ['2026-12-19', '2026-12-19', 1]);
  assert.deepEqual(days(ready('month')), ['2026-12-01', '2026-12-24', 24]);
  assert.deepEqual(days(ready('lastMonth')), ['2026-11-01', '2026-11-30', 30]);
  assert.deepEqual(days(ready('lastMonth', new Date('2027-01-05T10:00:00Z'))), ['2026-12-01', '2026-12-31', 31]);
  assert.deepEqual(days(reportRange({}, NOW).range), ['2026-12-01', '2026-12-24', 24], 'this month when nothing is said');
  const today = ready('today');
  assert.equal(today.from.toISOString(), '2026-12-23T22:00:00.000Z', 'Palestine midnight');
  assert.equal(today.to.toISOString(), '2026-12-24T22:00:00.000Z');
  assert.deepEqual(rangeView(today), { key: 'today', fromDay: '2026-12-24', toDay: '2026-12-24', days: 1 });
});

test('any two days: summer time inside them, days to come left out, a year at most', () => {
  const range = (from, to) => reportRange({ from, to }, NOW);
  const summer = range('2026-03-01', '2026-04-30').range;
  assert.equal(summer.days, 61);
  assert.equal(summer.from.toISOString(), '2026-02-28T22:00:00.000Z');
  assert.equal(summer.to.toISOString(), '2026-04-30T21:00:00.000Z');
  assert.deepEqual(days(range('2026-12-20', '2027-02-01').range), ['2026-12-20', '2026-12-24', 5]);
  assert.equal(range('2025-12-24', '2026-12-24').range.days, 366);
  assert.match(range('2025-12-23', '2026-12-24').error, /سنة وحدة/);
  assert.match(range('2026-12-10', '2026-12-01').error, /قبل تاريخ النهاية/);
  assert.match(range('2027-01-01', '2027-01-02').error, /لسا ما إجت/);
  for (const [from, to] of [['2026-02-30', '2026-03-01'], ['2026-12-01', undefined], [undefined, '2026-12-01'], ['1/12/2026', '2/12/2026'], [['2026-12-01'], '2026-12-02'], [{ $gt: '' }, '2026-12-02']]) {
    assert.match(range(from, to).error, /اكتب التاريخين صح/, JSON.stringify([from, to]));
  }
  assert.match(reportRange({ range: 'year' }, NOW).error, /فترة صحيحة/);
});

test('compared with as many days just before, and the same days last month', () => {
  assert.deepEqual(days(previousRange(ready('month'))), ['2026-11-07', '2026-11-30', 24]);
  assert.deepEqual(days(previousRange(ready('today'))), ['2026-12-23', '2026-12-23', 1]);
  assert.equal(+previousRange(ready('month')).to, +ready('month').from, 'no day between them, none twice');
  assert.deepEqual(days(sameDaysLastMonth(ready('month'))), ['2026-11-01', '2026-11-24', 24]);
  // A whole month against the whole one before it, whatever their lengths.
  assert.deepEqual(days(sameDaysLastMonth(ready('lastMonth'))), ['2026-10-01', '2026-10-31', 31]);
  const on = (from, to) => days(sameDaysLastMonth(reportRange({ from, to }, NOW).range));
  assert.deepEqual(on('2026-03-29', '2026-03-31'), ['2026-02-28', '2026-02-28', 1], 'a day February does not have');
  assert.deepEqual(on('2026-01-05', '2026-01-10'), ['2025-12-05', '2025-12-10', 6]);
  assert.equal(on('2026-11-28', '2026-12-03'), null, 'not inside one month');
});
