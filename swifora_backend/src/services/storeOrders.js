// Orders from stores (docs/stores/requirements.md, "Flow of a store order").
// The order goes to the store first; the store accepts it and writes the
// goods price (or refuses it); the customer agrees (or cancels); the store
// prepares it and presses "جاهز للتسليم". Only then is a delivery order made
// and sent to the drivers as if the customer had asked for a delivery: from
// there on it is an ordinary order (offers, acceptance, delivery), so the
// usual order flow is not changed by stores at all.
//
// «استلام من المحل» (services/storePickup.js): the customer takes it at the
// store himself, so "جاهز" makes no delivery order: the customer is told to
// come, and the store closes the order (services/storePickupFlow.js).
//
// Every step is one conditional update on the current status, so two taps
// (or the customer and the store at once) can never both win.
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { createUserNotification } = require('./mobileNotifications');
const { announceOrderToDrivers } = require('./orderAnnouncement');
const { recordActivity } = require('./accountActivity');
const { executeTransaction } = require('./transaction');
const { arabicAreaName } = require('./locationCatalog');
const { newHandoverCode } = require('./storeHandover');
const { bookAgreedOrder, rebookStoreCommission, voidStoreCommission } = require('./storeBilling');
const { currentFee } = require('./insurance');
const { closedByStore, isPickup, isStoreDelivery } = require('./storePickup');
const {
  PRIMARY_GOVERNORATES,
  canonicalGovernorate,
  governorateKey,
} = require('./registrationLocation');

const MAX_DESCRIPTION = 1000;
const MAX_LOCATION = 500;
const MAX_REFUSE_REASON = 200;
const MAX_PRICE_NOTE = 200;
// A goods price in shekels: more than 0, at most 10,000, two decimals.
const MAX_GOODS_PRICE = 10000;
// How long each side has to answer (owner decision 2026-12-07): the store
// 10 minutes to price or refuse a new order, the customer 30 minutes to
// agree to the price. Then the order ends as "expired" and both are told.
// Once the customer agreed there is no limit: the store is preparing it.
const STORE_ANSWER_MINUTES = 10;
const CUSTOMER_ANSWER_MINUTES = 30;
const MINUTE = 60 * 1000;
const EXPIRE_BATCH = 200;

/** A goods price rounded to agorot, or null when it is not a valid one. */
function goodsPriceOf(value) {
  const price = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  const rounded = Math.round(price * 100) / 100;
  return rounded > 0 && rounded <= MAX_GOODS_PRICE ? rounded : null;
}

// «وقت التحضير» (the owner, 2026-12-18): the store's choice when it
// confirms or prices an order.
const PREP_MINUTES = Object.freeze([10, 15, 20, 30, 45, 60]);

/** null when not sent, undefined when not one of PREP_MINUTES. */
function prepMinutesOf(value) {
  if (value === undefined || value === null || value === '') return null;
  const minutes = Number(value);
  return PREP_MINUTES.includes(minutes) ? minutes : undefined;
}

/** When the order should be ready (while it is being prepared), or null. */
function readyBy(storeOrder) {
  if (storeOrder.status !== 'preparing' || !storeOrder.agreedAt || !storeOrder.prepMinutes) return null;
  return new Date(new Date(storeOrder.agreedAt).getTime() + storeOrder.prepMinutes * 60000);
}

/**
 * How long the store usually takes, from its last orders (agreed to ready,
 * last 60 days, at least 3): the middle half, in 5 minutes, «التحضير عادة
 * 15–25 د» on its page. Null when there are too few.
 */
async function typicalPrep(storeId, { now = new Date() } = {}) {
  const rows = await StoreOrder.find({
    storeId,
    agreedAt: { $ne: null, $gte: new Date(now.getTime() - 60 * 24 * 3600 * 1000) },
    readyAt: { $ne: null },
  }).sort({ readyAt: -1 }).limit(20).select('agreedAt readyAt').lean();
  const minutes = rows
    .map((row) => (new Date(row.readyAt) - new Date(row.agreedAt)) / 60000)
    .filter((value) => value >= 1 && value <= 180)
    .sort((a, b) => a - b);
  if (minutes.length < 3) return null;
  const at = (share) => minutes[Math.min(minutes.length - 1, Math.floor(share * minutes.length))];
  const round5 = (value) => Math.max(5, Math.round(value / 5) * 5);
  const from = round5(at(0.25));
  const to = Math.max(from + 5, round5(at(0.75)));
  return { from, to };
}

