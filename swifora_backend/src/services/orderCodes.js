// The codes of an order that lock after wrong tries: the customer's
// «رمز الاستلام» (deliveryCode.js), the store's hand-over code
// (storeHandover.js) and its return code (storeReturns.js). The team opens a
// locked one, or gives its owner a new one (the owner, 2026-12-24). The
// digits never reach the team: not in an answer, an event, a log or a
// notification; the owner of the code reads them in the app as always.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const { newDeliveryCode } = require('./deliveryCode');
const { newHandoverCode } = require('./storeHandover');
const { emitStoreDeliveryChanged } = require('./storeContacts');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { executeTransaction } = require('./transaction');
const OrderEvent = require('../models/OrderEvent');
const { OrderActionError, saveOrderEvent } = require('./orderEvents');

// Two new codes in a row leave the owner reading one that no longer works.
const RENEW_WAIT_MS = 60 * 1000;

/**
 * Each code: [filter], while it can still be typed; [field], [attempts],
 * [lock] where it is kept.
 */
const CODES = Object.freeze({
  delivery: {
    name: 'رمز الاستلام',
    Model: Order,
    field: 'deliveryCode',
    attempts: 'deliveryCodeAttempts',
    lock: 'deliveryCodeLockedUntil',
    make: newDeliveryCode,
    idOf: (order) => order._id,
    ownerOf: (order) => order.customerId,
    filter: { status: 'fulfilling' },
    inUse: (order) => order.status === 'fulfilling' && order.deliveryCodeRequired === true,
    noticeType: 'order_pending',
  },
  handover: {
    name: 'رمز المتجر',
    Model: StoreOrder,
    field: 'handoverCode',
    attempts: 'handoverAttempts',
    lock: 'handoverLockedUntil',
    make: newHandoverCode,
    idOf: (order) => order.storeOrderId,
    ownerOf: (_order, storeOrder) => storeOrder.storeUserId,
    filter: { status: 'ready', pickedUpAt: null },
    inUse: (order, storeOrder) => order.status === 'accepted' && Boolean(storeOrder?.handoverCode)
      && storeOrder.status === 'ready' && !storeOrder.pickedUpAt,
    noticeType: 'store_driver_accepted',
  },
  return: {
    name: 'رمز الاسترجاع',
    Model: StoreOrder,
    field: 'returnCode',
    attempts: 'returnCodeAttempts',
    lock: 'returnCodeLockedUntil',
    make: newHandoverCode,
    idOf: (order) => order.storeOrderId,
    ownerOf: (_order, storeOrder) => storeOrder.storeUserId,
    filter: { status: 'ready', returnStartedAt: { $ne: null }, returnedAt: null, returnRefusedAt: null },
    inUse: (order, storeOrder) => order.status === 'fulfilling' && Boolean(storeOrder?.returnCode)
      && Boolean(storeOrder.returnStartedAt) && !storeOrder.returnedAt && !storeOrder.returnRefusedAt,
    noticeType: 'store_goods_returning',
  },
});

const ownerIsStore = (which, order) => which !== 'delivery' || Boolean(order.byStore);

/** What the order's window shows of each code in use now: never its digits. */
function codesView(order, storeOrder, now = new Date()) {
  if (!order) return [];
  return Object.entries(CODES)
    .filter(([, code]) => code.inUse(order, storeOrder))
    .map(([which, code]) => {
      const until = (code.Model === Order ? order : storeOrder)[code.lock];
      return {
        which,
        name: code.name,
        to: ownerIsStore(which, order) ? 'للمتجر' : 'للزبون',
        lockedUntil: until && new Date(until) > now ? until : null,
      };
    });
}

/** The order with [which] of its codes, or a refusal in words. */
async function readCode(orderId, which) {
  const code = Object.hasOwn(CODES, which) ? CODES[which] : null;
  if (!code) throw new OrderActionError(404, 'CODE_NOT_FOUND', 'هالرمز غير موجود.');
  const order = await Order.findById(orderId).select('+deliveryCode').lean();
  if (!order) throw new OrderActionError(404, 'ORDER_NOT_FOUND', 'الطلب غير موجود');
  const storeOrder = order.storeOrderId ? await StoreOrder.findById(order.storeOrderId).lean() : null;
  if (!code.inUse(order, storeOrder)) throw notInUse(code);
  return { code, order, storeOrder, doc: code.Model === Order ? order : storeOrder };
}

