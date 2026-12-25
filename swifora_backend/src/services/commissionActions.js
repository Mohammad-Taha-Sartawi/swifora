// Undo for the dashboard's commission operations ("paid" and "reset").
//
// Each operation records the driver's commission state before it (and the
// collection cycle) and the state it left. Undo restores the state before,
// newest first: only a driver's latest operation that is not undone yet can
// be undone (after undoing it, the one before becomes undoable), and only
// while the driver's commission is still as the operation left it, so a
// later manual change of the amount due is never silently lost. Orders
// accepted after the operation are not touched.
const mongoose = require('mongoose');
const User = require('../models/User');
const Order = require('../models/Order');
const CommissionPayment = require('../models/CommissionPayment');
const CommissionAction = require('../models/CommissionAction');
const { recordActivity } = require('./accountActivity');
const { voidInvoiceForAction } = require('./driverInvoices');
const { splitCommission } = require('./commissionLedger');
const { executeTransaction } = require('./transaction');
const { createUserNotification } = require('./mobileNotifications');
const { isPostponed } = require('./postponement');
const { movedRate } = require('./billingMonth');

const STATE_CHANGED_MESSAGE = 'تغيّر مستحق هذا السائق بعد هذه العملية (مثلاً تعديل يدوي على المبلغ المستحق)، لذلك لا يمكن التراجع عنها. عدّل المبلغ المستحق يدوياً إن لزم.';

function postponementOf(billing) {
  return {
    postponedUntil: billing.postponedUntil || null,
    postponedFrom: billing.postponedFrom || null,
    postponedAt: billing.postponedAt || null,
    postponedBy: billing.postponedBy || null,
    postponedByName: billing.postponedByName || '',
  };
}

const keptRateOf = (billing) => ({
  lockedRateType: billing.lockedRateType || null,
  lockedRateValue: billing.lockedRateValue ?? null,
  lockedRateUntil: billing.lockedRateUntil || null,
});

function billingSnapshot(driver) {
  const billing = driver?.commissionBilling || {};
  return {
    cycleStartedAt: billing.cycleStartedAt || null,
    cycleEndsAt: billing.cycleEndsAt || null,
    clearedEndsAt: billing.clearedEndsAt || null,
    ...keptRateOf(billing),
    graceEndsAt: billing.graceEndsAt || null,
    frozenAt: billing.frozenAt || null,
    lastReminderAt: billing.lastReminderAt || null,
    availableAtFreeze: billing.availableAtFreeze === true,
    ...postponementOf(billing),
  };
}

function snapshot(driver) {
  return {
    commissionPaid: driver.commissionPaid === true,
    commissionPaidAt: driver.commissionPaidAt || null,
    commissionResetAt: driver.commissionResetAt || null,
    commissionAdjustment: Number(driver.commissionAdjustment) || 0,
    insuranceDue: Number(driver.insuranceDue) || 0,
    commissionExemptions: Number(driver.commissionExemptions) || 0,
    billing: billingSnapshot(driver),
  };
}

/**
 * A query that matches the driver only while their commission state is still
 * the given snapshot. Writing with it makes a payment count once: if another
 * request paid, reset or undid in the meantime, nothing matches. An order let
 * off its commission meanwhile (commissionExemptions.js) also changes what is
 * owed; an operation's saved state has no count of those, and is not held to it.
 */
function commissionStateFilter(state) {
  const adjustment = Number(state.commissionAdjustment) || 0;
  const insurance = Number(state.insuranceDue) || 0;
  const exemptions = state.commissionExemptions;
  return {
    commissionPaid: state.commissionPaid === true ? true : { $ne: true },
    commissionPaidAt: state.commissionPaidAt || null,
    commissionResetAt: state.commissionResetAt || null,
    commissionAdjustment: adjustment === 0 ? { $in: [0, null] } : adjustment,
    insuranceDue: insurance === 0 ? { $in: [0, null] } : insurance,
    ...(exemptions === undefined ? {} : { commissionExemptions: exemptions || { $in: [0, null] } }),
  };
}

function validId(id) {
  return mongoose.isValidObjectId(id) ? id : null;
}

async function recordAction(fields) {
  return CommissionAction.create({
    ...fields,
    createdBy: validId(fields.createdBy),
  });
}

/** The driver's latest operation that can still be undone, or null. */
async function latestUndoableAction(driverId) {
  if (!mongoose.isValidObjectId(driverId)) return null;
  return CommissionAction.findOne({ driverId, undoneAt: null })
    .sort({ at: -1, _id: -1 })
    .lean();
}

/** Public shape for the dashboard. */
function actionSummary(action) {
  if (!action) return null;
  return {
    id: action._id.toString(),
    type: action.type,
    amount: action.amount || 0,
    at: action.at,
    batchId: action.batchId || null,
    orders: Array.isArray(action.orders) ? action.orders.length : 0,
    payVia: action.payVia || '',
    note: action.note || '',
  };
}

class CommissionUndoError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