function priceText(price) {
  return Number.isInteger(price) ? String(price) : price.toFixed(2);
}

/** "something changed, reload it" for the open apps of both sides. */
function emitChanged(io, storeOrder, { isNew = false } = {}) {
  if (!io || !storeOrder) return;
  const payload = { id: String(storeOrder._id), status: storeOrder.status };
  io.to(`user:${storeOrder.customerId}`).emit('store_orders_changed', payload);
  io.to(`user:${storeOrder.storeUserId}`).emit('store_orders_changed', payload);
  // The store's app plays the new-order sound.
  if (isNew) io.to(`user:${storeOrder.storeUserId}`).emit('store_order_new', payload);
}

function notify(io, { userId, storeOrder, orderId, type, title, body }) {
  return createUserNotification({
    io,
    userId,
    // A store order's notification carries the store order's id; once it is
    // ready, the delivery order's (the customer opens its offers).
    orderId: orderId || storeOrder._id,
    type,
    title,
    body,
  }).catch((error) => {
    console.error('Store order notification failed:', error.message);
  });
}

/**
 * The delivery order for a ready store order, as the customer's own order
 * would be: their area, or, for a store in another governorate, that
 * governorate (sent only to drivers of the customer's governorate who are
 * there now, as for any order from another governorate).
 */
async function deliveryOrderFields(storeOrder, store, customer) {
  const customerGovernorate = governorateKey(customer);
  const storeGovernorate = canonicalGovernorate(store.governorate);
  // «حساب عرض» (services/demoKits.js): never sent to another governorate.
  const crossGovernorate = !customer.demoKitId && Boolean(
    storeGovernorate
    && customerGovernorate
    && storeGovernorate !== customerGovernorate
    && PRIMARY_GOVERNORATES.includes(storeGovernorate),
  );
  const storePlace = [
    await arabicAreaName(store.governorate),
    await arabicAreaName(store.area),
  ].filter(Boolean).filter((part, index, all) => all.indexOf(part) === index).join(' - ');
  const price = priceText(storeOrder.goodsPrice);
  const storeFee = Number(storeOrder.insuranceFee) > 0 ? Number(storeOrder.insuranceFee) : 0;
  const description = [
    `طلبية من متجر «${store.name}»${storePlace ? ` (${storePlace})` : ''}:`,
    storeOrder.description,
    storeFee > 0
      ? `ثمن البضاعة ${price} ₪ وتأمين ${priceText(storeFee)} ₪: يدفعهما السائق للمتجر عند الاستلام، ويأخذهما من الزبون مع أجرة التوصيل.`
      : `ثمن البضاعة ${price} ₪: يدفعه السائق للمتجر عند الاستلام، ويأخذه من الزبون مع أجرة التوصيل.`,
  ].join('\n');

  return {
    customerId: storeOrder.customerId,
    // «حساب عرض»: the kit's driver only.
    demoKitId: customer.demoKitId || null,
    type: 'product',
    description,
    phone: storeOrder.phone,
    area: crossGovernorate ? storeGovernorate : (customer.area || store.area),
    governorate: crossGovernorate ? storeGovernorate : (customerGovernorate || storeGovernorate),
    governorateLevel: false,
    location: storeOrder.location,
    dropoff: storeOrder.dropoff
      ? { lat: storeOrder.dropoff.lat, lng: storeOrder.dropoff.lng }
      : null,
    crossGovernorate,
    customerGovernorate,
    storeOrderId: storeOrder._id,
    storeName: store.name,
    goodsPrice: storeOrder.goodsPrice,
    // The insurance (services/insurance.js): the store's on its goods, and
    // the part of an earlier debt the customer agreed to pay with this order.
    storeInsuranceFee: storeFee,
    debtCharge: Number(storeOrder.debtCharge) > 0 ? Number(storeOrder.debtCharge) : 0,
    storeItems: String(storeOrder.description || '').slice(0, 2000),
  };
}

/** Until when the side the order waits for can answer, or null. */
function answerDeadline(storeOrder) {
  if (storeOrder.status === 'pending' && storeOrder.createdAt) {
    return new Date(new Date(storeOrder.createdAt).getTime() + STORE_ANSWER_MINUTES * MINUTE);
  }
  if (storeOrder.status === 'priced' && storeOrder.pricedAt) {
    return new Date(new Date(storeOrder.pricedAt).getTime() + CUSTOMER_ANSWER_MINUTES * MINUTE);
  }
  return null;
}

