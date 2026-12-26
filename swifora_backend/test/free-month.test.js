// The free month (the owner, 2026-12-19; services/freeMonth.js): its end,
// the subscription days it takes out, the list's «بلّش · صرله» view and
// the owner's extension.
const test = require('node:test');
const assert = require('node:assert/strict');

const { originalWords } = require('../src/services/noticeTexts');
const freeMonth = require('../src/services/freeMonth');

const DAY = 24 * 60 * 60 * 1000;
const at = (iso) => new Date(iso);

test('a new account is free for 30 days from its acceptance', () => {
  const accepted = at('2026-12-19T10:00:00Z');
  assert.equal(freeMonth.FREE_DAYS, 30);
  assert.deepEqual(freeMonth.newAccountFreeFields(accepted), { freeUntil: at('2027-01-18T10:00:00Z') });
  const account = { freeUntil: at('2027-01-18T10:00:00Z') };
  assert.equal(freeMonth.isFreeAt(account, at('2027-01-18T09:59:59Z')), true);
  assert.equal(freeMonth.isFreeAt(account, at('2027-01-18T10:00:00Z')), false);
  // Accounts from before have none.
  assert.equal(freeMonth.isFreeAt({ freeUntil: null }, accepted), false);
  assert.equal(freeMonth.isFreeAt({}, accepted), false);
  assert.equal(freeMonth.isFreeAt(null, accepted), false);
});

test('a subscription month pays only its days after the free month', () => {
  const from = at('2027-01-01T00:00:00Z');
  const to = new Date(from.getTime() + 30 * DAY);
  // All of it in the free month: nothing.
  assert.equal(freeMonth.paidPart(149, from, to, to), 0);
  assert.equal(freeMonth.paidPart(149, from, to, new Date(to.getTime() + DAY)), 0);
  // Ends 10 days in: 20 of 30 days are paid.
  assert.equal(freeMonth.paidPart(150, from, to, new Date(from.getTime() + 10 * DAY)), 100);
  assert.equal(freeMonth.paidPart(149, from, to, new Date(from.getTime() + 10 * DAY)), 99.33);
  // Over before the month, or none: all of it.
  assert.equal(freeMonth.paidPart(149, from, to, from), 149);
  assert.equal(freeMonth.paidPart(149, from, to, null), 149);
  assert.equal(freeMonth.paidPart(0, from, to, to), 0);
});

test('the list shows when it started, its days since and the free days left', () => {
  const now = at('2026-12-26T12:00:00Z');
  const on = freeMonth.freeMonthView(at('2026-12-19T10:00:00Z'), at('2027-01-18T10:00:00Z'), now);
  assert.equal(on.days, 7);
  assert.equal(on.free, 'on');
  assert.equal(on.freeDaysLeft, 23);

  const ended = freeMonth.freeMonthView(at('2026-11-01T10:00:00Z'), at('2026-12-01T10:00:00Z'), now);
  assert.equal(ended.days, 55);
  assert.equal(ended.free, 'ended');
  assert.equal(ended.freeDaysLeft, 0);

  const none = freeMonth.freeMonthView(at('2026-11-01T10:00:00Z'), null, now);
  assert.equal(none.free, 'none');
  assert.equal(none.freeUntil, null);

  // The last hours count as a day.
  assert.equal(freeMonth.freeMonthView(now, new Date(now.getTime() + 2 * 60 * 60 * 1000), now).freeDaysLeft, 1);
  assert.equal(freeMonth.freeMonthView(null, null, now).days, null);
});

test('the owner extends from the free month\'s end, or from today when it is over', () => {
  const now = at('2026-12-26T12:00:00Z');
  const running = { freeUntil: at('2027-01-18T10:00:00Z') };
  assert.deepEqual(freeMonth.extendedFreeUntil(running.freeUntil, 10, now), at('2027-01-28T10:00:00Z'));
  assert.deepEqual(freeMonth.extendedFreeUntil(at('2026-12-01T00:00:00Z'), 10, now), at('2027-01-05T12:00:00Z'));
  assert.deepEqual(freeMonth.extendedFreeUntil(null, 30, now), at('2027-01-25T12:00:00Z'));

  const { freeUntil, set } = freeMonth.extendFields(running, 5, now);
  assert.deepEqual(freeUntil, at('2027-01-23T10:00:00Z'));
  // The notices go again for the new end.
  assert.deepEqual(set, { freeUntil, freeSoonNoticeAt: null, freeEndedNoticeAt: null });

  assert.equal(freeMonth.extendDaysOf(10), 10);
  assert.equal(freeMonth.extendDaysOf('7'), 7);
  for (const bad of [0, -3, 1.5, 366, 'abc', null, undefined]) {
    assert.equal(freeMonth.extendDaysOf(bad), null, String(bad));
  }
});

