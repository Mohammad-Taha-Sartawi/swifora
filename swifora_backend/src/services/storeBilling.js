// What each store pays the platform, and collecting it
// (docs/stores/requirements.md items 13 and 14), as for drivers:
//
// - Per store, chosen in the dashboard: nothing, a fixed subscription per
//   cycle, or a commission on every order (a percentage of the goods price
//   or a fixed amount per order).
// - What the store owes is its ledger (StoreBillingEntry): commissions
//   booked when the customer agrees to the store's price, as a driver's is
//   when the customer accepts the driver's offer (taken off again when the
//   delivery is then cancelled or the goods come back), the subscription
//   of each cycle that ended, the team's adjustments, minus payments.
// - Collection (on per store): a month is the calendar month in Palestine
//   (the owner, 2026-12-24; services/billingMonth.js). In its last
//   GRACE_DAYS days a store that owes something is told to pay before it
//   ends; on day 1 of the next month an unpaid one is frozen: closed, it
//   cannot open, customers see it closed. Orders it already has are
//   finished as usual.
// - A payment: an 8-digit code from the dashboard typed in the store's app,
//   or recorded in the dashboard. A full one settles everything, unfreezes
//   the store (open again if it was), and the month goes on; a partial one
//   gives a store that was due or frozen some days for the rest. Each
//   payment issues an invoice of what it settled.
// - The monthly subscription (the owner, 2026-12-10) runs in calendar
//   months, whatever happens: open, closed, frozen, or the stores switched
//   off. Each month is charged when it starts (the first one for the days
//   left in it) and is due by its end: the warning in its last days, then
//   frozen until it is paid; the months go on meanwhile, until the
//   store pays or the team settles with it. A payment never moves the
//   months. With nothing owed the store may change plan at once.
// - A payment takes whole shekels; the agorot stay owed for next time, and
//   less than one shekel is never chased (services/wholeShekels.js).
const mongoose = require('mongoose');
const crypto = require('crypto');
const Store = require('../models/Store');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const StorePaymentCode = require('../models/StorePaymentCode');
const StoreInvoice = require('../models/StoreInvoice');
const Counter = require('../models/Counter');
const User = require('../models/User');
const StoreOrder = require('../models/StoreOrder');
const Order = require('../models/Order');
const { createUserNotification } = require('./mobileNotifications');
const { PLAN_CYCLE_DAYS, getPlanSettings, normalizePlan, rateOfMonth, vatOf } = require('./commissionSettings');
const { CLOSED_BY_STORE, isStoreDelivery } = require('./storePickup');
const { companyView, getCompanyDetails } = require('./companyDetails');
const { bookStoreInsurance, voidStoreInsurance, goodsKeptByDriver } = require('./insurance');
const { takeCodeTry, lockCodeTries, giveBackCodeTry } = require('./codeTries');
const { isFreeAt, paidPart } = require('./freeMonth');
const { codeExpiry, codeHours } = require('./paymentCodeHours');
const { payableOf, isWorthAsking, settlesDue } = require('./wholeShekels');
const {
  WARNING_DAYS,
  addDays,
  firstPeriod,
  formatDeadline,
  inWarning,
  instalmentDeadline,
  isCalendar,
  isCleared,
  isMonthStart,
  lastMoment,
  monthEndFrom,
  newMonthStart,
  openPeriod,
  payDeadline,
  periodPrice,
} = require('./billingMonth');
const { billingSnapshot } = require('./commissionActions');
const { clearPostponement, deadlineFields, postponementAfterPayment, postponementView } = require('./postponement');
const { remainingStops } = require('./remainingStops');
const { noteProblem } = require('./serverProblems');

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS = WARNING_DAYS;
const DEFAULT_CYCLE_DAYS = 30;
const MIN_CYCLE_DAYS = 1;
const MAX_CYCLE_DAYS = 365;
const CODE_LENGTH = 8;
const MAX_CODE_FAILURES = 5;
const CODE_LOCK_MS = 60 * 60 * 1000;
const REMINDER_INTERVAL_MS = DAY_MS;
const MAX_PARTIAL_GRACE_DAYS = 30;
const MAX_AMOUNT = 100000;
const MAX_PERCENT = 100;
const PLANS = Object.freeze(['none', 'subscription', 'commission']);

