// A driver who cannot deliver an order they have says so, with a reason.
//
//  * Before the delivery started the order goes back to the customer, open
//    for new offers from other drivers (as when the customer takes an
//    acceptance back): the driver is freed, the order's price and commission
//    are dropped, and the driver will not see this order again.
//  * After the start nothing changes on the order: the team gets a report
//    about the delivery and decides (cancel, or complete it), and the
//    customer is told there is a problem the team is following (audit
//    2026-12-10: they were left waiting with no word).
//
// Kept honest without anyone watching the dashboard (owner decision):
//  1. The customer is asked whether the order arrived after all. "It did"
//     completes the order on that driver with its commission, and the team
//     gets a report about the driver.
//  2. A driver may use it so many times in so many days (the owner's
//     setting, services/cannotDeliverLimit.js); after that the button is
//     gone and the driver must contact support. The team may start his
//     count again from zero.
//  3. Reaching the limit also sends the team a report about the driver.
const { creditPaidCommission } = require('./commissionCredit');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const RejectedOrder = require('../models/RejectedOrder');
const User = require('../models/User');
const Report = require('../models/Report');
const DeliveryReturn = require('../models/DeliveryReturn');
const StoreOrder = require('../models/StoreOrder');
const lifecycle = require('./orderLifecycle');
const { executeTransaction } = require('./transaction');
const { recordActivity } = require('./accountActivity');
const { alertAdmins } = require('./adminAlerts');
const { createUserNotification } = require('./mobileNotifications');
const { freezeLimit, refusalRule } = require('./customerRefusals');
const { notificationExpiry } = require('./notificationWindow');
const { announceOrderToDrivers } = require('./orderAnnouncement');
const { storeDeliveryEvent } = require('./storeHandover');
const { closeCaseOfCompleted, openCaseFromReturn, voidFeesOfOrder } = require('./insurance');
const { waitUntilFor } = require('./storeReturns');
const { FORGOTTEN: priceChangesForgotten } = require('./orderPriceChange');
const { priceChangeDropped } = require('./orderPriceHistory');
const { counted } = require('./arabicCount');
const { cannotDeliverLimit, limitText } = require('./cannotDeliverLimit');

const DAY_MS = 24 * 60 * 60 * 1000;
// How long the customer can still answer "did the order arrive?".
const ANSWER_WINDOW_MS = 24 * 60 * 60 * 1000;

const RETURN_REASONS = Object.freeze({
  customer_unreachable: 'الزبون لا يرد',
  // At the door, after the start (the app offers it only then).
  customer_refused: 'الزبون رفض الاستلام',
  item_unavailable: 'الغرض غير متوفر',
  vehicle_breakdown: 'عطل في المركبة',
  other: 'سبب آخر',
});

class DeliveryReturnError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'DeliveryReturnError';
    this.code = code;
    this.status = status;
  }
}

function inTransaction(work) {
  return executeTransaction({ startSession: () => mongoose.startSession(), work });
}

function orderLabel(order) {
  return order?.description ? ` «${String(order.description).slice(0, 80)}»` : '';
}

/**
 * What the driver used of it: { used, limit, days, allowed, at, backAt }.
 * [at]: when each one that counts was, the oldest first; [backAt]: when the
 * button comes back to a driver who used them all, else null.
 */
async function returnAllowance(providerId, { now = new Date(), session = null } = {}) {
  const { times, days } = await cannotDeliverLimit();
  const driver = await User.findById(providerId).select('cannotDeliverCountFrom').session(session).lean();
  const windowStart = now.getTime() - days * DAY_MS;
  const restarted = new Date(driver?.cannotDeliverCountFrom || 0).getTime();
  const rows = await DeliveryReturn.find({ providerId, createdAt: { $gt: new Date(Math.max(windowStart, restarted)) } })
    .sort({ createdAt: 1 }).select('createdAt').session(session).lean();
  const at = rows.map((row) => row.createdAt);
  const allowed = at.length < times;
  return {
    used: at.length,
    limit: times,
    days,
    allowed,
    at,
    backAt: allowed ? null : new Date(at[at.length - times].getTime() + days * DAY_MS),
  };
}

/**
 * «صفّر العدّاد»: only what the driver uses from now on counts. Returns how
 * many counted before, or null when none did.
 */
async function restartReturnCount(providerId, { now = new Date() } = {}) {
  const driver = await User.findById(providerId).select('cannotDeliverCountFrom').lean();
  const { used } = await returnAllowance(providerId, { now });
  if (used === 0) return null;
  // Of two presses at once one counts.
  const changed = await User.updateOne(
    { _id: providerId, role: 'provider', cannotDeliverCountFrom: driver?.cannotDeliverCountFrom || null },
    { $set: { cannotDeliverCountFrom: now } },
  );
  return changed.modifiedCount === 1 ? used : null;
}

