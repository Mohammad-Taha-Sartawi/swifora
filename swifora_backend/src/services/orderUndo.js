// «رجّع الطلب»: an order cancelled or completed by mistake is put back as it
// was just before, itself and its money, within a day of its end (the
// owner, 2026-12-24). A delivery order with the store's order behind it, or
// a store's order that has no delivery (not ready yet, «استلام من المحل», or
// one the store delivers itself, «بوصّلها أنا»).
//
//  * A completion: the order goes back to its driver. Its commission stays
//    (booked when the price was accepted, not at the delivery); the
//    insurance settled with it is taken back (orderUndoMoney.js).
//  * A cancellation: back to its driver when he can take it by the rules of
//    orderDrivers.driverFit, otherwise it waits for drivers' prices again.
//
// undoPlan says what will happen, or refuses; undoOrder does exactly the
// plan the staff member saw, in one transaction, or nothing.
const mongoose = require('mongoose');
const AccountActivity = require('../models/AccountActivity');
const CommissionExemption = require('../models/CommissionExemption');
const DeliveryReturn = require('../models/DeliveryReturn');
const InsuranceCase = require('../models/InsuranceCase');
const Offer = require('../models/Offer');
const Order = require('../models/Order');
const Rating = require('../models/Rating');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const lifecycle = require('./orderLifecycle');
const { accountStatusLabel, recordActivity } = require('./accountActivity');
const { settleFreezeNotices } = require('./accountFreeze');
const { isCommissionDue } = require('./commissionLedger');
const { creditPaidCommission } = require('./commissionCredit');
const { countedRefusals, freezeLimit, FREEZE_REASONS } = require('./customerRefusals');
const { newDeliveryCode } = require('./deliveryCode');
const { debtLeftForNewOrders } = require('./insurance');
const { createUserNotification } = require('./mobileNotifications');
const { reasonTextsForAdmin } = require('./moneyVisibility');
const { notificationExpiry } = require('./notificationWindow');
const { announceOrderToDrivers } = require('./orderAnnouncement');
const { driverFit } = require('./orderDrivers');
const { OrderActionError, requiredReason, saveOrderEvent } = require('./orderEvents');
const { FORGOTTEN: priceChangesForgotten, CLEARED: priceChangeCleared } = require('./orderPriceChange');
const money = require('./orderUndoMoney');
const { emitStoreDeliveryChanged } = require('./storeContacts');
const { teamResendProblem } = require('./storeDirectOrders');
const { newHandoverCode } = require('./storeHandover');
const { emitChanged, openStoreOrderOf } = require('./storeOrders');
const { closedByStore: storeCloses, isStoreDelivery } = require('./storePickup');
const { startNoticeRings } = require('./orderRings');
const { executeTransaction } = require('./transaction');

const UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;
// What follows an ending (the store's money, the notices) is written just
// after it: it must be over first.
const SETTLE_MS = 10 * 1000;

const refuse = (code, message, status = 409) => { throw new OrderActionError(status, code, message); };

/** When and how the order ended: { undone, at }, or null while it runs. */
function endOf({ order = null, storeOrder = null }) {
  if (order) {
    if (order.status === 'completed') return { undone: 'completed', at: order.completedAt };
    return order.status === 'cancelled' ? { undone: 'cancelled', at: order.cancelledAt } : null;
  }
  if (storeOrder?.status === 'cancelled') return { undone: 'cancelled', at: storeOrder.cancelledAt };
  return storeCloses(storeOrder) && storeOrder.handedOverAt ? { undone: 'completed', at: storeOrder.handedOverAt } : null;
}

/** For the order's window: which order an undo is about, while it is possible at all. */
function undoHint({ order, storeOrder, now = new Date() }) {
  const end = endOf({ order, storeOrder });
  if (!end?.at || now - new Date(end.at) > UNDO_WINDOW_MS) return null;
  return { kind: order ? 'order' : 'storeOrder', id: String((order || storeOrder)._id), undone: end.undone };
}