/**
 * Ends the store orders nobody answered in time (all of them, or those
 * matching [match]): a new order the store did not price or refuse within
 * 10 minutes, a priced one the customer did not agree to within 30. Each
 * is one conditional update, so an answer that arrives first wins. Both
 * sides are told. Returns how many ended.
 */
async function expireStoreOrders({ io = null, now = new Date(), match = {} } = {}) {
  const due = await StoreOrder.find({
    ...match,
    $or: [
      { status: 'pending', createdAt: { $lte: new Date(now.getTime() - STORE_ANSWER_MINUTES * MINUTE) } },
      { status: 'priced', pricedAt: { $lte: new Date(now.getTime() - CUSTOMER_ANSWER_MINUTES * MINUTE) } },
    ],
  }).select('_id status').limit(EXPIRE_BATCH).lean();
  let ended = 0;
  for (const row of due) {
    const waitingFor = row.status === 'pending' ? 'store' : 'customer';
    const updated = await StoreOrder.findOneAndUpdate(
      { _id: row._id, status: row.status },
      { $set: { status: 'expired', expiredAt: now, expiredWaitingFor: waitingFor } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) continue;
    ended += 1;
    const store = await Store.findById(updated.storeId).select('name').lean();
    const storeName = store?.name || 'المتجر';
    const what = updated.description.slice(0, 200);
    emitChanged(io, updated);
    if (waitingFor === 'store') {
      notify(io, {
        userId: updated.customerId,
        storeOrder: updated,
        type: 'store_order_expired',
        title: `${storeName} لم يرد على طلبك`,
        body: `مرّت ${STORE_ANSWER_MINUTES} دقائق دون رد المتجر فأُلغي الطلب. يمكنك الطلب من متجر آخر.`,
      });
      notify(io, {
        userId: updated.storeUserId,
        storeOrder: updated,
        type: 'store_order_expired_store',
        title: 'أُلغي طلب لم ترد عليه',
        body: `لم ترد خلال ${STORE_ANSWER_MINUTES} دقائق على: ${what}`,
      });
    } else {
      notify(io, {
        userId: updated.customerId,
        storeOrder: updated,
        type: 'store_order_expired',
        title: 'انتهت مهلة الموافقة على السعر',
        body: `لم توافق على سعر ${storeName} خلال ${CUSTOMER_ANSWER_MINUTES} دقيقة فأُلغي الطلب. يمكنك الطلب من جديد.`,
      });
      notify(io, {
        userId: updated.storeUserId,
        storeOrder: updated,
        type: 'store_order_expired_store',
        title: 'لم يوافق الزبون على السعر',
        body: `مرّت ${CUSTOMER_ANSWER_MINUTES} دقيقة دون موافقة الزبون فأُلغي الطلب: ${what}`,
      });
    }
  }
  return ended;
}

/**
 * The store presses "accept" and writes the goods price. [storeDeliveryFee]
 * (a number): «بوصّلها أنا» (the owner, 2026-12-25), the store delivers it
 * itself for that price; the caller checked it may (storePickup.js,
 * ownDeliveryAvailableFor). Only a delivery becomes one.
 */
async function priceStoreOrder({
  io, storeUserId, storeOrderId, goodsPrice, prepMinutes = null, storeDeliveryFee = null,
}) {
  // Too late (the sweep has not run yet): it ends now, and the price is not taken.
  await expireStoreOrders({ io, match: { _id: storeOrderId } });
  // The insurance on top of it (services/insurance.js), fixed now.
  const insuranceFee = await currentFee();
  const own = storeDeliveryFee != null;
  const updated = await StoreOrder.findOneAndUpdate(
    {
      _id: storeOrderId,
      storeUserId,
      status: 'pending',
      ...(own ? { fulfillment: { $in: ['delivery', null] }, storeDeliveryOk: true } : {}),
    },
    {
      $set: {
        status: 'priced',
        goodsPrice,
        insuranceFee,
        pricedAt: new Date(),
        prepMinutes,
        ...(own ? { fulfillment: 'store', storeDeliveryFee } : {}),
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  const parts = [`ثمن البضاعة ${priceText(goodsPrice)} ₪`];
  if (own) parts.push(`توصيل من المتجر ${priceText(storeDeliveryFee)} ₪`);
  if (insuranceFee > 0) parts.push(`تأمين ${priceText(insuranceFee)} ₪`);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_priced',
    title: own ? `${store?.name || 'المتجر'} حدّد السعر وبيوصّلها بنفسه` : `${store?.name || 'المتجر'} حدّد السعر`,
    body: `${parts.join(' و')}. وافق على السعر ليبدأ المتجر بالتحضير.`,
  });
  return updated;
}

/** The store refuses a new order (before pricing it). */
async function refuseStoreOrder({ io, storeUserId, storeOrderId, reason = '' }) {
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: storeOrderId, storeUserId, status: 'pending' },
    { $set: { status: 'refused', refuseReason: reason, refusedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_refused',
    title: `${store?.name || 'المتجر'} اعتذر عن طلبك`,
    body: reason || 'لم يستطع المتجر تلبية طلبك. يمكنك الطلب من متجر آخر.',
  });
  return updated;
}

/**
 * The customer agrees to the price: the store starts preparing, and the
 * platform's commission on it is booked now, as a driver's is when the
 * customer accepts the driver's offer (the owner, 2026-12-08).
 */
async function agreeToStoreOrder({ io, customerId, storeOrderId, seenPrice = null }) {
  await expireStoreOrders({ io, match: { _id: storeOrderId } });
  // [seenPrice]: the price on the customer's screen. The store may have
  // changed it meanwhile (audit 2026-12-10: the customer agreed to 200
  // while their screen still said 20): then nothing is agreed, and the
  // customer is shown the new price.
  const updated = await StoreOrder.findOneAndUpdate(
    {
      _id: storeOrderId,
      customerId,
      status: 'priced',
      ...(seenPrice == null ? {} : { goodsPrice: seenPrice }),
    },
    { $set: { status: 'preparing', agreedAt: new Date(), moneyPending: true } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) {
    if (seenPrice == null) return null;
    const current = await StoreOrder.findOne({ _id: storeOrderId, customerId, status: 'priced' }).lean();
    return current ? { priceChanged: true, order: current } : null;
  }
  await bookAgreedOrder(updated);
  emitChanged(io, updated);
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_agreed',
    title: 'وافق الزبون على السعر',
    body: `ابدأ بتحضير الطلب: ${updated.description}`.slice(0, 300),
  });
  return updated;
}

