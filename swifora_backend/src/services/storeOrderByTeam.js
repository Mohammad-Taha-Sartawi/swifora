// The team does a store's step for it (the owner, 2026-12-24): a store that
// phones because its app will not open has its new order accepted or refused,
// and «جاهز» pressed, from the dashboard's order window. Each step is the
// store's own service function, so the states, the customer's notifications,
// the commission, the insurance and the drivers' search are the same, and of
// two presses at once (the store's or a colleague's) only one goes through.
//
// Only the steps the store does in its app before the goods leave it: giving
// the driver the hand-over code, taking goods back and «تم التسليم» need
// somebody standing in the store. The code itself is never answered here.
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const storeOrders = require('./storeOrders');
const { prepMinutesOf, storeOrderTimes } = require('./storeOrderTimes');
const { CartError, confirmCartOrder } = require('./storeCart');
const { isPickup, isStoreDelivery } = require('./storePickup');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { OrderActionError, saveOrderEvent } = require('./orderEvents');
const { settleTimedFreeze } = require('./timedFreeze');

const MOVED_ON = 'الطلب تغيّر قبل ما تكمّل (المتجر أو الزبون أو زميلك سبقك). حدّث النافذة وشوف وين وصل.';

/**
 * Whether the store can open its app. One the team froze cannot: nobody there
 * sees the order to prepare it, or the code the driver takes the goods with.
 * (One frozen for its dues still opens its app.)
 */
async function storeCanWork(storeUserId) {
  const owner = await User.findById(storeUserId).select('status deleted freezeReason frozenUntil').lean();
  if (!owner || owner.deleted === true) return false;
  return (await settleTimedFreeze(owner)).status === 'active';
}

async function assertStoreCanWork(storeUserId) {
  if (await storeCanWork(storeUserId)) return;
  throw new OrderActionError(409, 'STORE_FROZEN', 'المتجر مجمّد وما بيقدر يفتح تطبيقه ليحضّر الطلب أو يعطي رمز التسليم. فعّله أول، أو ارفض/الغِ الطلب.');
}

/** What the team can do on [storeOrder] now, for the order window; null: nothing. */
async function storeSteps(storeOrder) {
  const steps = await stepsNow(storeOrder);
  if (!steps || await storeCanWork(storeOrder.storeUserId)) return steps;
  return steps.refuse ? { frozen: true, refuse: true } : { frozen: true };
}

async function stepsNow(storeOrder) {
  if (storeOrder?.status === 'pending') {
    const { prepChoices } = await storeOrderTimes();
    // An order from the store's list is accepted at its total; for one
    // written freely the store types the price.
    return storeOrder.kind === 'cart'
      ? { accept: 'cart', total: storeOrder.listTotal, refuse: true, prepMinutes: prepChoices }
      : { accept: 'price', text: storeOrder.description, refuse: true, prepMinutes: prepChoices };
  }
  if (storeOrder?.status === 'preparing') {
    return {
      ready: true,
      pickup: isPickup(storeOrder),
      // «بوصّلها أنا»: it goes out with the store, not to the drivers.
      ownDelivery: isStoreDelivery(storeOrder),
      waitingPrice: Boolean(storeOrders.pendingPriceChange(storeOrder)),
    };
  }
  return null;
}

async function orderToDo(storeOrderId) {
  const storeOrder = await StoreOrder.findById(storeOrderId).select('storeUserId storeId kind fulfillment').lean();
  if (!storeOrder) throw new OrderActionError(404, 'ORDER_NOT_FOUND', 'الطلب مش موجود');
  return storeOrder;
}

/**
 * The step is done: who did it is written on the order, and the store is
 * told. A message type that opens no screen: its open app reloads the order
 * by itself.
 */
async function recordStep({ io, updated, actor, type, at, price = null, reason = '', told }) {
  await saveOrderEvent({
    kind: 'storeOrder', subject: updated._id, customerId: updated.customerId, type, at, ...actor, price, reason,
  }).catch((error) => console.error('Store order event failed:', error.message));
  await createUserNotification({
    io, userId: updated.storeUserId, orderId: updated._id, type: 'order_edited', ...told, expireAt: notificationExpiry(),
  }).catch((error) => console.error('Store step notification failed:', error.message));
  return updated;
}

const what = (updated) => updated.description.replace(/\s+/g, ' ').slice(0, 160);

/**
 * Accepts a new order: at [goodsPrice] (written freely), or at its list's
 * total. [seenText], [seenTotal]: the order as it was on the screen; the
 * customer may change it while the store is asked for its price. [prepMinutes]
 * as the store would choose it.
 */