// Thrown inside the undo transaction to roll it back.
class StateChanged extends Error {}

/**
 * The per-order amount kept for the month that comes back: the one it had
 * before the operation, else the one kept since goes back with its end.
 */
function restoredRate(before, billing, now) {
  if (!before.lockedRateUntil || new Date(before.lockedRateUntil) <= now) {
    return movedRate('commissionBilling', billing, before.cycleEndsAt);
  }
  return Object.fromEntries(Object.entries(keptRateOf(before))
    .map(([field, value]) => [`commissionBilling.${field}`, value]));
}

/**
 * $set fields that put the driver's collection cycle back as it was before
 * the operation (the operation started a new one and lifted any freeze).
 * Nothing when the operation kept no cycle (older ones), the cycle had not
 * started, collection is off now, or the driver is frozen again since. A
 * time to pay that has passed meanwhile is not put back: the next sweep
 * tells him again, with the full days. A month brought nearer since (his
 * free days ended early) stays where it is, and so does a freeze put off
 * since: undoing a payment does not take back the days he was given.
 */
function billingRestore(before, driver, now = new Date()) {
  const billing = driver?.commissionBilling || {};
  if (!before || !before.cycleEndsAt || billing.enabled !== true || billing.frozenAt) {
    return { set: {}, refrozen: false };
  }
  const passed = Boolean(before.graceEndsAt) && !before.frozenAt && new Date(before.graceEndsAt) <= now;
  const nearer = Boolean(billing.cycleEndsAt) && new Date(billing.cycleEndsAt) > now
    && new Date(billing.cycleEndsAt) < new Date(before.cycleEndsAt);
  const cycle = {
    ...(nearer ? {} : {
      'commissionBilling.cycleStartedAt': before.cycleStartedAt || null,
      'commissionBilling.cycleEndsAt': before.cycleEndsAt,
      'commissionBilling.clearedEndsAt': before.clearedEndsAt || null,
      ...restoredRate(before, billing, now),
    }),
  };
  if (isPostponed(billing, now)
    && new Date(billing.postponedAt).getTime() !== new Date(before.postponedAt || 0).getTime()) {
    return { set: cycle, refrozen: false };
  }
  const postponement = Object.entries(postponementOf(before))
    .map(([field, value]) => [`commissionBilling.${field}`, value]);
  const set = {
    ...cycle,
    ...Object.fromEntries(postponement),
    'commissionBilling.graceEndsAt': passed ? null : (before.graceEndsAt || null),
    'commissionBilling.frozenAt': before.frozenAt || null,
    'commissionBilling.lastReminderAt': passed ? null : (before.lastReminderAt || null),
  };
  if (before.frozenAt) {
    // Frozen again: not available until the payment is confirmed, and back
    // to the driver's current availability when unfrozen.
    set['commissionBilling.availableAtFreeze'] = driver.isAvailable !== false;
    set.isAvailable = false;
  }
  return { set, refrozen: Boolean(before.frozenAt) };
}

/**
 * Undoes [actionId]. Throws CommissionUndoError when it is not the
 * driver's latest operation, was already undone, or the driver's
 * commission changed since.
 */
async function undoCommissionAction(actionId, adminId, { io = null } = {}) {
  const result = await undoCommissionActionOnly(actionId, adminId);
  // The payment's invoice no longer stands; the statement keeps both moves.
  if (result.type === 'payment') await voidInvoiceForAction(actionId, adminId);
  await recordActivity([
    {
      type: 'commission_undone',
      by: 'admin',
      adminId,
      providerId: result.driverId,
      amount: result.amount,
      reason: result.type,
      refId: actionId,
    },
    result.refrozen && {
      type: 'billing_frozen',
      by: 'admin',
      adminId,
      providerId: result.driverId,
      amount: result.due,
      reason: 'commission_undone',
      refId: actionId,
    },
  ]);
  if (result.refrozen) {
    // Loaded here: commissionBilling requires this module.
    const { frozenNotice } = require('./commissionBilling');
    await createUserNotification({
      io,
      userId: result.driverId,
      ...frozenNotice(result.due),
      pinned: true,
    }).catch(() => {});
  }
  const { due, ...summary } = result;
  return summary;
}