/** The rows of the order [id], as they are now. */
async function readAll(kind, id, session) {
  const order = kind === 'order' ? await Order.findById(id).select('+cancelReason').session(session).lean() : null;
  const storeOrderId = kind === 'order' ? order?.storeOrderId : id;
  const storeOrder = storeOrderId ? await StoreOrder.findById(storeOrderId).session(session).lean() : null;
  if (!(kind === 'order' ? order : storeOrder)) refuse('ORDER_NOT_FOUND', 'الطلب مش موجود', 404);
  if (kind === 'storeOrder' && storeOrder.orderId) {
    refuse('USE_DELIVERY_ORDER', 'هالطلب صار إله توصيل. رجّعه من نافذة طلب التوصيل.');
  }
  // One after the other: a transaction takes one operation at a time.
  const customer = await User.findById((order || storeOrder).customerId).session(session).lean();
  const driver = order?.providerId ? await User.findOne({ _id: order.providerId, role: 'provider' }).session(session).lean() : null;
  const store = storeOrder ? await Store.findById(storeOrder.storeId).select('name').session(session).lean() : null;
  const storeUser = storeOrder ? await User.findById(storeOrder.storeUserId).select('status deleted').session(session).lean() : null;
  return { order, storeOrder, customer, driver, store, storeUser };
}

const active = (user) => Boolean(user) && user.deleted !== true && user.status === 'active';

/** This order's refusal at the door froze the customer, and nothing else did. */
async function frozenByThis({ order, customer }) {
  if (customer?.status !== 'blocked' || customer.frozenByStaffAt || !FREEZE_REASONS.includes(customer.freezeReason)) return false;
  const mine = (row) => String(row.orderId) === String(order._id);
  if (!(customer.storeRefusals || []).some(mine)) return false;
  const left = { ...customer, storeRefusals: customer.storeRefusals.filter((row) => !mine(row)) };
  return countedRefusals(left).length < await freezeLimit();
}

/** Refusals that hold whatever ended. Returns { undone, at }. */
function assertUndoable({ order, storeOrder }, now) {
  const end = endOf({ order, storeOrder });
  if (!end) refuse('ORDER_NOT_ENDED', 'الطلب مش ملغي ولا مكتمل هلأ، فما في إشي يرجع. حدّث النافذة.');
  if (!end.at) refuse('UNDO_TIME_UNKNOWN', 'وقت انتهاء هالطلب مش مسجّل، فما بينفع نرجّعه.');
  const passed = now - new Date(end.at);
  if (passed > UNDO_WINDOW_MS) refuse('UNDO_TOO_LATE', 'مرّ أكثر من 24 ساعة على انتهاء الطلب، فما بينفع يرجع.');
  if (passed < SETTLE_MS) refuse('UNDO_TOO_SOON', 'الطلب انتهى قبل ثواني. استنى شوي وجرّب مرة ثانية.');
  return end;
}

async function assertPeople({ order, storeOrder, customer, store, storeUser }, { undone, released }) {
  if (!customer || customer.deleted === true) refuse('CUSTOMER_GONE', 'حساب صاحب الطلب انحذف، فما بينفع يرجع الطلب.');
  if (!released && !active(customer)) refuse('CUSTOMER_FROZEN', 'حساب صاحب الطلب مجمّد. فعّله أول، وبعدها رجّع الطلب.');
  if (!storeOrder) return;
  if (!store || !storeUser || storeUser.deleted === true) refuse('STORE_GONE', 'المتجر انحذف، فما بينفع يرجع الطلب.');
  if (undone === 'cancelled' && !active(storeUser)) refuse('STORE_FROZEN', 'المتجر مجمّد وما بيقدر يكمّل الطلب. فعّله أول.');
  if (undone === 'cancelled') {
    const other = await openStoreOrderOf(customer._id, storeOrder.storeId);
    if (other) refuse('ANOTHER_OPEN_ORDER', 'الزبون عمل طلب جديد عند نفس المتجر ولسا مفتوح، وما بينفع يكونوا طلبين. خلّصوا الجديد أو الغوه أول.');
  }
}

