// Taking a store order's goods back to the store with a return code (the
// owner, 2026-12-13):
//
//  1. After the pick-up the driver reports "the customer does not answer":
//     they wait RETURN_WAIT_MS, trying to reach the customer, who is told
//     to answer in that time. "The customer refused" or a reason that is
//     not the customer's needs no wait.
//  2. Then the driver presses «استرجاع» (startReturn): the store is told
//     the goods are coming back, and gets a return code.
//  3. The store either takes the goods back, pays the driver back their
//     price and gives them the code, which the driver types
//     (confirmReturnCode: the order is closed as before, the store owes no
//     commission), or refuses them (refuseReturn): the goods stay with the
//     driver, who is compensated (the insurance case, or the team), and the
//     store keeps owing its commission, as it was paid for them.
//  4. A store that does neither within RETURN_ALERT_MS: the team is told.
//
// Only for drivers whose app knows this (withReturnCode on the driver's
// report); an older app keeps the store's old confirm without a code.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const User = require('../models/User');
const Report = require('../models/Report');
const StoreOrder = require('../models/StoreOrder');
const DeliveryReturn = require('../models/DeliveryReturn');
const InsuranceCase = require('../models/InsuranceCase');
const { executeTransaction } = require('./transaction');
const { recordActivity } = require('./accountActivity');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { emitStoreDeliveryChanged } = require('./storeContacts');
const {
  HandoverError,
  MAX_HANDOVER_ATTEMPTS,
  HANDOVER_LOCK_MS,
  confirmGoodsReturned,
  newHandoverCode,
  storeDeliveryEvent,
} = require('./storeHandover');

const MINUTE = 60 * 1000;
// How long a driver waits for a customer who does not answer.
const RETURN_WAIT_MS = 10 * MINUTE;
// How long a store has to take the goods back or refuse them.
const RETURN_ALERT_MS = 30 * MINUTE;
const SWEEP_BATCH = 100;

const NOT_AVAILABLE = 'لا يوجد استرجاع لهذا الطلب الآن. حدّث الصفحة.';

/** Until when the driver waits after [reason] (null: no wait). */
function waitUntilFor(reason, now) {
  return reason === 'customer_unreachable' ? new Date(now.getTime() + RETURN_WAIT_MS) : null;
}

function notify(io, userId, orderId, type, title, body) {
  if (!userId) return Promise.resolve();
  return createUserNotification({ io, userId, orderId, type, title, body, expireAt: notificationExpiry() })
    .catch((error) => console.error('Store return notification failed:', error.message));
}

/** The driver's latest report after the pick-up of [orderId]. */
function latestIssue(orderId, providerId) {
  return DeliveryReturn.findOne({ orderId, providerId, stage: 'after_start' })
    .sort({ createdAt: -1 })
    .lean();
}

/**
 * «استرجاع»: the driver takes the goods back to the store, once the wait
 * is over. The store gets the return code. Returns the store order.
 */
