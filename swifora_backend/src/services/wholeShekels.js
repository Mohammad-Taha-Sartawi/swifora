// Paying in whole shekels (the owner, 2026-12-23): what is owed is kept to
// the agora, but nobody hands over agorot. A payment of "all that is due"
// goes down to a whole shekel, and the agorot stay owed for next time. A
// rest under one shekel is never chased: no notice, no freeze, and it never
// blocks a change of plan or the deletion of an account.
const cents = (value) => Math.round((Number(value) || 0) * 100);

/** The whole shekels to hand over now for [due] (0 when under one). */
function payableOf(due) {
  return Math.max(0, Math.floor(cents(due) / 100));
}

/** Whether [due] is enough to ask for: one shekel or more. */
function isWorthAsking(due) {
  return cents(due) >= 100;
}

/** Whether paying [paid] settles [due]: under one shekel is left. */
function settlesDue(due, paid) {
  return cents(paid) > 0 && cents(due) - cents(paid) < 100;
}

module.exports = { payableOf, isWorthAsking, settlesDue };
