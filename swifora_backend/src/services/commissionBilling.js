// Periodic commission collection per driver, and the payment codes that
// confirm a payment from the app.
//
// - From the dashboard each driver can have collection turned on, with its
//   own cycle (10 days, a month, 6 months...).
// - A month is the calendar month in Palestine (the owner, 2026-12-24;
//   services/billingMonth.js). In its last GRACE_DAYS days a driver with
//   commission due is told to pay before the month ends.
// - On day 1 of the next month an unpaid driver is frozen: they can still open
//   the app and confirm the payment, but cannot become available, receive
//   new orders or send offers. Orders already accepted can be finished.
// - The payment is confirmed with an 8-digit code generated from the
//   dashboard for that driver only. It settles its own amount (whole
//   shekels: services/wholeShekels.js) and unfreezes the driver; the month
//   goes on as it is. Dues added since stay owed, and those of the last
//   days of a month already paid wait for the next month's end.
// - A payment or reset recorded from the dashboard does the same.
// - The monthly subscription (the owner, 2026-12-10) runs in calendar
//   months, whatever happens: frozen or not, working or not. Each month is
//   charged when it starts (the first one for the days left in it) and is
//   due by its end: the warning in its last days, then the freeze until it
//   is paid; the months go on meanwhile. A payment never moves the months.
//   With nothing owed the driver may change plan at once.
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const Order = require('../models/Order');
const PaymentCode = require('../models/PaymentCode');
const CommissionPayment = require('../models/CommissionPayment');
const DriverSubscriptionCharge = require('../models/DriverSubscriptionCharge');
const {
  PLAN_CYCLE_DAYS,
  driverCommissionConfig,
  getPlanSettings,
  normalizePlan,
  ownRateOf,
  planOf,
} = require('./commissionSettings');
const {
  splitCommission, commissionCutoff, commissionDueAt, isCommissionDue, insuranceCreditAfterPayment, adjustmentAfterPayment,
} = require('./commissionLedger');
const { codeExpiry } = require('./paymentCodeHours');
const { payableOf, isWorthAsking, settlesDue } = require('./wholeShekels');
const { actionSummary, snapshot, commissionStateFilter, recordAction } = require('./commissionActions');
const { executeTransaction } = require('./transaction');
const { createUserNotification } = require('./mobileNotifications');
const { recordActivity } = require('./accountActivity');
const { issueDriverInvoice } = require('./driverInvoices');
const { takeCodeTry, lockCodeTries, giveBackCodeTry } = require('./codeTries');
const { paidPart } = require('./freeMonth');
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
const { deadlineFields, postponementAfterPayment } = require('./postponement');
const { MANUAL_PARTIAL, payText } = require('./paymentMethods');
const { leftForDriver } = require('./remainingStops');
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
// Days a partial payment may give a frozen (or notified) driver to pay the rest.
const MAX_PARTIAL_GRACE_DAYS = 30;
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

const COMMISSION_ORDER_STATUSES = ['accepted', 'fulfilling', 'completed'];

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/** A whole number of days in range, or null. */
function normalizeCycleDays(value) {
  const days = Number(value);
  if (!Number.isInteger(days) || days < MIN_CYCLE_DAYS || days > MAX_CYCLE_DAYS) {
    return null;
  }
  return days;
}

function isCommissionFrozen(user) {
  return Boolean(user?.commissionBilling?.frozenAt);
}

/**
 * Where the driver stands: 'off', 'cycle' (counting down), 'grace' (must
 * pay before graceEndsAt) or 'frozen'.
 */
function billingStage(user) {
  const billing = user?.commissionBilling || {};
  if (billing.frozenAt) return 'frozen';
  if (!billing.enabled) return 'off';
  if (billing.graceEndsAt) return 'grace';
  return 'cycle';
}

/** The shape the app and the dashboard read. */
function billingState(user, now = new Date()) {
  const billing = user?.commissionBilling || {};
  const lockedUntil =
    billing.codeLockedUntil && new Date(billing.codeLockedUntil) > now
      ? billing.codeLockedUntil
      : null;
  return {
    enabled: billing.enabled === true,
    stage: billingStage(user),
    cycleDays: normalizeCycleDays(billing.cycleDays) || DEFAULT_CYCLE_DAYS,
    cycleStartedAt: billing.cycleStartedAt || null,
    cycleEndsAt: lastMoment(billing.cycleEndsAt),
    graceEndsAt: lastMoment(billing.graceEndsAt),
    graceDays: GRACE_DAYS,
    frozen: Boolean(billing.frozenAt),
    frozenAt: billing.frozenAt || null,
    codeLockedUntil: lockedUntil,
  };
}

function cycleDaysOf(user) {
  return normalizeCycleDays(user?.commissionBilling?.cycleDays) || DEFAULT_CYCLE_DAYS;
}

/**
 * $set fields that start a new cycle now (or turn collection off). Not
 * [settled]: something of the new month is owed already, so it is asked for
 * at this month's end even when it starts in its last days.
 */
function freshCycleFields(user, now = new Date(), { settled = true } = {}) {
  const enabled = user?.commissionBilling?.enabled === true;
  const period = enabled ? openPeriod(now, cycleDaysOf(user)) : null;
  return {
    'commissionBilling.cycleStartedAt': period?.cycleStartedAt || null,
    'commissionBilling.cycleEndsAt': period?.cycleEndsAt || null,
    'commissionBilling.clearedEndsAt': (settled && period?.clearedEndsAt) || null,
    'commissionBilling.graceEndsAt': null,
    'commissionBilling.frozenAt': null,
    'commissionBilling.lastReminderAt': null,
    ...postponementAfterPayment('commissionBilling', user?.commissionBilling, settled, now),
  };
}

/** $set fields that lift a freeze: availability comes back as it was. */
function unfreezeFields(user) {
  const billing = user?.commissionBilling || {};
  if (!billing.frozenAt) return {};
  return billing.availableAtFreeze === true ? { isAvailable: true } : {};
}

/** Whether the time to pay has passed: notified, frozen, or a cycle that just ended. */
function isPastDue(user, now = new Date()) {
  const billing = user?.commissionBilling || {};
  return Boolean(billing.graceEndsAt || billing.frozenAt)
    || (billing.enabled === true && Boolean(billing.cycleEndsAt) && new Date(billing.cycleEndsAt) <= now);
}

/** A driver on the subscription, whose months are running. */
function onSubscription(user) {
  const billing = user?.commissionBilling || {};
  return planOf(user) === 'subscription'
    && billing.enabled === true
    && Boolean(billing.cycleStartedAt)
    && Boolean(billing.cycleEndsAt);
}

/**
 * Whether a payment leaves the cycle as it is: the subscription's months,
 * and a calendar month that is still running.
 */