/** The customer cancels before agreeing to the price. */
async function cancelStoreOrder({ io, customerId, storeOrderId }) {
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: storeOrderId, customerId, status: { $in: ['pending', 'priced'] } },
    { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'customer' } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  emitChanged(io, updated);
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_cancelled',
    title: 'ألغى الزبون الطلب',
    body: updated.description.slice(0, 300),
  });
  return updated;
}

/**
 * The customer's account is deleted: its store orders not agreed yet
 * (pending, priced) are cancelled and each store told. Returns how many.
 */
async function cancelStoreOrdersOfDeletedCustomer({ io = null, customerId }) {
  const rows = await StoreOrder.find({ customerId, status: { $in: ['pending', 'priced'] } })
    .select('_id').lean();
  let cancelled = 0;
  for (const row of rows) {
    const updated = await StoreOrder.findOneAndUpdate(
      { _id: row._id, status: { $in: ['pending', 'priced'] } },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: 'customer',
          cancelReason: 'حُذف حساب الزبون',
          pendingGoodsPrice: null,
          pendingPriceNote: '',
          pendingPriceAt: null,
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) continue;
    cancelled += 1;
    emitChanged(io, updated);
    notify(io, {
      userId: updated.storeUserId,
      storeOrder: updated,
      type: 'store_order_cancelled',
      title: 'أُلغي الطلب',
      body: `حُذف حساب الزبون، فأُلغي طلبه: ${updated.description.slice(0, 250)}`,
    });
  }
  return cancelled;
}

