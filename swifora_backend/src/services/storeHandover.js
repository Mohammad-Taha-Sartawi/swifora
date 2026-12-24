// The hand-over of a store order between the store, the driver and the
// customer, once the store pressed "جاهز للتسليم" (docs/stores/requirements.md,
// "The hand-over", the owner's choices of 2026-12-07):
//   - the store's card shows a 4-digit hand-over code; the driver types it
//     when picking the goods up, which starts the delivery;
//   - the store is told when a driver is accepted, when the goods are
//     picked up and when the customer has them, and when a driver lets go;
//   - no offer within 10 minutes: the customer and the store are told, the
//     order goes out to the whole governorate and the dashboard is alerted;
//   - a driver who cannot deliver after picking up brings the goods back,
//     and the store confirms it got them back: the order is then closed.
// The delivery order itself stays an ordinary order; this only follows it.
const { creditPaidCommission } = require('./commissionCredit');
const { takeFieldTry } = require('./codeTries');
const crypto = require('crypto');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { recordActivity } = require('./accountActivity');
const { executeTransaction } = require('./transaction');
const { emitStoreDeliveryChanged, driversOfOrders } = require('./storeContacts');
const { voidStoreCommission } = require('./storeBilling');
const { waitedSince } = require('./storePickup');

const HANDOVER_CODE_DIGITS = 4;
// Wrong codes in a row before typing one is paused, and for how long.
const MAX_HANDOVER_ATTEMPTS = 5;
const HANDOVER_LOCK_MS = 15 * 60 * 1000;
// Minutes after "جاهز للتسليم" with no offer before everyone is told.
const NO_DRIVER_MINUTES = 10;
const MINUTE = 60 * 1000;
const SWEEP_BATCH = 100;
// A return code goes with an open delivery order only: the driver types
// it on their active order (services/storeReturns.js).
const NO_RETURN_CODE = Object.freeze({ returnCode: null, returnCodeAttempts: 0, returnCodeLockedUntil: null });

// What the store sees of the delivery, in order.
const DELIVERY_STAGES = Object.freeze([
  'waiting_driver', 'driver_on_way', 'picked_up', 'delivered',
  'returning', 'returned', 'kept_by_driver', 'cancelled',
]);