async function startReturn({ io = null, orderId, providerId, now = new Date() }) {
  if (!mongoose.isValidObjectId(orderId)) throw new HandoverError('RETURN_NOT_AVAILABLE', 404, NOT_AVAILABLE);
  const order = await Order.findOne({ _id: orderId, providerId, status: 'fulfilling' })
    .select('storeOrderId customerId providerId').lean();
  const issue = order?.storeOrderId ? await latestIssue(order._id, providerId) : null;
  if (!issue?.withReturnCode) throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
  if (issue.waitUntil && issue.waitUntil > now) {
    throw new HandoverError(
      'RETURN_WAIT',
      409,
      'انتظر حتى ينتهي الوقت، وحاول الاتصال بالزبون أو مراسلته.',
      { waitUntil: issue.waitUntil },
    );
  }

  const started = await StoreOrder.findOneAndUpdate(
    { _id: order.storeOrderId, status: 'ready', returnStartedAt: null, returnedAt: null, returnRefusedAt: null },
    {
      $set: {
        returnCode: newHandoverCode(),
        returnCodeAttempts: 0,
        returnCodeLockedUntil: null,
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (started) {
    // Marks it returning and tells the store (with the code's wording).
    await storeDeliveryEvent(io, order, 'returning');
    return StoreOrder.findById(started._id).lean();
  }
  // Pressed twice: it is already on its way back.
  const current = await StoreOrder.findById(order.storeOrderId).lean();
  if (current?.returnStartedAt && current.returnCode && !current.returnedAt && !current.returnRefusedAt) return current;
  throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
}

/**
 * The driver types the code the store gave them once it took the goods
 * back: the order is closed (storeHandover.confirmGoodsReturned).
 */
async function confirmReturnCode({ io = null, orderId, providerId, code, now = new Date() }) {
  if (!mongoose.isValidObjectId(orderId)) throw new HandoverError('RETURN_NOT_AVAILABLE', 404, NOT_AVAILABLE);
  const order = await Order.findOne({ _id: orderId, providerId, status: 'fulfilling' }).select('storeOrderId').lean();
  const storeOrder = order?.storeOrderId
    ? await StoreOrder.findById(order.storeOrderId)
      .select('storeUserId returnCode returnCodeAttempts returnCodeLockedUntil returnStartedAt returnedAt returnRefusedAt')
      .lean()
    : null;
  if (!storeOrder?.returnCode || !storeOrder.returnStartedAt || storeOrder.returnedAt || storeOrder.returnRefusedAt) {
    throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
  }
  if (storeOrder.returnCodeLockedUntil && storeOrder.returnCodeLockedUntil > now) {
    throw new HandoverError(
      'RETURN_CODE_LOCKED',
      429,
      'أدخلت رمز الاسترجاع خطأ عدة مرات. اتصل بالمتجر وحاول بعد قليل.',
      { lockedUntil: storeOrder.returnCodeLockedUntil },
    );
  }
  const typed = typeof code === 'string' || typeof code === 'number' ? String(code).trim() : '';
  if (!/^\d{4}$/.test(typed)) {
    throw new HandoverError('RETURN_CODE_REQUIRED', 400, 'اكتب رمز الاسترجاع المكوّن من 4 أرقام، يعطيك إياه المتجر.');
  }
  if (typed !== storeOrder.returnCode) {
    const attempts = (storeOrder.returnCodeAttempts || 0) + 1;
    const locked = attempts >= MAX_HANDOVER_ATTEMPTS;
    const lockedUntil = new Date(now.getTime() + HANDOVER_LOCK_MS);
    await StoreOrder.updateOne(
      { _id: storeOrder._id },
      locked
        ? { $set: { returnCodeAttempts: 0, returnCodeLockedUntil: lockedUntil } }
        : { $set: { returnCodeAttempts: attempts } },
    );
    if (locked) {
      throw new HandoverError(
        'RETURN_CODE_LOCKED',
        429,
        'أدخلت رمز الاسترجاع خطأ عدة مرات. اتصل بالمتجر وحاول بعد 15 دقيقة.',
        { lockedUntil },
      );
    }
    throw new HandoverError(
      'RETURN_CODE_INVALID',
      400,
      'رمز الاسترجاع غير صحيح. تأكد منه مع المتجر.',
      { attemptsLeft: MAX_HANDOVER_ATTEMPTS - attempts },
    );
  }
  const closed = await confirmGoodsReturned({ io, storeUserId: storeOrder.storeUserId, storeOrderId: storeOrder._id, now });
  if (!closed) throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
  return closed;
}

/**
 * The store will not take the goods back: they stay with the driver, the
 * order is closed, the driver is to be compensated (the insurance case,
 * or a report for the team while the insurance is off), the customer's
 * refusal counts, and the store's commission stays. Returns the store
 * order, or null when there is nothing to refuse.
 */
async function refuseReturn({ io = null, storeUserId, storeOrderId, now = new Date() }) {
  if (!mongoose.isValidObjectId(storeOrderId)) return null;
  const current = await StoreOrder.findOne({
    _id: storeOrderId,
    storeUserId,
    status: 'ready',
    returnStartedAt: { $ne: null },
    returnCode: { $ne: null },
    returnedAt: null,
    returnRefusedAt: null,
  }).lean();
  if (!current) return null;

  const result = await executeTransaction({
    startSession: () => StoreOrder.startSession(),
    work: async (session) => {
      const updated = await StoreOrder.findOneAndUpdate(
        { _id: current._id, returnedAt: null, returnRefusedAt: null },
        { $set: { returnRefusedAt: now, deliveryClosedAt: now } },
        { returnDocument: 'after', session },
      ).lean();
      if (!updated) return null;
      const order = await Order.findOneAndUpdate(
        { _id: current.orderId, status: 'fulfilling' },
        {
          $set: {
            status: 'cancelled',
            cancelledAt: now,
            cancelledBy: 'store',
            cancelReason: 'رفض المتجر استرجاع البضاعة، فبقيت مع السائق.',
            offerSuspendedUntil: null,
            offerWindowExpiredAt: null,
          },
        },
        { returnDocument: 'after', session },
      ).lean();
      if (order) {
        await Offer.updateMany(
          { orderId: order._id, status: 'pending' },
          { $set: { status: 'rejected', rejectionReason: 'order_cancelled', rejectedAt: now } },
          { session },
        );
      }
      return { storeOrder: updated, order };
    },
  });
  if (!result) return null;
  const { storeOrder, order } = result;

  if (order) {
    // Late require: orderLifecycle loads much of the order flow.
    const lifecycle = require('./orderLifecycle');
    if (order.providerId) {
      await User.updateOne(
        { _id: order.providerId },
        { $set: { blockedUntil: await lifecycle.providerHoldUntil(order.providerId, null, now) } },
      );
    }
    await recordActivity({
      type: 'order_cancelled',
      at: now,
      by: 'system',
      reason: 'store_refused_return',
      orderId: order._id,
      customerId: order.customerId,
      providerId: order.providerId,
      amount: order.price,
      commission: order.platformCommission,
      meta: { cancelReason: 'رفض المتجر استرجاع البضاعة، فبقيت مع السائق', storeOrderId: String(storeOrder._id) },
    });

    // The driver paid for goods they keep: compensated through the case,
    // or the team decides while the insurance is off.
    const insuranceCase = await InsuranceCase.findOneAndUpdate(
      { orderId: order._id, status: 'open' },
      { $set: { goodsKeptByDriver: true, goodsKeptAt: now } },
      { returnDocument: 'after' },
    ).lean();
    if (!insuranceCase) await reportForTeam({ order, storeOrder, kind: 'refused' });

    if (io) {
      const payload = { orderId: String(order._id), status: 'cancelled' };
      io.to(`user:${order.customerId}`).emit('order_status_changed', payload);
      if (order.providerId) {
        io.to(`user:${order.providerId}`).emit('order_status_changed', payload);
        io.to(`user:${order.providerId}`).emit('earnings_changed', {});
      }
    }
    await Promise.all([
      notify(io, order.providerId, order._id, 'order_cancelled', 'رفض المتجر استرجاع البضاعة',
        'رفض المتجر استرجاع البضاعة، فتبقى معك. أُغلق الطلب ويمكنك استقبال طلبات جديدة، وفريق سويفورا يراجع تعويضك عن ثمنها والمشوار.'),
      notify(io, order.customerId, order._id, 'order_cancelled', 'أُلغي طلبك',
        'تعذّر على السائق توصيل طلبيتك، ولم يسترجعها المتجر، فأُلغي الطلب. قد تُسجَّل عليك قيمة البضاعة والمشوار بقرار من فريق سويفورا.'),
    ]);

    // The customer's doing: counted as when the store takes them back.
    const { recordStoreRefusal } = require('./customerRefusals');
    await recordStoreRefusal({ io, order, storeOrder, now }).catch((err) => {
      require('./errorLog').logServerError(err, { source: 'store-refusal' });
    });
  }
  await emitStoreDeliveryChanged(io, { _id: storeOrder.orderId, storeOrderId: storeOrder._id });
  return storeOrder;
}

/** A report for the team about a store order's return. */
async function reportForTeam({ order, storeOrder, kind }) {
  try {
    const [customer, store] = await Promise.all([
      User.findById(order.customerId).select('publicId').lean(),
      User.findById(storeOrder.storeUserId).select('publicId').lean(),
    ]);
    const about = kind === 'refused' ? customer : store;
    if (!about?.publicId) return;
    const what = `طلبية المتجر رقم ${String(storeOrder._id).slice(-8)} (طلب التوصيل ${order._id})`;
    await Report.create({
      reportId: `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      reportType: kind === 'refused' ? 'user' : 'store',
      reporterId: order.providerId || null,
      reporter: String(order.providerId || 'system'),
      reportedPublicId: about.publicId,
      reportedUserId: kind === 'refused' ? order.customerId : storeOrder.storeUserId,
      category: 'مشكلة في التوصيل',
      content: kind === 'refused'
        ? `${what}: لم يستلمها الزبون، ورفض المتجر استرجاعها، فبقيت البضاعة مع السائق الذي دفع ثمنها ${Number(storeOrder.goodsPrice) || 0} ₪. قرّروا تعويض السائق عن ثمنها والمشوار.`
        : `${what}: السائق في طريقه لإرجاع البضاعة منذ أكثر من ${RETURN_ALERT_MS / MINUTE} دقيقة، ولم يؤكد المتجر الاسترجاع ولم يرفضه. تواصلوا مع المتجر والسائق.`,
    });
    require('./adminAlerts').alertAdmins(kind === 'refused' ? 'user-report' : 'store-report');
  } catch (error) {
    console.error('Store return report failed:', error.message);
  }
}

/**
 * Goods on their way back for RETURN_ALERT_MS with no answer from the
 * store: the team gets a report and the store a reminder. Once per order.
 * Returns how many were reported.
 */
async function alertUnansweredReturns({ io = null, now = new Date() } = {}) {
  const due = await StoreOrder.find({
    status: 'ready',
    returnCode: { $ne: null },
    returnStartedAt: { $lte: new Date(now.getTime() - RETURN_ALERT_MS) },
    returnedAt: null,
    returnRefusedAt: null,
    returnAlertAt: null,
  }).select('_id').limit(SWEEP_BATCH).lean();
  let alerted = 0;
  for (const row of due) {
    const storeOrder = await StoreOrder.findOneAndUpdate(
      { _id: row._id, returnAlertAt: null, returnedAt: null, returnRefusedAt: null },
      { $set: { returnAlertAt: now } },
      { returnDocument: 'after' },
    ).lean();
    if (!storeOrder) continue;
    const order = await Order.findById(storeOrder.orderId).select('customerId providerId').lean();
    if (!order) continue;
    alerted += 1;
    await reportForTeam({ order, storeOrder, kind: 'unanswered' });
    await notify(io, storeOrder.storeUserId, order._id, 'store_goods_returning', 'السائق ينتظر ردك',
      'السائق في طريقه لإرجاع البضاعة منذ أكثر من 30 دقيقة. اضغط «تأكيد الاسترجاع» وأعطه الرمز، أو «رفض الاسترجاع».');
  }
  return alerted;
}

/**
 * What the driver's active order shows of a report after the pick-up:
 * the wait, then «استرجاع» and the code (store orders), or that the team
 * follows it. Null when there is none (or the app reported the old way).
 */
async function returnStateOf(order, providerId) {
  if (order.status !== 'fulfilling') return null;
  const issue = await latestIssue(order._id, providerId);
  if (!issue || (!issue.withReturnCode && !issue.waitUntil)) return null;
  const storeOrder = issue.withReturnCode && order.storeOrderId
    ? await StoreOrder.findById(order.storeOrderId).select('returnStartedAt returnCode returnCodeLockedUntil').lean()
    : null;
  return {
    reason: issue.reason,
    reportedAt: issue.createdAt,
    waitUntil: issue.waitUntil || null,
    storeReturn: Boolean(issue.withReturnCode && order.storeOrderId),
    returnStarted: Boolean(storeOrder?.returnStartedAt && storeOrder.returnCode),
    codeLockedUntil: storeOrder?.returnCodeLockedUntil || null,
  };
}

module.exports = {
  RETURN_ALERT_MS,
  RETURN_WAIT_MS,
  alertUnansweredReturns,
  confirmReturnCode,
  refuseReturn,
  returnStateOf,
  startReturn,
  waitUntilFor,
};