function keepsCycle(user, now = new Date()) {
  const billing = user?.commissionBilling || {};
  return onSubscription(user) || (
    billing.enabled === true
    && isCalendar(cycleDaysOf(user))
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
function cycleAfterPaymentFields(user, now = new Date(), { settled = true } = {}) {
  if (!keepsCycle(user, now)) return freshCycleFields(user, now, { settled });
  const billing = user.commissionBilling;
  return {
    ...(settled && inWarning(billing.cycleEndsAt, cycleDaysOf(user), now)
      ? { 'commissionBilling.clearedEndsAt': billing.cycleEndsAt }
      : {}),
    'commissionBilling.graceEndsAt': null,
    'commissionBilling.frozenAt': null,
    'commissionBilling.lastReminderAt': null,
    ...postponementAfterPayment('commissionBilling', user?.commissionBilling, settled, now),
  };
}

async function commissionOrders(driverId) {
  return Order.find({
    providerId: driverId,
    status: { $in: COMMISSION_ORDER_STATUSES },
  })
    .select('platformCommission acceptedAt commissionBookedAt completedAt createdAt')
    .lean();
}

async function unpaidCommission(driver) {
  const orders = await commissionOrders(driver._id);
  return splitCommission(orders, driver).unpaid;
}

/**
 * What has to be paid: all that is owed, except the month the driver is in
 * (it is due by its end, so from its warning days): the subscription's
 * charge, or what came since the month before ended.
 */
async function overdueCommission(driver, now = new Date()) {
  const orders = await commissionOrders(driver._id);
  const unpaid = splitCommission(orders, driver).unpaid;
  if (!(unpaid > 0)) return unpaid;
  const billing = driver.commissionBilling;
  // A deadline before the month's end is an instalment's, for the months before.
  const instalment = billing?.graceEndsAt && new Date(billing.graceEndsAt) < new Date(billing.cycleEndsAt);
  if (onSubscription(driver) && !billing.frozenAt && !instalment && !isCleared(billing)
    && inWarning(billing.cycleEndsAt, cycleDaysOf(driver), now)) return unpaid;
  return earlierDebt(driver, orders, unpaid, now);
}

/** What is left of [unpaid] from before the month the driver is in. */
async function earlierDebt(driver, orders, unpaid, now) {
  const billing = driver.commissionBilling;
  let thisMonth = 0;
  if (onSubscription(driver)) {
    const charge = await DriverSubscriptionCharge.findOne({
      driverId: driver._id,
      periodFrom: billing.cycleStartedAt,
    }).select('amount').lean();
    thisMonth = (Number(charge?.amount) || 0) + await owedSince(driver, orders, new Date(billing.cycleStartedAt));
  } else {
    const newMonth = newMonthStart(billing, now);
    if (newMonth) thisMonth = await owedSince(driver, orders, newMonth);
  }
  return Math.max(0, round2(unpaid - thisMonth));
}

/** Cancels the driver's codes that are not used yet. */
async function cancelActiveCodes(driverId, now = new Date()) {
  if (!mongoose.isValidObjectId(driverId)) return 0;
  const result = await PaymentCode.updateMany(
    { driverId, usedAt: null, cancelledAt: null },
    { $set: { cancelledAt: now } },
  );
  return result.modifiedCount || 0;
}

/**
 * After a payment or reset recorded from the dashboard: the driver owes
 * nothing up to now, so a new cycle starts, a freeze is lifted and codes
 * not used yet are cancelled.
 */
async function settleBilling(driverId, now = new Date(), { adminId = null } = {}) {
  const driver = await User.findById(driverId)
    .select('commissionPlan commissionBilling isAvailable')
    .lean();
  if (!driver) return;
  await cancelActiveCodes(driverId, now);
  await User.updateOne(
    { _id: driverId },
    { $set: { ...cycleAfterPaymentFields(driver, now), ...unfreezeFields(driver) } },
  );
  if (driver.commissionBilling?.frozenAt) {
    await recordActivity({
      type: 'billing_unfrozen',
      at: now,
      by: 'admin',
      adminId,
      providerId: driverId,
    });
  }
}

/**
 * Turns collection on or off for one driver, or changes the cycle.
 * Turning it on starts a cycle now; a new length in days keeps the start
 * date, and the calendar month ends with the month it is now (a
 * subscription's running month was charged: it ends as it is, and the new
 * length starts after it); turning it off lifts any notice or freeze.
 */
async function configureBilling(driverId, { enabled, cycleDays }, now = new Date()) {
  const driver = await User.findOne({ _id: driverId, role: 'provider' })
    .select('commissionPlan commissionBilling isAvailable')
    .lean();
  if (!driver) return { ok: false, status: 404, error: 'السائق غير موجود' };

  const days = normalizeCycleDays(cycleDays);
  if (days === null) {
    return {
      ok: false,
      status: 400,
      error: `مدة التحصيل يجب أن تكون عدداً صحيحاً من الأيام بين ${MIN_CYCLE_DAYS} و ${MAX_CYCLE_DAYS}.`,
    };
  }

  const billing = driver.commissionBilling || {};
  const wasEnabled = billing.enabled === true;
  const turnOn = enabled === true;
  const set = { 'commissionBilling.enabled': turnOn, 'commissionBilling.cycleDays': days };

  if (turnOn && !wasEnabled) {
    Object.assign(set, freshCycleFields({ commissionBilling: { enabled: true, cycleDays: days } }, now));
  } else if (turnOn && !onSubscription(driver) && (days !== billing.cycleDays || !billing.cycleEndsAt)) {
    const start = billing.cycleStartedAt || now;
    const period = openPeriod(now, days);
    set['commissionBilling.cycleStartedAt'] = start;
    set['commissionBilling.cycleEndsAt'] = isCalendar(days) ? period.cycleEndsAt : addDays(start, days);
    set['commissionBilling.clearedEndsAt'] = isCalendar(days) ? period.clearedEndsAt : null;
    // A warning for the old end no longer stands; the new end has its own.
    if (billing.graceEndsAt && !billing.frozenAt
      && String(billing.graceEndsAt) === String(billing.cycleEndsAt)) {
      set['commissionBilling.graceEndsAt'] = null;
      set['commissionBilling.lastReminderAt'] = null;
    }
  } else if (!turnOn) {
    Object.assign(set, freshCycleFields({ commissionBilling: { enabled: false } }, now));
    Object.assign(set, unfreezeFields(driver));
  }

  await User.updateOne({ _id: driverId }, { $set: set });
  await chargeSubscription(driverId, now);
  const updated = await User.findById(driverId).select('commissionBilling').lean();
  return { ok: true, billing: billingState(updated, now) };
}

function codeSecret() {
  // Required at startup (config.js), so it is always set here.
  const { loadSecurityConfig } = require('../config');
  return loadSecurityConfig().jwtSecret;
}

function hashCode(driverId, code) {
  return crypto
    .createHmac('sha256', codeSecret())
    .update(`payment-code:${driverId}:${code}`)
    .digest('hex');
}

function sameHash(a, b) {
  const left = Buffer.from(String(a), 'hex');
  const right = Buffer.from(String(b), 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function newCode() {
  return String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
}

const cents = (value) => Math.round(Number(value) * 100);

/**
 * What the staff member asked for: 'full' (the amount must be what is due
 * now or its whole shekels, as the dashboard filled it in) or 'partial' (a
 * typed amount below it, plus the days a frozen or notified driver gets to
 * pay the rest).
 */
function paymentRequest({ kind, amount, graceDays }, due, stage) {
  const bad = (error, status = 400) => ({ ok: false, status, error });
  if (kind !== 'full' && kind !== 'partial') return bad('اختر نوع الدفعة: سداد كامل أو سداد جزئي.');
  const raw = typeof amount === 'string' ? amount.trim() : amount;
  const value = Number(raw);
  if (raw === '' || raw === null || raw === undefined || !Number.isFinite(value) || value <= 0) {
    return bad('اكتب المبلغ الذي دفعه السائق.');
  }
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
    return bad('اكتب المبلغ بالشيكل، حتى منزلتين بعد الفاصلة.');
  }
  if (cents(value) > cents(due)) {
    return bad(`المبلغ أكبر من المستحق على السائق (${due.toFixed(2)} ₪).`, 409);
  }
  if (kind === 'full') {
    // All that is due, or its whole shekels: the code is for the whole
    // shekels, and the agorot stay owed for next time.
    const payable = payableOf(due);
    if (cents(value) !== cents(due) && cents(value) !== cents(payable)) {
      return bad(`تغيّر المستحق على السائق وأصبح ${due.toFixed(2)} ₪. أعد فتح نافذة تأكيد الدفع وتأكد.`, 409);
    }
    if (payable === 0) {
      return bad(`المستحق على السائق أقل من شيكل (${due.toFixed(2)} ₪)، فبيضل عليه للمرة الجاية.`, 409);
    }
    return { ok: true, kind, amount: payable, graceDays: null };
  }
  if (cents(value) === cents(due)) {
    return bad('المبلغ يساوي كل المستحق: اختر «سداد كامل».');
  }
  // Under one shekel would be left: as good as all of it.
  if (settlesDue(due, value)) return { ok: true, kind: 'full', amount: cents(value) / 100, graceDays: null };
  let days = null;
  if (stage === 'grace' || stage === 'frozen') {
    days = Number(graceDays);
    if (!Number.isInteger(days) || days < 1 || days > MAX_PARTIAL_GRACE_DAYS) {
      return bad(`اكتب عدد أيام السداد المؤقتة، من 1 إلى ${MAX_PARTIAL_GRACE_DAYS}.`);
    }
  }
  return { ok: true, kind, amount: cents(value) / 100, graceDays: days };
}

/**
 * Generates a payment code for one driver (dashboard), for the amount the
 * driver paid: all that is due ('full') or part of it ('partial'). Older
 * codes of the driver stop working. Returns the code itself once; only its
 * hash is kept.
 */
async function generatePaymentCode(driverId, {
  adminId = null,
  now = new Date(),
  kind = 'full',
  amount,
  graceDays,
} = {}) {
  const driver = await User.findOne({
    _id: driverId,
    role: 'provider',
    deleted: { $ne: true },
  })
    .select('commissionPaid commissionPaidAt commissionAdjustment insuranceDue commissionBilling')
    .lean();
  if (!driver) return { ok: false, status: 404, error: 'السائق غير موجود' };

  const due = await unpaidCommission(driver);
  if (due <= 0) {
    return { ok: false, status: 409, error: 'لا توجد مستحقات على هذا السائق حالياً.' };
  }
  const request = paymentRequest({ kind, amount, graceDays }, due, billingStage(driver));
  if (!request.ok) return request;

  await cancelActiveCodes(driver._id, now);
  const code = newCode();
  const record = await PaymentCode.create({
    driverId: driver._id,
    codeHash: hashCode(driver._id.toString(), code),
    kind: request.kind,
    amount: request.amount,
    graceDays: request.graceDays,
    cutoffAt: now,
    expiresAt: await codeExpiry(now),
    createdBy: mongoose.isValidObjectId(adminId) ? adminId : null,
    createdAt: now,
  });
  await recordActivity({
    type: 'payment_code_generated',
    at: now,
    by: 'admin',
    adminId,
    providerId: driver._id,
    amount: request.amount,
    reason: request.kind,
    refId: record._id,
    meta: { expiresAt: record.expiresAt, due, graceDays: request.graceDays },
  });
  return {
    ok: true,
    code,
    kind: request.kind,
    amount: request.amount,
    graceDays: request.graceDays,
    remaining: round2(due - request.amount),
    expiresAt: record.expiresAt,
  };
}

/** The driver's code that can still be used, without the code itself. */
async function activeCodeSummary(driverId, now = new Date()) {
  const active = await PaymentCode.findOne({
    driverId,
    usedAt: null,
    cancelledAt: null,
    expiresAt: { $gt: now },
  })
    .sort({ createdAt: -1 })
    .lean();
  if (!active) return null;
  return {
    kind: active.kind || 'full',
    amount: active.amount,
    graceDays: active.graceDays ?? null,
    createdAt: active.createdAt,
    expiresAt: active.expiresAt,
  };
}

/** The driver's latest codes, for the dashboard's record. */
async function recentCodes(driverId, limit = 5) {
  const rows = await PaymentCode.find({ driverId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  return rows.map((row) => ({
    kind: row.kind || 'full',
    amount: row.amount,
    graceDays: row.graceDays ?? null,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    usedAt: row.usedAt,
    cancelledAt: row.cancelledAt,
    paidAmount: row.paidAmount || 0,
  }));
}

function failure(status, code, error, extra = {}) {
  return { ok: false, status, code, error, ...extra };
}

/**
 * The driver enters a payment code in the app. On a match it takes the
 * code's amount off what he owes (dues added since stay owed; more than he
 * owes now is his credit), lifts a freeze and starts a new cycle. Wrong
 * codes count; too many lock the box for an hour.
 */
async function confirmPaymentCode({ driverId, code, io = null, now = new Date() }) {
  const result = await confirmCode({ driverId, code, io, now });
  // Paid after the month ended: the new month starts, and is charged.
  if (result?.ok) await chargeSubscription(driverId, now);
  return result;
}

async function confirmCode({ driverId, code, io, now }) {
  const value = typeof code === 'string' ? code.trim() : '';
  if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(value)) {
    return failure(400, 'CODE_FORMAT', 'أدخل رمز التأكيد المكوّن من 8 أرقام.');
  }

  let driver = await User.findOne({
    _id: driverId,
    role: 'provider',
    deleted: { $ne: true },
  });
  if (!driver) return failure(404, 'NOT_FOUND', 'الحساب غير موجود.');

  const billing = driver.commissionBilling || {};
  if (billing.codeLockedUntil && billing.codeLockedUntil > now) {
    return failure(
      429,
      'CODE_LOCKED',
      'تم إيقاف إدخال الرمز مؤقتاً بسبب محاولات خاطئة متكررة. حاول بعد ساعة أو تواصل مع الدعم.',
      { lockedUntil: billing.codeLockedUntil },
    );
  }

  // One try, taken before the compare (services/codeTries.js).
  const tries = {
    Model: User, filter: { _id: driver._id }, path: 'commissionBilling', max: MAX_CODE_FAILURES, lockMs: CODE_LOCK_MS, now,
  };
  const taken = await takeCodeTry(tries);
  if (!taken.ok) {
    return failure(
      429,
      'CODE_LOCKED',
      'تم إيقاف إدخال الرمز مؤقتاً بسبب محاولات خاطئة متكررة. حاول بعد ساعة أو تواصل مع الدعم.',
      { lockedUntil: taken.lockedUntil },
    );
  }

  const active = await PaymentCode.findOne({
    driverId: driver._id,
    usedAt: null,
    cancelledAt: null,
  }).sort({ createdAt: -1 });
  const matches = Boolean(active) && sameHash(hashCode(driver._id.toString(), value), active.codeHash);

  if (!matches) {
    if (taken.used >= MAX_CODE_FAILURES) {
      return failure(
        429,
        'CODE_LOCKED',
        'تم إيقاف إدخال الرمز مؤقتاً بسبب محاولات خاطئة متكررة. حاول بعد ساعة أو تواصل مع الدعم.',
        { lockedUntil: await lockCodeTries(tries) },
      );
    }
    return failure(400, 'CODE_INVALID', 'رمز التأكيد غير صحيح.', {
      attemptsLeft: MAX_CODE_FAILURES - taken.used,
    });
  }
  await giveBackCodeTry(tries);
  driver = await User.findById(driver._id);

  if (active.expiresAt <= now) {
    return failure(410, 'CODE_EXPIRED', 'انتهت صلاحية رمز التأكيد. اطلب رمزاً جديداً من فريق المبيعات.');
  }

  // Claim it first, so the same code cannot be used twice.
  const claimed = await PaymentCode.findOneAndUpdate(
    { _id: active._id, usedAt: null, cancelledAt: null },
    { $set: { usedAt: now } },
    { returnDocument: 'after' },
  );
  if (!claimed) {
    return failure(409, 'CODE_USED', 'تم استخدام رمز التأكيد هذا مسبقاً.');
  }
  if (claimed.kind === 'partial') return confirmPartialPayment({ driver, claimed, io, now });

  // Settle the code's own amount: what the driver handed over. Dues added
  // after it was made stay owed, and when he owes less now (an order was
  // cancelled) the rest is his credit. The write only lands while the
  // driver's dues are still what was read, so a payment recorded from the
  // dashboard at the same moment is never overwritten or counted twice: on
  // a clash the driver is read again and the dues decided again.
  let orders;
  let previous;
  let paid = 0;
  let payment = null;
  let insuranceDue = 0;
  let adjustment = 0;
  for (let attempt = 0; ; attempt += 1) {
    orders = await commissionOrders(driver._id);
    previous = snapshot(driver);
    paid = 0;
    payment = null;
    // What customers' debts still owe him stays his after the payment.
    // The code settles his insurance as of the time it was made: what he
    // collected (or was charged or paid) after that stays for next time.
    const insuranceLater = await require('./insurance').insuranceDueAddedSince(driver._id, claimed.cutoffAt);
    const atCode = { ...(typeof driver.toObject === 'function' ? driver.toObject() : driver), insuranceDue: round2((Number(driver.insuranceDue) || 0) - insuranceLater) };
    insuranceDue = round2(insuranceCreditAfterPayment(orders, atCode, claimed.cutoffAt) + insuranceLater);
    // A payment recorded from the dashboard after the code was generated
    // already covers it; then the code only lifts the freeze.
    // (An old account marked paid with no date is not one.)
    if (driver.commissionPaidAt && commissionCutoff(driver) >= claimed.cutoffAt) break;

    const amount = round2(claimed.amount);
    adjustment = adjustmentAfterPayment(orders, driver, { amount, cutoff: claimed.cutoffAt, insuranceDue });
    const settled = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const write = await User.updateOne(
          { _id: driver._id, ...commissionStateFilter(previous) },
          {
            $set: {
              commissionPaid: true,
              commissionPaidAt: claimed.cutoffAt,
              commissionResetAt: null,
              commissionAdjustment: adjustment,
              insuranceDue,
            },
          },
          { session },
        );
        if (write.matchedCount === 0) return { changed: true };
        if (amount <= 0) return { changed: false, payment: null };
        const [created] = await CommissionPayment.create([{
          driverId: driver._id,
          amount,
          method: 'driver_code',
          note: 'تأكيد الدفع برمز من التطبيق',
          paidAt: now,
        }], { session });
        return { changed: false, payment: created };
      },
    });
    if (!settled.changed) {
      driver.commissionPaid = true;
      driver.commissionPaidAt = claimed.cutoffAt;
      driver.commissionResetAt = null;
      driver.commissionAdjustment = adjustment;
      driver.insuranceDue = insuranceDue;
      payment = settled.payment;
      paid = payment ? amount : 0;
      break;
    }
    if (attempt >= 4) throw new Error('commission dues kept changing while confirming a code');
    driver = await User.findById(driver._id);
    if (!driver) throw new Error('driver disappeared while confirming a code');
  }

  // Lift the freeze and start a new cycle. Only these fields are written, so
  // a payment recorded meanwhile from the dashboard stays as it is.
  const current = driver.commissionBilling || {};
  const wasFrozen = Boolean(current.frozenAt);
  const billingUpdate = {
    ...cycleAfterPaymentFields(driver, now),
    'commissionBilling.graceEndsAt': null,
    'commissionBilling.frozenAt': null,
    'commissionBilling.lastReminderAt': null,
    'commissionBilling.codeFailures': 0,
    'commissionBilling.codeLockedUntil': null,
  };
  if (wasFrozen && current.availableAtFreeze === true) billingUpdate.isAvailable = true;
  await User.updateOne({ _id: driver._id }, { $set: billingUpdate });
  for (const [field, value] of Object.entries(billingUpdate)) driver.set(field, value);

  let actionId = null;
  let paymentId = null;
  if (paid > 0) {
    const action = await recordAction({
      driverId: driver._id,
      type: 'payment',
      at: now,
      amount: paid,
      previous,
      after: {
        commissionPaid: true,
        commissionPaidAt: claimed.cutoffAt,
        commissionResetAt: null,
        commissionAdjustment: adjustment,
        insuranceDue,
      },
      paymentId: payment._id,
      createdBy: claimed.createdBy,
    });
    actionId = action._id;
    paymentId = payment._id;
  }
  await PaymentCode.updateOne(
    { _id: claimed._id },
    { $set: { actionId, paidAmount: paid } },
  );

  // The sales invoice for the paid period, and the statement lines.
  const remaining = splitCommission(orders, driver).unpaid;
  const invoice = paid > 0
    ? await issueDriverInvoice({
      driverId: driver._id,
      previous,
      periodTo: claimed.cutoffAt,
      paidAmount: paid,
      remaining,
      method: 'driver_code',
      paymentId,
      actionId,
      adminId: claimed.createdBy,
      now,
    })
    : null;
  await recordActivity([
    paid > 0 && {
      type: 'commission_paid',
      at: now,
      by: 'driver',
      providerId: driver._id,
      amount: paid,
      reason: 'driver_code',
      refId: paymentId,
      meta: { invoiceId: invoice?._id || null, invoiceCode: invoice?.code || null },
    },
    wasFrozen && {
      type: 'billing_unfrozen',
      at: now,
      by: 'driver',
      providerId: driver._id,
      reason: 'driver_code',
    },
  ]);

  // Only the freeze for the dues is lifted: «إعادة تفعيل حسابك» when nothing
  // else stops him, in the notice and in the app's own words (unfrozen).
  const stillStopped = wasFrozen ? leftForDriver(driver, now) : [];
  const reopened = wasFrozen && stillStopped.length === 0;
  await createUserNotification({
    io,
    userId: driver._id,
    type: 'commission_confirmed',
    title: 'تم تأكيد دفع المستحقات',
    body: [
      `تم تأكيد دفع عمولة المنصة${reopened ? ' وإعادة تفعيل حسابك' : ''}. شكراً لك.`,
      ...stillStopped,
    ].join(' '),
    push: false,
  }).catch(() => {});

  return {
    ok: true,
    status: 200,
    amount: paid,
    remaining,
    invoice: invoice ? { id: String(invoice._id), code: invoice.code } : null,
    unfrozen: reopened,
    billing: billingState(driver, now),
  };
}

/**
 * A partial payment code: what the driver paid comes off what is due (more
 * than is due now is his credit). A frozen or notified driver gets the
 * code's days to pay the rest: the freeze is lifted and the notice runs
 * until then; after it, unpaid, the sweep freezes the driver as usual. The
 * cycle is kept.
 */
/**
 * What the driver has come to owe since [from]: orders and insurance of the
 * month he is in. Credit he got in it is not counted: it pays the oldest.
 */
async function owedSince(driver, orders, from) {
  const commission = orders
    .filter((order) => isCommissionDue(order, driver) && commissionDueAt(order) && new Date(commissionDueAt(order)) >= from)
    .reduce((sum, order) => sum + (Number(order.platformCommission) || 0), 0);
  return round2(commission + await require('./insurance').insuranceDueAddedSince(driver._id, from, { chargesOnly: true }));
}

// How a part payment is written down: with a code in the app, or recorded
// by the team ([byHand], recordPartialPayment).
const BY_CODE = Object.freeze({
  by: 'driver', method: 'driver_code_partial', invoiceMethod: 'driver_code_partial', payVia: '', note: '',
});

async function confirmPartialPayment({ driver: loaded, claimed, io, now, byHand = null }) {
  const how = byHand || BY_CODE;
  let driver = loaded;
  let orders;
  let previous;
  let paid = 0;
  let payment = null;
  let adjustment = 0;
  for (let attempt = 0; ; attempt += 1) {
    orders = await commissionOrders(driver._id);
    previous = snapshot(driver);
    const due = splitCommission(orders, driver).unpaid;
    // Recorded by hand: only against the dues the page showed, so a second
    // press finds them changed.
    if (byHand && cents(due) !== cents(byHand.due)) return duesChanged(due);
    // More than is due now is kept as his credit, except after a payment
    // recorded from the dashboard since, which already covered the code.
    const covered = driver.commissionPaidAt && commissionCutoff(driver) >= claimed.cutoffAt;
    const amount = round2(covered ? Math.min(Number(claimed.amount) || 0, due) : claimed.amount);
    adjustment = round2((Number(previous.commissionAdjustment) || 0) - amount);
    const settled = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        if (amount <= 0) return { changed: false, payment: null };
        const write = await User.updateOne(
          { _id: driver._id, ...commissionStateFilter(previous) },
          { $set: { commissionAdjustment: adjustment } },
          { session },
        );
        if (write.matchedCount === 0) return { changed: true };
        const [created] = await CommissionPayment.create([{
          driverId: driver._id,
          amount,
          method: how.method,
          payVia: how.payVia,
          note: how.note || (byHand ? 'دفعة جزئية من لوحة التحكم' : 'دفعة جزئية برمز تأكيد من التطبيق'),
          paidAt: now,
        }], { session });
        return { changed: false, payment: created };
      },
    });
    if (!settled.changed) {
      payment = settled.payment;
      paid = payment ? amount : 0;
      if (payment) driver.commissionAdjustment = adjustment;
      break;
    }
    if (byHand) return duesChanged(due);
    if (attempt >= 4) throw new Error('commission dues kept changing while confirming a code');
    driver = await User.findById(driver._id);
    if (!driver) throw new Error('driver disappeared while confirming a code');
  }

  const remaining = splitCommission(orders, driver).unpaid;
  const current = driver.commissionBilling || {};
  const wasFrozen = Boolean(current.frozenAt);
  const billingUpdate = {
    'commissionBilling.codeFailures': 0,
    'commissionBilling.codeLockedUntil': null,
  };
  let payBy = null;
  let unfrozen = false;
  // The last of a month that ended: what is left came in this month, and is
  // due at its end.
  const left = await earlierDebt(driver, orders, remaining, now);
  if (!isWorthAsking(left)) {
    // Nothing (or under a shekel) left after all: as a full payment.
    Object.assign(billingUpdate, cycleAfterPaymentFields(driver, now, { settled: !isWorthAsking(remaining) }));
    unfrozen = wasFrozen;
  } else if (
    current.enabled === true
    && (wasFrozen || current.graceEndsAt)
    && Number(claimed.graceDays) > 0
  ) {
    // Never before a day the freeze was put off to.
    Object.assign(billingUpdate, deadlineFields(
      'commissionBilling', current, instalmentDeadline(current, Number(claimed.graceDays), now), now,
    ));
    payBy = billingUpdate['commissionBilling.graceEndsAt'];
    billingUpdate['commissionBilling.frozenAt'] = null;
    billingUpdate['commissionBilling.lastReminderAt'] = now;
    unfrozen = wasFrozen;
  }
  if (unfrozen && current.availableAtFreeze === true) billingUpdate.isAvailable = true;
  await User.updateOne({ _id: driver._id }, { $set: billingUpdate });
  for (const [field, value] of Object.entries(billingUpdate)) driver.set(field, value);

  let actionId = null;
  let paymentId = null;
  let action = null;
  if (paid > 0) {
    action = await recordAction({
      driverId: driver._id,
      type: 'payment',
      at: now,
      amount: paid,
      previous,
      after: {
        commissionPaid: previous.commissionPaid,
        commissionPaidAt: previous.commissionPaidAt,
        commissionResetAt: previous.commissionResetAt,
        commissionAdjustment: adjustment,
        insuranceDue: previous.insuranceDue,
      },
      paymentId: payment._id,
      payVia: how.payVia,
      note: how.note,
      createdBy: claimed.createdBy,
    });
    actionId = action._id;
    paymentId = payment._id;
  }
  // By hand: a code made for the same money must not take it off again.
  if (byHand) await cancelActiveCodes(driver._id, now);
  else await PaymentCode.updateOne({ _id: claimed._id }, { $set: { actionId, paidAmount: paid } });

  const invoice = paid > 0
    ? await issueDriverInvoice({
      driverId: driver._id,
      previous,
      periodTo: now,
      paidAmount: paid,
      remaining,
      method: how.invoiceMethod,
      payVia: how.payVia,
      paymentId,
      actionId,
      adminId: claimed.createdBy,
      now,
      partial: true,
    })
    : null;
  await recordActivity([
    paid > 0 && {
      type: 'commission_paid',
      at: now,
      by: how.by,
      ...(byHand ? { adminId: claimed.createdBy, note: payText(how) } : {}),
      providerId: driver._id,
      amount: paid,
      reason: how.method,
      refId: paymentId,
      meta: { invoiceId: invoice?._id || null, invoiceCode: invoice?.code || null, remaining, payBy },
    },
    unfrozen && {
      type: 'billing_unfrozen',
      at: now,
      by: how.by,
      providerId: driver._id,
      reason: how.method,
    },
  ]);

  const stillStopped = unfrozen ? leftForDriver(driver, now) : [];
  const reopened = unfrozen && stillStopped.length === 0;
  const rest = remaining > 0
    ? ` المتبقي عليك ${round2(remaining).toFixed(2)} ₪${payBy ? `، ادفعه قبل ${formatDeadline(payBy)} حتى لا تُجمَّد الخدمة لديك` : ''}.`
    : '';
  await createUserNotification({
    io,
    userId: driver._id,
    type: 'commission_confirmed',
    title: 'تم تأكيد دفعة من المستحقات',
    body: [
      `تم تأكيد دفع ${round2(paid).toFixed(2)} ₪ من عمولة المنصة${reopened ? ' وإعادة تفعيل حسابك' : ''}.${rest}`,
      ...stillStopped,
    ].join(' '),
    push: false,
  }).catch(() => {});

  return {
    ok: true,
    status: 200,
    partial: true,
    amount: paid,
    remaining,
    payBy: lastMoment(payBy),
    ...(byHand ? { action: actionSummary(action) } : {}),
    invoice: invoice ? { id: String(invoice._id), code: invoice.code } : null,
    unfrozen: reopened,
    billing: billingState(driver, now),
  };
}