/**
 * Let off its commission since it was delivered (commissionExemptions.js):
 * that is for a delivered order only, so it is taken back first.
 */
async function assertNotExempt({ order, storeOrder }, session) {
  const subject = { $in: [order?._id, storeOrder?._id].filter(Boolean) };
  if (await CommissionExemption.exists({ subject, active: true }).session(session)) {
    refuse('ORDER_EXEMPT', 'هالطلب معفي من العمولة. تراجع عن الإعفاء أول من نافذة الطلب، وبعدها رجّع الطلب.');
  }
}

/** A customer who said a returned order did arrive (deliveryReturns.answerReturn). */
function answeredReturn(order, session) {
  return DeliveryReturn.findOne({ orderId: order._id, customerAnswer: 'received', answeredAt: order.completedAt }).session(session).lean();
}

/** The goods are on their way back to the store: it closes that with a code. */
const isReturning = (storeOrder, closedByStore) => Boolean(storeOrder?.returnStartedAt && (storeOrder.returnCode || !closedByStore));

/** What a completion taken back finds beside it: nobody is stopped by it. */
async function besideIt({ order, storeOrder, customer, driver }, { session = null } = {}) {
  const notes = [];
  if (driver && await Order.exists({ _id: { $ne: order._id }, providerId: driver._id, status: { $in: ['accepted', 'fulfilling'] } }).session(session)) {
    notes.push('انتبه: السائق معه هلأ طلب ثاني، ورح يصيروا معه الاثنين.');
  }
  if (storeOrder && await openStoreOrderOf(customer._id, storeOrder.storeId)) {
    notes.push('انتبه: الزبون عنده طلب جديد مفتوح عند نفس المتجر، ورح يصيروا طلبين.');
  }
  return notes;
}

/** What the order goes back to: { to, keeps, notes, answered }. */
async function deliveryPlan(found, { undone }, { session, now, adminUser }) {
  const { order, storeOrder, driver } = found;
  const before = order.fulfillingAt ? 'fulfilling' : 'accepted';
  const driverName = driver?.fullName || driver?.name || '';

  if (undone === 'completed') {
    const answered = await answeredReturn(order, session);
    if (answered) {
      return {
        to: 'pending', keeps: false, answered, notes: [`السائق ${driverName} كان معتذر عن الطلب، والزبون هو اللي قال إنه وصله. فبيرجع الطلب ينتظر سائق، وبتنشال عمولته عن السائق.`],
      };
    }
    if (!active(driver)) refuse('DRIVER_GONE', 'السائق اللي وصّل الطلب انحذف حسابه أو تجمّد، فما بينفع يرجع الطلب إله.');
    return { to: before, keeps: true, notes: [`بيرجع الطلب مع نفس السائق ${driverName}، وعمولته بتضل محسوبة مرة وحدة.`, ...await besideIt(found, { session })] };
  }

  await assertNoDebtDecided(order, session);
  const closedByStore = order.cancelledBy === 'store';
  if (storeOrder?.returnedAt && !closedByStore) refuse('GOODS_RETURNED', 'المتجر استلم البضاعة اللي رجعت بعد ما انلغى الطلب، فما بينفع يرجع الطلب.');
  if (!order.providerId) {
    return { to: 'pending', keeps: false, notes: ['بيرجع الطلب ينتظر عروض السائقين من أول وجديد.'] };
  }
  const goodsOut = Boolean(storeOrder?.pickedUpAt);
  let blockers = [{ text: 'حسابه انحذف' }];
  if (driver) {
    ({ blockers } = await driverFit({ ...order, status: before }, driver, { session, now }));
    // The goods were on the way with him: a second order does not stop him.
    if (before === 'fulfilling') blockers = blockers.filter((item) => !['BUSY', 'OLD_APP'].includes(item.code));
  }
  if (blockers.length === 0) {
    return {
      to: before,
      keeps: true,
      closedByStore,
      notes: [closedByStore
        ? `بيرجع الطلب مع السائق ${driverName} وهو راجع بالبضاعة للمتجر${isReturning(storeOrder, true) ? '، وبيطلع للمتجر رمز استرجاع جديد' : ''}.`
        : `بيرجع الطلب مع نفس السائق ${driverName} وبنفس السعر، وبترجع عمولته محسوبة.`],
    };
  }
  const why = reasonTextsForAdmin(adminUser, blockers).join('، ');
  if (goodsOut) refuse('GOODS_WITH_DRIVER', `بضاعة المتجر كانت مع السائق ${driverName}، وما بينفع يرجعله الطلب (${why}). رتّبوا البضاعة معه، وخلّي الزبون يطلب من جديد.`);
  return {
    to: 'pending',
    keeps: false,
    notes: [
      `السائق ${driverName} ما بينفع يرجعله الطلب (${why})، فبيرجع الطلب ينتظر عروض السائقين.`,
      ...(before === 'fulfilling' ? ['انتبه: السائق كان مبلّش التوصيل. تأكد إنه الأغراض مش معه.'] : []),
    ],
  };
}