async function systemReportAboutDriver(driverId, category, content) {
  const driver = await User.findById(driverId).select('publicId').lean();
  if (!driver?.publicId) return;
  await Report.create({
    reportId: `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    reportType: 'driver',
    reporterId: null,
    reporter: 'النظام (تلقائي)',
    reportedPublicId: driver.publicId,
    reportedUserId: driverId,
    category,
    content,
  });
  alertAdmins('driver-report');
}

/**
 * The driver [providerId] cannot deliver [orderId]. Returns
 * `{ stage, order, returnsUsed, limitReached }`.
 */
async function cannotDeliver({ io = null, orderId, providerId, reason, reasonNote = '', returnFlow = false, now = new Date() }) {
  if (!Object.hasOwn(RETURN_REASONS, reason)) {
    throw new DeliveryReturnError('RETURN_REASON_INVALID', 400, 'اختر سبباً من القائمة.');
  }
  // «سبب آخر» with the driver's words (the owner, 2026-12-18): the new app
  // asks for them; older apps send none.
  const note = reason === 'other' && typeof reasonNote === 'string' ? reasonNote.trim() : '';
  if (note.length > 200) {
    throw new DeliveryReturnError('RETURN_REASON_NOTE_TOO_LONG', 400, 'اكتب السبب بأقل من 200 حرف.');
  }
  if (!mongoose.isValidObjectId(orderId)) {
    throw new DeliveryReturnError('ORDER_NOT_AVAILABLE', 404, 'الطلب غير موجود.');
  }

  const result = await inTransaction(async (session) => {
    const { used, limit, days, allowed } = await returnAllowance(providerId, { now, session });
    if (!allowed) {
      throw new DeliveryReturnError(
        'RETURN_LIMIT_REACHED',
        409,
        `استخدمت خيار «لا أستطيع التوصيل» ${limitText({ times: limit, days })}. تواصل مع الدعم لحل مشكلة هذا الطلب.`,
      );
    }

    const order = await Order.findOne({
      _id: orderId,
      providerId,
      status: { $in: ['accepted', 'fulfilling'] },
    }).session(session).lean();
    if (!order) {
      throw new DeliveryReturnError('ORDER_NOT_AVAILABLE', 409, 'لم يعد هذا الطلب مسنداً إليك أو انتهى. حدّث الصفحة.');
    }
    const stage = order.status === 'accepted' ? 'before_start' : 'after_start';

    if (stage === 'before_start') {
      const reopened = await Order.findOneAndUpdate(
        { _id: orderId, providerId, status: 'accepted' },
        {
          $set: {
            status: 'pending',
            providerId: null,
            price: 0,
            providerEarning: 0,
            platformCommission: 0,
            estimatedTime: 0,
            acceptedAt: null,
            offerWindowExpiredAt: null,
            offerSuspendedUntil: null,
            sentToDriversAt: now,
            ...priceChangesForgotten,
          },
        },
        { returnDocument: 'after', session },
      ).lean();
      if (!reopened) {
        throw new DeliveryReturnError('ORDER_NOT_AVAILABLE', 409, 'لم يعد هذا الطلب مسنداً إليك أو انتهى. حدّث الصفحة.');
      }
      await Offer.deleteMany({ orderId, $or: [{ status: 'accepted' }, { providerId }] }, { session });
      await creditPaidCommission(order, { session });
      // This driver does not get the order again.
      await RejectedOrder.updateOne(
        { providerId, orderId },
        { $set: { reason: 'driver_rejected' }, $setOnInsert: { createdAt: now } },
        { upsert: true, session },
      );
      await User.updateOne(
        { _id: providerId },
        { $set: { blockedUntil: await lifecycle.providerHoldUntil(providerId, session, now) } },
        { session },
      );
      order.reopened = reopened;
    }

    // The new app (services/storeReturns.js): a wait for a customer who
    // does not answer, then a store order's goods go back with a code.
    // Not over a return an older app already started: the store confirms
    // that one without a code.
    const returning = stage === 'after_start' && order.storeOrderId
      ? await StoreOrder.exists({ _id: order.storeOrderId, returnStartedAt: { $ne: null } }).session(session)
      : null;
    const newFlow = stage === 'after_start' && returnFlow === true && !returning;
    const [returnDoc] = await DeliveryReturn.create([{
      orderId,
      providerId,
      customerId: order.customerId,
      stage,
      reason,
      reasonNote: note,
      waitUntil: newFlow ? waitUntilFor(reason, now) : null,
      withReturnCode: newFlow && Boolean(order.storeOrderId),
      price: order.price,
      providerEarning: order.providerEarning,
      platformCommission: order.platformCommission,
      estimatedTime: order.estimatedTime,
      acceptedAt: order.acceptedAt,
      createdAt: now,
    }], { session });

    return { stage, order, returnsUsed: used + 1, limit, days, returnDoc };
  });

  const { stage, order, returnsUsed, limit, days, returnDoc } = result;
  const reasonText = RETURN_REASONS[reason];
  // For the team: the reason with the driver's own words. The customer is
  // told the reason only.
  const teamReasonText = note ? `${reasonText}: «${note}»` : reasonText;
  const what = orderLabel(order);
  await recordActivity({
    type: stage === 'before_start' ? 'delivery_returned' : 'delivery_issue_reported',
    at: now,
    by: 'driver',
    reason,
    orderId: order._id,
    customerId: order.customerId,
    providerId,
    amount: order.price,
    commission: order.platformCommission,
  });

  if (stage === 'before_start') {
    await priceChangeDropped({ kind: 'order', subject: order._id, askedBy: providerId });
    const customerId = order.customerId.toString();
    if (io) {
      io.to(`user:${customerId}`).emit('order_status_changed', { orderId: order._id.toString(), status: 'pending' });
      io.to(`user:${providerId}`).emit('earnings_changed', {});
    }
    if (order.storeOrderId) await storeDeliveryEvent(io, order, 'driver_released');
    await createUserNotification({
      io,
      userId: customerId,
      orderId: order._id,
      type: 'delivery_returned',
      title: 'السائق لا يستطيع توصيل طلبك',
      body: `أبلغ السائق أنه لا يستطيع توصيل طلبك${what} (${reasonText})، فعاد طلبك مفتوحاً لعروض جديدة من سائقين آخرين. هل وصلك الطلب رغم ذلك؟ أجب من «طلباتي».`,
      expireAt: notificationExpiry(),
    }).catch(() => {});
    announceOrderToDrivers(io, order.reopened).catch(() => {});
  } else {
    // From a store: the driver brings the goods back, the store confirms.
    // An older app: the goods go back at once, the store confirms without a
    // code; the new one waits for «استرجاع» (services/storeReturns.js).
    if (order.storeOrderId && !returnDoc.withReturnCode) await storeDeliveryEvent(io, order, 'returning');
    // The customer's doing: a case for the team's insurance review.
    await openCaseFromReturn({ order, deliveryReturn: returnDoc, now });
    // The customer is told, and their order shows the note.
    const customerId = order.customerId.toString();
    if (io) {
      io.to(`user:${customerId}`).emit('order_status_changed', { orderId: order._id.toString(), status: order.status });
    }
    await createUserNotification({
      io,
      userId: customerId,
      orderId: order._id,
      type: 'delivery_issue',
      title: 'مشكلة في توصيل طلبك',
      body: reason === 'customer_refused'
        ? `أبلغ السائق أنك رفضت استلام طلبك${what}. إن كان ذلك خطأ تواصل مع الدعم فوراً. ${refusalRule(await freezeLimit())}`
        : reason === 'customer_unreachable' && returnDoc.waitUntil
        ? (order.storeOrderId
          ? `السائق وصل لتوصيل طلبك${what} ولم يتمكن من الوصول إليك. ردّ على هاتفك أو راسله من محادثة الطلب خلال 10 دقائق، وإلا سيعيد الطلبية للمتجر ويُسجَّل ذلك على حسابك.`
          : `السائق وصل لتوصيل طلبك${what} ولم يتمكن من الوصول إليك. ردّ على هاتفك أو راسله من محادثة الطلب خلال 10 دقائق، وإلا يتابع فريق سويفورا الطلب.`)
        : reason === 'customer_unreachable'
        ? `حاول السائق الوصول إليك لتوصيل طلبك${what} ولم يتمكن. ردّ على هاتفك أو راسله من محادثة الطلب، وفريق سويفورا يتابع الموضوع.`
        : `أبلغ السائق أنه لا يستطيع إكمال توصيل طلبك${what} (${reasonText}). فريق سويفورا يتابع الموضوع ويتواصل معك.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});
    // A report about the delivery, from the driver: the team can reply to
    // the driver and cancel or complete the order.
    const customer = await User.findById(order.customerId).select('publicId').lean();
    if (customer?.publicId) {
      await Report.create({
        reportId: `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        reportType: 'user',
        reporterId: providerId,
        reporter: String(providerId),
        reportedPublicId: customer.publicId,
        reportedUserId: order.customerId,
        // The order, so the dashboard opens it and the team can write to
        // its customer and driver (routes/adminReports.js).
        orderId: order._id,
        category: 'مشكلة في التوصيل',
        content: `بعد بدء التوصيل أبلغ السائق أنه لا يستطيع إكمال توصيل الطلب${what} (رقم ${order._id}). السبب: ${teamReasonText}. ${returnDoc.withReturnCode
          ? `${returnDoc.waitUntil ? 'ينتظر السائق الزبون 10 دقائق، ثم ' : ''}يعيد السائق البضاعة إلى المتجر، فيُغلق الطلب برمز الاسترجاع من المتجر أو برفض المتجر استرجاعها. إن سلّمها للزبون اكتمل الطلب كالمعتاد. لا تُلغِ الطلب ولا تُكمله إلا إذا تعثّر ذلك.`
          : 'الطلب ما زال قيد التوصيل: ألغِه أو أكمله من صفحة الطلبات بعد التواصل مع الطرفين.'}`,
      });
      alertAdmins('user-report');
    }
  }

  const limitReached = returnsUsed >= limit;
  if (limitReached) {
    await systemReportAboutDriver(
      providerId,
      'تكرار عدم التوصيل',
      `استخدم السائق خيار «لا أستطيع التوصيل» ${limitText({ times: limit, days })} (آخرها للطلب رقم ${order._id}، السبب: ${teamReasonText}). لن يظهر له الخيار حتى تمرّ ${counted(days, 'day')} على أقدمها؛ راجع طلباته في تفاصيل الطلبات.`,
    ).catch(() => {});
  }

  return {
    stage, order, returnsUsed, limitReached,
    waitUntil: returnDoc.waitUntil || null,
    withReturnCode: returnDoc.withReturnCode === true,
  };
}

/** The customer's open "did the order arrive?" question for [orderId], if any. */
function openQuestionFilter(orderId, customerId, now) {
  return {
    orderId,
    customerId,
    stage: 'before_start',
    customerAnswer: null,
    createdAt: { $gt: new Date(now.getTime() - ANSWER_WINDOW_MS) },
  };
}

/**
 * Problems the driver reported after starting the delivery, for the
 * customer's orders still with that driver in delivery, keyed by order id.
 */
async function deliveryIssuesFor(customerId, orders) {
  const inDelivery = orders.filter((order) => order.status === 'fulfilling' && order.providerId);
  if (!inDelivery.length) return new Map();
  const issues = await DeliveryReturn.find({
    customerId,
    orderId: { $in: inDelivery.map((order) => order._id) },
    stage: 'after_start',
  }).sort({ createdAt: -1 }).select('orderId providerId reason createdAt').lean();
  const byOrder = new Map();
  for (const order of inDelivery) {
    const key = order._id.toString();
    const issue = issues.find((item) => item.orderId.toString() === key
      && item.providerId.toString() === order.providerId.toString());
    if (issue) byOrder.set(key, { reason: issue.reason, reasonText: RETURN_REASONS[issue.reason], at: issue.createdAt });
  }
  return byOrder;
}

/** Open questions for the customer's orders, keyed by order id. */
async function openQuestionsFor(customerId, orderIds, { now = new Date() } = {}) {
  if (!orderIds.length) return new Map();
  const open = await DeliveryReturn.find({
    customerId,
    orderId: { $in: orderIds },
    stage: 'before_start',
    customerAnswer: null,
    createdAt: { $gt: new Date(now.getTime() - ANSWER_WINDOW_MS) },
  }).sort({ createdAt: -1 }).select('orderId reason createdAt').lean();
  const byOrder = new Map();
  for (const item of open) {
    const key = item.orderId.toString();
    if (!byOrder.has(key)) {
      byOrder.set(key, { reason: item.reason, reasonText: RETURN_REASONS[item.reason], at: item.createdAt });
    }
  }
  return byOrder;
}

/**
 * The customer says whether the order the driver returned arrived. "It did"
 * ([received]) completes the order on that driver, with its price and
 * commission, if it is still open; either way the team gets a report about
 * the driver. Returns `{ completed }`.
 */
async function answerReturn({ io = null, orderId, customerId, received, now = new Date() }) {
  if (!mongoose.isValidObjectId(orderId)) {
    throw new DeliveryReturnError('QUESTION_NOT_OPEN', 404, 'لا يوجد سؤال مفتوح عن هذا الطلب.');
  }
  const answer = received ? 'received' : 'not_received';
  const record = await DeliveryReturn.findOneAndUpdate(
    openQuestionFilter(orderId, customerId, now),
    { $set: { customerAnswer: answer, answeredAt: now } },
    { returnDocument: 'after', sort: { createdAt: -1 } },
  ).lean();
  if (!record) {
    throw new DeliveryReturnError('QUESTION_NOT_OPEN', 409, 'لا يوجد سؤال مفتوح عن هذا الطلب.');
  }
  if (!received) return { completed: false };

  // Still open (no other driver took it): complete it on the driver who
  // returned it, as a delivery the customer confirmed.
  const completed = await inTransaction(async (session) => {
    const order = await Order.findOneAndUpdate(
      { _id: orderId, customerId, status: { $in: ['pending', 'offered', 'expired'] } },
      {
        $set: {
          status: 'completed',
          providerId: record.providerId,
          price: record.price,
          providerEarning: record.providerEarning,
          platformCommission: record.platformCommission,
          estimatedTime: record.estimatedTime,
          acceptedAt: record.acceptedAt,
          // Its commission was taken off when it was returned; booked again
          // now, after any payment the driver made in between.
          commissionBookedAt: now,
          completedAt: now,
          deliveryConfirmedAt: now,
          // No insurance money moves on the customer's word alone (the
          // owner, 2026-12-18): nothing is charged to the driver and the
          // customer's debt is not paid; the team has the report.
          insuranceSettledAt: now,
          offerWindowExpiredAt: null,
          offerSuspendedUntil: null,
        },
      },
      { returnDocument: 'after', session },
    ).lean();
    if (!order) return null;
    await Offer.updateMany(
      { orderId, status: 'pending' },
      { $set: { status: 'rejected', rejectionReason: 'order_cancelled', rejectedAt: now } },
      { session },
    );
    // Closed on the customer's word: its insurance fee is dropped, the
    // driver is charged nothing for insurance or a debt, and the customer's
    // debt stays (2026-12-18 audit).
    await voidFeesOfOrder(order, { session, now });
    await closeCaseOfCompleted(order._id, { session, now });
    return order;
  });

  const what = orderLabel(completed || await Order.findById(orderId).select('description').lean());
  if (completed) {
    await recordActivity({
      type: 'delivery_confirmed',
      at: now,
      by: 'customer',
      orderId: completed._id,
      customerId,
      providerId: record.providerId,
      amount: completed.price,
      commission: completed.platformCommission,
    });
    const driverId = record.providerId.toString();
    if (io) {
      io.to(`user:${customerId}`).emit('order_status_changed', { orderId: String(orderId), status: 'completed' });
      io.to(`user:${driverId}`).emit('earnings_changed', {});
    }
    await storeDeliveryEvent(io, orderId, 'delivered');
    await createUserNotification({
      io,
      userId: driverId,
      orderId: completed._id,
      type: 'delivery_confirmed',
      title: 'أكد الزبون استلام الطلب',
      body: `أكد الزبون أن الطلب${what} وصله رغم أنك أبلغت أنك لا تستطيع توصيله، فاكتمل الطلب باسمك وأُضيفت عمولته. تواصلت الإدارة بالأمر.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});
  }

  await systemReportAboutDriver(
    record.providerId,
    'أبلغ أنه لا يستطيع التوصيل والزبون استلم الطلب',
    `أبلغ السائق أنه لا يستطيع توصيل الطلب${what} (رقم ${orderId}، السبب: ${RETURN_REASONS[record.reason]})، ثم أكد الزبون أن الطلب وصله. ${completed ? 'اكتمل الطلب باسم السائق وأُضيفت عمولته.' : 'لم يكتمل الطلب تلقائياً لأن سائقاً آخر أخذه أو أُغلق؛ راجعه من صفحة الطلبات.'}`,
  ).catch(() => {});

  return { completed: Boolean(completed) };
}

/** The returns of an order, newest first, for the dashboard. */
function returnsOfOrder(orderId) {
  return DeliveryReturn.find({ orderId })
    .sort({ createdAt: -1 })
    .populate('providerId', 'fullName publicId')
    .lean();
}

module.exports = {

  ANSWER_WINDOW_MS,
  RETURN_REASONS,
  DeliveryReturnError,
  restartReturnCount,
  returnAllowance,
  cannotDeliver,
  deliveryIssuesFor,
  openQuestionsFor,
  answerReturn,
  returnsOfOrder,
};