function duesChanged(due) {
  return failure(409, 'COMMISSION_CHANGED', `تغيّر المستحق على السائق وصار ${due.toFixed(2)} ₪، وغالباً انسجّلت الدفعة. حدّث الصفحة وتأكد قبل ما تعيد.`);
}

/**
 * A part payment the team received by hand: the same effect and rules as a
 * part-payment code (a late driver gets [graceDays] for the rest), without
 * the code. [due] is what the page showed the driver owes: when it is not
 * that any more nothing is recorded, so a second press pays nothing.
 */
async function recordPartialPayment(driverId, {
  amount, due, graceDays = null, payVia = '', note = '', adminId = null, io = null, now = new Date(),
}) {
  const driver = await User.findOne({ _id: driverId, role: 'provider', deleted: { $ne: true } });
  if (!driver) return failure(404, 'NOT_FOUND', 'السائق غير موجود');
  const result = await confirmPartialPayment({
    driver,
    claimed: { amount, cutoffAt: now, graceDays, createdBy: mongoose.isValidObjectId(adminId) ? adminId : null },
    io,
    now,
    byHand: {
      by: 'admin', method: MANUAL_PARTIAL, invoiceMethod: 'manual_admin', payVia, note, due,
    },
  });
  if (result.ok) await chargeSubscription(driverId, now);
  return result;
}