/** Whether a debt was put on the customer because of the order [subject]. */
async function assertNoDebtDecided(subject, session) {
  const decided = await InsuranceCase.exists({ orderId: subject._id, status: { $in: ['debt', 'paid', 'forgiven'] } }).session(session);
  if (decided) refuse('DEBT_DECIDED', 'انحط على الزبون دين تأمين بسبب هالطلب، فما بينفع يرجع كأنه ما انلغى.');
}

async function storePlan({ storeOrder }, { undone }, { session }) {
  const own = isStoreDelivery(storeOrder);
  const back = own ? 'بيرجع الطلب مع المتجر ليوصّله للزبون بنفسه' : 'بيرجع الطلب جاهز وبينتظر الزبون يستلمه من المحل';
  if (undone === 'completed') return { to: 'ready', notes: [`${back}.`] };
  if (own && storeOrder.noShowAt) {
    await assertNoDebtDecided(storeOrder, session);
    if (await InsuranceCase.exists({ orderId: storeOrder._id, status: 'open' }).session(session)) {
      return { to: 'ready', notes: [`${back}، وبترجع عمولته على المتجر.`, 'بتتسكّر شكوى التأمين اللي انفتحت على الزبون، بدون ما ينحسب عليه إشي.'] };
    }
  }
  if (storeOrder.readyAt) return { to: 'ready', notes: [`${back}، وبترجع عمولته على المتجر.`] };
  if (storeOrder.agreedAt) return { to: 'preparing', notes: ['بيرجع الطلب للمتجر ليكمّل تحضيره، وبترجع عمولته على المتجر.'] };
  if (storeOrder.pricedAt) return { to: 'priced', notes: ['بيرجع الطلب ينتظر موافقة الزبون على السعر، وبتبدا مدة الانتظار من جديد.'] };
  return { to: 'pending', notes: ['بيرجع الطلب ينتظر جواب المتجر، وبتبدا مدة الانتظار من جديد.'] };
}

/** What happens if it is undone now; throws the refusal when it cannot be. */
async function planOf({ kind, id, session = null, now = new Date(), adminUser = null }) {
  const found = await readAll(kind, id, session);
  const end = assertUndoable(found, now);
  const released = kind === 'order' && end.undone === 'cancelled' && await frozenByThis(found);
  await assertPeople(found, { ...end, released });
  await assertNotExempt(found, session);
  const plan = kind === 'order'
    ? await deliveryPlan(found, end, { session, now, adminUser })
    : await storePlan(found, end, { session });
  // A store stopped from ordering drivers: its own order is not sent out again.
  const blocked = found.order && plan.to === 'pending' ? await teamResendProblem(found.order) : null;
  if (blocked) refuse('STORE_DIRECT_ORDERS_BLOCKED', blocked);
  const doc = found.order || found.storeOrder;
  const notes = [...plan.notes];
  if (end.undone === 'completed') notes.push('الحسبة اللي صارت مع الاكتمال (التأمين والدين) بترجع زي ما كانت قبله، وبتنحسب مرة وحدة لما يكتمل.');
  const counted = (found.customer.storeRefusals || []).some((row) => String(row.orderId) === String(doc._id));
  if (counted) notes.push(`بتنشال عن الزبون مخالفة رفض الاستلام اللي انحسبت من هالطلب${released ? '، وبيتفعّل حسابه لأنه تجمّد بسببها' : ''}.`);
  if (found.order && await Rating.exists({ orderId: found.order._id }).session(session)) notes.push('التقييم اللي انحط على الطلب بيضل زي ما هو.');
  return {
    ...found, ...end, ...plan, kind, released, counted, notes,
    // What the staff member agreed to: anything else asks again.
    key: [end.undone, new Date(end.at).getTime(), plan.to, plan.keeps ? String(found.order.providerId) : ''].join(':'),
  };
}

