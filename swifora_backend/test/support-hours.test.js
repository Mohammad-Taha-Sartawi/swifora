// The hours support answers (the owner, 2026-12-24), without a database:
// what the setting accepts, and when the closed period of a moment began.
const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT, changes, closedSince, lastWrittenLine, parse } = require('../src/services/supportHours');

const week = (ranges, other = {}) => Array.from({ length: 7 }, (_, day) => other[day] || ranges);
const since = (hours, now) => closedSince(hours, new Date(now))?.toISOString() ?? null;

test('off by default, with a text ready in both languages', () => {
  assert.equal(DEFAULT.enabled, false);
  assert.match(DEFAULT.text, /[ء-ي]/);
  assert.match(DEFAULT.textEn, /[a-z]/);
  assert.deepEqual(parse(DEFAULT).value, { ...DEFAULT, hours: DEFAULT.hours });
});

test('what the owner types: refused with a sentence that says what is wrong', () => {
  const good = { enabled: true, hours: week([{ from: '09:00', to: '17:00' }]), text: ' نص ', textEn: '' };
  assert.equal(parse(good).value.text, 'نص');
  assert.equal(parse(good).value.textEn, '', 'Arabic only is fine');
  for (const [body, error] of [
    [{ ...good, enabled: 'yes' }, /شغّال أو مطفي/],
    [undefined, /شغّال أو مطفي/],
    [{ ...good, hours: week([]) }, /يوم واحد/],
    [{ ...good, hours: undefined }, /يوم واحد/],
    [{ ...good, hours: [[]] }, /[ء-ي]/],
    [{ ...good, hours: week([{ from: '25:00', to: '17:00' }]) }, /[ء-ي]/],
    [{ ...good, text: '  ' }, /نص الرسالة/],
    [{ ...good, text: { $ne: '' } }, /نص الرسالة/],
    [{ ...good, text: 'x'.repeat(601) }, /600/],
    [{ ...good, textEn: 'x'.repeat(601) }, /600/],
  ]) assert.match(parse(body).error, error, JSON.stringify(body));
  // Turned off, the days may be empty.
  assert.deepEqual(parse({ ...good, enabled: false, hours: week([]) }).value.hours, week([]));
});

test('the log says what changed, by its day', () => {
  const after = { ...DEFAULT, enabled: true, hours: week([{ from: '09:00', to: '22:00' }], { 6: [] }) };
  assert.deepEqual(changes(DEFAULT, after), [
    { label: 'دوام الدعم', from: 'مطفي', to: 'شغّال' },
    { label: 'الجمعة', from: '09:00-22:00', to: 'مسكّر' },
  ]);
  assert.deepEqual(changes(DEFAULT, DEFAULT), []);
});

test('open and closed on Palestine\'s clock; one night is one closed period', () => {
  // January: two hours ahead of UTC.
  const hours = week([{ from: '09:00', to: '22:00' }]);
  assert.equal(since(hours, '2027-01-10T07:00:00Z'), null, '09:00 is open');
  assert.equal(since(hours, '2027-01-10T19:59:00Z'), null);
  assert.equal(since(hours, '2027-01-10T20:00:00Z'), '2027-01-10T20:00:00.000Z', '22:00 is closed');
  // Before and after midnight: the same period.
  assert.equal(since(hours, '2027-01-10T21:59:00Z'), '2027-01-10T20:00:00.000Z');
  assert.equal(since(hours, '2027-01-11T06:59:00Z'), '2027-01-10T20:00:00.000Z');
  assert.equal(since(hours, '2027-01-11T20:30:00Z'), '2027-01-11T20:00:00.000Z', 'the next night is another');
});

test('hours past midnight, two ranges in a day, and days off', () => {
  const late = week([{ from: '18:00', to: '02:00' }]);
  assert.equal(since(late, '2027-01-10T23:30:00Z'), null, '01:30');
  assert.equal(since(late, '2027-01-11T00:00:00Z'), '2027-01-11T00:00:00.000Z', '02:00');
  assert.equal(since(late, '2027-01-11T15:59:00Z'), '2027-01-11T00:00:00.000Z');

  const twice = week([{ from: '09:00', to: '12:00' }, { from: '16:00', to: '20:00' }]);
  assert.equal(since(twice, '2027-01-10T11:00:00Z'), '2027-01-10T10:00:00.000Z', 'the break at noon');
  assert.equal(since(twice, '2027-01-10T19:00:00Z'), '2027-01-10T18:00:00.000Z');

  // Thursday 2027-01-14 only (Saturday first: 5): closed the rest of the week.
  const once = week([], { 5: [{ from: '09:00', to: '17:00' }] });
  assert.equal(since(once, '2027-01-14T10:00:00Z'), null);
  assert.equal(since(once, '2027-01-20T10:00:00Z'), '2027-01-14T15:00:00.000Z');
  assert.equal(since(once, '2027-01-21T06:00:00Z'), '2027-01-14T15:00:00.000Z', 'just before it opens again');

  assert.equal(since(week([]), '2027-01-10T10:00:00Z'), null, 'never open: nothing to wait for');
});

test('summer time: the closing hour is the clock on the wall', () => {
  const hours = week([{ from: '09:00', to: '22:00' }]);
  assert.equal(since(hours, '2027-07-10T19:30:00Z'), '2027-07-10T19:00:00.000Z');
});

test('the message that went by itself is not somebody\'s line', () => {
  const guest = { sender: 'guest', text: 'أ' };
  assert.equal(lastWrittenLine([guest, { sender: 'admin', kind: 'auto' }]), guest);
  assert.equal(lastWrittenLine([{ sender: 'admin', kind: 'auto' }]), undefined);
  assert.equal(lastWrittenLine(undefined), undefined);
});