function dueNotice(amount, graceEndsAt) {
  return {
    type: 'commission_due',
    title: 'عمولة المنصة مستحقة',
    body: `عليك دفع عمولة المنصة المستحقة (${round2(amount).toFixed(2)} ₪) قبل ${formatDeadline(graceEndsAt)}، وإلا سيتم تجميد الخدمة لديك.`,
  };
}

function frozenNotice(amount) {
  return {
    type: 'commission_frozen',
    title: 'تم تجميد الحساب',
    body: `تم تجميد حسابك لعدم دفع عمولة المنصة المستحقة (${round2(amount).toFixed(2)} ₪). تواصل مع الدعم، وبعد الدفع أدخل رمز تأكيد الدفع من شاشة «ادفع الآن».`,
  };
}

async function notify(io, driverId, notice, expireAt) {
  await createUserNotification({
    io,
    userId: driverId,
    ...notice,
    pinned: true,
    ...(expireAt ? { expireAt } : {}),
  }).catch(() => {});
}

/**
 * Per-order months from before 2026-12-24 (30 days from the driver's own
 * start) now end with the calendar month they end in: never earlier than
 * they did. A subscription month was charged for its days, so it ends as it
 * was and the next one starts from there. Returns how many moved.
 */
async function alignCalendarMonths(now = new Date()) {
  const drivers = await User.find({
    role: 'provider',
    commissionPlan: { $ne: 'subscription' },
    'commissionBilling.enabled': true,
    'commissionBilling.cycleDays': { $in: [DEFAULT_CYCLE_DAYS, null] },
    'commissionBilling.cycleEndsAt': { $gt: now },
    'commissionBilling.graceEndsAt': null,
    'commissionBilling.frozenAt': null,
  }).select('commissionBilling.cycleEndsAt commissionBilling.lockedRateUntil').lean();
  let moved = 0;
  for (const driver of drivers) {
    const { cycleEndsAt, lockedRateUntil } = driver.commissionBilling;
    if (isMonthStart(cycleEndsAt)) continue;
    const end = monthEndFrom(cycleEndsAt);
    // The old per-order amount, kept until the month ends, moves with it.
    const keepsRate = lockedRateUntil && new Date(lockedRateUntil).getTime() === new Date(cycleEndsAt).getTime();
    const result = await User.updateOne(
      {
        _id: driver._id,
        'commissionBilling.cycleEndsAt': cycleEndsAt,
        'commissionBilling.graceEndsAt': null,
        'commissionBilling.frozenAt': null,
      },
      {
        $set: {
          'commissionBilling.cycleEndsAt': end,
          ...(keepsRate ? { 'commissionBilling.lockedRateUntil': end } : {}),
        },
      },
    );
    moved += result.modifiedCount;
  }
  return moved;
}