/** The dashboard's question before undoing. */
async function undoPlan({ kind, id, adminUser = null, now = new Date() }) {
  const plan = await planOf({ kind, id, adminUser, now });
  return { undone: plan.undone, to: plan.to, key: plan.key, endedAt: plan.at, notes: plan.notes };
}

const ENDING_CLEARED = Object.freeze({
  completed: {
    completedAt: null, completedBy: null, completedByAdminId: null, completeReason: '', deliveryConfirmedAt: null, deliveryCodeConfirmedAt: null, insuranceSettledAt: null,
  },
  cancelled: { cancelledAt: null, cancelledBy: null, cancelledByAdminId: null, cancelReason: '' },
});

/** The delivery with its driver again. */
function withDriver({ order, driver, to, undone }, now) {
  return {
    status: to,
    // Asked from the start: an old question would complete it at once.
    completionRequestedAt: null,
    customerMustConfirm: false,
    unconfirmedAlertAt: null,
    deliveredWithoutCode: false,
    offerSuspendedUntil: null,
    offerWindowExpiredAt: null,
    ...priceChangeCleared,
    // The customer's code may have been told: a new one.
    ...(to === 'fulfilling' && order.deliveryCodeRequired
      ? { deliveryCode: newDeliveryCode(), deliveryCodeAttempts: 0, deliveryCodeLockedUntil: null }
      : {}),
    // A cancellation gave back a commission already paid, or a payment made
    // since left it out: owed from now, so it is asked for exactly once. A
    // completion gave nothing back: what he paid on it stays paid.
    ...(undone === 'cancelled' && Number(order.platformCommission) > 0 && !isCommissionDue(order, driver) ? { commissionBookedAt: now } : {}),
  };
}

/** The delivery with no driver, sent out again, as after a revoked acceptance. */
function waiting(now) {
  return {
    status: 'pending',
    providerId: null,
    price: 0,
    providerEarning: 0,
    platformCommission: 0,
    estimatedTime: 0,
    acceptedAt: null,
    commissionBookedAt: null,
    commissionWaivedAt: null,
    fulfillingAt: null,
    completionRequestedAt: null,
    customerMustConfirm: false,
    unconfirmedAlertAt: null,
    deliveredWithoutCode: false,
    offerWindowExpiredAt: null,
    offerSuspendedUntil: null,
    offersWaitFrom: null,
    sentToDriversAt: now,
    ...priceChangesForgotten,
  };
}

const movedOn = () => new OrderActionError(409, 'ORDER_CHANGED', 'تغيّر الطلب للتو. حدّثنا النافذة: شوف حالته وجرّب مرة ثانية.');

