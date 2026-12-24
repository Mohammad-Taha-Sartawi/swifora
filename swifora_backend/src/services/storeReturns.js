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
// A return goes with an open delivery order. Delivering it after all ends
// the return; the team cancelling it takes the code away, and the store
// then confirms the goods as before codes (storeHandover.storeDeliveryEvent).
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
const { creditPaidCommission } = require('./commissionCredit');
const { executeTransaction } = require('./transaction');
const { recordActivity } = require('./accountActivity');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { emitStoreDeliveryChanged } = require('./storeContacts');
const { waitedSince } = require('./storePickup');
const {
  DeliveryMovedOn,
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

/** Runs one step after a return was closed; a failure does not stop the rest. */
async function afterwards(name, work) {
  try {
    await work();
  } catch (error) {
    require('./errorLog').logServerError(error, { source: `store-return:${name}` });
  }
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
    .select('storeOrderId customerId providerId completionRequestedAt').lean();
  const issue = order?.storeOrderId ? await latestIssue(order._id, providerId) : null;
  if (!issue?.withReturnCode) throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
  // The driver said they handed it over: the customer answers that first.
  if (order.completionRequestedAt) {
    throw new HandoverError('RETURN_NOT_AVAILABLE', 409, 'طلبت من الزبون تأكيد التسليم، فلا استرجاع الآن. حدّث الصفحة.');
  }
  if (issue.waitUntil && issue.waitUntil > now) {
    throw new HandoverError(
      'RETURN_WAIT',
      409,
      'انتظر حتى ينتهي الوقت، وحاول الاتصال بالزبون أو مراسلته.',
      { waitUntil: issue.waitUntil },
    );
  }

  // The mark and the code in one step: once, and only on an open delivery.
  const started = await StoreOrder.findOneAndUpdate(
    {
      _id: order.storeOrderId,
      status: 'ready',
      returnStartedAt: null,
      returnedAt: null,
      returnRefusedAt: null,
      deliveredAt: null,
      deliveryCancelledAt: null,
    },
    {
      $set: {
        returnStartedAt: now,
        returnAlertAt: null,
        returnCode: newHandoverCode(),
        returnCodeAttempts: 0,
        returnCodeLockedUntil: null,
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (started) {
    // Tells the store (with the code's wording) and reloads its screens.
    await storeDeliveryEvent(io, order, 'returning');
    return started;
  }
  // Pressed twice: it is already on its way back.
  const current = await StoreOrder.findById(order.storeOrderId).lean();
  if (current?.returnStartedAt && current.returnCode && !current.returnedAt && !current.returnRefusedAt) return current;
  throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
}

/** "7 دقائق": how long until [until], for a message. */
function minutesUntil(until, now) {
  const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / MINUTE));
  return { 1: 'دقيقة', 2: 'دقيقتين' }[minutes] || (minutes <= 10 ? `${minutes} دقائق` : `${minutes} دقيقة`);
}

function codeLocked(lockedUntil, wait) {
  return new HandoverError(
    'RETURN_CODE_LOCKED',
    429,
    `أدخلت رمز الاسترجاع خطأ عدة مرات. اتصل بالمتجر وحاول بعد ${wait}.`,
    { lockedUntil },
  );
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
      .select('storeUserId returnCode returnCodeLockedUntil returnStartedAt returnedAt returnRefusedAt')
      .lean()
    : null;
  if (!storeOrder?.returnCode || !storeOrder.returnStartedAt || storeOrder.returnedAt || storeOrder.returnRefusedAt) {
    throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
  }
  if (storeOrder.returnCodeLockedUntil && storeOrder.returnCodeLockedUntil > now) {
    throw codeLocked(storeOrder.returnCodeLockedUntil, minutesUntil(storeOrder.returnCodeLockedUntil, now));
  }
  const typed = typeof code === 'string' || typeof code === 'number' ? String(code).trim() : '';
  if (!/^\d{4}$/.test(typed)) {
    throw new HandoverError('RETURN_CODE_REQUIRED', 400, 'اكتب رمز الاسترجاع المكوّن من 4 أرقام، يعطيك إياه المتجر.');
  }

  // A try is taken before the code is compared, each in one step, so
  // guesses sent together cannot get past the limit; the last try allowed
  // pauses the code as it is taken.
  const open = {
    _id: storeOrder._id,
    returnCode: { $ne: null },
    returnStartedAt: { $ne: null },
    returnedAt: null,
    returnRefusedAt: null,
    $or: [{ returnCodeLockedUntil: null }, { returnCodeLockedUntil: { $lte: now } }],
  };
  const lockedUntil = new Date(now.getTime() + HANDOVER_LOCK_MS);
  let lastTry = false;
  let taken = await StoreOrder.findOneAndUpdate(
    { ...open, returnCodeAttempts: { $not: { $gte: MAX_HANDOVER_ATTEMPTS - 1 } } },
    { $inc: { returnCodeAttempts: 1 } },
    { returnDocument: 'after' },
  ).select('returnCode returnCodeAttempts').lean();
  if (!taken) {
    taken = await StoreOrder.findOneAndUpdate(
      { ...open, returnCodeAttempts: { $gte: MAX_HANDOVER_ATTEMPTS - 1 } },
      { $set: { returnCodeAttempts: 0, returnCodeLockedUntil: lockedUntil } },
      { returnDocument: 'after' },
    ).select('returnCode').lean();
    lastTry = Boolean(taken);
  }
  if (!taken) {
    // Paused by a guess sent at the same moment, or closed meanwhile.
    const current = await StoreOrder.findById(storeOrder._id)
      .select('returnCode returnCodeLockedUntil returnStartedAt returnedAt returnRefusedAt').lean();
    const stillOpen = current?.returnCode && current.returnStartedAt && !current.returnedAt && !current.returnRefusedAt;
    if (stillOpen && current.returnCodeLockedUntil > now) {
      throw codeLocked(current.returnCodeLockedUntil, minutesUntil(current.returnCodeLockedUntil, now));
    }
    throw new HandoverError('RETURN_NOT_AVAILABLE', 409, NOT_AVAILABLE);
  }

  if (typed !== taken.returnCode) {
    if (lastTry) throw codeLocked(lockedUntil, '15 دقيقة');
    const left = MAX_HANDOVER_ATTEMPTS - taken.returnCodeAttempts;
    const leftText = { 1: 'بقيت محاولة واحدة', 2: 'بقيت محاولتان' }[left] || `بقيت ${left} محاولات`;
    throw new HandoverError(
      'RETURN_CODE_INVALID',
      400,
      `رمز الاسترجاع غير صحيح. تأكد منه مع المتجر (${leftText}).`,
      { attemptsLeft: left },
    );
  }
  // Right on the last try: nothing to pause.
  if (lastTry) await StoreOrder.updateOne({ _id: storeOrder._id }, { $set: { returnCodeLockedUntil: null } });
  const closed = await confirmGoodsReturned({
    io, storeUserId: storeOrder.storeUserId, storeOrderId: storeOrder._id, byCode: true, now,
  });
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
  const onItsWayBack = { returnStartedAt: { $ne: null }, returnCode: { $ne: null }, returnedAt: null, returnRefusedAt: null };
  const current = await StoreOrder.findOne({ _id: storeOrderId, storeUserId, status: 'ready', ...onItsWayBack }).lean();
  if (!current) return null;

  let result;
  try {
    result = await executeTransaction({
      startSession: () => StoreOrder.startSession(),
      work: async (session) => {
        const updated = await StoreOrder.findOneAndUpdate(
          { _id: current._id, ...onItsWayBack },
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
        // Delivered or closed another way a moment ago: nothing to refuse.
        if (!order) throw new DeliveryMovedOn();
        // The driver's commission on it comes back if he had paid it, as in
        // every other cancellation (the owner, 2026-12-23).
        await creditPaidCommission({ ...order, status: 'fulfilling' }, { session });
        await Offer.updateMany(
          { orderId: order._id, status: 'pending' },
          { $set: { status: 'rejected', rejectionReason: 'order_cancelled', rejectedAt: now } },
          { session },
        );
        // The driver paid for goods they keep: marked on the open case in
        // the same step, so their compensation cannot be lost.
        const insuranceCase = await InsuranceCase.findOneAndUpdate(
          { orderId: order._id, status: 'open' },
          { $set: { goodsKeptByDriver: true, goodsKeptAt: now } },
          { returnDocument: 'after', session },
        ).lean();
        return { storeOrder: updated, order, insuranceCase };
      },
    });
  } catch (error) {
    if (!(error instanceof DeliveryMovedOn)) throw error;
    return null;
  }
  if (!result) return null;
  const { storeOrder, order, insuranceCase } = result;

  // Late requires: they load much of the order and account flows.
  const lifecycle = require('./orderLifecycle');
  const { CUSTOMER_FAULT_REASONS, recordStoreRefusal } = require('./customerRefusals');
  const issue = order.providerId ? await latestIssue(order._id, order.providerId).catch(() => null) : null;
  // The customer refused or did not answer; else the driver's own reason.
  const customersDoing = CUSTOMER_FAULT_REASONS.includes(issue?.reason);

  if (order.providerId) {
    await afterwards('driver-hold', async () => User.updateOne(
      { _id: order.providerId },
      { $set: { blockedUntil: await lifecycle.providerHoldUntil(order.providerId, null, now) } },
    ));
  }
  await afterwards('activity', () => recordActivity({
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
  }));
  // No case (the insurance is off, or not the customer's doing): the team
  // decides by hand.
  if (!insuranceCase) {
    await reportForTeam({ order, storeOrder, kind: customersDoing ? 'refused' : 'refused_other', reason: issue?.reason });
  }

  if (io) {
    const payload = { orderId: String(order._id), status: 'cancelled' };
    io.to(`user:${order.customerId}`).emit('order_status_changed', payload);
    if (order.providerId) {
      io.to(`user:${order.providerId}`).emit('order_status_changed', payload);
      io.to(`user:${order.providerId}`).emit('earnings_changed', {});
    }
  }
  await Promise.all([
    notify(io, order.providerId, order._id, 'order_cancelled', 'رفض المتجر استرجاع البضاعة', customersDoing
      ? 'رفض المتجر استرجاع البضاعة، فتبقى معك. أُغلق الطلب ويمكنك استقبال طلبات جديدة، وفريق سويفورا يراجع تعويضك عن ثمنها والمشوار.'
      : 'رفض المتجر استرجاع البضاعة، فتبقى معك. أُغلق الطلب ويمكنك استقبال طلبات جديدة، وفريق سويفورا يراجع الأمر ويتواصل معك.'),
    notify(io, order.customerId, order._id, 'order_cancelled', 'أُلغي طلبك', customersDoing
      ? 'تعذّر على السائق توصيل طلبيتك، ولم يسترجعها المتجر، فأُلغي الطلب. قد تُسجَّل عليك قيمة البضاعة والمشوار بقرار من فريق سويفورا.'
      : 'تعذّر على السائق إكمال توصيل طلبيتك، فأُلغي الطلب. يمكنك الطلب من جديد.'),
  ]);

  // The customer's doing: counted as when the store takes them back.
  await afterwards('refusal-count', () => recordStoreRefusal({ io, order, storeOrder, now }));
  await afterwards('reload', () => emitStoreDeliveryChanged(io, { _id: storeOrder.orderId, storeOrderId: storeOrder._id }));
  return storeOrder;
}

/**
 * A report for the team about a store order's return ([kind]): the store
 * refused goods the customer did not take ('refused') or that the driver
 * could not deliver for a reason of their own ('refused_other', with the
 * driver's [reason]), or the store did not answer ('unanswered').
 */
async function reportForTeam({ order, storeOrder, kind, reason = '' }) {
  try {
    const subjectId = { refused: order.customerId, refused_other: order.providerId, unanswered: storeOrder.storeUserId }[kind];
    const about = subjectId ? await User.findById(subjectId).select('publicId').lean() : null;
    if (!about?.publicId) return;
    const what = `طلبية المتجر رقم ${String(storeOrder._id).slice(-8)} (طلب التوصيل ${order._id})`;
    const paid = `${Number(storeOrder.goodsPrice) || 0} ₪`;
    // Late require: deliveryReturns loads this file.
    const reasonText = require('./deliveryReturns').RETURN_REASONS[reason] || 'سبب آخر';
    const bySystem = kind !== 'refused';
    await Report.create({
      reportId: `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      reportType: { refused: 'user', refused_other: 'driver', unanswered: 'store' }[kind],
      reporterId: bySystem ? null : order.providerId || null,
      reporter: bySystem ? 'النظام (تلقائي)' : String(order.providerId || 'system'),
      reportedPublicId: about.publicId,
      reportedUserId: subjectId,
      orderId: order._id,
      category: 'مشكلة في التوصيل',
      content: {
        refused: `${what}: لم يستلمها الزبون، ورفض المتجر استرجاعها، فبقيت البضاعة مع السائق الذي دفع ثمنها ${paid}. قرّروا تعويض السائق عن ثمنها والمشوار.`,
        refused_other: `${what}: لم يكمل السائق توصيلها (السبب: ${reasonText})، ورفض المتجر استرجاعها، فبقيت البضاعة مع السائق الذي دفع ثمنها ${paid}. السبب ليس من الزبون: قرّروا ما يلزم مع السائق والمتجر.`,
        unanswered: `${what}: السائق في طريقه لإرجاع البضاعة منذ أكثر من ${RETURN_ALERT_MS / MINUTE} دقيقة، ولم يؤكد المتجر الاسترجاع ولم يرفضه. تواصلوا مع المتجر والسائق.`,
      }[kind],
    });
    require('./adminAlerts').alertAdmins({ refused: 'user-report', refused_other: 'driver-report', unanswered: 'store-report' }[kind]);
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
    ...waitedSince('returnStartedAt', new Date(now.getTime() - RETURN_ALERT_MS)),
    returnedAt: null,
    returnRefusedAt: null,
    returnAlertAt: null,
  }).select('_id').limit(SWEEP_BATCH).lean();
  let alerted = 0;
  for (const row of due) {
    const storeOrder = await StoreOrder.findOneAndUpdate(
      { _id: row._id, returnAlertAt: null, returnCode: { $ne: null }, returnedAt: null, returnRefusedAt: null },
      { $set: { returnAlertAt: now } },
      { returnDocument: 'after' },
    ).lean();
    if (!storeOrder) continue;
    const order = await Order.findById(storeOrder.orderId).select('customerId providerId status').lean();
    // Closed another way meanwhile: nobody is waiting for the store.
    if (!order || order.status !== 'fulfilling') continue;
    alerted += 1;
    await reportForTeam({ order, storeOrder, kind: 'unanswered' });
    await notify(io, storeOrder.storeUserId, order._id, 'store_goods_returning', 'السائق ينتظر ردك',
      'السائق في طريقه لإرجاع البضاعة منذ أكثر من 30 دقيقة. اضغط «تأكيد الاسترجاع» وأعطه الرمز، أو «رفض الاسترجاع». إن لم يظهر لك الزران حدّث التطبيق.');
  }
  return alerted;
}

/**
 * What the driver's active order shows of a report after the pick-up:
 * the wait, then «استرجاع» and the code (store orders), or that the team
 * follows it. Null when there is none (or the app reported the old way),
 * and while the customer is asked to confirm a delivery the driver made.
 */
async function returnStateOf(order, providerId) {
  if (order.status !== 'fulfilling' || order.completionRequestedAt) return null;
  const issue = await latestIssue(order._id, providerId);
  if (!issue || (!issue.withReturnCode && !issue.waitUntil)) return null;
  const storeOrder = issue.withReturnCode && order.storeOrderId
    ? await StoreOrder.findById(order.storeOrderId).select('returnStartedAt returnCode returnCodeLockedUntil').lean()
    : null;
  return {
    reason: issue.reason,
    reportedAt: issue.createdAt,
    waitUntil: issue.waitUntil || null,
    // The wait is counted on this clock, not the phone's.
    serverNow: new Date(),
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