/**
 * One pass over the drivers in the last days of their cycle, whose cycle
 * ended, who were told to pay or are frozen. Safe to run often: every step
 * is guarded on the state it read.
 */
async function runBillingSweep({ io = null, now = new Date() } = {}) {
  await applyPendingPlans(now);
  await alignCalendarMonths(now);
  const rolled = await rollSubscriptionMonths({ io, now });
  const drivers = await User.find({
    role: 'provider',
    deleted: { $ne: true },
    $or: [
      { 'commissionBilling.enabled': true, 'commissionBilling.cycleEndsAt': { $lte: addDays(now, GRACE_DAYS) } },
      { 'commissionBilling.graceEndsAt': { $ne: null } },
      { 'commissionBilling.frozenAt': { $ne: null } },
    ],
  })
    .select('commissionPlan commissionPaid commissionPaidAt commissionResetAt commissionAdjustment commissionExemptions insuranceDue commissionBilling isAvailable')
    .lean();

  const summary = { checked: drivers.length, noticed: rolled.noticed, reminded: 0, frozen: 0, cleared: 0 };

  for (const driver of drivers) {
    const billing = driver.commissionBilling || {};
    const guard = {
      _id: driver._id,
      'commissionBilling.graceEndsAt': billing.graceEndsAt || null,
      'commissionBilling.frozenAt': billing.frozenAt || null,
      'commissionBilling.cycleEndsAt': billing.cycleEndsAt || null,
      'commissionBilling.clearedEndsAt': billing.clearedEndsAt || null,
      'commissionBilling.postponedUntil': billing.postponedUntil || null,
      // Not paid, reset or charged since it was read.
      ...commissionStateFilter(snapshot(driver)),
    };
    const running = billing.enabled === true && !billing.graceEndsAt && !billing.frozenAt;
    const ended = Boolean(billing.cycleEndsAt) && new Date(billing.cycleEndsAt) <= now;
    // Not in the warning days yet, or already found with nothing due in them.
    if (running && !ended
      && (isCleared(billing) || !inWarning(billing.cycleEndsAt, cycleDaysOf(driver), now))) continue;
    const unpaid = await overdueCommission(driver, now);

    // The warning days start with nothing due: what comes in them waits for
    // the next month.
    if (running && !ended && !isWorthAsking(unpaid)) {
      await User.updateOne(guard, { $set: { 'commissionBilling.clearedEndsAt': billing.cycleEndsAt } });
      continue;
    }

    // Turned off, nothing due (or under a shekel), or due with the next
    // month: any notice or freeze is lifted, and a month that ended is
    // followed by the next (the subscription's months rolled above).
    if (!billing.enabled || !isWorthAsking(unpaid) || (running && isCleared(billing))) {
      const settled = !isWorthAsking(await unpaidCommission(driver));
      const result = await User.updateOne(guard, {
        $set: { ...cycleAfterPaymentFields(driver, now, { settled }), ...unfreezeFields(driver) },
      });
      if (result.modifiedCount && (billing.graceEndsAt || billing.frozenAt)) summary.cleared += 1;
      continue;
    }

    if (billing.frozenAt) continue;

    if (billing.graceEndsAt) {
      if (new Date(billing.graceEndsAt) <= now) {
        const result = await User.updateOne(guard, {
          $set: {
            'commissionBilling.frozenAt': now,
            'commissionBilling.availableAtFreeze': driver.isAvailable !== false,
            isAvailable: false,
          },
        });
        if (result.modifiedCount) {
          summary.frozen += 1;
          await recordActivity({
            type: 'billing_frozen',
            at: now,
            by: 'system',
            providerId: driver._id,
            amount: unpaid,
          });
          await notify(io, driver._id, frozenNotice(unpaid));
        }
      } else if (
        !billing.lastReminderAt
        || now - new Date(billing.lastReminderAt) >= REMINDER_INTERVAL_MS
      ) {
        const result = await User.updateOne(guard, {
          $set: { 'commissionBilling.lastReminderAt': now },
        });
        if (result.modifiedCount) {
          summary.reminded += 1;
          await notify(io, driver._id, dueNotice(unpaid, billing.graceEndsAt), new Date(billing.graceEndsAt));
        }
      }
      continue;
    }

    // The last days of the cycle with commission due: pay before it ends,
    // or by the day the freeze was put off to.
    const deadline = deadlineFields(
      'commissionBilling', billing, payDeadline(billing.cycleEndsAt, cycleDaysOf(driver), now), now,
    );
    const graceEndsAt = deadline['commissionBilling.graceEndsAt'];
    const result = await User.updateOne(guard, {
      $set: { ...deadline, 'commissionBilling.lastReminderAt': now },
    });
    if (result.modifiedCount) {
      summary.noticed += 1;
      await notify(io, driver._id, dueNotice(unpaid, graceEndsAt), graceEndsAt);
    }
  }

  // Months that started (just now, or before this was deployed) are charged.
  summary.charged = await chargeStartedSubscriptions(now);
  return summary;
}