const notInUse = (code) => new OrderActionError(409, 'CODE_NOT_IN_USE', `${code.name} ما عاد مستعمل بهالمرحلة من الطلب. حدّث النافذة.`);

function eventOf(type, which, { order, actor, now }) {
  return {
    kind: 'order', subject: order._id, customerId: order.customerId, providerId: order.providerId, type, code: which, at: now, ...actor,
  };
}

/** Everyone who has the order on a screen reads it again. */
async function refreshScreens(io, { order }) {
  if (!io) return;
  const payload = { orderId: String(order._id), status: order.status };
  io.to(`user:${order.customerId}`).emit('order_status_changed', payload);
  if (order.providerId) io.to(`user:${order.providerId}`).emit('order_status_changed', payload);
  if (order.storeOrderId) await emitStoreDeliveryChanged(io, order);
}

function tell(io, userId, order, type, title, body) {
  if (!userId) return Promise.resolve();
  return createUserNotification({
    io, userId, orderId: order._id, type, title, body, expireAt: notificationExpiry(),
  }).catch((error) => console.error('Order code notification failed:', error.message));
}

/** «فك القفل»: the driver may type the same code again now. */
async function unlockCode({ io = null, orderId, which, actor, now = new Date() }) {
  const found = await readCode(orderId, which);
  const { code, order, doc } = found;
  const { matchedCount } = await code.Model.updateOne(
    { _id: doc._id, ...code.filter, [code.lock]: { $gt: now } },
    { $set: { [code.lock]: null, [code.attempts]: 0 } },
  );
  if (matchedCount === 0) throw new OrderActionError(409, 'CODE_NOT_LOCKED', `${code.name} مش مقفول هلأ.`);
  await saveOrderEvent(eventOf('code_unlocked', which, { order, actor, now }));
  await tell(io, order.providerId, order, 'order_pending', `انفتح ${code.name}`,
    `فتح فريق سويفورا ${code.name} لهذا الطلب. تأكد من الرمز واكتبه من جديد.`);
  await refreshScreens(io, found);
  return `انفك قفل ${code.name}، والسائق بيقدر يكتبه هلأ.`;
}

/** «ابعت رمز جديد»: the old one stops working at once. */
async function renewCode({ io = null, orderId, which, actor, now = new Date() }) {
  const found = await readCode(orderId, which);
  const { code, order, storeOrder, doc } = found;
  const old = doc[code.field];
  let fresh = code.make();
  while (fresh === old) fresh = code.make();
  await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const lately = await OrderEvent.exists({
        kind: 'order', subject: order._id, type: 'code_renewed', code: which, at: { $gt: new Date(now.getTime() - RENEW_WAIT_MS) },
      }).session(session);
      if (lately) throw new OrderActionError(409, 'CODE_JUST_RENEWED', 'انبعت رمز جديد قبل أقل من دقيقة. استنى شوي قبل ما تبعت غيره.');
      const { matchedCount } = await code.Model.updateOne(
        { _id: doc._id, ...code.filter, [code.field]: old },
        { $set: { [code.field]: fresh, [code.lock]: null, [code.attempts]: 0 } },
        { session },
      );
      if (matchedCount === 0) throw notInUse(code);
      await saveOrderEvent(eventOf('code_renewed', which, { order, actor, now }), { session });
    },
  });
  const byStore = ownerIsStore(which, order);
  await Promise.all([
    tell(io, code.ownerOf(order, storeOrder), order, code.noticeType, `صار إلك ${code.name} جديد`,
      `بعتلك فريق سويفورا ${code.name} جديد لهذا الطلب، والقديم ما عاد يزبط. افتح الطلب بالتطبيق لتشوفه، ولا تعطيه إلا للسائق ${which === 'delivery' ? 'بعد ما تستلم' : 'لما يوصل عندك'}.`),
    tell(io, order.providerId, order, 'order_pending', `تغيّر ${code.name}`,
      `بعت فريق سويفورا ${code.name} جديد ${byStore ? 'للمتجر' : 'للزبون'}. خذه منه واكتبه، القديم ما عاد يزبط.`),
  ]);
  await refreshScreens(io, found);
  return `انبعت ${code.name} جديد ${byStore ? 'للمتجر' : 'للزبون'} على تطبيقه، والقديم ما عاد يزبط.`;
}

module.exports = { CODES, codesView, renewCode, unlockCode };
