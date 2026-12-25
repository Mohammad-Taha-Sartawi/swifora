/**
 * A customer who leaves a store order at the door (the owner, 2026-12-12):
 * the store made it for them, the driver brought it back, the store took it
 * back. The first time is a warning; the second freezes the account until
 * the team reviews it. The owner may set another number, and the team may
 * start a customer's count again from zero (the owner, 2026-12-24): the
 * refusals from before stay in the file, they only stop counting.
 *
 * It counts only when both sides say so: the driver gave a customer reason
 * for not delivering after picking the goods up ("the customer refused" or
 * "does not answer"), and the store confirmed it got the goods back
 * (storeHandover.confirmGoodsReturned). A breakdown or a missing item is
 * nobody's fault on the customer's side.
 */
const DeliveryReturn = require('../models/DeliveryReturn');
const Report = require('../models/Report');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { createUserNotification } = require('./mobileNotifications');
const { recordActivity, accountStatusLabel } = require('./accountActivity');
const { notifyAccountStatus } = require('./accountFreeze');
const { keepFrozen } = require('./timedFreeze');
const { mobileSessionRotationFilter } = require('./mobileSession');
const { alertAdmins } = require('./adminAlerts');
const { ownerValue } = require('./ownerSettings');
const { shortOrderNumber } = require('./accountStatement');
const { NOT_HIS, hisHere } = require('./placeScope');

/** The driver's reasons that are the customer's doing. */
const CUSTOMER_FAULT_REASONS = Object.freeze(['customer_refused', 'customer_unreachable']);

/** The second one freezes the account, until the owner sets another number. */
const FREEZE_AT = 2;
const KEY = 'refusalLimit';
const DEFAULT = Object.freeze({ freezeAt: FREEZE_AT });
const MAX_FREEZE_AT = 10;

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const typed = body.freezeAt;
  const freezeAt = typeof typed === 'string' && typed.trim() ? Number(typed.trim()) : typed;
  if (!Number.isInteger(freezeAt) || freezeAt < 1 || freezeAt > MAX_FREEZE_AT) {
    return { error: `اكتب عدد المرات رقم صحيح من 1 إلى ${MAX_FREEZE_AT}.` };
  }
  return { value: { freezeAt } };
}

function changes(from, to) {
  return [{ label: 'بعد كم رفض بيتجمّد الحساب', from: String(from.freezeAt), to: String(to.freezeAt) }]
    .filter((change) => change.from !== change.to);
}

/** At which refusal the account is frozen now. */
async function freezeLimit() {
  return ((await ownerValue(KEY)) || DEFAULT).freezeAt;
}

/** The refusals that count: those since the count last started from zero. */
function countedRefusals(customer) {
  const from = customer?.storeRefusalsCountFrom ? new Date(customer.storeRefusalsCountFrom) : null;
  return (customer?.storeRefusals || []).filter((refusal) => !from || new Date(refusal.at) > from);
}

/** The end of the warning for refusal number [count], when [limit] freezes. */
function warningEnd(count, limit) {
  if (limit === FREEZE_AT) return 'هذا تحذير أول: إن تكرر ذلك سيُجمَّد حسابك.';
  // Past the number: the account is frozen already.
  if (count >= limit) return '';
  return `هذا التحذير رقم ${count}: عند المرة رقم ${limit} سيُجمَّد حسابك.`;
}

/** What the customer is told of the rule when the driver reports a refusal. */
function refusalRule(limit) {
  return `رفض استلام طلبية جهّزها متجر لك يُسجَّل مخالفة على حسابك، ${limit === 1 ? 'ويجمّده' : 'وتكرارها يجمّد الحساب'}.`;
}

const FREEZE_REASON = 'رفض استلام طلبيات المتاجر بعد تجهيزها أكثر من مرة';
// The owner may freeze at the first one.
const FREEZE_REASON_ONCE = 'رفض استلام طلبية متجر بعد تجهيزها';