/**
 * Books one subscription month [from, to) for the driver, once. A payment
 * code made before it still works, for its own amount: whoever paid on the
 * last evening can type it on day 1. Returns the amount, or 0.
 */
async function bookSubscriptionMonth(driverId, from, to, fullAmount, now = new Date()) {
  if (!(fullAmount > 0)) return 0;
  // The days in the driver's free month are not charged (services/freeMonth.js).
  const freeOf = await User.findById(driverId).select('freeUntil').lean();
  const amount = paidPart(fullAmount, from, to, freeOf?.freeUntil);
  if (!(amount > 0)) return 0;
  try {
    const booked = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const exists = await DriverSubscriptionCharge.exists({ driverId, periodFrom: from }).session(session);
        if (exists) return false;
        await DriverSubscriptionCharge.create([{
          driverId,
          amount,
          periodFrom: from,
          periodTo: to,
          bookedAt: now,
        }], { session });
        await User.updateOne({ _id: driverId }, { $inc: { commissionAdjustment: amount } }, { session });
        return true;
      },
    });
    return booked ? amount : 0;
  } catch (error) {
    if (error?.code !== 11000) {
      noteProblem(error, { source: 'driver subscription' });
      console.error('Driver subscription charge failed:', String(error?.message || error).split('\n')[0]);
    }
    return 0;
  }
}