class StoreBillingError extends Error {
  constructor(code, status, message, extra = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

const cents = (value) => Math.round(Number(value) * 100);

/** A whole number of days in range, or null. */
function normalizeCycleDays(value) {
  const days = Number(value);
  return Number.isInteger(days) && days >= MIN_CYCLE_DAYS && days <= MAX_CYCLE_DAYS ? days : null;
}

/** A positive amount in shekels (two decimals) up to [max], or null. */
function amountOf(value, { max = MAX_AMOUNT, allowZero = false } = {}) {
  const number = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) return null;
  const rounded = round2(number);
  if (rounded < 0 || (!allowZero && rounded === 0) || rounded > max) return null;
  return rounded;
}

function billingOf(store) {
  return store?.billing || {};
}

/** The store's plan as the app and the dashboard show it. */
function planView(store) {
  const billing = billingOf(store);
  const plan = PLANS.includes(billing.plan) ? billing.plan : 'none';
  return {
    plan,
    subscriptionAmount: plan === 'subscription' ? round2(billing.subscriptionAmount) : null,
    commissionType: plan === 'commission' ? (billing.commissionType === 'fixed' ? 'fixed' : 'percent') : null,
    commissionValue: plan === 'commission' ? round2(billing.commissionValue) : null,
  };
}

/** The platform's share of an order of [goodsPrice] under [store]'s plan. */
function commissionFor(store, goodsPrice) {
  const plan = planView(store);
  if (plan.plan !== 'commission' || !(plan.commissionValue > 0)) return 0;
  const price = round2(goodsPrice);
  const share = plan.commissionType === 'fixed'
    ? plan.commissionValue
    : round2((price * plan.commissionValue) / 100);
  return Math.min(round2(share), price);
}

/** off, cycle, grace or frozen. */
function billingStage(store) {
  const billing = billingOf(store);
  if (billing.frozenAt) return 'frozen';
  if (billing.enabled !== true) return 'off';
  if (billing.graceEndsAt) return 'grace';
  return 'cycle';
}

/** What the store owes now: the sum of its lines not voided. */
async function balanceOf(storeId) {
  const [row] = await StoreBillingEntry.aggregate([
    { $match: { storeId, voidedAt: null } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return round2(row?.total || 0);
}

/** The billing state the app and the dashboard read. */
function billingState(store, now = new Date()) {
  const billing = billingOf(store);
  const stage = billingStage(store);
  const locked = billing.codeLockedUntil && new Date(billing.codeLockedUntil) > now;
  return {
    ...planView(store),
    // The plan as the app names it, and a move waiting for the cycle's end.
    appPlan: storeAppPlan(store),
    pendingPlan: billing.pendingPlan === 'commission' ? 'per_order' : null,
    enabled: billing.enabled === true,
    stage,
    cycleDays: billing.cycleDays || DEFAULT_CYCLE_DAYS,
    cycleStartedAt: billing.cycleStartedAt || null,
    cycleEndsAt: lastMoment(billing.cycleEndsAt),
    graceEndsAt: lastMoment(billing.graceEndsAt),
    graceDays: GRACE_DAYS,
    frozen: stage === 'frozen',
    frozenAt: billing.frozenAt || null,
    codeLockedUntil: locked ? billing.codeLockedUntil : null,
  };
}

function cycleDaysOf(store) {
  return billingOf(store).cycleDays || DEFAULT_CYCLE_DAYS;
}

// Not [settled]: something of the new month is owed already, so it is asked
// for at this month's end even when it starts in its last days.
function freshCycleFields(store, now, { settled = true } = {}) {
  const period = openPeriod(now, cycleDaysOf(store));
  return {
    'billing.cycleStartedAt': period.cycleStartedAt,
    'billing.cycleEndsAt': period.cycleEndsAt,
    'billing.clearedEndsAt': settled ? period.clearedEndsAt : null,
    'billing.graceEndsAt': null,
    'billing.lastReminderAt': null,
    // A new month: on the general amount of now (as takeGeneralRate).
    'billing.lockedRateUntil': null,
    ...postponementAfterPayment('billing', billingOf(store), settled, now),
  };
}

/** Lifting a freeze: open again if it was open when frozen. */
function unfreezeFields(store) {
  if (!billingOf(store).frozenAt) return {};
  return {
    'billing.frozenAt': null,
    'billing.openAtFreeze': null,
    open: billingOf(store).openAtFreeze === true,
  };
}

/** Whether the time to pay has passed: notified, frozen, or a cycle that just ended. */
function isPastDue(store, now = new Date()) {
  const billing = billingOf(store);
  return Boolean(billing.graceEndsAt || billing.frozenAt)
    || (billing.enabled === true && Boolean(billing.cycleEndsAt) && new Date(billing.cycleEndsAt) <= now);
}

/** A store on the subscription, whose months are running. */
function onSubscription(store) {
  const billing = billingOf(store);
  return billing.plan === 'subscription'
    && billing.enabled === true
    && Boolean(billing.cycleStartedAt)
    && Boolean(billing.cycleEndsAt);
}

/**
 * Whether a payment leaves the cycle as it is: the subscription's months,
 * and a calendar month that is still running.
 */
function keepsCycle(store, now) {
  const billing = billingOf(store);
  return onSubscription(store) || (
    billing.enabled === true
    && isCalendar(cycleDaysOf(store))
    && Boolean(billing.cycleEndsAt)
    && new Date(billing.cycleEndsAt) > now
  );
}

/**
 * $set fields once nothing is due: the month goes on, and when that is in
 * its warning days, what comes until its end waits for the next one (not
 * when only the months before are [settled]: this one is still owed). A
 * month already over, or a cycle in days, starts again.
 */
function cycleAfterPaymentFields(store, now, { settled = true } = {}) {
  if (!keepsCycle(store, now)) return freshCycleFields(store, now, { settled });
  const { cycleEndsAt } = billingOf(store);
  return {
    ...(settled && inWarning(cycleEndsAt, cycleDaysOf(store), now) ? { 'billing.clearedEndsAt': cycleEndsAt } : {}),
    'billing.graceEndsAt': null,
    'billing.lastReminderAt': null,
    ...postponementAfterPayment('billing', billingOf(store), settled, now),
  };
}

/**
 * What has to be paid: all that is owed, except the month the store is in
 * (it is due by its end, so from its warning days): the subscription's
 * charge, or what came since the month before ended.
 */
async function overdueOf(store, now = new Date()) {
  const owed = await balanceOf(store._id);
  if (!(owed > 0)) return owed;
  const billing = billingOf(store);
  // A deadline before the month's end is an instalment's, for the months before.
  const instalment = billing.graceEndsAt && new Date(billing.graceEndsAt) < new Date(billing.cycleEndsAt);
  if (onSubscription(store) && !billing.frozenAt && !instalment && !isCleared(billing)
    && inWarning(billing.cycleEndsAt, cycleDaysOf(store), now)) return owed;
  return earlierDebt(store, owed, now);
}

/** What is left of [owed] from before the month the store is in. */
async function earlierDebt(store, owed, now) {
  const billing = billingOf(store);
  let thisMonth = 0;
  if (onSubscription(store)) {
    const charge = await StoreBillingEntry.findOne({
      storeId: store._id,
      kind: 'subscription',
      periodFrom: billing.cycleStartedAt,
      voidedAt: null,
    }).select('amount').lean();
    thisMonth = (Number(charge?.amount) || 0) + await bookedSince(store._id, new Date(billing.cycleStartedAt));
  } else {
    const newMonth = newMonthStart(billing, now);
    if (newMonth) thisMonth = await bookedSince(store._id, newMonth);
  }
  return Math.max(0, round2(owed - thisMonth));
}

/**
 * Books one subscription month [from, to) for the store, once. A payment
 * code made before it still works, for its own amount: whoever paid on the
 * last evening can type it on day 1. Returns the amount, or 0.
 */
async function bookStoreMonth(storeId, from, to, fullAmount, now = new Date()) {
  if (!(fullAmount > 0)) return 0;
  // The days in the store's free month are not charged (services/freeMonth.js).
  const freeOf = await Store.findById(storeId).select('freeUntil').lean();
  const amount = paidPart(fullAmount, from, to, freeOf?.freeUntil);
  if (!(amount > 0)) return 0;
  try {
    await StoreBillingEntry.create({
      storeId,
      kind: 'subscription',
      amount,
      at: now,
      periodFrom: from,
      periodTo: to,
    });
  } catch (error) {
    if (error?.code === 11000) return 0;
    throw error;
  }
  return amount;
}

/**
 * Charges the subscription month the store is in, once (the owner,
 * 2026-12-10): when it starts, due by its end, whatever the store's state.
 * Returns the amount charged, or 0.
 */
async function chargeStoreSubscription(storeId, { now = new Date() } = {}) {
  const store = await Store.findById(storeId).lean();
  if (!store || !onSubscription(store)) return 0;
  const billing = billingOf(store);
  if (new Date(billing.cycleEndsAt) <= now) return 0; // the sweep rolls it first
  const price = periodPrice(
    round2(billing.subscriptionAmount), billing.cycleStartedAt, billing.cycleEndsAt, cycleDaysOf(store),
  );
  return bookStoreMonth(store._id, billing.cycleStartedAt, billing.cycleEndsAt, price, now);
}

/** Charges every running subscription month not charged yet. */
async function chargeStartedStoreSubscriptions(now = new Date()) {
  const stores = await Store.find({
    'billing.plan': 'subscription',
    'billing.enabled': true,
    'billing.cycleStartedAt': { $ne: null },
    'billing.cycleEndsAt': { $gt: now },
  }).select('billing.cycleStartedAt').lean();
  if (!stores.length) return 0;
  const charged = await StoreBillingEntry.find({
    kind: 'subscription',
    $or: stores.map((store) => ({ storeId: store._id, periodFrom: store.billing.cycleStartedAt })),
  }).select('storeId').lean();
  const done = new Set(charged.map((entry) => String(entry.storeId)));
  let count = 0;
  for (const store of stores) {
    if (done.has(String(store._id))) continue;
    if (await chargeStoreSubscription(store._id, { now }) > 0) count += 1;
  }
  return count;
}

/**
 * The subscription months that ended: the next ones start straight after
 * (every month missed is charged), whatever the store's state. A month that
 * ended unpaid was warned about in its last days, and the sweep freezes
 * now; if it was not (the server was off), the notice starts here, with
 * the full days.
 */
async function rollStoreSubscriptionMonths({ io = null, now = new Date() } = {}) {
  const stores = await Store.find({
    'billing.plan': 'subscription',
    'billing.enabled': true,
    'billing.cycleStartedAt': { $ne: null },
    'billing.cycleEndsAt': { $lte: now },
  }).lean();
  const summary = { rolled: 0, noticed: 0 };
  for (const store of stores) {
    try {
      const billing = billingOf(store);
      const days = cycleDaysOf(store);
      // What was due by the month's end.
      const owed = await balanceOf(store._id);
      const months = [];
      let from = new Date(billing.cycleEndsAt);
      while (from <= now) {
        const period = openPeriod(from, days);
        months.push(period);
        from = period.cycleEndsAt;
      }
      const last = months[months.length - 1];
      const notice = isWorthAsking(owed) && !billing.graceEndsAt && !billing.frozenAt && !isCleared(billing);
      const deadline = deadlineFields('billing', billing, addDays(now, GRACE_DAYS), now);
      const graceEndsAt = deadline['billing.graceEndsAt'];
      const moved = await Store.updateOne(
        { _id: store._id, 'billing.cycleEndsAt': billing.cycleEndsAt },
        {
          $set: {
            'billing.cycleStartedAt': last.cycleStartedAt,
            'billing.cycleEndsAt': last.cycleEndsAt,
            'billing.clearedEndsAt': last.clearedEndsAt,
            ...(notice ? { ...deadline, 'billing.lastReminderAt': now } : {}),
          },
        },
      );
      if (!moved.modifiedCount) continue;
      summary.rolled += 1;
      for (const { cycleStartedAt, cycleEndsAt } of months) {
        const price = periodPrice(round2(billing.subscriptionAmount), cycleStartedAt, cycleEndsAt, days);
        await bookStoreMonth(store._id, cycleStartedAt, cycleEndsAt, price, now);
      }
      if (notice) {
        summary.noticed += 1;
        await notifyStore(io, store, dueNotice(owed, graceEndsAt), { expireAt: graceEndsAt });
      }
    } catch (error) {
      noteProblem(error, { source: 'store subscription' });
      console.error('Store subscription month failed for a store:', error.message);
    }
  }
  return summary;
}

async function notifyStore(io, store, notice, { pinned = true, expireAt = null } = {}) {
  await createUserNotification({
    io,
    userId: store.userId,
    ...notice,
    pinned,
    ...(expireAt ? { expireAt } : {}),
  }).catch((error) => console.error('Store billing notification failed:', error.message));
  if (io) io.to(`user:${store.userId}`).emit('store_billing_changed', {});
}

function dueNotice(amount, graceEndsAt) {
  return {
    type: 'store_billing_due',
    notice: 'store_dues',
    parts: { المبلغ: round2(amount), الموعد: formatDeadline(graceEndsAt) },
  };
}

function frozenNotice(amount) {
  return {
    type: 'store_billing_frozen',
    notice: 'store_dues_frozen',
    parts: { المبلغ: round2(amount) },
  };
}

// ------------------------------------------------------------------
// The ledger
// ------------------------------------------------------------------

/**
 * Books the commission of a store order whose price the customer just
 * agreed to, under the store's plan at that moment. Once per order;
 * nothing for other plans.
 */
async function bookStoreCommission(storeOrder, { now = new Date(), strict = false } = {}) {
  try {
    const store = await Store.findById(storeOrder.storeId).lean();
    // Agreed in the store's free month: nothing (services/freeMonth.js).
    if (isFreeAt(store, storeOrder.agreedAt || now)) return null;
    const share = commissionFor(store, storeOrder.goodsPrice);
    if (!(share > 0)) return null;
    const plan = planView(store);
    // VAT on top of the per-order commission (the owner, 2026-12-09).
    const { vatPercent } = await getPlanSettings();
    const vat = vatOf(share, vatPercent);
    return await StoreBillingEntry.create({
      storeId: store._id,
      kind: 'commission',
      amount: round2(share + vat),
      vat,
      vatPercent: vat > 0 ? vatPercent : 0,
      at: storeOrder.agreedAt || now,
      storeOrderId: storeOrder._id,
      goodsPrice: storeOrder.goodsPrice,
      rateType: plan.commissionType,
      rateValue: plan.commissionValue,
    });
  } catch (error) {
    if (error?.code === 11000) return null;
    console.error('Store commission booking failed:', error.message);
    if (strict) throw error;
    return null;
  }
}

/**
 * What [store] owes for an order it delivers itself at [at]: the general
 * per-order amount, the old one until its month ends when it changed (the
 * owner, 2026-12-18), as { type, value, vatPercent }.
 */
async function ownDeliveryRate(store, at = new Date()) {
  const { perOrder, vatPercent } = await getPlanSettings();
  return { ...rateOfMonth(billingOf(store), perOrder, at), vatPercent };
}

/** What the line of an own delivery in the store's free month says. */
const FREE_MONTH_NOTE = '(مجاني بالشهر المجاني)';

/** Whether an own-delivery [line] is 0 because of the free month: the amount itself may be 0 too. */
const isFreeOwnDelivery = (line) => !(line.amount > 0) && String(line.note || '').includes(FREE_MONTH_NOTE);

/**
 * «بوصّلها أنا» (the owner, 2026-12-25): the store delivers the order
 * itself, and owes the platform what a driver would have: the per-order
 * commission of the drivers' settings (1 ₪ by default, or its percent of the
 * store's delivery price) with VAT on top, whatever the store's plan. In the
 * store's free month the line is still written, at 0, so the store sees it
 * was free. Once per order; nothing for any other order.
 */
async function bookOwnDelivery(storeOrder, { now = new Date(), strict = false } = {}) {
  if (!isStoreDelivery(storeOrder)) return null;
  try {
    const store = await Store.findById(storeOrder.storeId).lean();
    if (!store) return null;
    const at = storeOrder.agreedAt || now;
    const free = isFreeAt(store, at);
    const { vatPercent, ...config } = await ownDeliveryRate(store, new Date(at));
    const fee = round2(storeOrder.storeDeliveryFee);
    const share = free ? 0 : round2(config.type === 'percent' ? (fee * config.value) / 100 : config.value);
    const vat = share > 0 ? vatOf(share, vatPercent) : 0;
    return await StoreBillingEntry.create({
      storeId: store._id,
      kind: 'own_delivery',
      amount: round2(share + vat),
      vat,
      vatPercent: vat > 0 ? vatPercent : 0,
      at,
      storeOrderId: storeOrder._id,
      rateType: config.type === 'percent' ? 'percent' : 'fixed',
      rateValue: round2(config.value),
      note: free
        ? `توصيل بنفسك، طلب #${String(storeOrder._id).slice(-8)} ${FREE_MONTH_NOTE}`
        : `توصيل بنفسك، طلب #${String(storeOrder._id).slice(-8)}`,
    });
  } catch (error) {
    if (error?.code === 11000) return null;
    console.error('Store own delivery booking failed:', error.message);
    if (strict) throw error;
    return null;
  }
}

/**
 * The money of an order the customer just agreed to: the commission and the
 * insurance on it, each once (and «بوصّلها أنا»'s line on the store's own
 * delivery). The order is marked [moneyPending] when it is
 * agreed; if this does not get to the end, services/storeMoneyRepair.js
 * does it again. Never throws; true once it is all booked.
 */
async function bookAgreedOrder(storeOrder, { now = new Date() } = {}) {
  try {
    await bookStoreCommission(storeOrder, { now, strict: true });
    await bookStoreInsurance(storeOrder, { now, strict: true });
    await bookOwnDelivery(storeOrder, { now, strict: true });
    await StoreOrder.updateOne({ _id: storeOrder._id }, { $unset: { moneyPending: 1 } });
    return true;
  } catch (error) {
    console.error('Store order money left for the sweep:', error.message);
    return false;
  }
}

/** A commission line's share of [goodsPrice] with its VAT, at the line's own rate. */
function lineShareOf(entry, goodsPrice) {
  const goods = round2(goodsPrice);
  const share = Math.min(entry.rateType === 'fixed' ? round2(entry.rateValue) : round2((goods * entry.rateValue) / 100), goods);
  return round2(share + vatOf(share, entry.vatPercent || 0));
}

// A line no invoice ever closed. One reopened by the undo of its payment
// (services/storePaymentUndo.js) may have price differences in other lines.
const neverInvoiced = Object.freeze({ invoiceId: null, reopenedAt: null });

/** The VAT inside [total] at a line's percent. */
function vatInside(entry, total) {
  return round2(total - total / (1 + (Number(entry.vatPercent) || 0) / 100));
}

/**
 * What the order of [entry] cost the store in all: at its last price
 * [goodsPrice], when the price changed after the line was paid (the
 * difference was its own line). { amount, vat }, the VAT inside the amount.
 */
function commissionOfOrder(entry, goodsPrice) {
  const amount = entry.rateType && entry.rateValue > 0 && goodsPrice != null
    ? lineShareOf(entry, goodsPrice)
    : round2(entry.amount);
  return { amount, vat: vatInside(entry, amount) };
}

/**
 * The order was not sold after all: its commission is taken off. A line not
 * paid yet is voided; one already paid on an invoice is given back once, as
 * a credit line on the store's account (full-app review, 2026-12-09: the
 * store used to keep paying for an order that never happened). Never throws.
 */
async function voidStoreCommission(storeOrderId, reason, { now = new Date() } = {}) {
  // The store would not take the goods back: the driver paid for them and
  // keeps them, so it was a sale for the store, which still owes its
  // commission and the insurance (the owner, 2026-12-13). Only the store
  // confirming it got them back (goods_returned) voids them then.
  if (reason !== 'goods_returned' && (
    await goodsKeptByDriver(storeOrderId)
    || await StoreOrder.exists({ _id: storeOrderId, returnRefusedAt: { $ne: null } })
  )) return;
  // The insurance on its goods goes with it (services/insurance.js), and
  // the store's own delivery line (it did not deliver it).
  await voidStoreInsurance(storeOrderId, reason, { now });
  await voidOwnDelivery(storeOrderId, reason, { now });
  try {
    const voided = await StoreBillingEntry.updateOne(
      { storeOrderId, kind: 'commission', voidedAt: null, creditedAt: null, ...neverInvoiced },
      { $set: { voidedAt: now, voidReason: reason } },
    );
    if (voided.modifiedCount > 0) return;
    const entry = await StoreBillingEntry.findOneAndUpdate(
      { storeOrderId, kind: 'commission', voidedAt: null, creditedAt: null },
      { $set: { creditedAt: now, voidReason: reason } },
      { returnDocument: 'after' },
    ).lean();
    if (!entry) return;
    const storeOrder = await StoreOrder.findById(storeOrderId).select('goodsPrice').lean();
    const { amount, vat } = commissionOfOrder(entry, storeOrder?.goodsPrice);
    if (!(amount > 0)) return;
    await StoreBillingEntry.create({
      storeId: entry.storeId,
      kind: 'adjustment',
      amount: -amount,
      vat: -vat,
      vatPercent: entry.vatPercent || 0,
      at: now,
      storeOrderId: null,
      note: `إرجاع عمولة طلب #${String(storeOrderId).slice(-8)} لم يتم (دُفعت سابقاً)`,
    });
  } catch (error) {
    console.error('Store commission void failed:', error.message);
  }
}

/**
 * The store's own delivery line of an order that was not delivered: voided,
 * or given back once as a credit line when an invoice already settled it.
 * Never throws.
 */
async function voidOwnDelivery(storeOrderId, reason, { now = new Date() } = {}) {
  try {
    const voided = await StoreBillingEntry.updateOne(
      // Given back already (and its payment then undone): not again.
      { storeOrderId, kind: 'own_delivery', voidedAt: null, creditedAt: null, invoiceId: null },
      { $set: { voidedAt: now, voidReason: reason } },
    );
    if (voided.modifiedCount > 0) return;
    const entry = await StoreBillingEntry.findOneAndUpdate(
      { storeOrderId, kind: 'own_delivery', voidedAt: null, invoiceId: { $ne: null }, creditedAt: null },
      { $set: { creditedAt: now, voidReason: reason } },
      { returnDocument: 'after' },
    ).lean();
    if (!entry || !(entry.amount > 0)) return;
    await StoreBillingEntry.create({
      storeId: entry.storeId,
      kind: 'adjustment',
      amount: -round2(entry.amount),
      vat: -round2(entry.vat),
      vatPercent: entry.vatPercent || 0,
      at: now,
      note: `إرجاع توصيل بنفسك، طلب #${String(storeOrderId).slice(-8)} لم يتم (دُفع سابقاً)`,
    });
  } catch (error) {
    console.error('Store own delivery void failed:', error.message);
  }
}

/**
 * Which of [storeOrderIds] still have a commission, an insurance or an own
 * delivery line the store owes: not voided, and not given back after an
 * invoice. One query per kind, so each uses that kind's partial index.
 */
async function ordersWithOwedLines(storeOrderIds) {
  if (!storeOrderIds.length) return [];
  const owed = { storeOrderId: { $in: storeOrderIds }, voidedAt: null, creditedAt: null };
  const [commission, insurance, ownDelivery] = await Promise.all([
    StoreBillingEntry.distinct('storeOrderId', { ...owed, kind: 'commission' }),
    StoreBillingEntry.distinct('storeOrderId', { ...owed, kind: 'insurance' }),
    StoreBillingEntry.distinct('storeOrderId', { ...owed, kind: 'own_delivery' }),
  ]);
  return [...new Set([...commission, ...insurance, ...ownDelivery].map(String))];
}

/**
 * The customer agreed to a new goods price the store wrote while preparing
 * (the owner, 2026-12-08): the order's commission follows it, at the rate
 * it was booked with. A line not settled yet is changed; one already on an
 * invoice stays, and the difference is added as an adjustment line. Never
 * throws.
 */
async function rebookStoreCommission(storeOrder, { previousPrice = null, now = new Date() } = {}) {
  try {
    const entry = await StoreBillingEntry.findOne({
      storeOrderId: storeOrder._id,
      kind: 'commission',
      voidedAt: null,
    }).lean();
    if (!entry) return await bookStoreCommission(storeOrder, { now });
    if (!entry.rateType || !(entry.rateValue > 0)) return null;
    // The share with the VAT it was booked with.
    const shareOf = (value) => lineShareOf(entry, value);
    const vatIn = (total) => vatInside(entry, total);
    const price = round2(storeOrder.goodsPrice);
    const amount = shareOf(price);
    if (!entry.invoiceId && !entry.reopenedAt) {
      const changed = await StoreBillingEntry.findOneAndUpdate(
        { _id: entry._id, voidedAt: null, ...neverInvoiced },
        { $set: { amount, vat: vatIn(amount), goodsPrice: price } },
        { returnDocument: 'after' },
      ).lean();
      if (changed) return changed;
    }
    // Settled already: the difference from the price just replaced (the
    // invoiced line may be an earlier price, with its difference added).
    const before = previousPrice ?? entry.goodsPrice;
    const difference = round2(amount - (before != null ? shareOf(before) : entry.amount));
    if (difference === 0) return null;
    return await StoreBillingEntry.create({
      storeId: entry.storeId,
      kind: 'adjustment',
      amount: difference,
      vat: vatIn(difference),
      vatPercent: entry.vatPercent || 0,
      at: now,
      storeOrderId: null,
      note: `فرق عمولة طلب #${String(storeOrder._id).slice(-8)} بعد تعديل سعره${before != null ? ` من ${round2(before)}` : ''} إلى ${price} ₪`,
    });
  } catch (error) {
    console.error('Store commission rebooking failed:', error.message);
    return null;
  }
}

/** The latest lines of a store's ledger, newest first. */
async function recentEntries(storeId, { limit = 50, team = false } = {}) {
  const rows = await StoreBillingEntry.find({ storeId }).sort({ at: -1 }).limit(limit).lean();
  return rows.map((row) => entryView(row, { team }));
}

/** A line of the account. [team]: with the note a staff member wrote on a payment. */
function entryView(row, { team = false } = {}) {
  return {
    id: String(row._id),
    kind: row.kind,
    amount: round2(row.amount),
    at: row.at,
    storeOrderId: row.storeOrderId ? String(row.storeOrderId) : null,
    goodsPrice: row.goodsPrice ?? null,
    rateType: row.rateType || null,
    rateValue: row.rateValue ?? null,
    vat: round2(row.vat),
    vatPercent: round2(row.vatPercent),
    periodFrom: row.periodFrom || null,
    periodTo: row.periodTo || null,
    method: row.method || null,
    payVia: row.payVia || '',
    note: (row.kind !== 'payment' || team) ? row.note || '' : '',
    voided: Boolean(row.voidedAt),
    voidReason: row.voidReason || '',
    invoiced: Boolean(row.invoiceId),
    ...(row.kind === 'own_delivery' ? { free: isFreeOwnDelivery(row) } : {}),
  };
}

// ------------------------------------------------------------------
// The plan and collection (dashboard)
// ------------------------------------------------------------------

/**
 * Sets a store's plan and collection. [input]: plan, subscriptionAmount,
 * commissionType, commissionValue, enabled, cycleDays. Turning collection
 * on starts a fresh cycle; off lifts any freeze. A move to the subscription
 * starts a fresh month too, so no month before today is ever charged, and a
 * store that is late (notified or frozen) pays first (the owner, 2026-12-23).
 */
async function configureStoreBilling(storeId, input, { now = new Date() } = {}) {
  const store = await Store.findById(storeId).lean();
  if (!store) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  const plan = PLANS.includes(input.plan) ? input.plan : null;
  if (!plan) throw new StoreBillingError('INVALID_PLAN', 400, 'اختر نوع الاشتراك: بلا، اشتراك ثابت، أو عمولة.');
  const set = { 'billing.plan': plan };
  const moved = plan !== (store.billing?.plan || 'none');
  const toSubscription = moved && plan === 'subscription';
  if (moved) set['billing.pendingPlan'] = null;
  if (toSubscription && isPastDue(store, now)) {
    const owed = await balanceOf(store._id);
    if (isWorthAsking(owed)) {
      throw new StoreBillingError(
        'COMMISSION_DUE',
        409,
        `على المتجر ${owed.toFixed(2)} ₪ متأخرة للمنصة. لازم يدفعها أول، وبعدها بتنقله على الاشتراك الشهري بشهر جديد.`,
        { amount: owed },
      );
    }
  }
  if (plan === 'subscription') {
    const amount = amountOf(input.subscriptionAmount);
    if (amount === null) throw new StoreBillingError('INVALID_AMOUNT', 400, 'اكتب مبلغ الاشتراك بالشيكل (أكبر من 0).');
    set['billing.subscriptionAmount'] = amount;
  }
  if (plan === 'commission') {
    const type = input.commissionType === 'fixed' ? 'fixed' : (input.commissionType === 'percent' ? 'percent' : null);
    if (!type) throw new StoreBillingError('INVALID_COMMISSION_TYPE', 400, 'اختر نسبة من ثمن البضاعة أو مبلغاً ثابتاً لكل طلب.');
    const value = amountOf(input.commissionValue, { max: type === 'percent' ? MAX_PERCENT : MAX_AMOUNT });
    if (value === null) {
      throw new StoreBillingError('INVALID_COMMISSION', 400, type === 'percent'
        ? 'اكتب النسبة (أكبر من 0 وحتى 100).'
        : 'اكتب المبلغ لكل طلب بالشيكل (أكبر من 0).');
    }
    set['billing.commissionType'] = type;
    set['billing.commissionValue'] = value;
    // The general amount: it follows Settings; anything else is its own.
    // Saved again as it was, a store that follows it still does, also on
    // the amount before a change, until its next month.
    const { perOrder } = await getPlanSettings();
    const same = !moved && store.billing?.ownRate === false
      && type === store.billing.commissionType && value === round2(store.billing.commissionValue);
    set['billing.ownRate'] = !same
      && !(type === 'fixed' && perOrder.type !== 'percent' && value === round2(perOrder.value));
  }

  const enabled = input.enabled === true || input.enabled === 'true';
  const days = input.cycleDays === undefined || input.cycleDays === null || input.cycleDays === ''
    ? (store.billing?.cycleDays || DEFAULT_CYCLE_DAYS)
    : normalizeCycleDays(input.cycleDays);
  if (days === null) throw new StoreBillingError('INVALID_CYCLE', 400, `مدة الدورة من ${MIN_CYCLE_DAYS} إلى ${MAX_CYCLE_DAYS} يوماً.`);
  set['billing.cycleDays'] = days;
  const wasEnabled = store.billing?.enabled === true;
  set['billing.enabled'] = enabled;
  const newCycle = enabled && (!wasEnabled || toSubscription);
  if (newCycle) {
    Object.assign(set, freshCycleFields({ billing: { cycleDays: days } }, now), unfreezeFields(store));
  } else if (enabled && plan === 'subscription' && onSubscription(store)) {
    // The running month was charged: it ends as it is, and a new length
    // starts after it.
  } else if (enabled && store.billing?.cycleStartedAt
    && (days !== store.billing.cycleDays || !store.billing.cycleEndsAt)) {
    // A new length in days keeps the cycle's start; the calendar month ends
    // with the month it is now.
    const period = openPeriod(now, days);
    set['billing.cycleEndsAt'] = isCalendar(days) ? period.cycleEndsAt : addDays(store.billing.cycleStartedAt, days);
    set['billing.clearedEndsAt'] = isCalendar(days) ? period.clearedEndsAt : null;
    // The old amount, kept until the month ends, moves with its end.
    if (keepsRateToEnd(store.billing)) set['billing.lockedRateUntil'] = set['billing.cycleEndsAt'];
    // A warning for the old end no longer stands; the new end has its own.
    if (store.billing.graceEndsAt && !store.billing.frozenAt
      && String(store.billing.graceEndsAt) === String(store.billing.cycleEndsAt)) {
      set['billing.graceEndsAt'] = null;
      set['billing.lastReminderAt'] = null;
    }
  }
  if (!enabled) {
    Object.assign(set, {
      'billing.cycleStartedAt': null,
      'billing.cycleEndsAt': null,
      'billing.clearedEndsAt': null,
      'billing.graceEndsAt': null,
      'billing.lastReminderAt': null,
      'billing.lockedRateUntil': null,
      ...clearPostponement('billing'),
    }, unfreezeFields(store));
  }
  await Store.updateOne({ _id: store._id }, { $set: set });
  if (newCycle) await takeGeneralRate({ _id: store._id });
  await chargeStoreSubscription(store._id, { now });
  return Store.findById(store._id).lean();
}

// ------------------------------------------------------------------
// The plan the store picks (the owner, 2026-12-09): per order (the
// "commission" plan, at the platform's per-order fee, plus VAT) or the
// monthly subscription. The app names them per_order and subscription.
// ------------------------------------------------------------------

/** per_order, subscription, or null (none chosen: a store of before). */
function storeAppPlan(store) {
  const plan = billingOf(store).plan;
  if (plan === 'commission') return 'per_order';
  if (plan === 'subscription') return 'subscription';
  return null;
}

function perOrderPlanFields(settings) {
  return {
    'billing.plan': 'commission',
    'billing.commissionType': settings.perOrder.type === 'percent' ? 'percent' : 'fixed',
    'billing.commissionValue': settings.perOrder.value,
    'billing.ownRate': false,
  };
}

/**
 * Before the general per-order amount changes from [previous]: a store
 * from before the ownRate mark is sorted, on the general amount (follows
 * it) or on one the team gave it (keeps it).
 */
async function sortStoresBeforeRateChange(previous) {
  const legacy = { 'billing.plan': 'commission', 'billing.ownRate': { $exists: false } };
  if (previous?.type !== 'percent') {
    await Store.updateMany(
      { ...legacy, 'billing.commissionType': 'fixed', 'billing.commissionValue': round2(previous?.value) },
      { $set: { 'billing.ownRate': false } },
    );
  }
  await Store.updateMany(legacy, { $set: { 'billing.ownRate': true } });
}

/**
 * The general per-order amount changed: a store that follows it pays its
 * month at the old amount, and the new one from the next month (the
 * owner, 2026-12-18). A store with no month running takes it now.
 */
async function applyGeneralRateAtMonthEnd(settings, now = new Date()) {
  return takeGeneralRate({
    $or: [{ 'billing.cycleEndsAt': null }, { 'billing.cycleEndsAt': { $lte: now } }],
  }, settings);
}

/**
 * The stores of [filter] whose new month starts now, on the general
 * per-order amount if they follow it: also when a payment starts the month
 * early (the owner, 2026-12-23).
 */
async function takeGeneralRate(filter, settings = null) {
  const { perOrder } = settings || await getPlanSettings();
  if (perOrder.type === 'percent') return 0;
  const value = round2(perOrder.value);
  const moved = await Store.updateMany(
    {
      'billing.plan': 'commission',
      'billing.ownRate': false,
      $and: [
        filter,
        { $or: [{ 'billing.commissionType': { $ne: 'fixed' } }, { 'billing.commissionValue': { $ne: value } }] },
      ],
    },
    { $set: { 'billing.commissionType': 'fixed', 'billing.commissionValue': value } },
  );
  return moved.modifiedCount || 0;
}

/** Whether the general amount from before a change is kept until this month's end. */
function keepsRateToEnd({ lockedRateUntil, cycleEndsAt }) {
  return Boolean(lockedRateUntil && cycleEndsAt) && new Date(lockedRateUntil).getTime() === new Date(cycleEndsAt).getTime();
}

function subscriptionPlanFields(settings) {
  return {
    'billing.plan': 'subscription',
    'billing.subscriptionAmount': settings.subscriptionAmount,
  };
}

/**
 * The billing of a store approved now with the plan picked at sign-up:
 * collection on. The first cycle is the 30 free days, to the end of the
 * calendar month they end in; the subscription's ends with them, and its
 * first paid month is the days left of that month.
 */
async function approvedStoreBilling(plan, now = new Date(), freeDays = PLAN_CYCLE_DAYS) {
  const settings = await getPlanSettings();
  const subscription = normalizePlan(plan) === 'subscription';
  return {
    plan: subscription ? 'subscription' : 'commission',
    subscriptionAmount: subscription ? settings.subscriptionAmount : 0,
    commissionType: settings.perOrder.type === 'percent' ? 'percent' : 'fixed',
    commissionValue: subscription ? 0 : settings.perOrder.value,
    ownRate: false,
    enabled: true,
    cycleDays: PLAN_CYCLE_DAYS,
    ...firstPeriod({ subscription, freeDays, now }),
  };
}

/** The store's plan as its account shows it. */
async function storePlanState(store, now = new Date()) {
  const [settings, owed] = await Promise.all([getPlanSettings(), balanceOf(store._id)]);
  const billing = billingOf(store);
  return {
    plan: storeAppPlan(store),
    pendingPlan: billing.pendingPlan === 'commission' ? 'per_order' : null,
    pendingFrom: billing.pendingPlan ? (billing.cycleEndsAt || null) : null,
    cycleStartedAt: billing.cycleStartedAt || null,
    cycleEndsAt: billing.cycleEndsAt || null,
    owed,
    canChange: !isWorthAsking(owed),
    settings,
    now,
  };
}

/**
 * The store changes its plan from its account: refused while anything is
 * owed (COMMISSION_DUE), so a subscription month must be paid first. The
 * change is made at once (the owner, 2026-12-10): the subscription starts
 * a new month and charges it now; per order keeps the cycle it is in.
 */
async function changeStorePlan(storeId, plan, { now = new Date() } = {}) {
  const wanted = normalizePlan(plan);
  if (!wanted) throw new StoreBillingError('INVALID_PLAN', 400, 'اختر خطة العمولة.');
  const store = await Store.findById(storeId).lean();
  if (!store) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  const owed = await balanceOf(store._id);
  if (isWorthAsking(owed)) {
    throw new StoreBillingError(
      'COMMISSION_DUE',
      409,
      'لا يمكن تغيير عمولة المنصة قبل دفع كامل المستحقات في محفظتك.',
      { amount: owed },
    );
  }
  const settings = await getPlanSettings();
  const current = storeAppPlan(store);
  const billing = billingOf(store);
  let set;
  if (wanted === current) {
    set = { 'billing.pendingPlan': null };
  } else if (wanted === 'subscription') {
    set = {
      ...subscriptionPlanFields(settings),
      'billing.pendingPlan': null,
      'billing.enabled': true,
      'billing.cycleDays': PLAN_CYCLE_DAYS,
      ...freshCycleFields({ billing: { cycleDays: PLAN_CYCLE_DAYS } }, now),
      ...unfreezeFields(store),
    };
  } else {
    set = {
      ...perOrderPlanFields(settings),
      'billing.pendingPlan': null,
      ...(billing.enabled === true ? {} : {
        'billing.enabled': true,
        'billing.cycleDays': PLAN_CYCLE_DAYS,
        ...freshCycleFields({ billing: { cycleDays: PLAN_CYCLE_DAYS } }, now),
      }),
    };
  }
  const result = await Store.updateOne(
    { _id: store._id, 'billing.plan': billing.plan ?? { $in: [null, 'none'] } },
    { $set: set },
  );
  if (!result.matchedCount) throw new StoreBillingError('PLAN_CHANGED', 409, 'تغيّرت خطتك للتو. حدّث الصفحة.');
  await chargeStoreSubscription(store._id, { now });
  return storePlanState(await Store.findById(store._id).lean(), now);
}

/** A change to what the store owes, written by the team with a reason. */
async function adjustStoreBalance(storeId, { amount, note, adminId = null, now = new Date() }) {
  const value = typeof amount === 'string' && amount.trim() ? Number(amount.trim()) : amount;
  if (typeof value !== 'number' || !Number.isFinite(value) || round2(value) === 0 || Math.abs(value) > MAX_AMOUNT) {
    throw new StoreBillingError('INVALID_AMOUNT', 400, 'اكتب المبلغ (موجب يزيد المستحق، سالب ينقصه).');
  }
  const reason = typeof note === 'string' ? note.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < 3 || reason.length > 300) {
    throw new StoreBillingError('NOTE_REQUIRED', 400, 'اكتب سبب التعديل (من 3 إلى 300 حرف).');
  }
  const store = await Store.findById(storeId).select('_id').lean();
  if (!store) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  return StoreBillingEntry.create({
    storeId: store._id, kind: 'adjustment', amount: round2(value), at: now, note: reason, adminId,
  });
}

// ------------------------------------------------------------------
// Payments, codes and invoices
// ------------------------------------------------------------------

async function nextInvoiceNumber() {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'storeInvoice' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return counter.seq;
}

// [pickup]: the line's order is «استلام من المحل» or «بوصّلها أنا» (the
// customer paid the store).
function entryDescription(row, { pickup = false } = {}) {
  if (row.kind === 'own_delivery') {
    if (isFreeOwnDelivery(row)) return `توصيل بنفسك، طلب #${String(row.storeOrderId || '').slice(-8)} (مجاني)`;
    const rate = row.rateType === 'percent' ? `${round2(row.rateValue)}% من سعر التوصيل` : `${round2(row.rateValue)} ₪`;
    return `توصيل بنفسك، طلب #${String(row.storeOrderId || '').slice(-8)} (${rate}${row.vat > 0 ? ' + ضريبة' : ''}، زي السائق)`;
  }
  if (row.kind === 'commission') {
    const rate = row.rateType === 'fixed' ? `${round2(row.rateValue)} ₪ للطلب` : `${round2(row.rateValue)}% من ${round2(row.goodsPrice)} ₪`;
    return `عمولة طلب #${String(row.storeOrderId || '').slice(-8)} (${rate})`;
  }
  if (row.kind === 'subscription') return 'اشتراك الدورة';
  if (row.kind === 'insurance') {
    return `تأمين طلب #${String(row.storeOrderId || '').slice(-8)} (قبضته من ${pickup ? 'الزبون' : 'السائق'} للمنصة)`;
  }
  if (row.kind === 'adjustment') return `تعديل من الإدارة: ${row.note || ''}`.trim();
  if (row.kind === 'insurance_debt') return `دين تأمين على الزبون، طلب #${String(row.storeOrderId || '').slice(-8)} (قبضته من الزبون للمنصة)`;
  return 'دفعة';
}

// The period's activity on the store's invoice, as on the driver's
// (the owner, 2026-12-18).
const STORE_INVOICE_SUMMARY = Object.freeze([
  ['received', 'طلبات وصلت للمتجر'],
  ['priced', 'طلبات حط المتجر سعرها'],
  ['agreed', 'طلبات وافق عليها الزبون'],
  ['delivered', 'طلبات توصّلت للزبون'],
  ['refused', 'طلبات رفضها المتجر'],
  ['refusedByTeam', 'طلبات رفضها الفريق بدل المتجر'],
  ['cancelled', 'طلبات انلغت'],
  ['expired', 'طلبات انتهت مهلتها'],
  ['returned', 'طلبات رجعت للمتجر'],
]);

const STORE_INVOICE_STATUS = Object.freeze({
  delivered: 'توصّل',
  // «استلام من المحل» (services/storePickup.js).
  handed_over: 'استلمه الزبون من المحل',
  waiting_customer: 'جاهز بانتظار الزبون',
  // «بوصّلها أنا».
  store_delivered: 'وصّله المتجر بنفسه',
  store_on_way: 'المتجر بيوصّله',
  returned: 'رجع للمتجر',
  pending: 'بانتظار السعر',
  priced: 'بانتظار الزبون',
  preparing: 'قيد التحضير',
  ready: 'مع السائق',
  refused: 'رفضه المتجر',
  cancelled: 'انلغى',
  expired: 'انتهت مهلته',
});

const orderNumberOf = (id) => `#${String(id || '').slice(-8)}`;

/**
 * Where the invoice's period starts: where the store's previous invoice
 * ended; the first one from when the store was approved (or its oldest
 * line, if older).
 */
async function invoicePeriodStart(store, lines) {
  const previous = await StoreInvoice.findOne({ storeId: store._id, voidedAt: null }).sort({ issuedAt: -1 }).select('periodTo issuedAt').lean();
  if (previous) return previous.periodTo || previous.issuedAt;
  const starts = [store.approvedAt, lines[0]?.at].filter(Boolean).map((at) => new Date(at));
  return starts.length ? new Date(Math.min(...starts.map((at) => at.getTime()))) : null;
}

/**
 * The period's activity for the invoice: the counts (received, priced,
 * agreed, delivered, refused, refusedByTeam, cancelled, expired, returned: orders made in
 * the period) and its sales: each order agreed in the period, or settled
 * by one of [lines] (left open by an earlier partial payment), with its
 * goods price and what the platform took on it.
 */
async function invoiceActivity(store, from, to, lines) {
  const made = { storeId: store._id, createdAt: { $lt: to, ...(from ? { $gte: from } : {}) } };
  // Only the lines that ARE the order's sale bring it into the table. A debt
  // the store took in cash for the platform is a line, not a sale.
  const lineOrders = [...new Set(lines
    .filter((line) => line.storeOrderId && ['commission', 'insurance', 'own_delivery'].includes(line.kind))
    .map((line) => String(line.storeOrderId)))];
  const [rows, sold] = await Promise.all([
    StoreOrder.find(made).select('status refusedBy pricedAt agreedAt returnedAt orderId fulfillment deliveredAt').lean(),
    StoreOrder.find({
      storeId: store._id,
      $or: [
        { agreedAt: { $ne: null, $lt: to, ...(from ? { $gte: from } : {}) } },
        { _id: { $in: lineOrders } },
      ],
    })
      .sort({ agreedAt: 1 }).limit(1000)
      .select('customerId status agreedAt goodsPrice returnedAt orderId fulfillment deliveredAt').lean(),
  ]);
  const deliveryIds = [...rows, ...sold].map((row) => row.orderId).filter(Boolean);
  const delivered = new Set((await Order.find({ _id: { $in: deliveryIds }, status: 'completed' }).select('_id').lean())
    .map((order) => String(order._id)));
  // A pickup, or the store's own delivery, has no delivery order: delivered
  // is the store's «تم التسليم».
  const pickedUp = (row) => CLOSED_BY_STORE.includes(row.fulfillment) && Boolean(row.deliveredAt);
  const isDelivered = (row) => pickedUp(row)
    || Boolean(row.orderId && delivered.has(String(row.orderId)) && !row.returnedAt);
  const summary = {
    received: rows.length,
    priced: rows.filter((row) => row.pricedAt || row.agreedAt).length,
    agreed: rows.filter((row) => row.agreedAt).length,
    delivered: rows.filter(isDelivered).length,
    refused: rows.filter((row) => row.status === 'refused' && row.refusedBy !== 'admin').length,
    refusedByTeam: rows.filter((row) => row.status === 'refused' && row.refusedBy === 'admin').length,
    cancelled: rows.filter((row) => row.status === 'cancelled').length,
    expired: rows.filter((row) => row.status === 'expired').length,
    returned: rows.filter((row) => row.returnedAt).length,
  };
  const customers = await User.find({ _id: { $in: [...new Set(sold.map((row) => String(row.customerId)))] } })
    .select('fullName publicId').lean();
  const customerOf = new Map(customers.map((user) => [String(user._id), user]));
  const byOrder = new Map();
  for (const line of lines) {
    if (!line.storeOrderId) continue;
    const key = String(line.storeOrderId);
    const sums = byOrder.get(key) || { commission: 0, vat: 0, insurance: 0, ownDelivery: 0 };
    if (line.kind === 'commission') {
      sums.commission += Number(line.amount) || 0;
      sums.vat += Number(line.vat) || 0;
    } else if (line.kind === 'insurance') {
      sums.insurance += Number(line.amount) || 0;
    } else if (line.kind === 'own_delivery') {
      sums.ownDelivery += Number(line.amount) || 0;
    }
    byOrder.set(key, sums);
  }
  const orders = sold.map((row) => {
    const customer = customerOf.get(String(row.customerId));
    const sums = byOrder.get(String(row._id)) || { commission: 0, vat: 0, insurance: 0, ownDelivery: 0 };
    const own = row.fulfillment === 'store';
    let statusKey = row.status;
    if (row.returnedAt) statusKey = 'returned';
    else if (pickedUp(row)) statusKey = own ? 'store_delivered' : 'handed_over';
    else if (isDelivered(row)) statusKey = 'delivered';
    else if (row.status === 'ready' && CLOSED_BY_STORE.includes(row.fulfillment)) {
      statusKey = own ? 'store_on_way' : 'waiting_customer';
    }
    return {
      storeOrderId: row._id,
      orderNumber: orderNumberOf(row._id),
      agreedAt: row.agreedAt,
      customerName: customer?.fullName || '',
      customerPublicId: customer?.publicId || '',
      statusKey,
      goodsPrice: round2(row.goodsPrice),
      commission: round2(sums.commission),
      vat: round2(sums.vat),
      insurance: round2(sums.insurance),
      ownDelivery: round2(sums.ownDelivery),
    };
  });
  return { summary, orders, goodsTotal: round2(orders.reduce((sum, order) => sum + order.goodsPrice, 0)) };
}

/**
 * Issues the invoice of a payment: the lines not invoiced yet,
 * what was due, paid and left. The lines are marked with it.
 */
async function issueStoreInvoice({
  store, payment, totalDue, remaining, partial, method, payVia = '', adminId, now,
}) {
  const lines = await StoreBillingEntry.find({
    storeId: store._id,
    invoiceId: null,
    voidedAt: null,
    kind: { $ne: 'payment' },
  }).sort({ at: 1 }).lean();
  const owner = await User.findById(store.userId).select('publicId').lean();
  // Frozen into the invoice: a later change of the details does not
  // rewrite it (services/companyDetails.js).
  const company = await getCompanyDetails();
  const periodFrom = await invoicePeriodStart(store, lines);
  const activity = await invoiceActivity(store, periodFrom, now, lines);
  // What an earlier payment left owed (the agorot) or already took off
  // these lines (a part payment), so the lines add up to what is due.
  const before = round2(totalDue - lines.reduce((sum, row) => sum + (Number(row.amount) || 0), 0));
  // Which lines' orders are «استلام من المحل»: their insurance was paid by
  // the customer, not a driver (entryDescription).
  const lineOrderIds = lines.map((row) => row.storeOrderId).filter(Boolean);
  const pickupIds = new Set(lineOrderIds.length === 0 ? [] : (await StoreOrder.find({
    _id: { $in: lineOrderIds }, fulfillment: { $in: [...CLOSED_BY_STORE] },
  }).select('_id').lean()).map((row) => String(row._id)));
  const number = await nextInvoiceNumber();
  const invoice = await StoreInvoice.create({
    number,
    code: `SINV-${String(number).padStart(6, '0')}`,
    storeId: store._id,
    store: {
      name: store.name,
      publicId: owner?.publicId || '',
      phone: store.phone || '',
      governorate: store.governorate || '',
      area: store.area || '',
    },
    company,
    issuedAt: now,
    periodFrom,
    periodTo: now,
    summary: activity.summary,
    orders: activity.orders,
    goodsTotal: activity.goodsTotal,
    method,
    payVia,
    paymentId: payment._id,
    lines: [
      ...(before === 0 ? [] : [{
        kind: before > 0 ? 'adjustment' : 'payment',
        at: periodFrom || now,
        amount: before,
        description: before > 0 ? 'باقي من الدفعة السابقة' : 'دفعات سابقة',
        storeOrderId: null,
        goodsPrice: null,
        vat: 0,
      }]),
      ...lines.map((row) => ({
        kind: row.kind,
        at: row.at,
        amount: round2(row.amount),
        description: entryDescription(row, { pickup: pickupIds.has(String(row.storeOrderId)) }),
        storeOrderId: row.storeOrderId || null,
        goodsPrice: row.goodsPrice ?? null,
        vat: round2(row.vat),
      })),
    ],
    plan: storeAppPlan(store) || '',
    vatPercent: round2(lines.find((row) => Number(row.vatPercent) > 0)?.vatPercent || 0),
    vatTotal: round2(lines.reduce((sum, row) => sum + (Number(row.vat) || 0), 0)),
    totalDue: round2(totalDue),
    paidAmount: round2(-payment.amount),
    remaining: round2(remaining),
    partial,
    createdBy: adminId,
  });
  // A full payment closes the lines; a partial one leaves them open, so
  // the next invoice still shows what is left.
  if (!partial) {
    await StoreBillingEntry.updateMany(
      { _id: { $in: [...lines.map((row) => row._id), payment._id] } },
      { $set: { invoiceId: invoice._id } },
    );
  } else {
    await StoreBillingEntry.updateOne({ _id: payment._id }, { $set: { invoiceId: invoice._id } });
  }
  return invoice;
}

const PAYMENT_IN_FLIGHT_MS = 30 * 1000;

/**
 * A payment of [amount] (when it is null, all that is owed in whole
 * shekels: services/wholeShekels.js), recorded in the dashboard or
 * confirmed with a code. Returns { amount, remaining, invoice, unfrozen,
 * partial }.
 */
async function recordStorePayment(input) {
  const now = input.now || new Date();
  if (!mongoose.isValidObjectId(input.storeId)) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  return withPaymentSlot(input.storeId, now, () => recordStorePaymentClaimed({ ...input, now }));
}

/** Runs [work] as the store's only payment now, or throws PAYMENT_IN_PROGRESS. */
async function withPaymentSlot(storeId, now, work) {
  // One payment at a time per store: what is owed is read after this, so
  // a second click waits for nothing and counts nothing twice.
  const claimed = await Store.updateOne(
    {
      _id: storeId,
      $or: [{ 'billing.paymentInFlightUntil': null }, { 'billing.paymentInFlightUntil': { $lte: now } }],
    },
    { $set: { 'billing.paymentInFlightUntil': new Date(now.getTime() + PAYMENT_IN_FLIGHT_MS) } },
  );
  if (claimed.matchedCount === 0) {
    if (!(await Store.exists({ _id: storeId }))) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
    throw new StoreBillingError('PAYMENT_IN_PROGRESS', 409, 'في دفعة لهذا المتجر عم تنسجّل هلأ. حدّث الصفحة وتأكد قبل ما تعيد.');
  }
  try {
    return await work();
  } finally {
    await Store.updateOne({ _id: storeId }, { $set: { 'billing.paymentInFlightUntil': null } });
  }
}

/**
 * What the store has come to owe since [from], its subscription aside.
 * Credit is not counted: it pays the oldest. A line let off before it was
 * paid is not owed, so it is not counted either, nor is its credit.
 */
async function bookedSince(storeId, from) {
  const [row] = await StoreBillingEntry.aggregate([
    {
      $match: {
        storeId,
        voidedAt: null,
        kind: { $ne: 'subscription' },
        amount: { $gt: 0 },
        at: { $gte: from },
        $nor: [{ creditedAt: { $ne: null }, invoiceId: null }],
      },
    },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return round2(row?.total || 0);
}

// [whole]: a full code, for all that was owed when it was made: what came
// after it waits for the month's end, as a driver's does.
// [untimed]: a part-payment code made before any warning, so no days were
// asked for: a time to pay (or a freeze) since then stays as it is.
// [due]: what the page showed is owed; when it is not that any more nothing
// is recorded, so a second press (or a second staff member) pays nothing.
async function recordStorePaymentClaimed({
  io = null, storeId, amount = null, due = null, method, payVia = '', note = '', adminId = null, graceDays = null, whole = false, untimed = false, creditId, now = new Date(),
}) {
  const store = await Store.findById(storeId).lean();
  if (!store) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  const owed = await balanceOf(store._id);
  if (!(owed > 0)) throw new StoreBillingError('NOTHING_DUE', 409, 'لا توجد مستحقات على هذا المتجر.');
  if (due !== null && cents(due) !== cents(owed)) {
    throw new StoreBillingError('DUE_CHANGED', 409, `المستحق على المتجر صار ${owed.toFixed(2)} ₪، وغالباً انسجّلت الدفعة. حدّث الصفحة وتأكد قبل ما تعيد.`);
  }
  const paid = amount === null ? (payableOf(owed) || owed) : amountOf(amount);
  if (paid === null || cents(paid) > cents(owed)) {
    throw new StoreBillingError('INVALID_AMOUNT', 400, `المبلغ أكبر من 0 وحتى المستحق (${owed} ₪).`);
  }
  // Under one shekel left is as good as all of it.
  const partial = !settlesDue(owed, paid);
  const stage = billingStage(store);
  // The last of a month that ended: what is left came in this month, and is
  // due at its end.
  const monthLeft = partial && !isWorthAsking(await earlierDebt(store, round2(owed - paid), now));
  const settles = !partial || whole || monthLeft;
  if (!settles && !untimed && ['grace', 'frozen'].includes(stage)) {
    const days = Number(graceDays);
    if (!Number.isInteger(days) || days < 1 || days > MAX_PARTIAL_GRACE_DAYS) {
      throw new StoreBillingError('INVALID_GRACE_DAYS', 400, `حدد مهلة دفع الباقي (من 1 إلى ${MAX_PARTIAL_GRACE_DAYS} يوماً).`);
    }
  }

  const payment = await StoreBillingEntry.create({
    storeId: store._id,
    kind: 'payment',
    amount: -paid,
    at: now,
    method,
    payVia,
    note,
    adminId,
    creditId,
    before: billingSnapshot({ commissionBilling: billingOf(store) }),
  });
  const remaining = round2(owed - paid);
  let set = {};
  if (settles) {
    // Settled: a month still running goes on, one that ended is followed by
    // a new one; the freeze lifted, older codes cancelled.
    set = store.billing?.enabled === true
      ? { ...cycleAfterPaymentFields(store, now, { settled: !partial || whole }), ...unfreezeFields(store) }
      : unfreezeFields(store);
    await StorePaymentCode.updateMany(
      { storeId: store._id, usedAt: null, cancelledAt: null },
      { $set: { cancelledAt: now } },
    );
  } else if (!untimed && ['grace', 'frozen'].includes(stage)) {
    // Never before a day the freeze was put off to.
    set = {
      ...deadlineFields('billing', billingOf(store), instalmentDeadline(billingOf(store), Number(graceDays), now), now),
      'billing.lastReminderAt': now,
      ...unfreezeFields(store),
    };
  }
  if (Object.keys(set).length) await Store.updateOne({ _id: store._id }, { $set: set });
  // A new month started with it.
  if (set['billing.cycleStartedAt']) await takeGeneralRate({ _id: store._id });

  const invoice = await issueStoreInvoice({
    store, payment, totalDue: owed, remaining, partial, method, payVia, adminId, now,
  });
  // Only the freeze for the dues is lifted: one by the team stays, and is said.
  const unfrozen = stage === 'frozen' && (settles || !untimed);
  const owner = unfrozen ? await User.findById(store.userId).select('status').lean() : null;
  const stillStopped = owner ? remainingStops({ status: owner.status }, now) : [];
  await notifyStore(io, store, {
    type: 'store_billing_confirmed',
    notice: partial ? 'store_paid_part' : 'store_paid',
    parts: {
      المبلغ: paid,
      الباقي: remaining,
      الباقي_عليه: remaining > 0 ? `بقي ${remaining.toFixed(2)} ₪ للمرة الجاية.` : '',
      شو_ضل: stillStopped.join(' '),
    },
  }, { pinned: false });
  // Paid after the month ended: the next month starts, and is charged.
  if (!partial) await chargeStoreSubscription(store._id, { now });
  return { amount: paid, remaining, invoice, unfrozen: unfrozen && stillStopped.length === 0, partial };
}

function codeSecret() {
  const { loadSecurityConfig } = require('../config');
  return loadSecurityConfig().jwtSecret;
}

function hashCode(storeId, code) {
  return crypto.createHmac('sha256', codeSecret()).update(`store-payment-code:${storeId}:${code}`).digest('hex');
}

function sameHash(a, b) {
  const left = Buffer.from(String(a), 'hex');
  const right = Buffer.from(String(b), 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * A payment code for one store, made in the dashboard: 'full' (all that is
 * owed now) or 'partial' ([amount] of it, and [graceDays] for the rest when
 * the store is due or frozen). Older codes are cancelled. Returns the code
 * once, with what it confirms.
 */
async function generateStorePaymentCode(storeId, { adminId = null, kind = 'full', amount, graceDays, now = new Date() } = {}) {
  const store = await Store.findById(storeId).lean();
  if (!store) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  const owed = await balanceOf(store._id);
  if (!(owed > 0)) throw new StoreBillingError('NOTHING_DUE', 409, 'لا توجد مستحقات على هذا المتجر.');
  // All that is owed is its whole shekels; the agorot stay for next time.
  let value = payableOf(owed);
  let days = null;
  let partial = kind === 'partial';
  if (partial) {
    value = amountOf(amount);
    if (value === null || cents(value) >= cents(owed)) {
      throw new StoreBillingError('INVALID_AMOUNT', 400, `الدفعة الجزئية أكبر من 0 وأقل من المستحق (${owed} ₪).`);
    }
    partial = !settlesDue(owed, value);
    if (partial && ['grace', 'frozen'].includes(billingStage(store))) {
      days = Number(graceDays);
      if (!Number.isInteger(days) || days < 1 || days > MAX_PARTIAL_GRACE_DAYS) {
        throw new StoreBillingError('INVALID_GRACE_DAYS', 400, `حدد مهلة دفع الباقي (من 1 إلى ${MAX_PARTIAL_GRACE_DAYS} يوماً).`);
      }
    }
  } else if (value === 0) {
    throw new StoreBillingError('NOTHING_DUE', 409, `المستحق على المتجر أقل من شيكل (${owed.toFixed(2)} ₪)، فبيضل عليه للمرة الجاية.`);
  } else if (amount !== undefined && amount !== null
    && ![cents(owed), cents(value)].includes(cents(amountOf(amount) ?? -1))) {
    throw new StoreBillingError('AMOUNT_CHANGED', 409, `تغيّر المستحق إلى ${owed} ₪. حدّث الصفحة.`);
  }
  await StorePaymentCode.updateMany(
    { storeId: store._id, usedAt: null, cancelledAt: null },
    { $set: { cancelledAt: now } },
  );
  const code = String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
  const saved = await StorePaymentCode.create({
    storeId: store._id,
    codeHash: hashCode(store._id, code),
    kind: partial ? 'partial' : 'full',
    amount: value,
    graceDays: days,
    createdBy: adminId,
    createdAt: now,
    expiresAt: await codeExpiry(now),
  });
  return { code, kind: saved.kind, amount: value, graceDays: days, expiresAt: saved.expiresAt, owed };
}

/** The store types a payment code in the app. */
async function confirmStorePaymentCode({ io = null, storeUserId, code, now = new Date() }) {
  const store = await Store.findOne({ userId: storeUserId }).lean();
  if (!store) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  const typed = typeof code === 'string' || typeof code === 'number' ? String(code).trim() : '';
  if (!/^\d{8}$/.test(typed)) throw new StoreBillingError('CODE_FORMAT', 400, 'رمز تأكيد الدفع 8 أرقام.');
  const billing = billingOf(store);
  if (billing.codeLockedUntil && new Date(billing.codeLockedUntil) > now) {
    throw new StoreBillingError('CODE_LOCKED', 429, 'أدخلت رموزاً خاطئة عدة مرات. حاول بعد ساعة أو تواصل مع الدعم.', { lockedUntil: billing.codeLockedUntil });
  }
  // One try, taken before the compare (services/codeTries.js).
  const tries = {
    Model: Store, filter: { _id: store._id }, path: 'billing', max: MAX_CODE_FAILURES, lockMs: CODE_LOCK_MS, now,
  };
  const taken = await takeCodeTry(tries);
  if (!taken.ok) {
    throw new StoreBillingError('CODE_LOCKED', 429, 'أدخلت رموزاً خاطئة عدة مرات. حاول بعد ساعة أو تواصل مع الدعم.', { lockedUntil: taken.lockedUntil });
  }
  const latest = await StorePaymentCode.findOne({ storeId: store._id, usedAt: null, cancelledAt: null })
    .sort({ createdAt: -1 }).lean();
  if (!latest || !sameHash(latest.codeHash, hashCode(store._id, typed))) {
    if (taken.used >= MAX_CODE_FAILURES) {
      throw new StoreBillingError('CODE_LOCKED', 429, 'أدخلت رموزاً خاطئة عدة مرات. حاول بعد ساعة أو تواصل مع الدعم.', { lockedUntil: await lockCodeTries(tries) });
    }
    throw new StoreBillingError('CODE_INVALID', 400, 'رمز تأكيد الدفع غير صحيح.', { attemptsLeft: MAX_CODE_FAILURES - taken.used });
  }
  await giveBackCodeTry(tries);
  if (latest.expiresAt <= now) throw new StoreBillingError('CODE_EXPIRED', 410, 'انتهت صلاحية الرمز. اطلب رمزاً جديداً من الدعم.');
  // The payment's turn first: with another one being recorded the code is
  // not used, and works a moment later.
  return withPaymentSlot(store._id, now, () => payWithStoreCode({ io, store, latest, now }));
}

/** The right code, in the store's payment turn. */
async function payWithStoreCode({ io, store, latest, now }) {
  const used = await StorePaymentCode.findOneAndUpdate(
    { _id: latest._id, usedAt: null, cancelledAt: null },
    { $set: { usedAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!used) throw new StoreBillingError('CODE_USED', 409, 'استُخدم هذا الرمز من قبل.');
  await Store.updateOne({ _id: store._id }, { $set: { 'billing.codeFailures': 0, 'billing.codeLockedUntil': null } });
  // The code is for the money the store handed over: [used.amount], what
  // was owed when it was made. Dues added since stay owed; when less is owed
  // now (a commission dropped meanwhile), the rest is kept as a credit.
  const owedNow = await balanceOf(store._id);
  const handed = round2(used.amount);
  const paying = cents(handed) > cents(owedNow) ? Math.max(0, owedNow) : handed;
  const extra = round2(handed - paying);
  let credit = null;
  if (extra > 0) {
    credit = await StoreBillingEntry.create({
      storeId: store._id,
      kind: 'adjustment',
      amount: -extra,
      at: now,
      note: 'رصيد للمتجر: دفع برمز التأكيد أكثر مما بقي عليه',
      adminId: used.createdBy,
    });
  }
  if (!(paying > 0)) {
    return { amount: handed, remaining: 0, invoice: null, unfrozen: false, partial: false, credit: extra };
  }
  const partial = !settlesDue(owedNow, paying);
  try {
    const result = await recordStorePaymentClaimed({
      io,
      storeId: store._id,
      amount: paying,
      method: partial ? 'store_code_partial' : 'store_code',
      adminId: used.createdBy,
      graceDays: used.graceDays,
      whole: used.kind === 'full',
      untimed: used.graceDays == null,
      creditId: credit?._id,
      now,
    });
    return { ...result, credit: extra };
  } catch (error) {
    // Refused before anything was paid: the code still works.
    if (error instanceof StoreBillingError) {
      if (credit) await StoreBillingEntry.deleteOne({ _id: credit._id });
      await StorePaymentCode.updateOne({ _id: used._id }, { $set: { usedAt: null } });
    }
    throw error;
  }
}

/**
 * An invoice as the store's app and the dashboard show it. Its company's
 * tax details are absent while there are none; pass the invoice through
 * companyDetails.withInvoiceCompany first for the fallback to the current
 * details on invoices issued before them.
 */
/**
 * The orders of an invoice: those kept with it, or, on an invoice issued
 * before they were (2026-12-18), its commission lines as orders.
 */
function invoiceOrders(invoice, { names = false } = {}) {
  const kept = Array.isArray(invoice.orders) && invoice.orders.length
    ? invoice.orders
    : (invoice.lines || []).filter((line) => line.kind === 'commission' && line.storeOrderId).map((line) => ({
      storeOrderId: line.storeOrderId,
      orderNumber: orderNumberOf(line.storeOrderId),
      agreedAt: line.at,
      statusKey: '',
      goodsPrice: line.goodsPrice ?? 0,
      commission: line.amount,
      vat: line.vat,
      insurance: 0,
    }));
  return kept.map((order) => ({
    orderNumber: order.orderNumber || orderNumberOf(order.storeOrderId),
    agreedAt: order.agreedAt || null,
    ...(names ? { customerName: order.customerName || '' } : {}),
    customerPublicId: order.customerPublicId || '',
    statusKey: order.statusKey || '',
    status: STORE_INVOICE_STATUS[order.statusKey] || '',
    goodsPrice: round2(order.goodsPrice),
    commission: round2(order.commission),
    vat: round2(order.vat),
    insurance: round2(order.insurance),
  }));
}

function invoiceView(invoice, { names = false } = {}) {
  const company = companyView(invoice.company);
  const orders = invoiceOrders(invoice, { names });
  return {
    id: String(invoice._id),
    code: invoice.code,
    issuedAt: invoice.issuedAt,
    periodFrom: invoice.periodFrom,
    periodTo: invoice.periodTo,
    method: invoice.method,
    payVia: invoice.payVia || '',
    ...(company ? { company } : {}),
    store: invoice.store,
    // The period's activity (null on invoices from before it was kept) and
    // its orders, as on the driver's invoice.
    summaryRows: invoice.summary
      ? STORE_INVOICE_SUMMARY
        // Rare: its line is there only when the team did refuse one.
        .filter(([key]) => key !== 'refusedByTeam' || invoice.summary[key] > 0)
        .map(([key, label]) => ({ key, label, value: Number(invoice.summary[key]) || 0 }))
      : null,
    orders,
    goodsTotal: round2(invoice.goodsTotal || orders.reduce((sum, order) => sum + order.goodsPrice, 0)),
    lines: (invoice.lines || []).map((line) => ({
      kind: line.kind,
      at: line.at,
      amount: round2(line.amount),
      description: line.description,
      goodsPrice: line.goodsPrice ?? null,
      vat: round2(line.vat),
    })),
    // The plan and the VAT of the lines (0 on the subscription).
    plan: invoice.plan || '',
    vatPercent: round2(invoice.vatPercent),
    vatTotal: round2(invoice.vatTotal),
    totalBeforeVat: round2((invoice.lines || []).reduce((sum, line) => sum + (Number(line.amount) || 0) - (Number(line.vat) || 0), 0)),
    totalDue: round2(invoice.totalDue),
    paidAmount: round2(invoice.paidAmount),
    remaining: round2(invoice.remaining),
    partial: invoice.partial === true,
    voided: Boolean(invoice.voidedAt),
    voidedAt: invoice.voidedAt || null,
  };
}

function invoiceListItem(invoice) {
  return {
    id: String(invoice._id),
    code: invoice.code,
    issuedAt: invoice.issuedAt,
    linesCount: (invoice.lines || []).length,
    totalDue: round2(invoice.totalDue),
    paidAmount: round2(invoice.paidAmount),
    remaining: round2(invoice.remaining),
    method: invoice.method,
    partial: invoice.partial === true,
    voided: Boolean(invoice.voidedAt),
  };
}

async function invoicesOf(storeId, limit = 50) {
  const rows = await StoreInvoice.find({ storeId }).sort({ issuedAt: -1 }).limit(limit).lean();
  return rows.map(invoiceListItem);
}

/** Everything the store's billing screen (or the dashboard) shows. */
async function billingSummary(store, { now = new Date(), team = false } = {}) {
  const [owed, entries, invoices, hours] = await Promise.all([
    balanceOf(store._id),
    recentEntries(store._id, { team }),
    invoicesOf(store._id),
    codeHours(),
  ]);
  // [payable]: what a payment of all of it takes now (whole shekels).
  return {
    ...billingState(store, now),
    // «أجّل التجميد»: { until, at, by }, or null.
    ...(team ? { postponed: postponementView(billingOf(store), now) } : {}),
    owed,
    payable: payableOf(owed),
    // How long a payment code works, for the words beside its box.
    codeHours: hours,
    entries,
    invoices,
  };
}

// ------------------------------------------------------------------
// The sweep: cycles, notices, freezing
// ------------------------------------------------------------------

/**
 * Per-order months from before 2026-12-24 (30 days from the store's own
 * start) now end with the calendar month they end in, as the drivers' do
 * (commissionBilling.alignCalendarMonths). Returns how many moved.
 */
async function alignStoreMonths(now = new Date()) {
  const stores = await Store.find({
    'billing.plan': { $ne: 'subscription' },
    'billing.enabled': true,
    'billing.cycleDays': { $in: [DEFAULT_CYCLE_DAYS, null] },
    'billing.cycleEndsAt': { $gt: now },
    'billing.graceEndsAt': null,
    'billing.frozenAt': null,
  }).select('billing.cycleEndsAt billing.lockedRateUntil').lean();
  let moved = 0;
  for (const store of stores) {
    const { cycleEndsAt } = store.billing;
    if (isMonthStart(cycleEndsAt)) continue;
    const result = await Store.updateOne(
      { _id: store._id, 'billing.cycleEndsAt': cycleEndsAt, 'billing.graceEndsAt': null, 'billing.frozenAt': null },
      {
        $set: {
          'billing.cycleEndsAt': monthEndFrom(cycleEndsAt),
          ...(keepsRateToEnd(store.billing) ? { 'billing.lockedRateUntil': monthEndFrom(cycleEndsAt) } : {}),
        },
      },
    );
    moved += result.modifiedCount;
  }
  return moved;
}

/**
 * Tells the stores that owe something in the last days of their cycle,
 * reminds them daily, freezes those that did not pay by its end, and ends
 * the cycles that are over (booking the subscription of the next).
 * Returns what it did.
 */
async function runStoreBillingSweep({ io = null, now = new Date() } = {}) {
  // Runs with the stores switched off too: the subscription's months go on
  // whatever happens (the owner, 2026-12-10).
  // A move to per order asked for before 2026-12-10 waited for the cycle's end.
  const settings = await getPlanSettings();
  await Store.updateMany(
    { 'billing.pendingPlan': 'commission', 'billing.cycleEndsAt': { $lte: now } },
    { $set: { ...perOrderPlanFields(settings), 'billing.pendingPlan': null } },
  );
  await alignStoreMonths(now);
  // A month that ended: the new general per-order amount from now on.
  await applyGeneralRateAtMonthEnd(settings, now);
  const rolled = await rollStoreSubscriptionMonths({ io, now });
  const stores = await Store.find({
    $or: [
      { 'billing.enabled': true, 'billing.cycleEndsAt': { $lte: addDays(now, GRACE_DAYS) } },
      { 'billing.enabled': true, 'billing.graceEndsAt': { $ne: null } },
      { 'billing.frozenAt': { $ne: null } },
    ],
  }).lean();
  const result = { cycles: rolled.rolled, notified: rolled.noticed, reminded: 0, frozen: 0, settled: 0 };
  for (const store of stores) {
    try {
      const billing = billingOf(store);
      const guard = {
        _id: store._id,
        'billing.graceEndsAt': billing.graceEndsAt || null,
        'billing.frozenAt': billing.frozenAt || null,
        'billing.cycleEndsAt': billing.cycleEndsAt || null,
        // Not paid since it was read.
        'billing.clearedEndsAt': billing.clearedEndsAt || null,
        'billing.postponedUntil': billing.postponedUntil || null,
      };
      const running = billing.enabled === true && !billing.graceEndsAt && !billing.frozenAt;
      const ended = Boolean(billing.cycleEndsAt) && new Date(billing.cycleEndsAt) <= now;
      // Not in the warning days yet, or already found with nothing due in them.
      if (running && !ended
        && (isCleared(billing) || !inWarning(billing.cycleEndsAt, cycleDaysOf(store), now))) continue;
      // A cycle that ended (the subscription's months rolled above).
      if (running && ended) result.cycles += 1;
      // On the subscription, the month it is in is due from its warning days.
      const owed = await overdueOf(store, now);

      // The warning days start with nothing due: what comes in them waits
      // for the next month.
      if (running && !ended && !isWorthAsking(owed)) {
        await Store.updateOne(guard, { $set: { 'billing.clearedEndsAt': billing.cycleEndsAt } });
        continue;
      }

      if (!isWorthAsking(owed) || (running && isCleared(billing))) {
        // Nothing due (or under a shekel), or due with the next month: a
        // month that ended is followed by the next (the subscription's
        // rolled above), the freeze lifted.
        const settled = !isWorthAsking(await balanceOf(store._id));
        const set = billing.enabled === true
          ? { ...cycleAfterPaymentFields(store, now, { settled }), ...unfreezeFields(store) }
          : unfreezeFields(store);
        if (Object.keys(set).length) {
          const updated = await Store.updateOne(guard, { $set: set });
          if (updated.modifiedCount) {
            result.settled += 1;
            if (set['billing.cycleStartedAt']) await takeGeneralRate({ _id: store._id }, settings);
          }
        }
        continue;
      }
      if (billing.frozenAt || billing.enabled !== true) continue;

      if (billing.graceEndsAt && new Date(billing.graceEndsAt) <= now) {
        const frozen = await Store.updateOne(guard, {
          $set: { 'billing.frozenAt': now, 'billing.openAtFreeze': store.open === true, open: false },
        });
        if (frozen.modifiedCount) {
          result.frozen += 1;
          await notifyStore(io, store, frozenNotice(owed));
        }
        continue;
      }
      if (billing.graceEndsAt) {
        const last = billing.lastReminderAt ? new Date(billing.lastReminderAt).getTime() : 0;
        if (now.getTime() - last >= REMINDER_INTERVAL_MS) {
          const reminded = await Store.updateOne(guard, { $set: { 'billing.lastReminderAt': now } });
          if (reminded.modifiedCount) {
            result.reminded += 1;
            await notifyStore(io, store, dueNotice(owed, billing.graceEndsAt), { expireAt: billing.graceEndsAt });
          }
        }
        continue;
      }
      // The last days of the cycle with something owed: pay before it ends,
      // or by the day the freeze was put off to.
      const deadline = deadlineFields('billing', billing, payDeadline(billing.cycleEndsAt, cycleDaysOf(store), now), now);
      const graceEndsAt = deadline['billing.graceEndsAt'];
      const noticed = await Store.updateOne(guard, {
        $set: { ...deadline, 'billing.lastReminderAt': now },
      });
      if (noticed.modifiedCount) {
        result.notified += 1;
        await notifyStore(io, store, dueNotice(owed, graceEndsAt), { expireAt: graceEndsAt });
      }
    } catch (error) {
      noteProblem(error, { source: 'store billing' });
      console.error('Store billing sweep failed for a store:', error.message);
    }
  }
  // Months that started (just now, or before this was deployed) are charged.
  result.charged = await chargeStartedStoreSubscriptions(now);
  return result;
}

module.exports = {
  frozenNotice,
  withPaymentSlot,
  commissionOfOrder,
  applyGeneralRateAtMonthEnd,
  sortStoresBeforeRateChange,
  isFreeOwnDelivery,
  ownDeliveryRate,
  changeStorePlan,
  approvedStoreBilling,
  storeAppPlan,
  storePlanState,
  CODE_LENGTH,
  DEFAULT_CYCLE_DAYS,
  GRACE_DAYS,
  MAX_CODE_FAILURES,
  MAX_PARTIAL_GRACE_DAYS,
  PLANS,
  StoreBillingError,
  adjustStoreBalance,
  balanceOf,
  billingStage,
  billingState,
  billingSummary,
  bookAgreedOrder,
  bookStoreCommission,
  commissionFor,
  configureStoreBilling,
  confirmStorePaymentCode,
  entryView,
  notifyStore,
  unfreezeFields,
  generateStorePaymentCode,
  invoiceView,
  ordersWithOwedLines,
  invoicesOf,
  planView,
  rebookStoreCommission,
  recentEntries,
  recordStorePayment,
  runStoreBillingSweep,
  voidStoreCommission,
  onSubscription,
  overdueOf,
  chargeStoreSubscription,
  chargeStartedStoreSubscriptions,
  rollStoreSubscriptionMonths,
};