// Ends a store order still with the store (full-app review, 2026-12-09:
// once the customer agreed, nobody could end it, so it could hang for ever
// and keep the customer from ordering at that store again). A change of
// price waiting for the customer's answer is dropped with it, and its
// commission is taken off (given back if the store already paid it).
async function endStoreOrder(match, { by, reason }) {
  const updated = await StoreOrder.findOneAndUpdate(match, {
    $set: {
      status: 'cancelled',
      cancelledAt: new Date(),
      cancelledBy: by,
      cancelReason: reason,
      pendingGoodsPrice: null,
      pendingPriceNote: '',
      pendingPriceAt: null,
    },
  }, { returnDocument: 'after' }).lean();
  if (updated && updated.agreedAt) await voidStoreCommission(updated._id, `${by}_cancelled`);
  return updated;
}

/**
 * The store cannot finish an order it is preparing (an item ran out, it
 * has to close): it says why, and the customer is told.
 */
async function storeCancelStoreOrder({ io, storeUserId, storeOrderId, reason }) {
  const updated = await endStoreOrder(
    { _id: storeOrderId, storeUserId, status: 'preparing' },
    { by: 'store', reason },
  );
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    // The customer's own type: it opens their order, not the store's
    // orders (audit 2026-12-10).
    type: 'store_order_cancelled_customer',
    title: `${store?.name || 'المتجر'} اعتذر عن إكمال طلبك`,
    body: `السبب: ${reason}. يمكنك الطلب من متجر آخر.`.slice(0, 300),
  });
  return updated;
}

/**
 * The team cancels an order still with the store (waiting for its price,
 * the customer's answer, or being prepared), from the dashboard. Both sides
 * are told why.
 */
async function adminCancelStoreOrder({ io, storeOrderId, reason }) {
  const updated = await endStoreOrder(
    { _id: storeOrderId, status: { $in: ['pending', 'priced', 'preparing'] } },
    { by: 'admin', reason },
  );
  if (!updated) return null;
  emitChanged(io, updated);
  const body = `السبب: ${reason}`.slice(0, 300);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_cancelled_customer',
    title: 'ألغت إدارة سويفورا طلبك من المتجر',
    body,
  });
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_cancelled',
    title: 'ألغت إدارة سويفورا طلباً لديك',
    body,
  });
  return updated;
}

/**
 * The customer's open order at [storeId], or null (the owner, 2026-12-08):
 * one at a time per store, so a forgotten item is written in the order's
 * chat and one driver delivers it all with one code. Open is: with the
 * store (pending, priced, preparing), or ready and not yet delivered, with
 * neither the delivery cancelled or ended nor the goods coming back; a
 * pickup («استلام من المحل») until the store closed it.
 * Orders nobody answered in time are ended first.
 */
async function openStoreOrderOf(customerId, storeId, { io = null } = {}) {
  await expireStoreOrders({ io, match: { customerId, storeId } });
  const rows = await StoreOrder.find({
    customerId,
    storeId,
    $or: [
      { status: { $in: ['pending', 'priced', 'preparing'] } },
      { status: 'ready', deliveryClosedAt: null, returnStartedAt: null },
    ],
  }).select('_id status orderId fulfillment').sort({ createdAt: -1 }).lean();
  for (const row of rows) {
    // A pickup or the store's own delivery has no delivery order: ready
    // and not closed is open.
    if (row.status !== 'ready' || closedByStore(row)) return row;
    const order = row.orderId ? await Order.findById(row.orderId).select('status').lean() : null;
    if (order && !['completed', 'cancelled', 'expired'].includes(order.status)) return row;
  }
  return null;
}

/**
 * The store's price change waiting for the customer, or null: a new price
 * written after the customer agreed, for 30 minutes.
 */
function pendingPriceChange(storeOrder, now = new Date()) {
  if (storeOrder.status !== 'preparing' || storeOrder.pendingGoodsPrice == null || !storeOrder.pendingPriceAt) {
    return null;
  }
  const expiresAt = new Date(new Date(storeOrder.pendingPriceAt).getTime() + CUSTOMER_ANSWER_MINUTES * MINUTE);
  if (expiresAt <= now) return null;
  return {
    goodsPrice: storeOrder.pendingGoodsPrice,
    note: storeOrder.pendingPriceNote || '',
    requestedAt: storeOrder.pendingPriceAt,
    expiresAt,
  };
}

/** A price change still waiting for the customer blocks "جاهز للتسليم". */
function noPendingPriceChange(now = new Date()) {
  return {
    $or: [
      { pendingGoodsPrice: null },
      { pendingPriceAt: { $lte: new Date(now.getTime() - CUSTOMER_ANSWER_MINUTES * MINUTE) } },
    ],
  };
}

