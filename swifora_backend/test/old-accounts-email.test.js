// Who counts as an old account that has not confirmed its email, and the
// owner's day (services/oldAccountsEmail.js). No database: the day is read
// from the cache, which is empty here.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  deadlineInput,
  deadlinePassed,
  emailStateFields,
  emailStateOf,
  isOldUnconfirmed,
  oldAccountMustConfirm,
  palestineDayStart,
} = require('../src/services/oldAccountsEmail');

const OLD = { role: 'customer', email: 'a@example.com' };

test('an old account is one never asked and never proved', () => {
  assert.equal(isOldUnconfirmed(OLD), true);
  assert.equal(isOldUnconfirmed({ ...OLD, role: 'provider' }), true);
  assert.equal(isOldUnconfirmed({ ...OLD, role: 'store' }), true);
  assert.equal(isOldUnconfirmed({ ...OLD, verified: true }), false, 'the link or a recovery code proved it');
  assert.equal(isOldUnconfirmed({ ...OLD, googleId: 'g' }), false, 'Google proved it');
  assert.equal(isOldUnconfirmed({ ...OLD, appleId: 'a' }), false, 'Apple proved it');
  assert.equal(isOldUnconfirmed({ ...OLD, emailVerificationRequired: true }), false, 'a new account has its own rule');
  assert.equal(isOldUnconfirmed({ ...OLD, role: 'admin' }), false);
  assert.equal(isOldUnconfirmed(null), false);
});

test('the three states the dashboard shows', () => {
  assert.equal(emailStateOf(OLD), 'old');
  assert.equal(emailStateOf({ ...OLD, emailVerificationRequired: true }), 'waiting');
  assert.equal(emailStateOf({ ...OLD, emailVerificationRequired: true, verified: true }), 'confirmed');
  assert.equal(emailStateOf({ ...OLD, verified: true }), 'confirmed');
});

test('with no day set, an old account is asked kindly and never held', () => {
  assert.deepEqual(emailStateFields(OLD), {
    emailVerificationPending: false,
    emailConfirmationSuggested: true,
    emailConfirmationDeadline: null,
  });
  assert.equal(oldAccountMustConfirm(OLD), false);
  assert.deepEqual(emailStateFields({ ...OLD, emailVerificationRequired: true }), {
    emailVerificationPending: true,
    emailConfirmationSuggested: false,
    emailConfirmationDeadline: null,
  });
  assert.equal(emailStateFields({ ...OLD, verified: true }).emailConfirmationSuggested, false);
});

test('the day has passed only from its first moment', () => {
  const day = new Date('2027-01-09T22:00:00Z');
  assert.equal(deadlinePassed(day.getTime() - 1, day), false);
  assert.equal(deadlinePassed(day.getTime(), day), true);
  assert.equal(deadlinePassed(Date.now(), null), false);
});

test('a day starts at midnight in Palestine, summer or winter', () => {
  assert.equal(palestineDayStart(2027, 1, 10).toISOString(), '2027-01-09T22:00:00.000Z');
  assert.equal(palestineDayStart(2027, 7, 10).toISOString(), '2027-07-09T21:00:00.000Z');
});

test('the owner picks a real day, after today and within a year; or none', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  assert.deepEqual(deadlineInput({ deadline: null }, now), { deadline: null });
  assert.deepEqual(deadlineInput({ deadline: '' }, now), { deadline: null });
  assert.equal(deadlineInput({ deadline: '2027-01-10' }, now).deadline.toISOString(), '2027-01-09T22:00:00.000Z');
  for (const deadline of ['2027-02-30', '10/01/2027', '2027-1-10', 20270110, undefined]) {
    assert.match(deadlineInput({ deadline }, now).error || '', /التاريخ غير صحيح/, String(deadline));
  }
  assert.match(deadlineInput({ deadline: '2026-12-13' }, now).error, /بعد اليوم/);
  assert.match(deadlineInput({ deadline: '2028-01-10' }, now).error, /خلال سنة/);
});

test('paused (EMAIL_VERIFICATION=off): no account is asked or held', () => {
  const saved = process.env.EMAIL_VERIFICATION;
  try {
    process.env.EMAIL_VERIFICATION = 'off';
    const quiet = {
      emailVerificationPending: false,
      emailConfirmationSuggested: false,
      emailConfirmationDeadline: null,
    };
    assert.deepEqual(emailStateFields(OLD), quiet, 'an old account is not asked kindly');
    assert.deepEqual(emailStateFields({ ...OLD, emailVerificationRequired: true }), quiet, 'a new one is not held');
    assert.equal(oldAccountMustConfirm(OLD, Date.now()), false);
  } finally {
    if (saved === undefined) delete process.env.EMAIL_VERIFICATION;
    else process.env.EMAIL_VERIFICATION = saved;
  }
});
