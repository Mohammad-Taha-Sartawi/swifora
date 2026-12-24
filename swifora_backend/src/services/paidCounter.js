// «إجمالي العمولات المدفوعة» on the dashboard's commissions page, and its
// «ابدأ العدّ من صفر» (owner, 2026-12-23). See models/PaidCounter.js.
const mongoose = require('mongoose');
const PaidCounter = require('../models/PaidCounter');
const CommissionAction = require('../models/CommissionAction');
const CommissionExemption = require('../models/CommissionExemption');
const { commissionCutoff, commissionDueAt, splitCommission } = require('./commissionLedger');

const KEY = 'drivers';
const CHANGED_MESSAGE = 'تغيّر العدّاد للتو. حدّث الصفحة وجرّب مرة ثانية.';

class PaidCounterError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** What a driver had paid, from the driver or from an action's snapshot. */
function settledState(state) {
  return { until: commissionCutoff(state), adjustment: round2(state?.commissionAdjustment) };
}

const sameState = (a, b) => a.until.getTime() === b.until.getTime() && a.adjustment === b.adjustment;

/** The start the number counts from now, or null: it counts everything. */
async function currentStart() {
  const counter = await PaidCounter.findById(KEY).lean();
  const version = counter?.version || 0;
  const start = counter?.starts?.at(-1) || null;
  if (!start) return { version, start: null, settled: new Map() };

  const settled = new Map(start.settled.map((row) => [
    String(row.driverId),
    { until: new Date(row.until), adjustment: round2(row.adjustment) },
  ]));
  const actionsOf = await CommissionAction.find({ driverId: { $in: start.settled.map((row) => row.driverId) } })
    .select('driverId type at undoneAt previous after')
    .sort({ at: 1, _id: 1 })
    .lean();
  // A payment from before the start that was undone after it: what it covered
  // is owed again, and counts once it is really paid. Undone newest first, so
  // each one leaves the state the one before it left.
  actionsOf.toReversed().forEach((action) => {
    if (action.type !== 'payment' || !action.undoneAt || action.at > start.at) return;
    const key = String(action.driverId);
    if (sameState(settled.get(key), settledState(action.after))) settled.set(key, settledState(action.previous));
  });
  // «تصفير العداد» before the driver's next full payment waived the orders
  // his money was for: nothing of it is left to take off.
  const decided = new Set();
  actionsOf.forEach((action) => {
    const key = String(action.driverId);
    if (action.undoneAt || action.at <= start.at || decided.has(key)) return;
    if (action.type === 'reset') {
      settled.get(key).adjustment = 0;
      decided.add(key);
    } else if (settledState(action.after).until > settledState(action.previous).until) {
      decided.add(key);
    }
  });
  await addCredits({ start, settled, actionsOf, credits: counter.credits || [] });
  return { version, start, settled };
}

/**
 * An order paid before the start, and let off its commission after it
 * (commissionExemptions.js) or cancelled (commissionCredit.js): its money
 * pays for later orders, and it came in before the start. It is taken off
 * once he pays again, and not when «تصفير» took that credit away before.
 */
async function addCredits({ start, settled, actionsOf, credits }) {
  const exempted = await CommissionExemption.find({
    driverId: { $in: [...settled.keys()] }, side: 'driver', active: true, credited: true, at: { $gt: start.at },
  }).select('driverId amount at bookedAt').lean();
  const cancelled = credits.filter((row) => row.at > start.at);
  [...exempted, ...cancelled].forEach((row) => {
    const before = settled.get(String(row.driverId));
    if (!before || row.bookedAt > before.until) return;
    const next = actionsOf.find((action) => String(action.driverId) === String(row.driverId)
      && !action.undoneAt && action.at > row.at
      && (action.type === 'reset' || settledState(action.after).until > settledState(action.previous).until));
    if (next?.type === 'payment') before.credits = round2((before.credits || 0) + row.amount);
  });
}

/** The part of the driver's paid commission that was paid since the start. */
function paidSinceStart(orders, driver, { settled }) {
  const before = settled.get(String(driver._id));
  if (!before) return splitCommission(orders, driver).paid;
  const later = orders.filter((order) => {
    const dueAt = commissionDueAt(order);
    return dueAt && new Date(dueAt) > before.until;
  });
  const alreadyReceived = Math.max(0, -before.adjustment) + (before.credits || 0);
  return Math.max(0, round2(splitCommission(later, driver).paid - alreadyReceived));
}

/** For the page: when the count started and what the number was, or null. */
function startSummary({ version, start }) {
  return start ? { version, at: start.at, amount: start.amount, drivers: start.drivers } : null;
}

/**
 * Counts from zero from now on. [providers]: every driver as read for the
 * sum [amount] of [drivers] drivers, so a payment recorded since is new.
 */
async function startFromZero({ version, providers, amount, drivers, adminId }) {
  if (!(amount > 0)) throw new PaidCounterError('الرقم أصلاً صفر، ما في إشي يتصفّر.');
  const at = new Date();
  const settled = providers
    .map((driver) => ({ driverId: driver._id, ...settledState(driver) }))
    .filter((row) => row.until.getTime() > 0 || row.adjustment < 0)
    // Old accounts marked paid without a date are paid up to now.
    .map((row) => ({ ...row, until: row.until > at ? at : row.until }));
  const start = {
    at,
    by: mongoose.isValidObjectId(adminId) ? adminId : null,
    amount,
    drivers,
    settled,
  };
  try {
    const result = await PaidCounter.updateOne(
      { _id: KEY, version },
      { $push: { starts: start }, $inc: { version: 1 } },
      // The first time there is no document yet.
      { upsert: version === 0 },
    );
    if (!result.matchedCount && !result.upsertedCount) throw new PaidCounterError(CHANGED_MESSAGE);
  } catch (err) {
    if (err?.code === 11000) throw new PaidCounterError(CHANGED_MESSAGE);
    throw err;
  }
  return { at, amount, drivers };
}

/** Drops the last start: the number counts again what it counted before it. */
async function undoStart(version) {
  if (!Number.isInteger(version) || version < 1) throw new PaidCounterError(CHANGED_MESSAGE);
  const before = await PaidCounter.findOneAndUpdate(
    { _id: KEY, version, 'starts.0': { $exists: true } },
    { $pop: { starts: 1 }, $inc: { version: 1 } },
    { returnDocument: 'before' },
  ).lean();
  if (!before) throw new PaidCounterError(CHANGED_MESSAGE);
  const start = before.starts.at(-1);
  return { at: start.at, amount: start.amount, drivers: start.drivers };
}

module.exports = {
  PaidCounterError,
  currentStart,
  paidSinceStart,
  startFromZero,
  startSummary,
  undoStart,
};
