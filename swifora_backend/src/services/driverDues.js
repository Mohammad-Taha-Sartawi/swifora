// What the driver owes the platform, line by line (the owner, 2026-12-23:
// «تفاصيل التأمين مع العمولة ليش مش مشروحة»). The app showed one figure
// called commission that also held the order insurance, the subscription and
// what was left from before. The lines always add up to that same figure
// (commissionLedger.splitCommission): whatever is not one of the named parts
// is [other].
const DriverSubscriptionCharge = require('../models/DriverSubscriptionCharge');
const CommissionPayment = require('../models/CommissionPayment');
const InsuranceEntry = require('../models/InsuranceEntry');
const { commissionCutoff, commissionDueAt } = require('./commissionLedger');
const { driverCommissionConfig, getCommissionConfig, getPlanSettings, planOf } = require('./commissionSettings');
const { insuranceSettings } = require('./insurance');
const { isFreeAt } = require('./freeMonth');
const { PARTIAL_METHODS } = require('./paymentMethods');

const round2 = (value) => {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
};

/** The last of these dates, or null. */
function latest(...dates) {
  const times = dates.filter(Boolean).map((date) => new Date(date).getTime()).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)) : null;
}

/**
 * [orders]: every order that booked a commission for [driver] (status
 * accepted, fulfilling or completed), as GET /provider/stats reads them.
 */
async function driverDues(driver, orders, now = new Date()) {
  const cutoff = commissionCutoff(driver);
  const unpaid = (orders || []).filter((order) => {
    const at = commissionDueAt(order);
    return Number(order.platformCommission) > 0 && (!at || new Date(at) > cutoff);
  });
  const booked = round2(unpaid.reduce((sum, order) => sum + Number(order.platformCommission), 0));
  const vat = round2(unpaid.reduce((sum, order) => sum + (Number(order.commissionVat) || 0), 0));

  // Since the last payment (or "تصفير", which leaves the insurance).
  const paidAt = latest(driver.commissionPaidAt);
  const since = latest(driver.commissionPaidAt, driver.commissionResetAt);
  const [charges, partials, entries, general, plans, insurance] = await Promise.all([
    DriverSubscriptionCharge.find({ driverId: driver._id, ...(since ? { bookedAt: { $gt: since } } : {}) })
      .select('amount').lean(),
    CommissionPayment.find({
      driverId: driver._id,
      method: { $in: PARTIAL_METHODS },
      ...(since ? { paidAt: { $gt: since } } : {}),
    }).select('amount').lean(),
    InsuranceEntry.find({
      accountId: driver._id,
      role: 'provider',
      kind: { $in: ['collected', 'compensation', 'charged'] },
      ...(paidAt ? { at: { $gt: paidAt } } : {}),
    }).select('kind amount').lean(),
    getCommissionConfig(),
    getPlanSettings(),
    insuranceSettings(),
  ]);
  const sumOf = (rows) => round2(rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0));

  const adjustment = Number(driver.commissionAdjustment) || 0;
  const insuranceDue = Number(driver.insuranceDue) || 0;
  const subscription = sumOf(charges);
  const partialPaid = sumOf(partials);
  const compensation = sumOf(entries.filter((entry) => entry.kind === 'compensation'));
  // What the team charged him for a customer (written below zero).
  const charged = round2(-sumOf(entries.filter((entry) => entry.kind === 'charged')));
  const collected = entries.filter((entry) => entry.kind === 'collected');
  // Below zero: compensation from before the last payment, still his.
  const held = round2(insuranceDue + compensation - charged);
  const insuranceHeld = Math.max(0, held);
  const other = round2(adjustment - subscription + partialPaid + (held - insuranceHeld));
  const total = round2(booked + adjustment + insuranceDue);
  const free = isFreeAt(driver, now);
  const rate = driverCommissionConfig(driver, general, now);

  return {
    commission: round2(booked - vat),
    commissionOrders: unpaid.length,
    vat,
    vatPercent: vat > 0
      ? round2(unpaid.find((order) => Number(order.commissionVatPercent) > 0)?.commissionVatPercent)
      : 0,
    subscription,
    insurance: insuranceHeld,
    // One taken back with its order (services/orderUndo.js) is below zero.
    insuranceOrders: Math.max(0, collected.reduce((count, entry) => count + (entry.amount < 0 ? -1 : 1), 0)),
    charged,
    compensation,
    partialPaid,
    other,
    total: Math.max(0, total),
    // The platform owes him this much: off his next dues.
    credit: Math.max(0, round2(-total)),
    // How a new order is charged now, for the explanation in the app.
    terms: {
      plan: planOf(driver),
      freeUntil: free ? driver.freeUntil : null,
      commissionType: rate.type,
      commissionValue: rate.value,
      vatPercent: plans.vatPercent,
      subscriptionAmount: plans.subscriptionAmount,
      insuranceFee: insurance.enabled ? insurance.fee : 0,
    },
  };
}

module.exports = { driverDues };
