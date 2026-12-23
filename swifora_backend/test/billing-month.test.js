// The month of collection (the owner, 2026-12-24): the calendar month in
// Palestine, its last 3 days, and the days of a month begun inside it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const month = require('../src/services/billingMonth');

const at = (text) => new Date(text);
const iso = (date) => new Date(date).toISOString();

test('a month ends at midnight in Palestine: 28, 29, 30 and 31 days, summer time and winter time', () => {
  for (const [day, end] of [
    ['2026-12-24T10:00:00Z', '2026-12-31T22:00:00.000Z'], // 31, into the next year
    ['2027-02-10T10:00:00Z', '2027-02-28T22:00:00.000Z'], // 28
    ['2028-02-10T10:00:00Z', '2028-02-29T22:00:00.000Z'], // 29
    ['2027-03-10T10:00:00Z', '2027-03-31T21:00:00.000Z'], // the clock moved in the month
    ['2027-06-10T10:00:00Z', '2027-06-30T21:00:00.000Z'], // 30, summer time
    ['2027-10-10T10:00:00Z', '2027-10-31T22:00:00.000Z'], // back to winter time
  ]) assert.equal(iso(month.monthEndAfter(at(day))), end, day);
  // The last second of January, and the first of February.
  assert.equal(iso(month.monthEndAfter(at('2027-01-31T21:59:59.999Z'))), '2027-01-31T22:00:00.000Z');
  assert.equal(iso(month.monthEndAfter(at('2027-01-31T22:00:00.000Z'))), '2027-02-28T22:00:00.000Z');
  assert.equal(month.isMonthStart('2027-01-31T22:00:00.000Z'), true);
  assert.equal(month.isMonthStart('2027-01-31T21:59:59.999Z'), false);
  assert.equal(iso(month.monthEndFrom('2027-01-31T22:00:00.000Z')), '2027-01-31T22:00:00.000Z');
});

test('the warning is the last 3 days; a period begun in them waits for the next', () => {
  const end = at('2027-01-31T22:00:00Z');
  assert.equal(month.inWarning(end, 30, at('2027-01-28T21:59:00Z')), false);
  assert.equal(month.inWarning(end, 30, at('2027-01-28T22:00:00Z')), true);
  assert.equal(month.inWarning(end, 30, end), false);
  assert.equal(month.openPeriod(at('2027-01-10T10:00:00Z'), 30).clearedEndsAt, null);
  const late = month.openPeriod(at('2027-01-30T10:00:00Z'), 30);
  assert.equal(iso(late.cycleEndsAt), iso(end));
  assert.equal(month.isCleared(late), true);
  // A length in days still counts days.
  assert.equal(iso(month.openPeriod(at('2027-01-10T10:00:00Z'), 10).cycleEndsAt), '2027-01-20T10:00:00.000Z');
});

test('the last moment to pay: the month\'s end, or 3 full days when told late', () => {
  const end = at('2027-01-31T22:00:00Z');
  assert.equal(iso(month.payDeadline(end, 30, at('2027-01-28T22:05:00Z'))), iso(end));
  assert.equal(iso(month.payDeadline(end, 30, at('2027-01-31T12:00:00Z'))), '2027-02-03T12:00:00.000Z');
  assert.equal(iso(month.payDeadline(end, 30, at('2027-02-02T12:00:00Z'))), '2027-02-05T12:00:00.000Z');
  assert.equal(month.formatDeadline(end), 'نهاية يوم الأحد، 31 يناير');
});

test('a subscription month begun inside it costs the days left; a whole month costs it all', () => {
  const end = month.monthEndAfter(at('2027-01-10T00:00:00Z'));
  assert.equal(month.periodPrice(310, at('2027-01-21T22:00:00Z'), end, 30), 100);
  assert.equal(month.periodPrice(199, at('2027-01-21T22:00:00Z'), end, 30), 64, 'whole shekels');
  assert.equal(month.periodPrice(199.5, at('2026-12-31T22:00:00Z'), end, 30), 199.5);
  // March and October have an hour less or more: still a whole month.
  const march = month.monthEndAfter(at('2027-03-05T00:00:00Z'));
  assert.equal(month.periodPrice(199, at('2027-02-28T22:00:00Z'), march, 30), 199);
  // A month from before the calendar one was sold as it is.
  assert.equal(month.periodPrice(199, at('2026-12-22T10:00:00Z'), at('2027-01-21T10:00:00Z'), 30), 199);
  assert.equal(month.periodPrice(199, at('2027-01-21T22:00:00Z'), end, 10), 199);
});
