const CommissionSetting = require('../models/CommissionSetting');
const Store = require('../models/Store');
const User = require('../models/User');
const { keepsRate } = require('./billingMonth');

const DEFAULT_COMMISSION = Object.freeze({
  type: 'fixed',
  value: 1,
});

function normalizeCommissionConfig(raw = {}) {
  const type = raw.type === 'percent' ? 'percent' : 'fixed';
  const numeric = Number(raw.value);
  const value =
    Number.isFinite(numeric) && numeric >= 0
      ? numeric
      : DEFAULT_COMMISSION.value;

  return { type, value };
}

async function getCommissionConfig() {
  try {
    const setting = await CommissionSetting.findOne({ key: 'platform' }).lean();
    return normalizeCommissionConfig(setting || DEFAULT_COMMISSION);
  } catch (_) {
    return { ...DEFAULT_COMMISSION };
  }
}

// ------------------------------------------------------------------
// Commission plans (the owner, 2026-12-09): a driver or a store picks one
// at sign-up and may change it from the account when nothing is owed.
//   per_order    the per-order commission above (1 ₪ by default), with
//                VAT added on top (16% by default);
//   subscription a fixed amount each calendar month (149 ₪ by default),
//                charged when the month starts, VAT 0.
// ------------------------------------------------------------------

const COMMISSION_PLANS = Object.freeze(['per_order', 'subscription']);
const DEFAULT_PLAN = 'per_order';
// "A calendar month" (services/billingMonth.js), and the free days at first.
const PLAN_CYCLE_DAYS = 30;
const DEFAULT_PLAN_SETTINGS = Object.freeze({
  subscriptionAmount: 149,
  vatPercent: 16,
});
const MAX_SUBSCRIPTION = 100000;

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizePlan(value) {
  return COMMISSION_PLANS.includes(value) ? value : null;
}

function planOf(account) {
  return normalizePlan(account?.commissionPlan) || DEFAULT_PLAN;
}

function normalizePlanSettings(raw = {}) {
  const amount = Number(raw.subscriptionAmount);
  const vat = Number(raw.vatPercent);
  return {
    subscriptionAmount: Number.isFinite(amount) && amount >= 0 && amount <= MAX_SUBSCRIPTION
      ? round2(amount)
      : DEFAULT_PLAN_SETTINGS.subscriptionAmount,
    vatPercent: Number.isFinite(vat) && vat >= 0 && vat <= 100
      ? round2(vat)
      : DEFAULT_PLAN_SETTINGS.vatPercent,
  };
}

/** Both plans as the sign-up, the account and the dashboard show them. */
async function getPlanSettings() {
  let setting = null;
  try {
    setting = await CommissionSetting.findOne({ key: 'platform' }).lean();
  } catch (_) {
    setting = null;
  }
  const perOrder = normalizeCommissionConfig(setting || DEFAULT_COMMISSION);
  return {
    perOrder,
    ...normalizePlanSettings(setting || DEFAULT_PLAN_SETTINGS),
    cycleDays: PLAN_CYCLE_DAYS,
  };
}