class HandoverError extends Error {
  constructor(code, status, message, extra = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

/** Thrown inside a transaction to undo it: the delivery order moved on. */
class DeliveryMovedOn extends Error {}

function newHandoverCode() {
  return String(crypto.randomInt(0, 10 ** HANDOVER_CODE_DIGITS)).padStart(HANDOVER_CODE_DIGITS, '0');
}

/**
 * Where the delivery of a ready store order stands, from the store order
 * and its delivery order ({ status }); null before "جاهز للتسليم".
 */
function deliveryStage(storeOrder, order) {
  if (!storeOrder || storeOrder.status !== 'ready') return null;
  // «استلام من المحل»: no delivery, so no stage (services/storePickup.js).
  if (storeOrder.fulfillment === 'pickup') return null;
  if (storeOrder.returnedAt) return 'returned';
  // The store refused the goods back (services/storeReturns.js).
  if (storeOrder.returnRefusedAt) return 'kept_by_driver';
  const status = order?.status || null;
  // Delivered after all, even if the goods were on their way back.
  if (status === 'completed' || storeOrder.deliveredAt) return 'delivered';
  if (storeOrder.returnStartedAt) return 'returning';
  if (storeOrder.deliveryCancelledAt || status === 'cancelled' || status === 'expired') return 'cancelled';
  if (status === 'fulfilling' || storeOrder.pickedUpAt) return 'picked_up';
  if (status === 'accepted') return 'driver_on_way';
  return 'waiting_driver';
}

/**
 * The store's "مع السائق" tab: ready orders the driver has not picked up
 * yet, and goods on their way back to the store. Never a pickup («استلام
 * من المحل»): it has no driver.
 */
function withDriverFilter() {
  return {
    status: 'ready',
    fulfillment: { $ne: 'pickup' },
    $or: [
      { pickedUpAt: null, deliveryClosedAt: null },
      { returnStartedAt: { $ne: null }, returnedAt: null, returnRefusedAt: null, deliveredAt: null },
    ],
  };
}

/**
 * Orders of the store's "مع السائق" tab whose delivery moved on without
 * this service seeing it (orders made before it, a step done elsewhere)
 * are brought up to date from their delivery orders. Returns nothing.
 */
async function syncDeliveryStages(storeUserId) {
  const rows = await StoreOrder.find({ storeUserId, ...withDriverFilter(), returnStartedAt: null })
    .select('orderId').lean();
  const orderIds = rows.map((row) => row.orderId).filter(Boolean);
  if (orderIds.length === 0) return;
  const orders = await Order.find({
    _id: { $in: orderIds },
    status: { $in: ['fulfilling', 'completed', 'cancelled', 'expired'] },
  }).select('status fulfillingAt completedAt cancelledAt updatedAt storeOrderId').lean();
  const now = new Date();
  await Promise.all(orders.map((order) => {
    const set = {};
    if (order.status === 'fulfilling' || order.status === 'completed') set.pickedUpAt = order.fulfillingAt || now;
    if (order.status === 'completed') {
      set.deliveredAt = order.completedAt || now;
      set.deliveryClosedAt = order.completedAt || now;
    }
    if (order.status === 'cancelled' || order.status === 'expired') {
      set.deliveryClosedAt = order.cancelledAt || now;
      voidStoreCommission(order.storeOrderId, 'delivery_closed');
    }
    return StoreOrder.updateOne({ orderId: order._id, storeUserId, returnStartedAt: null }, { $set: set });
  }));
}

/**
 * Checks the hand-over code the driver typed to start delivering
 * [orderId]. Orders that are not from a store (or made before codes)
 * need none. Throws a HandoverError for a missing, wrong or paused code.
 */
async function checkPickupCode({ orderId, providerId, code, now = new Date() }) {
  const order = await Order.findOne({ _id: orderId, providerId, status: 'accepted' })
    .select('storeOrderId').lean();
  if (!order?.storeOrderId) return;
  const storeOrder = await StoreOrder.findById(order.storeOrderId)
    .select('handoverCode handoverAttempts handoverLockedUntil').lean();
  if (!storeOrder?.handoverCode) return;

  if (storeOrder.handoverLockedUntil && storeOrder.handoverLockedUntil > now) {
    throw new HandoverError(
      'HANDOVER_LOCKED',
      429,
      'أدخلت رمز التسليم خطأ عدة مرات. اتصل بالمتجر وحاول بعد قليل.',
      { lockedUntil: storeOrder.handoverLockedUntil },
    );
  }
  const typed = typeof code === 'string' || typeof code === 'number' ? String(code).trim() : '';
  if (!/^\d{4}$/.test(typed)) {
    throw new HandoverError('HANDOVER_CODE_REQUIRED', 400, 'اكتب رمز التسليم المكوّن من 4 أرقام، يعطيك إياه المتجر.');
  }
  // One try taken in one write before the compare (services/codeTries.js).
  const taken = await takeFieldTry({
    Model: StoreOrder,
    filter: { _id: storeOrder._id, handoverCode: { $ne: null } },
    attemptsField: 'handoverAttempts',
    lockedField: 'handoverLockedUntil',
    max: MAX_HANDOVER_ATTEMPTS,
    lockMs: HANDOVER_LOCK_MS,
    select: 'handoverCode',
    now,
  });
  if (taken.gone) return;
  if (taken.locked) {
    throw new HandoverError(
      'HANDOVER_LOCKED',
      429,
      'أدخلت رمز التسليم خطأ عدة مرات. اتصل بالمتجر وحاول بعد قليل.',
      { lockedUntil: taken.locked },
    );
  }
  if (typed === taken.doc.handoverCode) return;
  if (taken.lastTry) {
    throw new HandoverError(
      'HANDOVER_LOCKED',
      429,
      'أدخلت رمز التسليم خطأ عدة مرات. اتصل بالمتجر وحاول بعد 15 دقيقة.',
      { lockedUntil: taken.lockedUntil },
    );
  }
  const attempts = taken.used;
  throw new HandoverError(
    'HANDOVER_CODE_INVALID',
    400,
    'رمز التسليم غير صحيح. تأكد منه مع المتجر.',
    { attemptsLeft: MAX_HANDOVER_ATTEMPTS - attempts },
  );
}

function priceText(price) {
  const value = Number(price) || 0;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function notifyUser(io, userId, orderId, type, title, body) {
  if (!userId) return Promise.resolve();
  return createUserNotification({ io, userId, orderId, type, title, body, expireAt: notificationExpiry() })
    .catch((error) => console.error('Store hand-over notification failed:', error.message));
}

// The store's notification for each step of the delivery.
const STORE_NOTICES = {
  driver_accepted: ({ driver }) => ({
    type: 'store_driver_accepted',
    title: 'سائق في الطريق إليك',
    body: `قبل الزبون عرض السائق${driver?.name ? ` ${driver.name}` : ''}، وهو في الطريق لاستلام الطلبية. أعطه رمز التسليم الظاهر على الطلب عند الاستلام.`,
  }),
  driver_changed: () => ({
    type: 'store_driver_released',
    title: 'تغيّر السائق',
    body: 'ألغى الزبون اختيار السائق قبل الاستلام. نبحث عن سائق آخر، لا تسلّم الطلبية إلا لمن يعطيك رمز التسليم.',
  }),
  driver_released: () => ({
    type: 'store_driver_released',
    title: 'اعتذر السائق',
    body: 'اعتذر السائق عن توصيل الطلبية قبل استلامها، ونبحث عن سائق آخر.',
  }),
  // The dashboard's «شيل السائق» and «عيّن سائق» (services/orderDrivers.js).
  team_released: () => ({
    type: 'store_driver_released',
    title: 'تغيّر السائق',
    body: 'شال فريق سويفورا السائق عن الطلبية قبل الاستلام. نبحث عن سائق آخر، فلا تعطِ الطلبية ولا رمز التسليم للسائق السابق.',
  }),
  team_assigned: ({ driver }) => ({
    type: 'store_driver_accepted',
    title: 'سائق في الطريق إليك',
    body: `عيّن فريق سويفورا السائق${driver?.name ? ` ${driver.name}` : ''} لهذه الطلبية، وهو في الطريق لاستلامها. أعطه وحده رمز التسليم الظاهر على الطلب عند الاستلام.`,
  }),
  picked_up: ({ storeOrder }) => ({
    type: 'store_order_picked_up',
    title: 'استلم السائق الطلبية',
    body: `استلم السائق الطلبية بعد إدخال رمز التسليم، وعليه أن يدفع لك ثمن البضاعة ${priceText(storeOrder.goodsPrice)} ₪.`,
  }),
  delivered: () => ({
    type: 'store_order_delivered',
    title: 'وصلت الطلبية للزبون',
    body: 'سلّم السائق الطلبية للزبون واكتمل الطلب.',
  }),
  customer_cancelled: ({ reasonText }) => ({
    type: 'store_delivery_cancelled',
    title: 'ألغى الزبون الطلبية',
    body: `ألغى الزبون الطلبية بعد تجهيزها${reasonText ? ` (السبب: ${reasonText})` : ''}. سُجّل الإلغاء على حسابه.`,
  }),
  admin_cancelled: () => ({
    type: 'store_delivery_cancelled',
    title: 'أُلغي توصيل الطلبية',
    body: 'ألغت إدارة سويفورا توصيل الطلبية. للاستفسار تواصل مع الدعم.',
  }),
  expired: () => ({
    type: 'store_delivery_cancelled',
    title: 'لم يقبل أي سائق التوصيل',
    body: 'انتهت مدة طلب التوصيل دون سائق، فأُغلق الطلب ولا عمولة عليك فيه. للاستفسار تواصل مع الدعم.',
  }),
  returning: ({ storeOrder }) => ({
    type: 'store_goods_returning',
    title: 'السائق سيعيد البضاعة',
    body: storeOrder.returnCode
      ? 'لم يستطع السائق إكمال التوصيل، وهو في طريقه لإعادة البضاعة إليك. عند وصولها أعد له ثمنها، واضغط «تأكيد الاسترجاع» وأعطه الرمز. إن لم تُرد استرجاعها اضغط «رفض الاسترجاع». إن لم يظهر لك الزران حدّث التطبيق.'
      : 'أبلغ السائق أنه لا يستطيع إكمال التوصيل، وسيعيد البضاعة إليك. عند وصولها اضغط «استلمت البضاعة المرتجعة» وأعد له ثمنها.',
  }),
};

/**
 * A step of a store order's delivery ([event], one of STORE_NOTICES'
 * keys): the store order is brought up to date, the store is told and the
 * open screens of the store and the customer reload. [order] is the
 * delivery order or its id. Never throws.
 */
async function storeDeliveryEvent(io, order, event, { reasonText = '', reason = '' } = {}) {
  try {
    const orderId = order?._id || order;
    const delivery = await Order.findById(orderId).select('storeOrderId status providerId').lean();
    if (!delivery?.storeOrderId) return;
    const now = new Date();
    const set = {};
    const filter = { _id: delivery.storeOrderId };
    if (event === 'picked_up') Object.assign(set, { pickedUpAt: now, handoverAttempts: 0, handoverLockedUntil: null });
    if (event === 'delivered') {
      // Delivered after all (the customer turned up after the driver's
      // report): nothing is on its way back to the store any more.
      Object.assign(set, {
        deliveredAt: now, deliveryClosedAt: now, returnStartedAt: null, returnAlertAt: null, ...NO_RETURN_CODE,
      });
    }
    if (event === 'customer_cancelled' || event === 'admin_cancelled') {
      // Goods on their way back stay so, but no code can be typed on a
      // closed delivery order: the store confirms them as before codes.
      Object.assign(set, { deliveryCancelledAt: now, deliveryClosedAt: now, ...NO_RETURN_CODE });
      if (event === 'customer_cancelled') set.deliveryCancelReason = reason || '';
    }
    if (event === 'returning') {
      set.returnStartedAt = now;
      // Not a delivery that ended a moment ago.
      Object.assign(filter, { deliveredAt: null, deliveryCancelledAt: null, returnedAt: null, returnRefusedAt: null });
    }
    if (event === 'expired') set.deliveryClosedAt = now;
    const storeOrder = Object.keys(set).length
      ? await StoreOrder.findOneAndUpdate(filter, { $set: set }, { returnDocument: 'after' }).lean()
      : await StoreOrder.findById(delivery.storeOrderId).lean();
    if (!storeOrder) return;
    // Not sold after all: the store owes no commission for it.
    if (event === 'customer_cancelled' || event === 'admin_cancelled') {
      await voidStoreCommission(storeOrder._id, 'delivery_cancelled');
    }
    if (event === 'expired') await voidStoreCommission(storeOrder._id, 'delivery_closed');

    await emitStoreDeliveryChanged(io, { _id: delivery._id, storeOrderId: delivery.storeOrderId });
    const notice = STORE_NOTICES[event];
    if (!notice) return;
    const driver = event === 'driver_accepted' || event === 'team_assigned'
      ? (await driversOfOrders([delivery])).get(String(delivery._id))
      : null;
    const { type, title, body } = notice({ storeOrder, driver, reasonText });
    await notifyUser(io, storeOrder.storeUserId, delivery._id, type, title, body);
  } catch (error) {
    console.error('Store hand-over update failed:', error.message);
  }
}

/**
 * The store confirms it got back the goods a driver could not deliver
 * after picking them up: the delivery order is closed (cancelled by the
 * store), the driver is free again, and the driver and the customer are
 * told. Returns the store order, or null when there is nothing to confirm
 * (goods the store refused stay sold; a delivered order has none).
 *
 * A return that has a return code is confirmed by the driver typing it
 * ([byCode], services/storeReturns.js), not by the store alone: a store
 * whose app does not show the code yet is asked to update it.
 *
 * Except [oldStoreApp]: a store app from before return codes (the build on
 * Google Play and the App Store, 2026-12-16) has no «تأكيد الاسترجاع» to
 * show, so its «استلمت الأغراض» still closes the return, as before codes
 * (the owner, 2026-12-17). Remove with the forced update of the next build.
 */
async function confirmGoodsReturned({
  io = null, storeUserId, storeOrderId, byCode = false, oldStoreApp = false, now = new Date(),
}) {
  const current = await StoreOrder.findOne({
    _id: storeOrderId,
    storeUserId,
    status: 'ready',
    returnStartedAt: { $ne: null },
    returnedAt: null,
    returnRefusedAt: null,
  }).lean();
  if (!current) return null;
  if (current.returnCode && !byCode && !oldStoreApp) {
    throw new HandoverError(
      'RETURN_CODE_NEEDED',
      409,
      'هذا الاسترجاع يُؤكَّد برمز. حدّث التطبيق ليظهر لك «تأكيد الاسترجاع»، وأعطِ الرمز للسائق عند استلام البضاعة.',
    );
  }

  let result;
  try {
    result = await executeTransaction({
      startSession: () => StoreOrder.startSession(),
      work: async (session) => {
        const updated = await StoreOrder.findOneAndUpdate(
          { _id: current._id, returnedAt: null, returnRefusedAt: null },
          { $set: { returnedAt: now, deliveryClosedAt: now } },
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
              cancelReason: 'أعاد السائق البضاعة للمتجر بعد تعذّر التوصيل.',
              offerSuspendedUntil: null,
              offerWindowExpiredAt: null,
            },
          },
          { returnDocument: 'after', session },
        ).lean();
        if (order) {
          await creditPaidCommission({ ...order, status: 'fulfilling' }, { session });
          await Offer.updateMany(
            { orderId: order._id, status: 'pending' },
            { $set: { status: 'rejected', rejectionReason: 'order_cancelled', rejectedAt: now } },
            { session },
          );
        } else if (await Order.exists({ _id: current.orderId, status: 'completed' }).session(session)) {
          // Delivered a moment ago: nothing came back.
          throw new DeliveryMovedOn();
        }
        return { storeOrder: updated, order };
      },
    });
  } catch (error) {
    if (!(error instanceof DeliveryMovedOn)) throw error;
    return null;
  }
  if (!result) return null;

  const { storeOrder, order } = result;
  await voidStoreCommission(storeOrder._id, 'goods_returned');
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
      reason: 'goods_returned_to_store',
      orderId: order._id,
      customerId: order.customerId,
      providerId: order.providerId,
      amount: order.price,
      commission: order.platformCommission,
      meta: { cancelReason: 'أعاد السائق البضاعة للمتجر', storeOrderId: String(storeOrder._id) },
    });
    if (io) {
      const payload = { orderId: String(order._id), status: 'cancelled' };
      io.to(`user:${order.customerId}`).emit('order_status_changed', payload);
      if (order.providerId) {
        io.to(`user:${order.providerId}`).emit('order_status_changed', payload);
        io.to(`user:${order.providerId}`).emit('earnings_changed', {});
      }
    }
    await Promise.all([
      notifyUser(io, order.providerId, order._id, 'order_cancelled', 'أكد المتجر استلام البضاعة',
        `أكد المتجر أنه استلم البضاعة المرتجعة وأعاد لك ثمنها ${priceText(storeOrder.goodsPrice)} ₪، فأُغلق الطلب ويمكنك استقبال طلبات جديدة.`),
      notifyUser(io, order.customerId, order._id, 'order_cancelled', 'أُلغي طلبك من المتجر',
        'تعذّر على السائق إكمال توصيل طلبيتك فأعاد البضاعة للمتجر، وأُلغي الطلب. يمكنك الطلب من جديد.'),
    ]);
  }
  if (order) {
    // The customer's doing (refused or did not answer): a warning, then a
    // freeze. Late require: it loads the account services.
    const { recordStoreRefusal } = require('./customerRefusals');
    await recordStoreRefusal({ io, order, storeOrder, now }).catch((err) => {
      require('./errorLog').logServerError(err, { source: 'store-refusal' });
    });
  }
  await emitStoreDeliveryChanged(io, { _id: storeOrder.orderId, storeOrderId: storeOrder._id });
  return storeOrder;
}