async function acceptForStore({ io, storeOrderId, goodsPrice, seenText, seenTotal, prepMinutes, actor }) {
  const minutes = await prepMinutesOf(prepMinutes);
  if (minutes === undefined) throw new OrderActionError(400, 'INVALID_PREP_MINUTES', 'اختار وقت التحضير من القائمة.');
  const { storeUserId, kind } = await orderToDo(storeOrderId);
  await assertStoreCanWork(storeUserId);
  const cart = kind === 'cart';
  const price = storeOrders.goodsPriceOf(cart ? seenTotal : goodsPrice);
  if (price === null) {
    throw new OrderActionError(400, 'INVALID_GOODS_PRICE', cart
      ? 'حدّث النافذة وجرّب كمان مرة.'
      : `اكتب ثمن البضاعة بالشيكل (أكبر من 0 وحتى ${storeOrders.MAX_GOODS_PRICE}).`);
  }
  if (!cart && typeof seenText !== 'string') throw new OrderActionError(400, 'ORDER_TEXT_REQUIRED', 'حدّث النافذة وجرّب كمان مرة.');
  const step = { io, storeUserId, storeOrderId, goodsPrice: price, prepMinutes: minutes };
  let updated;
  try {
    updated = cart ? await confirmCartOrder({ ...step, seenTotal: price }) : await storeOrders.priceStoreOrder({ ...step, seenText });
  } catch (error) {
    if (error instanceof CartError) throw new OrderActionError(error.status, error.code, error.message);
    throw error;
  }
  if (!updated) throw new OrderActionError(409, 'ORDER_MOVED_ON', MOVED_ON);
  const waits = updated.status === 'priced';
  await recordStep({
    io,
    updated,
    actor,
    type: 'store_accepted',
    at: updated.pricedAt,
    price,
    told: {
      notice: waits ? 'store_accepted_by_team' : 'store_accepted_by_team_start',
      parts: { السعر: storeOrders.priceText(price), الطلبية: what(updated) },
    },
  });
  return { updated, price, waits };
}

/** Refuses a new order; the customer reads [reason]. */
async function refuseForStore({ io, storeOrderId, reason, actor }) {
  if (reason.length > storeOrders.MAX_REFUSE_REASON) {
    throw new OrderActionError(400, 'INVALID_REASON', `السبب ${storeOrders.MAX_REFUSE_REASON} حرف على الأكثر.`);
  }
  const { storeUserId } = await orderToDo(storeOrderId);
  const updated = await storeOrders.refuseStoreOrder({ io, storeUserId, storeOrderId, reason, refusedBy: 'admin' });
  if (!updated) throw new OrderActionError(409, 'ORDER_MOVED_ON', MOVED_ON);
  return recordStep({
    io,
    updated,
    actor,
    type: 'store_refused',
    at: updated.refusedAt,
    reason,
    told: { notice: 'store_refused_by_team', parts: { السبب: reason, الطلبية: what(updated) } },
  });
}

/**
 * «جاهز»: the drivers' search starts, the customer of a pickup is told to
 * come, or the store goes out with it itself («بوصّلها أنا»).
 */
async function readyForStore({ io, storeOrderId, actor }) {
  const { storeUserId, storeId, ...current } = await orderToDo(storeOrderId);
  await assertStoreCanWork(storeUserId);
  if (isPickup(current)) {
    // The store closes a pickup itself («تم التسليم»): not from an app that
    // does not know pickups, as when it presses «جاهز» there.
    const store = await Store.findById(storeId).select('pickupApp.capableAt').lean();
    if (!store?.pickupApp?.capableAt) {
      throw new OrderActionError(409, 'PICKUP_APP_UPDATE_REQUIRED', 'الطلب «استلام من المحل»، وتطبيق المتجر قديم وما بيقدر يسكّر هيك طلب بعد ما يستلمه الزبون. خلّي المتجر يحدّث التطبيق أول.');
    }
  }
  if (isStoreDelivery(current)) {
    // The same for its own delivery: only the store closes it.
    const store = await Store.findById(storeId).select('ownDeliveryApp.capableAt').lean();
    if (!store?.ownDeliveryApp?.capableAt) {
      throw new OrderActionError(409, 'OWN_DELIVERY_APP_UPDATE_REQUIRED', 'المتجر بيوصّل هالطلب بنفسه، وتطبيقه قديم وما بيقدر يسكّره بعد ما يوصّله. خلّي المتجر يحدّث التطبيق أول.');
    }
  }
  const result = await storeOrders.markStoreOrderReady({ io, storeUserId, storeOrderId, pickupApp: true, ownDeliveryApp: true });
  if (result?.priceChangePending) {
    throw new OrderActionError(409, 'PRICE_CHANGE_PENDING', `الزبون لسا ما جاوب على السعر الجديد. استنى جوابه (${result.atMost} على الأكثر).`);
  }
  if (!result) throw new OrderActionError(409, 'ORDER_MOVED_ON', MOVED_ON);
  const updated = result.storeOrder;
  const pickup = isPickup(updated);
  const ownDelivery = isStoreDelivery(updated);
  await recordStep({
    io,
    updated,
    actor,
    type: 'store_ready',
    at: updated.readyAt,
    told: {
      notice: (pickup && 'store_ready_by_team_pickup') || (ownDelivery && 'store_ready_by_team_own') || 'store_ready_by_team',
      parts: { الطلبية: what(updated) },
    },
  });
  return { updated, pickup, ownDelivery };
}

module.exports = { acceptForStore, readyForStore, refuseForStore, storeSteps };