test('the notices name the end day and what is counted after it', () => {
  const soon = freeMonth.freeSoonNotice(at('2027-01-18T10:00:00Z'), 'provider');
  assert.equal(soon.type, 'account_status');
  const bodyOf = ({ notice, parts }) => originalWords(notice, parts).body;
  assert.match(bodyOf(soon), /18\/01\/2027/);
  // In Palestine time: 23:30 UTC is already the next day there.
  assert.match(bodyOf(freeMonth.freeSoonNotice(at('2027-01-17T23:30:00Z'), 'provider')), /18\/01\/2027/);
  assert.match(bodyOf(soon), /عمولة المنصة/);
  assert.match(bodyOf(freeMonth.freeEndedNotice('store')), /خطة متجرك/);
});

test('the free month is extended, shortened or ended; only a running one can be cut', () => {
  const now = at('2027-01-10T10:00:00Z');
  const running = { freeUntil: at('2027-01-20T10:00:00Z') };
  const extended = freeMonth.changeFreeMonth(running, 'extend', 5, now);
  assert.equal(extended.told, 'extended');
  assert.deepEqual(extended.freeUntil, at('2027-01-25T10:00:00Z'));

  const shortened = freeMonth.changeFreeMonth(running, 'shorten', 4, now);
  assert.equal(shortened.told, 'changed');
  assert.deepEqual(shortened.freeUntil, at('2027-01-16T10:00:00Z'));
  assert.equal(shortened.set.freeSoonNoticeAt, null, 'told again before the new end');

  // Cut to today or before: it ends now, and is told once, here.
  for (const change of [freeMonth.changeFreeMonth(running, 'shorten', 10, now), freeMonth.changeFreeMonth(running, 'end', 0, now)]) {
    assert.equal(change.told, 'ended');
    assert.deepEqual(change.freeUntil, now);
    assert.deepEqual(change.set.freeEndedNoticeAt, now);
    assert.equal(freeMonth.isFreeAt({ freeUntil: change.freeUntil }, now), false);
  }
  for (const over of [{ freeUntil: at('2027-01-01T00:00:00Z') }, { freeUntil: null }]) {
    assert.ok(freeMonth.changeFreeMonth(over, 'shorten', 1, now).error);
    assert.ok(freeMonth.changeFreeMonth(over, 'end', 0, now).error);
    assert.equal(freeMonth.changeFreeMonth(over, 'extend', 3, now).told, 'extended');
  }

  assert.deepEqual(freeMonth.changeInput({ days: 7 }), { mode: 'extend', days: 7, tell: true }, 'no mode: extend, and told, as before');
  assert.deepEqual(freeMonth.changeInput({ mode: 'end', tell: false }), { mode: 'end', days: 0, tell: false });
  assert.deepEqual(freeMonth.changeInput({ mode: 'shorten', days: '3' }), { mode: 'shorten', days: 3, tell: true });
  assert.ok(freeMonth.changeInput({ mode: 'shorten', days: 0 }).error);
  assert.ok(freeMonth.changeInput({ mode: 'drop', days: 3 }).error);
});

test('a staff member asks the owner every time, like the money actions', () => {
  const { ruleFor, PERMISSION_LABELS } = require('../src/services/adminPermissions');
  const { KINDS } = require('../src/services/staffRequests');
  const id = '64b000000000000000000001';
  for (const [path, permission, approval] of [
    [`/admin/drivers/${id}/free-month`, 'drivers.view', 'driverFreeMonth'],
    ['/admin/drivers/free-month', 'drivers.view', 'driversFreeMonthAll'],
    [`/admin/stores/${id}/free-month`, 'stores.view', 'storeFreeMonth'],
    ['/admin/stores/free-month', 'stores.view', 'storesFreeMonthAll'],
  ]) {
    const rule = ruleFor('PUT', path)?.rule;
    assert.equal(rule?.permission, permission, path);
    assert.equal(rule.approval, approval, 'approved by the owner each time');
    assert.equal(KINDS[approval].permission, permission);
  }
  // No permission lets a staff member do it alone.
  assert.equal([...PERMISSION_LABELS.keys()].some((key) => /freeMonth/i.test(key)), false);
});
