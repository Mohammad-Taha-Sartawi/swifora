// «عمولة خاصة» (the owner, 2026-12-24): one driver pays his own amount on
// each order instead of the common one, with the VAT on it by the same rule.
// It is fixed on an order when his offer is accepted, as the common one is:
// orders before it keep theirs, and the common amount changing later does not
// touch him (commissionSettings.js driverCommissionConfig). On the monthly
// subscription, and in his free month, there is no commission at all: it
// waits until he pays per order.
const User = require('../models/User');
const { recordActivity } = require('./accountActivity');
const { DEFAULT_COMMISSION, driverCommissionConfig, getCommissionConfig, getPlanSettings, ownRateOf, planOf } = require('./commissionSettings');
const { isFreeAt } = require('./freeMonth');
const { createUserNotification } = require('./mobileNotifications');

// So a wrong figure never gets through: this many times the common amount.
const MAX_TIMES = 5;
const amountText = (value) => `${Number(value).toFixed(2)} ₪`;

class OwnCommissionError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The common amount in shekels; a percent (settings from long ago) has none. */
async function commonAmount() {
  const { type, value } = await getCommissionConfig();
  return type === 'fixed' ? value : DEFAULT_COMMISSION.value;
}

/**
 * What [driver] pays without an amount of his own: the common one, or the one
 * kept for the rest of his month after the common one changed.
 */
async function amountWithoutOwn(driver, now = new Date()) {
  const { type, value } = driverCommissionConfig(
    { commissionBilling: driver?.commissionBilling }, { type: 'fixed', value: await commonAmount() }, now,
  );
  return type === 'fixed' ? value : commonAmount();
}

/** What his file shows: { value, setAt, byName, common, max, waits }. */
async function ownCommissionView(driver, now = new Date()) {
  const own = driver?.ownCommission;
  return {
    value: ownRateOf(driver),
    setAt: own?.setAt || null,
    byName: own?.byName || '',
    common: await amountWithoutOwn(driver, now),
    max: (await commonAmount()) * MAX_TIMES,
    // No commission on his orders meanwhile, whatever is written here.
    waits: (planOf(driver) === 'subscription' && 'subscription') || (isFreeAt(driver, now) && 'free') || '',
  };
}

/** The amount typed, by halves of a shekel; null puts him back on the common one. */
async function checkedAmount(value) {
  if (value === null) return null;
  const typed = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  const max = (await commonAmount()) * MAX_TIMES;
  if (typeof typed !== 'number' || !Number.isFinite(typed) || typed < 0 || typed > max || !Number.isInteger(typed * 2)) {
    throw new OwnCommissionError(400, 'INVALID_AMOUNT', `اكتب العمولة من 0 إلى ${amountText(max)}، بأنصاف الشيكل (مثلاً 0.5).`);
  }
  return typed;
}

async function noticeOf(value, driver, now) {
  const { vatPercent } = await getPlanSettings();
  const vatText = vatPercent > 0 ? `، وعليها ضريبة ${vatPercent}%` : '';
  if (value === null) {
    return { title: 'رجعت عمولتك للعادي', body: `عمولة المنصة على كل طلب جديد بتقبله صارت العمولة العادية: ${amountText(await amountWithoutOwn(driver, now))}${vatText}. الطلبات القديمة ما بيتغيّر عليها إشي.` };
  }
  return {
    title: 'صار إلك عمولة خاصة',
    body: value === 0
      ? 'من هلأ ما في عمولة للمنصة على الطلبات الجديدة اللي بتاخذها. الطلبات القديمة ما بيتغيّر عليها إشي.'
      : `عمولة المنصة عليك صارت ${amountText(value)} على كل طلب جديد${vatText}. الطلبات القديمة ما بيتغيّر عليها إشي.`,
  };
}

/** Sets the driver's own amount, or puts him back on the common one ([value] null). */
async function setOwnCommission({ io = null, driverId, value, adminId = null, adminName = '', now = new Date() }) {
  const amount = await checkedAmount(value);
  const driver = await User.findOne({ _id: driverId, role: 'provider', deleted: { $ne: true } }).lean();
  if (!driver) throw new OwnCommissionError(404, 'NOT_FOUND', 'السائق غير موجود');
  if (driver.demoKitId) throw new OwnCommissionError(409, 'DEMO', 'هاد حساب عرض، وما عليه عمولة.');
  const before = ownRateOf(driver);
  if (before === amount) throw new OwnCommissionError(409, 'SAME', amount === null ? 'السائق على العمولة العادية أصلاً.' : 'هاي هي عمولته هلأ.');
  const saved = await User.updateOne(
    { _id: driver._id, 'ownCommission.setAt': driver.ownCommission?.setAt || null },
    amount === null
      ? { $unset: { ownCommission: 1 } }
      : { $set: { ownCommission: { value: amount, setAt: now, by: adminId, byName: adminName } } },
  );
  if (saved.matchedCount !== 1) throw new OwnCommissionError(409, 'CHANGED', 'تغيّرت عمولة السائق للتو. حدّث الصفحة.');
  await recordActivity({
    type: 'commission_rate_changed',
    at: now,
    by: 'admin',
    adminId,
    providerId: driver._id,
    amount,
    note: amount === null ? 'رجع للعمولة العادية' : `عمولته الخاصة على كل طلب جديد: ${amountText(amount)}`,
  });
  await createUserNotification({ io, userId: driver._id, type: 'account_status', ...await noticeOf(amount, driver, now) }).catch(() => {});
  const from = before === null ? 'العادية' : amountText(before);
  const to = amount === null ? 'العادية' : amountText(amount);
  return { message: `عمولة السائق ${driver.fullName || ''}: من ${from} إلى ${to}، على الطلبات الجديدة.` };
}

module.exports = { MAX_TIMES, OwnCommissionError, ownCommissionView, setOwnCommission };