/**
 * Charges the subscription month the driver is in, once (the owner,
 * 2026-12-10): when it starts, due by its end, frozen or not. Returns the
 * amount charged, or 0.
 */
async function chargeSubscription(driverId, now = new Date()) {
  if (!mongoose.isValidObjectId(driverId)) return 0;
  const driver = await User.findOne({ _id: driverId, role: 'provider', deleted: { $ne: true } })
    .select('commissionPlan commissionBilling')
    .lean();
  if (!driver || !onSubscription(driver)) return 0;
  const billing = driver.commissionBilling;
  if (new Date(billing.cycleEndsAt) <= now) return 0; // the sweep rolls it first
  const { subscriptionAmount } = await getPlanSettings();
  const price = periodPrice(subscriptionAmount, billing.cycleStartedAt, billing.cycleEndsAt, cycleDaysOf(driver));
  return bookSubscriptionMonth(driver._id, billing.cycleStartedAt, billing.cycleEndsAt, price, now);
}

/** Charges every running subscription month not charged yet. */
async function chargeStartedSubscriptions(now = new Date()) {
  const drivers = await User.find({
    role: 'provider',
    deleted: { $ne: true },
    commissionPlan: 'subscription',
    'commissionBilling.enabled': true,
    'commissionBilling.cycleStartedAt': { $ne: null },
    'commissionBilling.cycleEndsAt': { $gt: now },
  })
    .select('commissionBilling.cycleStartedAt')
    .lean();
  if (!drivers.length) return 0;
  const charged = await DriverSubscriptionCharge.find({
    $or: drivers.map((driver) => ({
      driverId: driver._id,
      periodFrom: driver.commissionBilling.cycleStartedAt,
    })),
  }).select('driverId').lean();
  const done = new Set(charged.map((charge) => String(charge.driverId)));
  let count = 0;
  for (const driver of drivers) {
    if (done.has(String(driver._id))) continue;
    if (await chargeSubscription(driver._id, now) > 0) count += 1;
  }
  return count;
}

/**
 * The subscription months that ended: the next ones start straight after
 * (every month missed is charged), frozen or not. A month that ended unpaid
 * was warned about in its last days, and the sweep freezes now; if it was
 * not (the server was off), the notice starts here, with the full days.
 */
async function rollSubscriptionMonths({ io = null, now = new Date() } = {}) {
  const drivers = await User.find({
    role: 'provider',
    deleted: { $ne: true },
    commissionPlan: 'subscription',
    'commissionBilling.enabled': true,
    'commissionBilling.cycleStartedAt': { $ne: null },
    'commissionBilling.cycleEndsAt': { $lte: now },
  })
    .select('commissionPlan commissionPaid commissionPaidAt commissionAdjustment insuranceDue commissionBilling')
    .lean();
  const summary = { rolled: 0, noticed: 0 };
  if (!drivers.length) return summary;
  const { subscriptionAmount } = await getPlanSettings();
  for (const driver of drivers) {
    const billing = driver.commissionBilling;
    const days = cycleDaysOf(driver);
    // What was due by the month's end.
    const unpaid = await unpaidCommission(driver);
    const months = [];
    let from = new Date(billing.cycleEndsAt);
    while (from <= now) {
      const period = openPeriod(from, days);
      months.push(period);
      from = period.cycleEndsAt;
    }
    const last = months[months.length - 1];
    const notice = isWorthAsking(unpaid) && !billing.graceEndsAt && !billing.frozenAt && !isCleared(billing);
    const deadline = deadlineFields('commissionBilling', billing, addDays(now, GRACE_DAYS), now);
    const graceEndsAt = deadline['commissionBilling.graceEndsAt'];
    const set = {
      'commissionBilling.cycleStartedAt': last.cycleStartedAt,
      'commissionBilling.cycleEndsAt': last.cycleEndsAt,
      'commissionBilling.clearedEndsAt': last.clearedEndsAt,
      ...(notice ? { ...deadline, 'commissionBilling.lastReminderAt': now } : {}),
    };
    const moved = await User.updateOne(
      { _id: driver._id, 'commissionBilling.cycleEndsAt': billing.cycleEndsAt },
      { $set: set },
    );
    if (!moved.modifiedCount) continue;
    summary.rolled += 1;
    for (const { cycleStartedAt, cycleEndsAt } of months) {
      const price = periodPrice(subscriptionAmount, cycleStartedAt, cycleEndsAt, days);
      await bookSubscriptionMonth(driver._id, cycleStartedAt, cycleEndsAt, price, now);
    }
    if (notice) {
      summary.noticed += 1;
      await notify(io, driver._id, dueNotice(unpaid, graceEndsAt), graceEndsAt);
    }
  }
  return summary;
}

/**
 * A move to per order asked for before 2026-12-10 waited for the cycle's
 * end: it is made then. (Now the move is made at once.)
 */
async function applyPendingPlans(now = new Date()) {
  const result = await User.updateMany(
    {
      role: 'provider',
      pendingCommissionPlan: 'per_order',
      'commissionBilling.cycleEndsAt': { $lte: now },
    },
    { $set: { commissionPlan: 'per_order', pendingCommissionPlan: null, commissionPlanChangedAt: now } },
  );
  return result.modifiedCount || 0;
}

/** The driver's plan as the app and the dashboard show it. */
async function driverPlanState(driver, now = new Date()) {
  const [general, owed] = await Promise.all([getPlanSettings(), unpaidCommission(driver)]);
  // His own per-order amount is what the plan costs him (ownCommission.js).
  const settings = ownRateOf(driver) === null
    ? general
    : { ...general, perOrder: driverCommissionConfig(driver, general.perOrder, now) };
  const billing = driver.commissionBilling || {};
  return {
    plan: planOf(driver),
    pendingPlan: normalizePlan(driver.pendingCommissionPlan),
    pendingFrom: driver.pendingCommissionPlan ? (billing.cycleEndsAt || null) : null,
    cycleStartedAt: billing.cycleStartedAt || null,
    cycleEndsAt: billing.cycleEndsAt || null,
    owed,
    canChange: !isWorthAsking(owed),
    settings,
    now,
  };
}

