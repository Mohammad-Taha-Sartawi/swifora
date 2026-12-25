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
const { feeFor } = require('./insurance');
const { CUSTOMER_DELETED_REASON } = require('./orderState');
const { priceChangeAsked, priceChangeAnswered, priceChangeDropped } = require('./orderPriceHistory');
const { closedByStore, isPickup, isStoreDelivery } = require('./storePickup');
const {
  customerMinutesOf,
  customerTimeOver,
  minutesText,
  storeMinutesOf,
  storeOrderTimes,
  storeTimeOver,
  waitStart,
} = require('./storeOrderTimes');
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
// How long each side has to answer (owner decision 2026-12-07): the store to
// price or refuse a new order (10 minutes unless the owner set another), the
// customer to agree to the price (30): services/storeOrderTimes.js. Then the
// order ends as "expired" and both are told. Once the customer agreed there
// is no limit: the store is preparing it.
const MINUTE = 60 * 1000;
const EXPIRE_BATCH = 200;

/** A goods price rounded to agorot, or null when it is not a valid one. */
function goodsPriceOf(value) {
  const price = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  if (typeof price !== 'number' || !Number.isFinite(price)) return null;
  const rounded = Math.round(price * 100) / 100;
  return rounded > 0 && rounded <= MAX_GOODS_PRICE ? rounded : null;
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

function notify(io, { userId, storeOrder, orderId, type, notice, parts }) {
  return createUserNotification({
    io,
    userId,
    // A store order's notification carries the store order's id; once it is
    // ready, the delivery order's (the customer opens its offers).
    orderId: orderId || storeOrder._id,
    type,
    notice,
    parts,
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
    await arabicAreaName(store.area, { governorate: governorateKey(store) }),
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
    return new Date(waitStart(storeOrder, storeOrder.createdAt) + storeMinutesOf(storeOrder) * MINUTE);
  }
  if (storeOrder.status === 'priced' && storeOrder.pricedAt) {
    return new Date(waitStart(storeOrder, storeOrder.pricedAt) + customerMinutesOf(storeOrder) * MINUTE);
  }
  return null;
}

/**
 * Ends the store orders nobody answered in time (all of them, or those
 * matching [match]): a new order the store did not price or refuse within
 * its minutes, a priced one the customer did not agree to within theirs.
 * Each is one conditional update, so an answer that arrives first wins, and
 * so does a new price: its time starts again. Both sides are told. Returns
 * how many ended.
 */
async function expireStoreOrders({ io = null, now = new Date(), match = {} } = {}) {
  const due = await StoreOrder.find({
    ...match,
    $or: [
      { status: 'pending', ...storeTimeOver(now) },
      { status: 'priced', ...customerTimeOver('pricedAt', now) },
    ],
  }).select('_id status pricedAt').limit(EXPIRE_BATCH).lean();
  let ended = 0;
  for (const row of due) {
    const waitingFor = row.status === 'pending' ? 'store' : 'customer';
    const updated = await StoreOrder.findOneAndUpdate(
      { _id: row._id, status: row.status, pricedAt: row.pricedAt ?? null },
      { $set: { status: 'expired', expiredAt: now, expiredWaitingFor: waitingFor } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) continue;
    ended += 1;
    const store = await Store.findById(updated.storeId).select('name').lean();
    const parts = {
      المتجر: store?.name || 'المتجر',
      الطلبية: updated.description.slice(0, 200),
      المدة: minutesText(waitingFor === 'store' ? storeMinutesOf(updated) : customerMinutesOf(updated)),
    };
    emitChanged(io, updated);
    if (waitingFor === 'store') {
      notify(io, {
        userId: updated.customerId,
        storeOrder: updated,
        type: 'store_order_expired',
        notice: 'store_no_answer_customer',
        parts,
      });
      notify(io, {
        userId: updated.storeUserId,
        storeOrder: updated,
        type: 'store_order_expired_store',
        notice: 'store_missed_order',
        parts,
      });
    } else {
      notify(io, {
        userId: updated.customerId,
        storeOrder: updated,
        type: 'store_order_expired',
        notice: 'price_not_agreed_customer',
        parts,
      });
      notify(io, {
        userId: updated.storeUserId,
        storeOrder: updated,
        type: 'store_order_expired_store',
        notice: 'store_price_not_agreed',
        parts,
      });
    }
  }
  return ended;
}

/** The customer's notice of the store's first price: what it is made of. */
function pricedNotice({ goodsPrice, insuranceFee, fulfillment, storeDeliveryFee }, storeName) {
  const parts = { المتجر: storeName, السعر: priceText(goodsPrice) };
  const insured = insuranceFee > 0;
  if (isStoreDelivery({ fulfillment })) {
    return {
      notice: 'store_priced_own',
      parts: { ...parts, التوصيل: priceText(storeDeliveryFee), تأمين: insured ? `وتأمين ${priceText(insuranceFee)} ₪` : '' },
    };
  }
  return {
    notice: insured ? 'store_priced_insured' : 'store_priced',
    parts: { ...parts, التأمين: insured ? priceText(insuranceFee) : '' },
  };
}

/**
 * The store presses "accept" and writes the goods price. [seenText]: the
 * order as it was read when the price was asked for (the dashboard sends it,
 * services/storeOrderByTeam.js): the customer may have changed it since.
 * [storeDeliveryFee] (a number): «بوصّلها أنا» (the owner, 2026-12-25), the
 * store delivers it itself for that price; the caller checked it may
 * (storePickup.js, ownDeliveryAvailableFor). Only a delivery becomes one.
 */
async function priceStoreOrder({
  io, storeUserId, storeOrderId, goodsPrice, prepMinutes = null, seenText = null, storeDeliveryFee = null,
}) {
  // Too late (the sweep has not run yet): it ends now, and the price is not taken.
  await expireStoreOrders({ io, match: { _id: storeOrderId } });
  // The insurance on top of it (services/insurance.js), fixed now.
  const asked = await StoreOrder.findById(storeOrderId).select('customerId storeUserId').lean();
  const { fee: insuranceFee } = await feeFor({ customerId: asked?.customerId, storeUserId });
  const { customerMinutes } = await storeOrderTimes();
  const own = storeDeliveryFee != null;
  const updated = await StoreOrder.findOneAndUpdate(
    {
      _id: storeOrderId,
      storeUserId,
      status: 'pending',
      ...(seenText === null ? {} : { description: seenText }),
      ...(own ? { fulfillment: { $in: ['delivery', null] }, storeDeliveryOk: true } : {}),
    },
    {
      $set: {
        status: 'priced',
        goodsPrice,
        insuranceFee,
        pricedAt: new Date(),
        customerAnswerMinutes: customerMinutes,
        prepMinutes,
        ...(own ? { fulfillment: 'store', storeDeliveryFee } : {}),
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_priced',
    ...pricedNotice(updated, store?.name || 'المتجر'),
  });
  return updated;
}

/** The store refuses a new order (before pricing it); [refusedBy] 'admin': the team, for it. */
async function refuseStoreOrder({ io, storeUserId, storeOrderId, reason = '', refusedBy = null }) {
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: storeOrderId, storeUserId, status: 'pending' },
    { $set: { status: 'refused', refuseReason: reason, refusedBy, refusedAt: new Date() } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_refused',
    notice: reason ? 'store_refused_why' : 'store_refused',
    parts: { المتجر: store?.name || 'المتجر', السبب: reason },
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
    notice: 'store_order_agreed',
    parts: { الطلبية: updated.description },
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
    notice: 'store_order_cancelled',
    parts: { الطلبية: updated.description },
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
          cancelReason: CUSTOMER_DELETED_REASON,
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
      notice: 'store_order_account_deleted',
      parts: { الطلبية: updated.description.slice(0, 250) },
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
  await priceChangeDropped({ kind: 'storeOrder', subject: updated._id, askedBy: updated.storeUserId });
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    // The customer's own type: it opens their order, not the store's
    // orders (audit 2026-12-10).
    type: 'store_order_cancelled_customer',
    notice: 'store_cancelled_customer',
    parts: { المتجر: store?.name || 'المتجر', السبب: reason },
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
  await priceChangeDropped({ kind: 'storeOrder', subject: updated._id, askedBy: updated.storeUserId });
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_cancelled_customer',
    notice: 'store_order_cancelled_by_team_customer',
    parts: { السبب: reason },
  });
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_cancelled',
    notice: 'store_order_cancelled_by_team',
    parts: { السبب: reason },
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
 * written after the customer agreed, for the minutes they have to answer.
 */
function pendingPriceChange(storeOrder, now = new Date()) {
  if (storeOrder.status !== 'preparing' || storeOrder.pendingGoodsPrice == null || !storeOrder.pendingPriceAt) {
    return null;
  }
  const expiresAt = new Date(new Date(storeOrder.pendingPriceAt).getTime() + customerMinutesOf(storeOrder) * MINUTE);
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
      customerTimeOver('pendingPriceAt', now),
    ],
  };
}

/**
 * The store changes its price (the owner, 2026-12-08), for what the
 * customer added in the chat, say, until it presses "جاهز للتسليم".
 * Before the customer agreed (priced) the new price replaces the old one
 * and the customer's minutes start again. Once agreed (preparing) it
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
  const { customerMinutes: customerAnswerMinutes } = await storeOrderTimes();
  const updated = current.status === 'priced'
    ? await StoreOrder.findOneAndUpdate(
      { _id: current._id, storeUserId, status: 'priced', goodsPrice: current.goodsPrice },
      { $set: { goodsPrice, pricedAt: now, customerAnswerMinutes, previousGoodsPrice: current.goodsPrice, priceNote: note } },
      { returnDocument: 'after' },
    ).lean()
    : await StoreOrder.findOneAndUpdate(
      { _id: current._id, storeUserId, status: 'preparing' },
      { $set: { pendingGoodsPrice: goodsPrice, pendingPriceNote: note, pendingPriceAt: now, customerAnswerMinutes } },
      { returnDocument: 'after' },
    ).lean();
  if (!updated) return null;
  await priceChangeAsked({
    kind: 'storeOrder',
    subject: updated._id,
    customerId: updated.customerId,
    stage: 'goods',
    askedBy: storeUserId,
    oldPrice: current.goodsPrice,
    newPrice: goodsPrice,
    note,
    askedAt: now,
    answerMinutes: customerAnswerMinutes,
    answer: current.status === 'priced' ? 'direct' : 'waiting',
  });

  const store = await Store.findById(updated.storeId).select('name').lean();
  const parts = {
    المتجر: store?.name || 'المتجر',
    السعر_القديم: priceText(current.goodsPrice),
    السعر: priceText(goodsPrice),
    ملاحظة: note ? `(${note})` : '',
    المدة: minutesText(customerAnswerMinutes),
  };
  emitChanged(io, updated);
  notify(io, current.status === 'priced' ? {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_priced',
    notice: 'store_repriced',
    parts,
  } : {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_price_change',
    notice: 'store_price_change',
    parts,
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
  await priceChangeAnswered({
    kind: 'storeOrder',
    subject: updated._id,
    askedAt: current.pendingPriceAt,
    answer: accept ? 'agreed' : 'refused',
  });
  if (accept) await rebookStoreCommission(updated, { previousPrice: current.goodsPrice, now });
  emitChanged(io, updated);
  notify(io, accept ? {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_price_accepted',
    notice: 'store_price_accepted',
    parts: { السعر: priceText(updated.goodsPrice) },
  } : {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_price_refused',
    notice: 'store_price_refused',
    parts: { السعر: priceText(updated.goodsPrice) },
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
  await priceChangeAnswered({
    kind: 'storeOrder', subject: updated._id, askedAt: current.pendingPriceAt, answer: 'cancelled',
  });
  emitChanged(io, updated);
  notify(io, {
    userId: updated.storeUserId,
    storeOrder: updated,
    type: 'store_order_cancelled',
    notice: 'store_order_cancelled_price',
    parts: { السعر: priceText(current.pendingGoodsPrice), الطلبية: updated.description },
  });
  return updated;
}

/** What the customer of a ready pickup is told: what to pay, and for what. */
function pickupPaysParts(storeOrder) {
  const goods = Number(storeOrder.goodsPrice) || 0;
  const fee = Number(storeOrder.insuranceFee) > 0 ? Number(storeOrder.insuranceFee) : 0;
  const debt = Number(storeOrder.debtCharge) > 0 ? Number(storeOrder.debtCharge) : 0;
  const total = Math.round((goods + fee + debt) * 100) / 100;
  return {
    المبلغ: priceText(total),
    تفاصيل_المبلغ: `(ثمن البضاعة ${priceText(goods)} ₪${fee > 0 ? ` + تأمين ${priceText(fee)} ₪` : ''}${debt > 0 ? ` + دين تأمين سابق ${priceText(debt)} ₪` : ''})`,
  };
}

/** What the customer pays the store that delivers the order itself, when it leaves. */
function storeDeliveryPays(storeOrder) {
  const goods = Number(storeOrder.goodsPrice) || 0;
  const delivery = Number(storeOrder.storeDeliveryFee) > 0 ? Number(storeOrder.storeDeliveryFee) : 0;
  const fee = Number(storeOrder.insuranceFee) > 0 ? Number(storeOrder.insuranceFee) : 0;
  const debt = Number(storeOrder.debtCharge) > 0 ? Number(storeOrder.debtCharge) : 0;
  return priceText(Math.round((goods + delivery + fee + debt) * 100) / 100);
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
  if (pendingPriceChange(current)) return { priceChangePending: true, atMost: minutesText(customerMinutesOf(current)) };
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
      notice: 'store_delivery_on_way',
      parts: { المتجر: pickupStore?.name || 'المتجر', المبلغ: storeDeliveryPays(updated) },
    } : {
      userId: updated.customerId,
      storeOrder: updated,
      type: 'store_pickup_ready',
      notice: 'pickup_ready',
      parts: { المتجر: pickupStore?.name || 'المتجر', ...pickupPaysParts(updated) },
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
    notice: 'store_order_ready',
    parts: { المتجر: store.name },
  });
  return { storeOrder, order };
}

module.exports = {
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
  readyBy,
  typicalPrep,
  notify,
  openStoreOrderOf,
  pendingPriceChange,
  priceStoreOrder,
  priceText,
  refuseStoreOrder,
};