/**
 * The store changes its price (the owner, 2026-12-08), for what the
 * customer added in the chat, say, until it presses "جاهز للتسليم".
 * Before the customer agreed (priced) the new price replaces the old one
 * and the customer's 30 minutes start again. Once agreed (preparing) it
 * waits for the customer's yes (answerStoreOrderPriceChange); a newer
 * change replaces one still waiting. Returns the order, { samePrice: true }
 * when nothing would change, or null when the order is not in either step.
 */
async function changeStoreOrderPrice({ io, storeUserId, storeOrderId, goodsPrice, note = '' }) {
  await expireStoreOrders({ io, match: { _id: storeOrderId } });
  const current = await StoreOrder.findOne({
    _id: storeOrderId,
    storeUserId,
    status: { $in: ['priced', 'preparing'] },
  }).lean();
  if (!current) return null;
  if (goodsPrice === current.goodsPrice) return { samePrice: true };
  const now = new Date();
  const updated = current.status === 'priced'
    ? await StoreOrder.findOneAndUpdate(
      { _id: current._id, storeUserId, status: 'priced', goodsPrice: current.goodsPrice },
      { $set: { goodsPrice, pricedAt: now, previousGoodsPrice: current.goodsPrice, priceNote: note } },
      { returnDocument: 'after' },
    ).lean()
    : await StoreOrder.findOneAndUpdate(
      { _id: current._id, storeUserId, status: 'preparing' },
      { $set: { pendingGoodsPrice: goodsPrice, pendingPriceNote: note, pendingPriceAt: now } },
      { returnDocument: 'after' },
    ).lean();
  if (!updated) return null;

  const store = await Store.findById(updated.storeId).select('name').lean();
  const storeName = store?.name || 'المتجر';
  const change = `من ${priceText(current.goodsPrice)} إلى ${priceText(goodsPrice)} ₪${note ? ` (${note})` : ''}`;
  emitChanged(io, updated);
  notify(io, current.status === 'priced' ? {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_priced',
    title: `${storeName} عدّل السعر`,
    body: `${change}. وافق على السعر ليبدأ المتجر بالتحضير.`,
  } : {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_price_change',
    title: `${storeName} غيّر السعر مرة أخرى`,
    body: `${change}. وافق على السعر الجديد أو ناقشه مع المتجر خلال ${CUSTOMER_ANSWER_MINUTES} دقيقة، وإلا بقي السعر المتفق عليه.`,
  });
  return updated;
}

/**
 * The customer answers the store's price change: [accept] takes the new
 * price (and the commission follows it), otherwise the agreed price stays
 * and the store goes on preparing. Null when there is no change waiting.
 */
async function answerStoreOrderPriceChange({ io, customerId, storeOrderId, accept, seenPrice = null }) {
  const now = new Date();
  const current = await StoreOrder.findOne({ _id: storeOrderId, customerId, status: 'preparing' }).lean();
  const change = current ? pendingPriceChange(current, now) : null;
  if (!change) return null;
  // The store wrote another price after the one on the customer's screen.
  if (accept && seenPrice != null && seenPrice !== change.goodsPrice) {
    return { priceChanged: true, order: current };
  }
  const set = accept
    ? { goodsPrice: change.goodsPrice, previousGoodsPrice: current.goodsPrice, priceNote: change.note }
    : {};
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: current._id, customerId, status: 'preparing', pendingPriceAt: current.pendingPriceAt },
    { $set: { ...set, pendingGoodsPrice: null, pendingPriceNote: '', pendingPriceAt: null } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  if (accept) await rebookStoreCommission(updated, { previousPrice: current.goodsPrice, now });
  emitChanged(io, updated);
  notify(io, accept ? {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_price_accepted',
    title: 'وافق الزبون على السعر الجديد',
    body: `السعر الآن ${priceText(updated.goodsPrice)} ₪. أكمل التحضير.`,
  } : {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_price_refused',
    title: 'رفض الزبون تعديل السعر',
    body: `يبقى السعر ${priceText(updated.goodsPrice)} ₪. أكمل تحضير الطلب كما اتُّفق عليه.`,
  });
  return updated;
}