/** The delivery's own fields. */
async function restoreDelivery(plan, { session, now }) {
  const { order, undone, at, keeps } = plan;
  const atField = undone === 'completed' ? 'completedAt' : 'cancelledAt';
  const set = { ...ENDING_CLEARED[undone], ...(keeps ? withDriver(plan, now) : waiting(now)) };
  // A part of an old debt the customer may have put on another order since.
  if (undone === 'cancelled' && order.debtCharge > 0) set.debtCharge = Math.min(order.debtCharge, await debtLeftForNewOrders(order.customerId));
  const { matchedCount } = await Order.updateOne({ _id: order._id, status: undone, [atField]: at }, { $set: set }, { session });
  if (matchedCount !== 1) throw movedOn();
  // What he owes changes: a payment decided on the dues before is not written.
  if (order.providerId) await User.updateOne({ _id: order.providerId }, { $inc: { commissionExemptions: 1 } }, { session });
  if (keeps) {
    await User.updateOne(
      { _id: order.providerId },
      { $set: { blockedUntil: await lifecycle.providerHoldUntil(order.providerId, session, now) } },
      { session },
    );
    return;
  }
  if (undone === 'completed') await creditPaidCommission(order, { session });
  if (order.providerId) {
    await Offer.deleteMany({ orderId: order._id, $or: [{ status: 'accepted' }, { providerId: order.providerId }] }, { session });
  }
  // Closed with the order, not refused: their drivers may offer again.
  await Offer.updateMany(
    { orderId: order._id, status: 'rejected', rejectionReason: { $in: ['', 'order_cancelled', 'provider_unavailable'] } },
    { $set: { rejectionReason: 'order_reset' } },
    { session },
  );
}

const newHandover = () => ({ handoverCode: newHandoverCode(), handoverAttempts: 0, handoverLockedUntil: null });
const newReturn = () => ({ returnCode: newHandoverCode(), returnCodeAttempts: 0, returnCodeLockedUntil: null, returnAlertAt: null });

/** The store's order behind the delivery. */
async function restoreStoreSide(plan, { session, now }) {
  const { storeOrder, undone, to, keeps, closedByStore } = plan;
  const set = { deliveryClosedAt: null, waitsFrom: now };
  if (undone === 'completed') set.deliveredAt = null;
  else Object.assign(set, { deliveryCancelledAt: null, deliveryCancelReason: '' });
  if (closedByStore) Object.assign(set, { returnedAt: null, returnRefusedAt: null });
  if (keeps && undone === 'cancelled' && isReturning(storeOrder, closedByStore)) Object.assign(set, newReturn());
  if (to === 'pending') Object.assign(set, { pickedUpAt: null, ...newHandover() });
  await StoreOrder.updateOne({ _id: storeOrder._id }, { $set: set }, { session });
}

/** A store's order with no delivery. */
async function restoreStoreOrder(plan, { session, now }) {
  const { storeOrder, undone, at, to } = plan;
  const atField = undone === 'completed' ? 'handedOverAt' : 'cancelledAt';
  const set = undone === 'completed'
    ? { handedOverAt: null, deliveredAt: null }
    : { status: to, cancelledAt: null, cancelledBy: null, cancelReason: '', noShowAt: null };
  if (undone === 'cancelled' && storeOrder.debtCharge > 0) {
    set.debtCharge = Math.min(storeOrder.debtCharge, await debtLeftForNewOrders(storeOrder.customerId));
  }
  const { matchedCount } = await StoreOrder.updateOne(
    { _id: storeOrder._id, status: storeOrder.status, [atField]: at },
    { $set: { ...set, deliveryClosedAt: null, waitsFrom: now } },
    { session },
  );
  if (matchedCount !== 1) throw movedOn();
}

/** The refusal this order counted on the customer, and the freeze it made. */
async function forgetRefusal({ order, customer, released }, { session }) {
  await User.updateOne({ _id: customer._id }, {
    $pull: { storeRefusals: { orderId: order._id } },
    ...(released ? { $set: { status: 'active', freezeReason: '', frozenUntil: null, frozenByName: '' } } : {}),
  }, { session });
}

async function restoreMoney(plan, { session, now }) {
  const { order, storeOrder, undone, at, keeps, answered } = plan;
  if (undone === 'completed') {
    await money.reverseSettlement({ order, storeOrder, at: order ? order.insuranceSettledAt : at, session, now });
    if (order) await money.reopenCase({ orderId: order._id, at: order.insuranceSettledAt, session });
    else await money.dropPickupDebtLine({ storeOrder, session, now });
    // It had expired before the customer said it arrived, and the store's
    // commission was dropped then: it is for sale again.
    if (answered && storeOrder?.agreedAt) await money.restoreStoreLines({ storeOrder, session, now });
    return;
  }
  // The driver's price has its fee only while he has the order: a new
  // acceptance books its own (insurance.recordAcceptedFee).
  await money.restoreFees({ order: keeps ? order : null, storeOrder, session });
  if (!order && storeOrder.noShowAt) await money.closeCaseOfUndone({ storeOrderId: storeOrder._id, session, now });
  if (storeOrder?.agreedAt) await money.restoreStoreLines({ storeOrder, session, now });
}