/** The dashboard saves the subscription amount and the VAT percent. */
async function setPlanSettings({ subscriptionAmount, vatPercent }) {
  const amount = Number(subscriptionAmount);
  const vat = Number(vatPercent);
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_SUBSCRIPTION) {
    return { ok: false, error: 'اكتب مبلغ الاشتراك الشهري بالشيكل (أكبر من 0).' };
  }
  if (!Number.isFinite(vat) || vat < 0 || vat > 100) {
    return { ok: false, error: 'نسبة ضريبة القيمة المضافة من 0 إلى 100.' };
  }
  await CommissionSetting.findOneAndUpdate(
    { key: 'platform' },
    { $set: { subscriptionAmount: round2(amount), vatPercent: round2(vat), updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
  return { ok: true, settings: await getPlanSettings() };
}

/** The VAT on [amount] at [percent]. */
function vatOf(amount, percent) {
  return round2((round2(amount) * (Number(percent) || 0)) / 100);
}

/**
 * What an order books for the platform under the driver's [plan]:
 * per order, the commission plus its VAT; a subscription, nothing (the
 * subscription is charged when the cycle ends).
 */
function bookedCommission(price, { plan = DEFAULT_PLAN, config = DEFAULT_COMMISSION, vatPercent = 0 } = {}) {
  if (normalizePlan(plan) === 'subscription') {
    return { platformCommission: 0, commissionVat: 0, commissionVatPercent: 0 };
  }
  const net = calculateCommission(price, config);
  const vat = vatOf(net, vatPercent);
  return {
    platformCommission: round2(net + vat),
    commissionVat: vat,
    commissionVatPercent: vat > 0 ? round2(vatPercent) : 0,
  };
}

/** The driver's own per-order amount (services/ownCommission.js), or null. */
function ownRateOf(account) {
  const value = account?.ownCommission?.value;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/**
 * The per-order amount kept for the rest of the month [billing] was in when
 * the general one changed, or the general one [general].
 */
function rateOfMonth(billing, general, now = new Date()) {
  const value = Number(billing?.lockedRateValue);
  if (billing?.lockedRateUntil && new Date(billing.lockedRateUntil) > now
    && billing.lockedRateValue !== null && Number.isFinite(value)) {
    return normalizeCommissionConfig({ type: billing.lockedRateType, value });
  }
  return general;
}

/**
 * The same for a store's own delivery: only what was kept for the month the
 * store is in, never what is left of another one.
 */
function storeRateOfMonth(billing, general, now = new Date()) {
  return keepsRate(billing) ? rateOfMonth(billing, general, now) : general;
}

/**
 * The per-order amount for [account] (a driver) now: his own when the owner
 * gave him one, the one kept for the rest of the month it was in when the
 * general amount changed, or the general one [general].
 */
function driverCommissionConfig(account, general, now = new Date()) {
  const own = ownRateOf(account);
  if (own !== null) return { type: 'fixed', value: own };
  return rateOfMonth(account?.commissionBilling, general, now);
}

/**
 * Before the general per-order amount changes from [previous]: every
 * account of [filter] in a month of collection (its fields under [path])
 * keeps [previous] until that month ends (one already keeping an older one
 * keeps that; [notKept]: what else counts as keeping none).
 */
async function keepRateUntilMonthEnd(Model, path, filter, previous, now, notKept = []) {
  const config = normalizeCommissionConfig(previous);
  const moved = await Model.updateMany(
    {
      ...filter,
      [`${path}.enabled`]: true,
      [`${path}.cycleEndsAt`]: { $gt: now },
      $or: [
        { [`${path}.lockedRateUntil`]: null },
        { [`${path}.lockedRateUntil`]: { $lte: now } },
        ...notKept,
      ],
    },
    [{
      $set: {
        [`${path}.lockedRateType`]: { $literal: config.type },
        [`${path}.lockedRateValue`]: { $literal: config.value },
        [`${path}.lockedRateUntil`]: `$${path}.cycleEndsAt`,
      },
    }],
    { updatePipeline: true },
  );
  return moved.modifiedCount || 0;
}

/** Every driver in a month of collection. */
const keepDriversRateUntilMonthEnd = (previous, now = new Date()) => keepRateUntilMonthEnd(
  User, 'commissionBilling', { role: 'provider', commissionPlan: { $ne: 'subscription' } }, previous, now,
);

/**
 * Every store in one, whatever its plan: the general amount is what it owes
 * for «بوصّلها أنا» (storeBilling.ownDeliveryRate). The commission on its
 * goods is kept on the store itself (storeBilling.takeGeneralRate).
 */
const keepStoresRateUntilMonthEnd = (previous, now = new Date()) => keepRateUntilMonthEnd(
  Store, 'billing', {}, previous, now,
  // Left of another month (storeRateOfMonth).
  [{ $expr: { $ne: ['$billing.lockedRateUntil', '$billing.cycleEndsAt'] } }],
);

function calculateCommission(price, config = DEFAULT_COMMISSION) {
  const normalized = normalizeCommissionConfig(config);
  const orderPrice = Number(price) || 0;
  const raw =
    normalized.type === 'percent'
      ? (orderPrice * normalized.value) / 100
      : normalized.value;
  const bounded = Math.min(Math.max(raw, 0), Math.max(orderPrice, 0));

  return Math.round(bounded * 100) / 100;
}

module.exports = {
  COMMISSION_PLANS,
  DEFAULT_PLAN,
  PLAN_CYCLE_DAYS,
  DEFAULT_PLAN_SETTINGS,
  normalizePlan,
  planOf,
  getPlanSettings,
  setPlanSettings,
  vatOf,
  bookedCommission,
  DEFAULT_COMMISSION,
  normalizeCommissionConfig,
  getCommissionConfig,
  calculateCommission,
  driverCommissionConfig,
  ownRateOf,
  keepDriversRateUntilMonthEnd,
  keepStoresRateUntilMonthEnd,
  rateOfMonth,
  storeRateOfMonth,
};