/**
 * The customer would rather cancel than pay the store's new price (the
 * owner, 2026-12-10: "accept" or "discuss in the chat"; from the chat,
 * "accept" or "cancel the order"). Only while that change waits for their
 * answer. The commission booked at the first agreement is taken off (given
 * back if the store already paid it). Null when there is no change waiting.
 */
async function cancelStoreOrderOverPriceChange({ io, customerId, storeOrderId }) {
  const now = new Date();
  const current = await StoreOrder.findOne({ _id: storeOrderId, customerId, status: 'preparing' }).lean();
  if (!current || !pendingPriceChange(current, now)) return null;
  const updated = await endStoreOrder(
    { _id: current._id, customerId, status: 'preparing', pendingPriceAt: current.pendingPriceAt },
    { by: 'customer', reason: 'ألغى الزبون الطلب بعد تعديل السعر' },
  );
  if (!updated) return null;
  emitChanged(io, updated);
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_cancelled',
    title: 'ألغى الزبون الطلب بعد تعديل السعر',
    body: `لم يوافق على ${priceText(current.pendingGoodsPrice)} ₪: ${updated.description}`.slice(0, 300),
  });
  return updated;
}

/** What the customer of a ready pickup is told: where to go and what to pay. */
function pickupReadyBody(storeOrder, storeName) {
  const goods = Number(storeOrder.goodsPrice) || 0;
  const fee = Number(storeOrder.insuranceFee) > 0 ? Number(storeOrder.insuranceFee) : 0;
  const debt = Number(storeOrder.debtCharge) > 0 ? Number(storeOrder.debtCharge) : 0;
  const total = Math.round((goods + fee + debt) * 100) / 100;
  return `طلبك من ${storeName} جاهز. استلمه من المحل وادفع للمتجر ${priceText(total)} ₪ (ثمن البضاعة ${priceText(goods)} ₪${fee > 0 ? ` + تأمين ${priceText(fee)} ₪` : ''}${debt > 0 ? ` + دين تأمين سابق ${priceText(debt)} ₪` : ''}).`.slice(0, 300);
}

/** What the customer of the store's own delivery is told when it leaves. */
function storeDeliveryReadyBody(storeOrder, storeName) {
  const goods = Number(storeOrder.goodsPrice) || 0;
  const delivery = Number(storeOrder.storeDeliveryFee) > 0 ? Number(storeOrder.storeDeliveryFee) : 0;
  const fee = Number(storeOrder.insuranceFee) > 0 ? Number(storeOrder.insuranceFee) : 0;
  const debt = Number(storeOrder.debtCharge) > 0 ? Number(storeOrder.debtCharge) : 0;
  const total = Math.round((goods + delivery + fee + debt) * 100) / 100;
  return `${storeName} طالع يوصّلك طلبك. جهّز ${priceText(total)} ₪ تدفعها للمتجر لما يوصلك.`.slice(0, 300);
}

/**
 * The store presses "جاهز للتسليم": its part is over. In one transaction
 * the store order becomes ready and the delivery order is made; then the
 * drivers are told about it and the customer is notified.
 *
 * A pickup («استلام من المحل») only becomes ready and the customer is told
 * to come: no delivery order, no hand-over code, no driver. [pickupApp]:
 * the store's app knows pickups; one that does not is answered
 * { pickupAppRequired: true } and nothing changes.
 */