const WAITS_TEXT = Object.freeze({
  pending: 'ورجع ينتظر عروض السائقين.', accepted: 'ورجع مع نفس السائق.', fulfilling: 'ورجع بالطريق مع نفس السائق.',
});
const STORE_WAITS_TEXT = Object.freeze({
  pending: 'ورجع ينتظر جواب المتجر.', priced: 'ورجع ينتظر موافقة الزبون على السعر.', preparing: 'ورجع قيد التحضير.', ready: 'ورجع جاهز للاستلام من المحل.',
});
/** Where the order waits now, in words. */
function waitsText({ order, storeOrder, to }) {
  if (order) return WAITS_TEXT[to];
  return to === 'ready' && isStoreDelivery(storeOrder) ? 'ورجع بالطريق مع المتجر.' : STORE_WAITS_TEXT[to];
}

/**
 * Undoes it. [key]: the plan on the staff member's screen (undoPlan);
 * anything else than that now changes nothing. Returns the answer's text.
 */
async function undoOrder({ io = null, kind, id, key, reason, actor, adminUser = null, now = new Date() }) {
  const why = requiredReason(reason, 'ليش بدك ترجّع الطلب');
  const plan = await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const current = await planOf({ kind, id, session, now, adminUser });
      if (current.key !== key) throw movedOn();
      const { order, storeOrder, customer, undone, at, to, keeps, answered } = current;
      const doc = order || storeOrder;
      if (order) {
        await restoreDelivery(current, { session, now });
        if (storeOrder) await restoreStoreSide(current, { session, now });
        if (answered) await DeliveryReturn.updateOne({ _id: answered._id }, { $set: { customerAnswer: null, answeredAt: null } }, { session });
        if (current.counted) await forgetRefusal(current, { session });
        // The goods the store refused are not the driver's to keep any more.
        if (current.closedByStore) await InsuranceCase.updateOne({ orderId: order._id, goodsKeptAt: at }, { $set: { goodsKeptByDriver: false, goodsKeptAt: null } }, { session });
      } else await restoreStoreOrder(current, { session, now });
      await restoreMoney(current, { session, now });
      // The ending in the statements: still told, no longer counted.
      if (order) {
        await AccountActivity.updateMany({
          orderId: order._id,
          type: { $in: undone === 'completed' ? ['order_completed', 'delivery_confirmed'] : ['order_cancelled'] },
          at: { $gte: new Date(new Date(at).getTime() - 5000) },
          undoneAt: null,
        }, { $set: { undoneAt: now } }, { session });
      }
      await saveOrderEvent({
        kind,
        subject: doc._id,
        customerId: customer._id,
        providerId: keeps ? order.providerId : null,
        type: 'undone',
        undone,
        undoneTo: to,
        // The order itself forgets how it ended: told from here.
        ended: { at, by: doc.cancelledBy || '', reason: undone === 'cancelled' ? doc.cancelReason || '' : '' },
        reason: why,
        at: now,
        ...actor,
      }, { session });
      return current;
    },
  });
  await afterUndo({ io, plan, actor, now });
  const what = plan.undone === 'completed' ? 'انشال الاكتمال' : 'انشال الإلغاء';
  return `${what}، ${waitsText(plan)}`;
}