async function undoCommissionActionOnly(actionId, adminId) {
  if (!mongoose.isValidObjectId(actionId)) {
    throw new CommissionUndoError('العملية غير موجودة', 404);
  }
  const action = await CommissionAction.findById(actionId).lean();
  if (!action) throw new CommissionUndoError('العملية غير موجودة', 404);
  if (action.undoneAt) throw new CommissionUndoError('تم التراجع عن هذه العملية مسبقاً.');

  const latest = await latestUndoableAction(action.driverId);
  if (!latest || latest._id.toString() !== action._id.toString()) {
    throw new CommissionUndoError('يمكن التراجع عن آخر عملية على عمولة السائق فقط.');
  }

  const driver = await User.findById(action.driverId)
    .select('commissionBilling isAvailable')
    .lean();
  if (!driver) throw new CommissionUndoError('السائق غير موجود', 404);

  // Only while the driver's commission is as the operation left it.
  const asLeft = {
    _id: action.driverId,
    ...(action.after ? commissionStateFilter(action.after) : {}),
  };
  if (action.after && !(await User.exists(asLeft))) {
    throw new CommissionUndoError(STATE_CHANGED_MESSAGE);
  }
  const billing = billingRestore(action.previous?.billing, driver);
  if (billing.refrozen) asLeft['commissionBilling.frozenAt'] = null;
  const previous = {
    commissionPaid: action.previous?.commissionPaid === true,
    commissionPaidAt: action.previous?.commissionPaidAt || null,
    commissionResetAt: action.previous?.commissionResetAt || null,
    commissionAdjustment: Number(action.previous?.commissionAdjustment) || 0,
    insuranceDue: Number(action.previous?.insuranceDue) || 0,
  };

  // One transaction: the claim (two clicks cannot undo it twice), the
  // orders, the payment and the driver, or nothing.
  let ordersRestored = 0;
  try {
    await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        ordersRestored = 0;
        const claimed = await CommissionAction.findOneAndUpdate(
          { _id: action._id, undoneAt: null },
          { $set: { undoneAt: new Date(), undoneBy: validId(adminId) } },
          { returnDocument: 'after', session },
        ).lean();
        if (!claimed) throw new CommissionUndoError('تم التراجع عن هذه العملية مسبقاً.');

        if (action.type === 'reset' && action.orders.length > 0) {
          // Give the platform its commission back on exactly those orders.
          const result = await Order.bulkWrite(action.orders.map((entry) => ({
            updateOne: {
              filter: {
                _id: entry.orderId,
                // Another driver may have the order since.
                providerId: action.driverId,
                platformCommission: 0,
                commissionWaivedAt: action.at,
              },
              update: [{
                $set: {
                  platformCommission: entry.amount,
                  providerEarning: { $subtract: ['$providerEarning', entry.amount] },
                  commissionWaivedAt: null,
                },
              }],
            },
          })), { session });
          ordersRestored = result.modifiedCount || 0;
        }
        if (action.type === 'payment' && action.paymentId) {
          await CommissionPayment.deleteOne({ _id: action.paymentId }, { session });
        }

        const restored = await User.updateOne(
          asLeft,
          { $set: { ...previous, ...billing.set } },
          { session },
        );
        if (restored.matchedCount === 0) throw new StateChanged();
      },
    });
  } catch (err) {
    if (err instanceof StateChanged) throw new CommissionUndoError(STATE_CHANGED_MESSAGE);
    throw err;
  }

  // Frozen again: what the driver owes now, for the notice.
  let due = 0;
  if (billing.refrozen) {
    const orders = await Order.find({
      providerId: action.driverId,
      status: { $in: ['accepted', 'fulfilling', 'completed'] },
    })
      .select('platformCommission acceptedAt commissionBookedAt completedAt createdAt')
      .lean();
    due = splitCommission(orders, previous).unpaid;
  }

  return {
    type: action.type,
    amount: action.amount || 0,
    driverId: action.driverId.toString(),
    ordersRestored,
    refrozen: billing.refrozen,
    due,
  };
}

/**
 * Undoes a "reset all": every driver whose latest operation is still the
 * one from [batchId]. Returns how many were undone and skipped.
 */
async function undoResetBatch(batchId, adminId, { io = null } = {}) {
  if (typeof batchId !== 'string' || !batchId) {
    throw new CommissionUndoError('العملية غير موجودة', 404);
  }
  const actions = await CommissionAction.find({ batchId, undoneAt: null }).lean();
  let undone = 0;
  let skipped = 0;
  let amount = 0;
  for (const action of actions) {
    try {
      const result = await undoCommissionAction(action._id, adminId, { io });
      undone += 1;
      amount += result.amount;
    } catch (err) {
      if (!(err instanceof CommissionUndoError)) throw err;
      skipped += 1;
    }
  }
  return { undone, skipped, amount: Math.round(amount * 100) / 100 };
}

/** The latest "reset all" that still has something to undo, or null. */
async function latestUndoableBatch() {
  const latest = await CommissionAction.findOne({ batchId: { $ne: null } })
    .sort({ at: -1 })
    .lean();
  if (!latest) return null;
  const pending = await CommissionAction.find({ batchId: latest.batchId, undoneAt: null })
    .select('driverId amount')
    .lean();
  if (pending.length === 0) return null;
  return {
    batchId: latest.batchId,
    at: latest.at,
    drivers: pending.length,
    amount: Math.round(pending.reduce((sum, a) => sum + (a.amount || 0), 0) * 100) / 100,
  };
}

module.exports = {
  billingRestore,
  billingSnapshot,
  snapshot,
  commissionStateFilter,
  recordAction,
  latestUndoableAction,
  actionSummary,
  undoCommissionAction,
  undoResetBatch,
  latestUndoableBatch,
  CommissionUndoError,
};