async function markStoreOrderReady({ io, storeUserId, storeOrderId, pickupApp = false, ownDeliveryApp = false }) {
  const current = await StoreOrder.findOne({ _id: storeOrderId, storeUserId, status: 'preparing' }).lean();
  if (!current) return null;
  // The delivery order carries the price: not while the customer has not
  // answered the store's new one.
  if (pendingPriceChange(current)) return { priceChangePending: true };
  if (closedByStore(current)) {
    // An app from before «استلام من المحل» (or «بوصّلها أنا») would say
    // "sent to the drivers".
    if (isPickup(current) && !pickupApp) return { pickupAppRequired: true };
    if (isStoreDelivery(current) && !ownDeliveryApp) return { ownDeliveryAppRequired: true };
    const readyAt = new Date();
    const updated = await StoreOrder.findOneAndUpdate(
      {
        _id: current._id,
        storeUserId,
        status: 'preparing',
        fulfillment: current.fulfillment,
        goodsPrice: current.goodsPrice,
        ...noPendingPriceChange(readyAt),
      },
      {
        $set: {
          status: 'ready',
          readyAt,
          // A change the customer never answered is over.
          pendingGoodsPrice: null,
          pendingPriceNote: '',
          pendingPriceAt: null,
        },
      },
      { returnDocument: 'after' },
    ).lean();
    // The customer or a second tap got there first.
    if (!updated) return null;
    // The order is ready: both apps reload it and the customer is told,
    // whatever happens to the read of the store's name.
    emitChanged(io, updated);
    const pickupStore = await Store.findById(updated.storeId).select('name').lean().catch(() => null);
    // Never 'store_order_ready': the apps open the delivery offers for it.
    notify(io, isStoreDelivery(updated) ? {
      userId: updated.customerId,
      storeOrder: updated,
      type: 'store_delivery_on_way',
      title: 'طلبك طلع للتوصيل',
      body: storeDeliveryReadyBody(updated, pickupStore?.name || 'المتجر'),
    } : {
      userId: updated.customerId,
      storeOrder: updated,
      type: 'store_pickup_ready',
      title: 'طلبك جاهز للاستلام',
      body: pickupReadyBody(updated, pickupStore?.name || 'المتجر'),
    });
    return { storeOrder: updated, order: null };
  }
  const [store, customer] = await Promise.all([
    Store.findById(current.storeId).lean(),
    User.findById(current.customerId).select('area governorate demoKitId').lean(),
  ]);
  if (!store || !customer) return null;
  const fields = await deliveryOrderFields(current, store, customer);

  const result = await executeTransaction({
    startSession: () => StoreOrder.startSession(),
    work: async (session) => {
      const readyAt = new Date();
      const [order] = await Order.create([{ ...fields, createdAt: readyAt }], { session });
      const updated = await StoreOrder.findOneAndUpdate(
        { _id: current._id, storeUserId, status: 'preparing', goodsPrice: current.goodsPrice, ...noPendingPriceChange(readyAt) },
        {
          $set: {
            status: 'ready',
            readyAt,
            orderId: order._id,
            handoverCode: newHandoverCode(),
            // A change the customer never answered is over.
            pendingGoodsPrice: null,
            pendingPriceNote: '',
            pendingPriceAt: null,
          },
        },
        { returnDocument: 'after', session },
      ).lean();
      // The customer or a second tap got there first: nothing is made.
      if (!updated) throw Object.assign(new Error('store order moved on'), { storeOrderMoved: true });
      return { order, storeOrder: updated };
    },
  }).catch((error) => {
    if (error?.storeOrderMoved) return null;
    throw error;
  });
  if (!result) return null;

  const { order, storeOrder } = result;
  await recordActivity({
    type: 'order_created',
    at: order.createdAt,
    by: 'customer',
    orderId: order._id,
    customerId: order.customerId,
    meta: { orderType: order.type, area: order.area, governorate: order.governorate, storeOrderId: String(storeOrder._id) },
  });
  announceOrderToDrivers(io, order).catch((error) => {
    console.error('Store order announcement failed:', error.message);
  });
  emitChanged(io, storeOrder);
  notify(io, {
    userId: storeOrder.customerId,
    storeOrder,
    orderId: order._id,
    type: 'store_order_ready',
    title: 'طلبيتك جاهزة للتسليم',
    body: `أرسلناها للسائقين، وستصلك عروضهم للتوصيل من ${store.name}.`,
  });
  return { storeOrder, order };
}

module.exports = {
  CUSTOMER_ANSWER_MINUTES,
  STORE_ANSWER_MINUTES,
  answerDeadline,
  expireStoreOrders,
  MAX_DESCRIPTION,
  MAX_GOODS_PRICE,
  MAX_LOCATION,
  MAX_PRICE_NOTE,
  MAX_REFUSE_REASON,
  adminCancelStoreOrder,
  agreeToStoreOrder,
  answerStoreOrderPriceChange,
  cancelStoreOrder,
  cancelStoreOrderOverPriceChange,
  cancelStoreOrdersOfDeletedCustomer,
  storeCancelStoreOrder,
  changeStoreOrderPrice,
  deliveryOrderFields,
  emitChanged,
  goodsPriceOf,
  markStoreOrderReady,
  PREP_MINUTES,
  prepMinutesOf,
  readyBy,
  typicalPrep,
  notify,
  openStoreOrderOf,
  pendingPriceChange,
  priceStoreOrder,
  priceText,
  refuseStoreOrder,
};