const FREEZE_REASONS = Object.freeze([FREEZE_REASON, FREEZE_REASON_ONCE]);

const REASON_LABELS = Object.freeze({
  customer_refused: 'رفض الاستلام',
  customer_unreachable: 'ما ردّ على السائق',
});

function storeOrderLabel(storeOrder) {
  const text = String(storeOrder?.description || '').trim();
  return text ? ` «${text.slice(0, 80)}»` : '';
}

/**
 * Records the refusal behind [order] (the delivery order of [storeOrder],
 * just returned to the store) when the driver's reason was the customer's,
 * then warns or freezes. Returns `{ count, frozen }`, or null when it was
 * not the customer's doing.
 */
async function recordStoreRefusal({ io = null, order, storeOrder, now = new Date() }) {
  if (!order?.customerId) return null;
  const driverReturn = await DeliveryReturn.findOne({
    orderId: order._id,
    stage: 'after_start',
  }).sort({ createdAt: -1 }).lean();
  if (!driverReturn || !CUSTOMER_FAULT_REASONS.includes(driverReturn.reason)) return null;

  const customer = await User.findOneAndUpdate(
    { _id: order.customerId, role: 'customer', 'storeRefusals.orderId': { $ne: order._id } },
    {
      $push: {
        storeRefusals: {
          at: now,
          orderId: order._id,
          storeOrderId: storeOrder?._id || null,
          reason: driverReturn.reason,
        },
      },
    },
    { returnDocument: 'after' },
  ).select('status sessionVersion publicId storeRefusals storeRefusalsCountFrom');
  // Not a customer any more, or this order was counted already.
  if (!customer) return null;

  const count = countedRefusals(customer).length;
  const limit = await freezeLimit();
  const what = storeOrderLabel(storeOrder);
  await recordActivity({
    type: 'store_order_refused',
    at: now,
    by: 'system',
    customerId: customer._id,
    orderId: order._id,
    meta: { count, reason: driverReturn.reason },
  });

  const reason = count > 1 ? FREEZE_REASON : FREEZE_REASON_ONCE;
  // Frozen for some days already: now for this, and it does not end by itself.
  const kept = count >= limit && customer.status === 'blocked'
    && await keepFrozen(customer._id, { freezeReason: reason });
  if (!kept && (count < limit || customer.status !== 'active')) {
    await createUserNotification({
      io,
      userId: customer._id,
      orderId: order._id,
      type: 'account_status',
      notice: 'refusal_warning',
      parts: { وصف_الطلب: what.trim(), التحذير: warningEnd(count, limit) },
    }).catch(() => {});
    return { count, frozen: false };
  }

  if (!kept) {
    const rotation = mobileSessionRotationFilter(customer);
    const frozen = rotation && await User.updateOne(
      { _id: customer._id, status: 'active', ...rotation },
      {
        $set: { status: 'blocked', freezeReason: reason, frozenByStaffAt: null, frozenUntil: null, frozenByName: '' },
        $inc: { sessionVersion: 1 },
      },
    );
    if (!frozen || frozen.modifiedCount !== 1) return { count, frozen: false };
  }

  await recordActivity({
    type: 'account_status_changed',
    at: now,
    by: 'system',
    customerId: customer._id,
    meta: {
      from: accountStatusLabel(customer.status),
      to: accountStatusLabel('blocked'),
      reason,
    },
  });
  try {
    await notifyAccountStatus({ io, userId: customer._id, status: 'blocked', reason });
  } finally {
    if (io) io.in(`user:${customer._id}`).disconnectSockets(true);
  }
  // For the team: review it, and activate the account again if it was not
  // the customer's fault.
  if (customer.publicId) {
    await Report.create({
      reportId: `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      reportType: 'user',
      reporterId: null,
      reporter: 'النظام (تلقائي)',
      reportedPublicId: customer.publicId,
      reportedUserId: customer._id,
      category: 'رفض استلام طلبيات المتاجر',
      content: `جُمِّد الحساب تلقائياً: رفض الزبون استلام طلبية متجر بعد تجهيزها (أو لم يردّ على السائق) ${count === 1 ? 'مرة واحدة' : `${count} مرات`}، آخرها الطلب رقم ${order._id}${what}. راجع الحالات وفعّل الحساب من صفحة الزبائن إن لم يكن الخطأ منه.`,
    }).catch(() => {});
    alertAdmins('user-report', [['account', customer._id]]);
  }
  return { count, frozen: true };
}

/**
 * The customer's refusals as his file shows them, newest first, each with its
 * store and whether it still counts; null when there is no such customer.
 */
async function refusalFile(customerId) {
  const customer = await User.findOne({ _id: customerId, role: 'customer' })
    .select('storeRefusals storeRefusalsCountFrom').lean();
  if (!customer) return null;
  const counted = new Set(countedRefusals(customer));
  const refusals = customer.storeRefusals || [];
  const storeOrders = await StoreOrder.find({ _id: { $in: refusals.map((row) => row.storeOrderId).filter(Boolean) } })
    .select('storeId description').lean();
  const stores = await Store.find({ _id: { $in: storeOrders.map((row) => row.storeId) } }).select('name').lean();
  const storeNames = new Map(stores.map((store) => [String(store._id), store.name]));
  const orderById = new Map(storeOrders.map((row) => [String(row._id), row]));
  // One of another governorate still counts, but is not told
  // (services/placeScope.js).
  const [hisOrder, hisStoreOrder] = await Promise.all([
    hisHere('order', refusals.map((row) => row.orderId)), hisHere('storeOrder', refusals.map((row) => row.storeOrderId)),
  ]);
  return {
    count: counted.size,
    total: refusals.length,
    freezeAt: await freezeLimit(),
    countFrom: customer.storeRefusalsCountFrom || null,
    refusals: refusals.map((row) => {
      const his = hisOrder(row.orderId) || hisStoreOrder(row.storeOrderId);
      const storeOrder = his ? orderById.get(String(row.storeOrderId)) : null;
      return {
        at: row.at,
        orderId: his ? String(row.orderId) : '',
        orderNumber: his ? shortOrderNumber(row.orderId) : '',
        storeName: !his ? NOT_HIS.order : storeOrder ? storeNames.get(String(storeOrder.storeId)) || 'متجر محذوف' : '',
        description: String(storeOrder?.description || '').slice(0, 120),
        reason: REASON_LABELS[row.reason] || '',
        counted: counted.has(row),
      };
    }).sort((a, b) => new Date(b.at) - new Date(a.at)),
  };
}

/**
 * «ابدأ العدّ من صفر»: what the customer refused until now stops counting.
 * Returns how many counted before, or null when none did (pressed twice).
 */
async function restartRefusalCount(customerId, now = new Date()) {
  const customer = await User.findOne({ _id: customerId, role: 'customer' })
    .select('storeRefusals storeRefusalsCountFrom').lean();
  const count = countedRefusals(customer).length;
  if (count === 0) return null;
  const changed = await User.updateOne(
    { _id: customerId, storeRefusalsCountFrom: customer.storeRefusalsCountFrom || null },
    { $set: { storeRefusalsCountFrom: now } },
  );
  return changed.modifiedCount === 1 ? count : null;
}

module.exports = {
  CUSTOMER_FAULT_REASONS,
  DEFAULT,
  FREEZE_AT,
  FREEZE_REASON,
  FREEZE_REASONS,
  KEY,
  MAX_FREEZE_AT,
  changes,
  countedRefusals,
  freezeLimit,
  parse,
  recordStoreRefusal,
  refusalFile,
  refusalRule,
  restartRefusalCount,
  warningEnd,
};