const PLAN_FIELDS = 'commissionPlan pendingCommissionPlan commissionPaid commissionPaidAt commissionAdjustment insuranceDue commissionBilling isAvailable ownCommission';

/**
 * The driver changes the plan from the account (the owner, 2026-12-09 and
 * 2026-12-10): refused while anything is owed (COMMISSION_DUE, with the
 * amount), so a subscription month must be paid first. The change is made
 * at once: the subscription starts a new month and charges it now; per
 * order keeps the cycle the driver is in.
 */
async function changeDriverPlan(driverId, plan, now = new Date()) {
  const wanted = normalizePlan(plan);
  if (!wanted) return { ok: false, status: 400, code: 'INVALID_PLAN', error: 'اختر خطة العمولة.' };
  const driver = await User.findOne({ _id: driverId, role: 'provider' }).select(PLAN_FIELDS).lean();
  if (!driver) return { ok: false, status: 404, code: 'NOT_FOUND', error: 'السائق غير موجود' };
  const owed = await unpaidCommission(driver);
  if (isWorthAsking(owed)) {
    return {
      ok: false,
      status: 409,
      code: 'COMMISSION_DUE',
      amount: owed,
      error: 'لا يمكن تغيير عمولة المنصة قبل دفع كامل المستحقات في محفظتك.',
    };
  }

  const current = planOf(driver);
  const guard = { _id: driver._id, commissionPlan: driver.commissionPlan ?? { $in: [null, 'per_order'] } };
  let set;
  if (wanted === current) {
    // Staying: a move waiting for the cycle's end is cancelled.
    set = { pendingCommissionPlan: null };
  } else if (wanted === 'subscription') {
    set = {
      commissionPlan: 'subscription',
      pendingCommissionPlan: null,
      commissionPlanChangedAt: now,
      'commissionBilling.enabled': true,
      'commissionBilling.cycleDays': PLAN_CYCLE_DAYS,
      ...freshCycleFields({ commissionBilling: { enabled: true, cycleDays: PLAN_CYCLE_DAYS } }, now),
      ...unfreezeFields(driver),
    };
  } else {
    set = { commissionPlan: 'per_order', pendingCommissionPlan: null, commissionPlanChangedAt: now };
  }
  const result = await User.updateOne(guard, { $set: set });
  if (!result.matchedCount) {
    return { ok: false, status: 409, code: 'PLAN_CHANGED', error: 'تغيّرت خطتك للتو. حدّث الصفحة.' };
  }
  await chargeSubscription(driver._id, now);
  const updated = await User.findById(driver._id).select(PLAN_FIELDS).lean();
  return { ok: true, state: await driverPlanState(updated, now) };
}

/**
 * The team sets a driver's plan from the dashboard, at once. A driver whose
 * dues are late (notified or frozen) is not moved to the subscription before
 * paying them (the owner, 2026-12-23); any other move to it starts a fresh
 * month now, so no month before today is ever charged.
 */
async function setDriverPlanByAdmin(driverId, plan, now = new Date()) {
  const wanted = normalizePlan(plan);
  if (!wanted) return { ok: false, status: 400, error: 'اختر خطة العمولة.' };
  const driver = await User.findOne({ _id: driverId, role: 'provider' }).select(PLAN_FIELDS).lean();
  if (!driver) return { ok: false, status: 404, error: 'السائق غير موجود' };
  if (planOf(driver) === wanted) {
    await User.updateOne({ _id: driver._id }, { $set: { pendingCommissionPlan: null } });
    return { ok: true };
  }
  if (wanted === 'subscription' && isPastDue(driver, now)) {
    const owed = await unpaidCommission(driver);
    if (isWorthAsking(owed)) {
      return {
        ok: false,
        status: 409,
        code: 'COMMISSION_DUE',
        amount: owed,
        error: `على السائق ${owed.toFixed(2)} ₪ متأخرة للمنصة. لازم يدفعها أول، وبعدها بتنقله على الاشتراك الشهري بشهر جديد.`,
      };
    }
  }
  const set = { commissionPlan: wanted, pendingCommissionPlan: null, commissionPlanChangedAt: now };
  if (wanted === 'subscription') {
    Object.assign(set, {
      'commissionBilling.enabled': true,
      'commissionBilling.cycleDays': PLAN_CYCLE_DAYS,
      ...freshCycleFields({ commissionBilling: { enabled: true, cycleDays: PLAN_CYCLE_DAYS } }, now),
      ...unfreezeFields(driver),
    });
  }
  await User.updateOne({ _id: driver._id }, { $set: set });
  await chargeSubscription(driver._id, now);
  return { ok: true };
}

/**
 * The plan picked at sign-up, applied when the dashboard approves the
 * driver: collection on, its first cycle by the free days he gets
 * (billingMonth.firstPeriod).
 */
function approvedPlanFields(plan, now = new Date(), freeDays = PLAN_CYCLE_DAYS) {
  const commissionPlan = normalizePlan(plan) || 'per_order';
  return {
    commissionPlan,
    commissionPlanChangedAt: now,
    commissionBilling: {
      enabled: true,
      cycleDays: PLAN_CYCLE_DAYS,
      ...firstPeriod({ subscription: commissionPlan === 'subscription', freeDays, now }),
    },
  };
}

let sweepTimer = null;
let firstSweepTimer = null;

/** Runs the sweep now and every SWEEP_INTERVAL_MS while connected. */
function startBillingSweep({ getIo = () => null, isConnected = () => true } = {}) {
  if (sweepTimer) return sweepTimer;
  const tick = async () => {
    if (!isConnected()) return;
    try {
      await runBillingSweep({ io: getIo() });
    } catch (err) {
      noteProblem(err, { source: 'driver billing' });
      console.error('Commission billing sweep failed:', String(err?.message || err).split('\n')[0]);
    }
  };
  firstSweepTimer = setTimeout(tick, 15 * 1000);
  firstSweepTimer.unref?.();
  sweepTimer = setInterval(tick, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
  return sweepTimer;
}

/** Stops the periodic sweep (server shutdown). */
function stopBillingSweep() {
  clearTimeout(firstSweepTimer);
  clearInterval(sweepTimer);
  firstSweepTimer = null;
  sweepTimer = null;
}

module.exports = {
  unpaidCommission,
  paymentRequest,
  recordPartialPayment,
  GRACE_DAYS,
  DEFAULT_CYCLE_DAYS,
  MIN_CYCLE_DAYS,
  MAX_CYCLE_DAYS,
  CODE_LENGTH,
  MAX_CODE_FAILURES,
  CODE_LOCK_MS,
  MAX_PARTIAL_GRACE_DAYS,
  normalizeCycleDays,
  isCommissionFrozen,
  billingStage,
  billingState,
  freshCycleFields,
  unfreezeFields,
  cancelActiveCodes,
  settleBilling,
  configureBilling,
  generatePaymentCode,
  activeCodeSummary,
  recentCodes,
  confirmPaymentCode,
  runBillingSweep,
  onSubscription,
  cycleAfterPaymentFields,
  overdueCommission,
  rollSubscriptionMonths,
  chargeSubscription,
  chargeStartedSubscriptions,
  applyPendingPlans,
  driverPlanState,
  changeDriverPlan,
  setDriverPlanByAdmin,
  approvedPlanFields,
  PLAN_FIELDS,
  startBillingSweep,
  stopBillingSweep,
  hashCode,
  dueNotice,
  frozenNotice,
};