/**
 * Ready store orders with no offer [NO_DRIVER_MINUTES] after
 * "جاهز للتسليم": the order goes to the drivers of the whole governorate,
 * the customer and the store are told, and the dashboard is alerted. Once
 * per order. Returns how many were alerted.
 */
async function alertStoreOrdersWithoutDriver({ io = null, now = new Date() } = {}) {
  const due = await StoreOrder.find({
    status: 'ready',
    ...waitedSince('readyAt', new Date(now.getTime() - NO_DRIVER_MINUTES * MINUTE)),
    noDriverAlertAt: null,
    pickedUpAt: null,
    deliveryClosedAt: null,
    orderId: { $ne: null },
  }).select('orderId').limit(SWEEP_BATCH).lean();
  if (due.length === 0) return 0;

  const waiting = await Order.find({ _id: { $in: due.map((row) => row.orderId) }, status: 'pending' }).lean();
  const waitingIds = new Set(waiting.map((order) => String(order._id)));
  // Orders that got an offer (or moved on) are never alerted.
  const moved = due.filter((row) => !waitingIds.has(String(row.orderId))).map((row) => row._id);
  if (moved.length) await StoreOrder.updateMany({ _id: { $in: moved } }, { $set: { noDriverAlertAt: now } });

  // Late requires: they load the order flow, which loads this file's users.
  const { announceOrderToDrivers } = require('./orderAnnouncement');
  const { alertAdmins } = require('./adminAlerts');
  let alerted = 0;
  for (const order of waiting) {
    const storeOrder = await StoreOrder.findOneAndUpdate(
      { orderId: order._id, noDriverAlertAt: null },
      { $set: { noDriverAlertAt: now } },
      { returnDocument: 'after' },
    ).lean();
    if (!storeOrder) continue;
    alerted += 1;
    let wider = order;
    if (!order.crossGovernorate && !order.sentWider) {
      wider = await Order.findOneAndUpdate(
        { _id: order._id, status: 'pending' },
        {
          $set: {
            sentWider: true,
            // Its own village turned it down already: open again for the rest.
            ...(order.offerSuspendedUntil
              ? { offerSuspendedUntil: null, offerWindowExpiredAt: null, offersWaitFrom: now }
              : {}),
          },
        },
        { returnDocument: 'after' },
      ).lean() || order;
      announceOrderToDrivers(io, wider).catch((error) => {
        console.error('Store order wider announcement failed:', error.message);
      });
    }
    await Promise.all([
      notifyUser(io, storeOrder.customerId, order._id, 'store_order_waiting_driver', 'نبحث عن سائق لطلبيتك',
        `لم يصل عرض توصيل لطلبيتك خلال ${NO_DRIVER_MINUTES} دقائق، فأرسلناها لسائقين أكثر في المحافظة. ستصلك العروض هنا.`),
      notifyUser(io, storeOrder.storeUserId, order._id, 'store_order_no_driver', 'لم يتقدم سائق بعد',
        `لم يتقدم سائق لتوصيل الطلبية خلال ${NO_DRIVER_MINUTES} دقائق، فأرسلناها لسائقين أكثر. أبقِها جاهزة.`),
    ]);
    await emitStoreDeliveryChanged(io, { _id: order._id, storeOrderId: storeOrder._id });
  }
  if (alerted > 0) alertAdmins('store-no-driver');
  return alerted;
}

module.exports = {
  DELIVERY_STAGES,
  DeliveryMovedOn,
  HANDOVER_CODE_DIGITS,
  HANDOVER_LOCK_MS,
  HandoverError,
  MAX_HANDOVER_ATTEMPTS,
  NO_DRIVER_MINUTES,
  alertStoreOrdersWithoutDriver,
  checkPickupCode,
  confirmGoodsReturned,
  deliveryStage,
  newHandoverCode,
  storeDeliveryEvent,
  syncDeliveryStages,
  withDriverFilter,
};
