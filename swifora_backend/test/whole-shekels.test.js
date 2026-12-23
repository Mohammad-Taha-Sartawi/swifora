// Paying in whole shekels (the owner, 2026-12-23): the agorot stay owed for
// next time, and a rest under one shekel is never chased.
const test = require('node:test');
const assert = require('node:assert/strict');
const { isWorthAsking, payableOf, settlesDue } = require('../src/services/wholeShekels');
const { adjustmentAfterPayment, adjustmentForDue, splitCommission } = require('../src/services/commissionLedger');

test('a payment goes down to a whole shekel', () => {
  assert.equal(payableOf(48.84), 48);
  assert.equal(payableOf(48), 48);
  assert.equal(payableOf(0.99), 0);
  assert.equal(payableOf(-5.5), 0);
  // 28.999999999999996 is 29.00, not 28.
  assert.equal(payableOf(0.29 * 100), 29);
});

test('under one shekel is not asked for, and settles a payment', () => {
  assert.equal(isWorthAsking(0.99), false);
  assert.equal(isWorthAsking(1), true);
  assert.equal(settlesDue(48.84, 48), true);
  assert.equal(settlesDue(48.84, 47), false);
  assert.equal(settlesDue(48.84, 60), true);
  assert.equal(settlesDue(0.5, 0), false);
});

const at = (day) => new Date(Date.UTC(2026, 11, day));
const order = (commission, day) => ({ platformCommission: commission, acceptedAt: at(day), status: 'completed' });

test('after a payment the rest is still owed to the agora, an excess is credit', () => {
  const orders = [order(30.5, 1), order(18.34, 2)];
  const driver = { commissionPaid: false, commissionAdjustment: 0 };
  const due = (amount, extra = []) => {
    const commissionAdjustment = adjustmentAfterPayment([...orders, ...extra], driver, { amount, cutoff: at(3) });
    return splitCommission([...orders, ...extra], {
      commissionPaid: true, commissionPaidAt: at(3), commissionAdjustment,
    }).unpaid + 0;
  };
  assert.equal(due(48), 0.84);
  assert.equal(adjustmentAfterPayment(orders, driver, { amount: 50, cutoff: at(3) }), -1.16);
  // An order taken after the cutoff counts by itself, once.
  assert.equal(due(48, [order(5, 4)]), 5.84);
});

test('a typed due is exact, also for a driver with credit', () => {
  const orders = [order(10, 1)];
  const withCredit = { commissionPaid: false, commissionAdjustment: -25 };
  const commissionAdjustment = adjustmentForDue(orders, withCredit, 7);
  assert.equal(splitCommission(orders, { ...withCredit, commissionAdjustment }).unpaid, 7);
});
