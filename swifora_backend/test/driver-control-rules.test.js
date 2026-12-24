// The rules of 2026-12-24 that need no database: the licence's day, why a
// driver gets no orders, what changed on an account, and a freeze's length.
const test = require('node:test');
const assert = require('node:assert/strict');

const licence = require('../src/services/driverLicence');
const { stopReasons } = require('../src/services/driverReach');
const { changesBetween, snapshotOf } = require('../src/services/accountChanges');
const { freezeEnd } = require('../src/services/timedFreeze');
const { frozenMessage } = require('../src/services/accountFreeze');

const NOW = new Date('2027-01-10T10:00:00Z');

test('a licence is good through its day, and stops from the next; an empty one never does', () => {
  assert.equal(licence.licenceExpired({ licenseExpiresOn: '2027-01-10' }, NOW), false);
  assert.equal(licence.licenceExpired({ licenseExpiresOn: '2027-01-09' }, NOW), true);
  assert.equal(licence.licenceExpired({ licenseExpiresOn: '' }, NOW), false);
  assert.equal(licence.licenceExpired({}, NOW), false);
  // 22:30 UTC is already the next day in Palestine.
  assert.equal(licence.licenceExpired({ licenseExpiresOn: '2027-01-10' }, new Date('2027-01-10T22:30:00Z')), true);
  assert.equal(licence.licenceView({}, NOW), null);
  assert.deepEqual(licence.licenceView({ licenseExpiresOn: '2027-01-08' }, NOW), { day: '2027-01-08', daysLeft: -2, state: 'expired' });
  assert.equal(licence.licenceView({ licenseExpiresOn: '2027-02-09' }, NOW).state, 'soon');
  assert.equal(licence.licenceView({ licenseExpiresOn: '2027-02-10' }, NOW).state, 'ok');
});

test('a licence day must be a real day of a sensible year', () => {
  assert.deepEqual(licence.parseLicenceDay('2027-05-31', NOW), { day: '2027-05-31' });
  assert.deepEqual(licence.parseLicenceDay('', NOW), { day: '' });
  for (const wrong of ['2027-02-30', '31/01/2027', '3027-01-01', '0001-01-01', 20270101, {}, undefined, { $gt: '' }]) {
    assert.ok(licence.parseLicenceDay(wrong, NOW).error, String(wrong));
  }
});

test('the notices: a month before, a week before, on the day, and once it ran out', () => {
  const at = (left) => licence.stageFor(left)?.key || null;
  assert.deepEqual([31, 30, 8, 7, 1, 0, -1, -400].map(at), [null, 'month', 'month', 'week', 'week', 'day', 'expired', 'expired']);
});

const driver = (extra = {}) => ({
  status: 'active', isAvailable: true, lastSeenAt: new Date(NOW - 60 * 60 * 1000),
  governorate: 'نابلس', governorateLevel: true, area: '', codeAppAt: NOW, ...extra,
});
const codes = (one, options = {}) => stopReasons(one, { now: NOW, tokens: [{ platform: 'android', appBuild: 9999 }], ...options }).map((reason) => reason.code);

test('why a driver gets no orders, every reason in words; none for one who does', () => {
  assert.deepEqual(codes(driver()), []);
  assert.deepEqual(codes(driver({ status: 'blocked' })), ['NOT_ACTIVE']);
  assert.deepEqual(codes(driver({ status: 'pending' })), ['NOT_ACTIVE']);
  assert.deepEqual(codes(driver({ commissionBilling: { frozenAt: NOW } })), ['FROZEN']);
  assert.deepEqual(codes(driver({ licenseExpiresOn: '2027-01-09' })), ['LICENCE_EXPIRED']);
  assert.deepEqual(codes(driver({ isAvailable: false })), ['UNAVAILABLE']);
  assert.deepEqual(codes(driver({ lastSeenAt: null })), ['NOT_SEEN']);
  assert.deepEqual(codes(driver({ lastSeenAt: new Date(NOW - 25 * 60 * 60 * 1000) })), ['NOT_SEEN']);
  assert.deepEqual(codes(driver({ blockedUntil: new Date(NOW.getTime() + 1000) })), ['BUSY']);
  assert.deepEqual(codes(driver({ blockedUntil: new Date(NOW - 1000) })), []);
  assert.deepEqual(codes(driver({ governorateLevel: false })), ['NO_AREA']);
  assert.deepEqual(codes(driver(), { tokens: [] }), ['NO_PUSH']);
  const both = stopReasons(driver({ status: 'blocked', isAvailable: false, frozenUntil: new Date('2027-01-20T10:00:00Z') }), { now: NOW, tokens: [{}] });
  assert.deepEqual(both.map((reason) => reason.code), ['NOT_ACTIVE', 'UNAVAILABLE']);
  assert.match(both[0].text, /لحد .*20\/01\/2027/);
  assert.ok(both.every((reason) => /[ء-ي]/.test(reason.text)));
});

const account = (name, numbers, main = numbers[0]) => snapshotOf({
  fullName: name, phoneNumbers: numbers.map((number) => ({ number, primary: number === main })),
});

test('what changed on an account: the name, a number in place of another, one more, one less, the main one', () => {
  const before = account('قديم', ['0590000001']);
  assert.deepEqual(changesBetween(before, account('قديم', ['0590000001'])), []);
  assert.deepEqual(changesBetween(before, account('جديد', ['0590000001'])), [{ field: 'name', from: 'قديم', to: 'جديد' }]);
  assert.deepEqual(changesBetween(before, account('قديم', ['0590000002'])), [{ field: 'phone', from: '0590000001', to: '0590000002' }]);
  const two = account('قديم', ['0590000001', '0590000002']);
  assert.deepEqual(changesBetween(before, two), [{ field: 'phoneAdded', from: '', to: '0590000002' }]);
  assert.deepEqual(changesBetween(two, before), [{ field: 'phoneRemoved', from: '0590000002', to: '' }]);
  assert.deepEqual(changesBetween(two, account('قديم', ['0590000001', '0590000002'], '0590000002')), [
    { field: 'mainPhone', from: '0590000001', to: '0590000002' },
  ]);
});

test('a freeze is open, or for 1 to 365 whole days', () => {
  assert.deepEqual(freezeEnd('', NOW), { until: null });
  assert.deepEqual(freezeEnd(undefined, NOW), { until: null });
  assert.equal(freezeEnd(3, NOW).until.toISOString(), '2027-01-13T10:00:00.000Z');
  assert.equal(freezeEnd('365', NOW).until.toISOString(), '2028-01-10T10:00:00.000Z');
  for (const wrong of [0, 366, -1, 1.5, '2.5', 'abc', '1e2', {}, [3], true]) assert.ok(freezeEnd(wrong, NOW).error, String(wrong));
  // The open freeze reads as it always did.
  assert.equal(frozenMessage('سبب للتجربة'), 'تم تجميد حسابك. السبب: سبب للتجربة. للاستفسار تواصل مع فريق الدعم.');
  assert.match(frozenMessage('سبب للتجربة', new Date('2027-01-13T10:00:00Z')), /لحد .*13\/01\/2027/);
});
