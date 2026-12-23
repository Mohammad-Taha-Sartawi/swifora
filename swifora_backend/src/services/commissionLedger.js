const LEGACY_SETTLED_CUTOFF = new Date('9999-12-31T23:59:59.999Z');
const DAWN_OF_TIME = new Date(0);

/**
 * Returns the moment before which commission is considered settled.
 *
 * - `commissionPaidAt` is the authoritative last payment time.
 * - Legacy `commissionPaid: true` without a timestamp means all existing
 *   commissions were settled (kept for older accounts).
 * - Otherwise no commission has ever been paid.
 */
function commissionCutoff(user) {
  if (!user) {
    return DAWN_OF_TIME;
  }

  if (user.commissionPaidAt) {
    return new Date(user.commissionPaidAt);
  }

  return user.commissionPaid === true ? LEGACY_SETTLED_CUTOFF : DAWN_OF_TIME;
}

function commissionDueAt(order) {
  return order?.commissionBookedAt
    || order?.acceptedAt
    || order?.completedAt
    || order?.createdAt
    || null;
}

function isCommissionDue(order, user) {
  const dueAt = commissionDueAt(order);

  if (!dueAt) {
    return true;
  }

  return new Date(dueAt) > commissionCutoff(user);
}

/**
 * Splits platform commission into unpaid (due now) and paid (settled by the
 * driver's last payment) amounts.
 */
function splitCommission(
  orders,
  user,
  { includeAdjustment = true } = {},
) {
  const { unpaid, paid } = rawSplit(orders, user, { includeAdjustment });
  return { unpaid: Math.max(0, unpaid), paid };
}

/**
 * What the driver owes before it is shown: below zero when what customers'
 * debts paid back to him (insuranceDue) is more than the rest. A full
 * payment keeps that much as a credit (insuranceCreditAfterPayment).
 */
function rawSplit(orders, user, { includeAdjustment = true } = {}) {
  const cutoff = commissionCutoff(user);
  let unpaid =
    includeAdjustment
      ? (Number(user?.commissionAdjustment) || 0) + (Number(user?.insuranceDue) || 0)
      : 0;
  let paid = 0;

  for (const order of orders || []) {
    const amount = Number(order.platformCommission) || 0;
    const dueAt = commissionDueAt(order);

    if (!dueAt || new Date(dueAt) > cutoff) {
      unpaid += amount;
    } else {
      paid += amount;
    }
  }

  return {
    unpaid: Math.round(unpaid * 100) / 100,
    paid: Math.round(paid * 100) / 100,
  };
}

/**
 * The driver's insurance after a full payment of everything due up to
 * [cutoff] (now by default): 0 when he owed something (he paid it), or what
 * he is still owed (below zero), so a credit is never lost.
 */
function insuranceCreditAfterPayment(orders, user, cutoff = null) {
  const before = rawSplit(orders, user).unpaid;
  if (!cutoff) return Math.min(0, before);
  // Only the commission up to [cutoff] is settled; later orders stay due.
  const later = rawSplit(orders, {
    commissionPaid: true,
    commissionPaidAt: cutoff,
    commissionResetAt: null,
  }, { includeAdjustment: false }).unpaid;
  return Math.min(0, Math.round((before - later) * 100) / 100);
}

/**
 * The commissionAdjustment that leaves the driver owing exactly [amount]
 * less than now, once the commission up to [cutoff] is marked paid and his
 * insurance is [insuranceDue]: what the payment did not cover stays owed
 * (above zero), what it paid too much is his credit (below zero).
 */
function adjustmentAfterPayment(orders, user, { amount, cutoff, insuranceDue = 0 }) {
  const before = rawSplit(orders, user).unpaid;
  const later = rawSplit(orders, {
    commissionPaid: true,
    commissionPaidAt: cutoff,
    commissionResetAt: null,
  }, { includeAdjustment: false }).unpaid;
  const left = Math.round((before - amount - later - insuranceDue) * 100) / 100;
  return left === 0 ? 0 : left;
}

/** The commissionAdjustment that makes the driver owe exactly [due] now. */
function adjustmentForDue(orders, user, due) {
  // From the real total, which is below zero for a driver with credit.
  const total = rawSplit(orders, user).unpaid;
  return Math.round(((Number(user?.commissionAdjustment) || 0) + due - total) * 100) / 100;
}

module.exports = {
  LEGACY_SETTLED_CUTOFF,
  adjustmentAfterPayment,
  adjustmentForDue,
  commissionCutoff,
  commissionDueAt,
  insuranceCreditAfterPayment,
  isCommissionDue,
  splitCommission,
};
