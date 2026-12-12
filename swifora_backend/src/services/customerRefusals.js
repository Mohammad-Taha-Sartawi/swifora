/**
 * A customer who leaves a store order at the door (the owner, 2026-12-12):
 * the store made it for them, the driver brought it back, the store took it
 * back. The first time is a warning; the second freezes the account until
 * the team reviews it.
 *
 * It counts only when both sides say so: the driver gave a customer reason
 * for not delivering after picking the goods up ("the customer refused" or
 * "does not answer"), and the store confirmed it got the goods back
 * (storeHandover.confirmGoodsReturned). A breakdown or a missing item is
 * nobody's fault on the customer's side.
 */
const DeliveryReturn = require('../models/DeliveryReturn');
const Report = require('../models/Report');
const User = require('../models/User');
const { createUserNotification } = require('./mobileNotifications');
const { recordActivity, accountStatusLabel } = require('./accountActivity');
const { notifyAccountStatus } = require('./accountFreeze');
const { mobileSessionRotationFilter } = require('./mobileSession');
const { alertAdmins } = require('./adminAlerts');

/** The driver's reasons that are the customer's doing. */
const CUSTOMER_FAULT_REASONS = Object.freeze(['customer_refused', 'customer_unreachable']);

/** The second one freezes the account. */
const FREEZE_AT = 2;

const FREEZE_REASON = 'رفض استلام طلبيات المتاجر بعد تجهيزها أكثر من مرة';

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
  ).select('status sessionVersion publicId storeRefusals');
  // Not a customer any more, or this order was counted already.
  if (!customer) return null;

  const count = customer.storeRefusals.length;
  const what = storeOrderLabel(storeOrder);
  await recordActivity({
    type: 'store_order_refused',
    at: now,
    by: 'system',
    customerId: customer._id,
    orderId: order._id,
    meta: { count, reason: driverReturn.reason },
  });

  if (count < FREEZE_AT || customer.status !== 'active') {
    await createUserNotification({
      io,
      userId: customer._id,
      orderId: order._id,
      type: 'account_status',
      title: 'تحذير: رفض استلام طلبية',
      body: `جهّز المتجر طلبيتك${what} خصيصاً لك ثم أعادها السائق إليه لأنك رفضت استلامها أو لم تردّ عليه. هذا تحذير أول: إن تكرر ذلك سيُجمَّد حسابك.`,
    }).catch(() => {});
    return { count, frozen: false };
  }

  const rotation = mobileSessionRotationFilter(customer);
  const frozen = rotation && await User.updateOne(
    { _id: customer._id, status: 'active', ...rotation },
    {
      $set: { status: 'blocked', freezeReason: FREEZE_REASON, frozenByStaffAt: null },
      $inc: { sessionVersion: 1 },
    },
  );
  if (!frozen || frozen.modifiedCount !== 1) return { count, frozen: false };

  await recordActivity({
    type: 'account_status_changed',
    at: now,
    by: 'system',
    customerId: customer._id,
    meta: {
      from: accountStatusLabel('active'),
      to: accountStatusLabel('blocked'),
      reason: FREEZE_REASON,
    },
  });
  try {
    await notifyAccountStatus({ io, userId: customer._id, status: 'blocked', reason: FREEZE_REASON });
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
      content: `جُمِّد الحساب تلقائياً: رفض الزبون استلام طلبية متجر بعد تجهيزها (أو لم يردّ على السائق) ${count} مرات، آخرها الطلب رقم ${order._id}${what}. راجع الحالات وفعّل الحساب من صفحة الزبائن إن لم يكن الخطأ منه.`,
    }).catch(() => {});
    alertAdmins('user-report');
  }
  return { count, frozen: true };
}

module.exports = {
  CUSTOMER_FAULT_REASONS,
  FREEZE_AT,
  FREEZE_REASON,
  recordStoreRefusal,
};