/** Everyone on it is told once, and open screens read it again. */
async function afterUndo({ io, plan, actor, now }) {
  const { order, storeOrder, customer, undone, to, keeps, answered } = plan;
  const orderId = (order || storeOrder)._id;
  const text = String((order || storeOrder).description || '').replace(/\s+/g, ' ').slice(0, 80);
  const parts = {
    وصف_الطلب: text ? `«${text}»` : '',
    شو_صار: undone === 'completed' ? 'كان مسجّل إنه اكتمل بالغلط' : 'انلغى بالغلط',
    وين_صار: waitsText(plan),
  };
  const newDelivery = keeps && to === 'fulfilling' && order.deliveryCodeRequired === true;
  const goodsBack = keeps && undone === 'cancelled' && isReturning(storeOrder, plan.closedByStore);
  const tell = (userId, type, notice, more = {}) => createUserNotification({
    io, userId, orderId, type, notice, parts: { ...parts, ...more }, expireAt: notificationExpiry(),
  }).catch((error) => console.error('Order undo notification failed:', error.message));

  if (order) {
    await recordActivity({
      type: 'order_undone',
      at: now,
      by: 'admin',
      adminId: actor.adminId,
      reason: undone === 'completed' ? 'undone_completed' : 'undone_cancelled',
      orderId,
      customerId: order.customerId,
      providerId: order.providerId,
      amount: keeps ? order.price : null,
      commission: keeps ? order.platformCommission : null,
    });
  }
  if (plan.released) {
    await settleFreezeNotices(customer._id, now).catch(() => {});
    await recordActivity({
      type: 'account_status_changed',
      at: now,
      by: 'admin',
      adminId: actor.adminId,
      customerId: customer._id,
      meta: { from: accountStatusLabel('blocked'), to: accountStatusLabel('active'), reason: 'رجع الطلب اللي تجمّد الحساب بسببه' },
    });
  }
  if (io) {
    if (order) {
      io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: String(orderId), status: to });
      if (order.providerId) {
        const room = `user:${order.providerId}`;
        io.to(room).emit('order_status_changed', { orderId: String(orderId), status: to });
        io.to(room).emit('earnings_changed', {});
        io.to(room).emit('provider_profile_updated', {});
      }
      if (storeOrder) await emitStoreDeliveryChanged(io, order);
    } else emitChanged(io, { ...storeOrder, status: to });
  }
  const notices = [
    tell(customer._id, order ? 'order_pending' : 'store_order_edited', 'order_undone_customer', {
      رمز_جديد: newDelivery ? 'إلك رمز استلام جديد بصفحة الطلب، ولا تعطيه للسائق إلا بعد ما تستلم.' : '',
      الحساب: plan.released ? 'وحسابك رجع شغّال.' : '',
    }),
  ];
  if (keeps) {
    notices.push(tell(order.providerId, 'offer_accepted', 'order_undone_driver', {
      شو_يعمل: to === 'fulfilling' ? `افتحه وكمّله${newDelivery || goodsBack ? '، والرمز القديم ما عاد يزبط' : ''}.` : 'افتحه وشوف التفاصيل.',
    }));
  } else if (answered) {
    notices.push(tell(order.providerId, 'acceptance_revoked', 'order_undone_taken'));
  }
  if (storeOrder) {
    const goods = { البضاعة: goodsBack ? 'السائق راجعلك بالبضاعة، وإلك رمز استرجاع جديد.' : '' };
    notices.push(tell(storeOrder.storeUserId, order ? 'store_driver_accepted' : 'store_order_agreed', 'store_order_undone', goods));
    // It waits for the store's answer again, as a new order does: so it rings
    // again until it is opened (services/orderRings.js).
    if (!order && to === 'pending') {
      notices.push(startNoticeRings({
        kind: 'store_order', refId: storeOrder._id, userIds: [storeOrder.storeUserId], notice: 'store_order_undone', parts: { ...parts, ...goods },
      }).catch((error) => console.error('Store order rings failed to start:', error.message)));
    }
  }
  await Promise.all(notices);
  if (order && to === 'pending') {
    const fresh = await Order.findById(orderId).lean();
    announceOrderToDrivers(io, fresh).catch(() => {});
  }
}

module.exports = { UNDO_WINDOW_MS, endOf, undoHint, undoOrder, undoPlan };
