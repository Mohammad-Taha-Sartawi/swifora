// How a ready «استلام من المحل» order ends (docs/stores/self-pickup-spec.md).
// The store pressed "جاهز" and the customer was told to come
// (storeOrders.markStoreOrderReady); then one of:
//   - «تم التسليم» (handOverPickup): sold. The customer's insurance fee
//     becomes credit, and a debt part the store took in cash is paid off
//     the customer and owed by the store;
//   - «الزبون ما إجا» (pickupNoShow), from an hour after ready: not sold.
//     The store's commission and insurance line and the customer's held
//     fee are voided; the debt stays on the customer;
//   - the team cancels it from the dashboard (cancelReadyPickupByAdmin), or
//     nobody closes it for 24 hours (runPickupSweep): not sold, as above.
//
// Each ending is one conditional update on the open pickup, inside the
// transaction that writes its ledgers, so two taps (or two endings at
// once) can never both win.
//
// The store's own delivery («بوصّلها أنا», the owner 2026-12-25) ends the
// same ways: «تم التسليم» at the customer's door, «الزبون ما استلم» (at
// once, not after an hour; a case is opened for the team, as when a
// driver's customer refuses), the team, or the 24-hour close.
//
// Required only by routes/storeOrders.js, routes/adminStores.js and
// index.js: the services it uses must not require it back.
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const { executeTransaction } = require('./transaction');
const { emitChanged, notify } = require('./storeOrders');
const { openCaseFromStoreDelivery, settlePickedUpStoreOrder, voidStoreOrderFee } = require('./insurance');
const { ordersWithOwedLines, voidStoreCommission } = require('./storeBilling');
const {
  PICKUP_AUTO_CLOSE_MS,
  PICKUP_AUTO_CLOSE_REASON,
  PICKUP_NO_SHOW_MS,
  PICKUP_NO_SHOW_REASON,
  PICKUP_VOID_REPAIR_MS,
  CLOSED_BY_STORE,
  isStoreDelivery,
  noShowAllowedAt,
  openPickupFilter,
} = require('./storePickup');

// «الزبون ما استلم» on the store's own delivery.
const STORE_DELIVERY_NOT_RECEIVED_REASON = 'الزبون لم يستلم الطلب من المتجر عند التوصيل';

const SWEEP_BATCH = 100;

// Once an ending is committed nothing may throw before both apps reload and
// the customer is told: the order is closed, and a second press gets 409.
// So the store's name, for the texts, comes from a read that cannot throw.
const storeNameOf = async (storeId) => {
  try {
    return (await Store.findById(storeId).select('name').lean())?.name || 'المتجر';
  } catch (_) {
    return 'المتجر';
  }
};

/**
 * The store presses «تم التسليم»: the customer took the order and paid for
 * it. Closed as sold, and the insurance is settled in the same transaction
 * (insurance.settlePickedUpStoreOrder). Returns the store order, or null
 * when it is not an open pickup of this store (handed over already, the
 * customer did not come, cancelled, a delivery). Final: no undo.
 */
async function handOverPickup({ io, storeUserId, storeOrderId, now = new Date() }) {
  const storeOrder = await executeTransaction({
    startSession: () => StoreOrder.startSession(),
    work: async (session) => {
      // The claim: one conditional update. A second tap, or «الزبون ما إجا»
      // at the same moment, finds deliveryClosedAt set and gets null.
      const updated = await StoreOrder.findOneAndUpdate(
        { _id: storeOrderId, storeUserId, ...openPickupFilter() },
        { $set: { handedOverAt: now, deliveredAt: now, deliveryClosedAt: now } },
        { returnDocument: 'after', session },
      ).lean();
      if (!updated) return null;
      await settlePickedUpStoreOrder(updated, { session, now });
      return updated;
    },
  });
  if (!storeOrder) return null;
  emitChanged(io, storeOrder);
  const storeName = await storeNameOf(storeOrder.storeId);
  notify(io, {
    userId: storeOrder.customerId,
    storeOrder,
    type: 'store_pickup_done',
    title: 'تم تسليم طلبك',
    body: isStoreDelivery(storeOrder)
      ? `وصلك طلبك من ${storeName}. شكراً لك، ويمكنك تقييم المتجر.`
      : `استلمت طلبك من ${storeName}. شكراً لك، ويمكنك تقييم المتجر.`,
  });
  return storeOrder;
}

/**
 * The single path that ends an open pickup as not sold: cancelled by [by]
 * for [reason], the customer's held fee voided with it, then the store's
 * commission and insurance line taken off ([voidReason]). [match] says
 * which order (and what else must hold). Returns it, or null when it is
 * not an open pickup any more.
 */
async function closePickupUnsold({
  match, by, reason, noShow = false, voidReason, keepCustomerFee = false, now = new Date(),
}) {
  const updated = await executeTransaction({
    startSession: () => StoreOrder.startSession(),
    work: async (session) => {
      const row = await StoreOrder.findOneAndUpdate(
        { ...match, ...openPickupFilter() },
        {
          $set: {
            status: 'cancelled',
            cancelledAt: now,
            cancelledBy: by,
            cancelReason: reason,
            deliveryClosedAt: now,
            ...(noShow ? { noShowAt: now } : {}),
          },
        },
        { returnDocument: 'after', session },
      ).lean();
      if (!row) return null;
      // [keepCustomerFee]: a case decides what happens to it (insurance.js).
      if (!keepCustomerFee) await voidStoreOrderFee(row._id, { session, now });
      return row;
    },
  });
  // As endStoreOrder does: after the commit. Voids the commission AND the
  // store's insurance line (or credits them back when an invoice already
  // settled them). It must not stop the caller: the order IS closed, so the
  // sockets and the customer's notification still have to go. What did not
  // get voided here is voided by the sweep's repair step (runPickupSweep).
  if (updated && updated.agreedAt) {
    try {
      await voidStoreCommission(updated._id, voidReason, { now });
    } catch (error) {
      console.error('Pickup store void failed:', error.message);
    }
  }
  return updated;
}

/** Why a pickup closed as not sold had its store lines voided. */
const voidReasonOf = (row) => {
  if (row.noShowAt) return isStoreDelivery(row) ? 'store_delivery_not_received' : 'pickup_no_show';
  return row.cancelReason === PICKUP_AUTO_CLOSE_REASON ? 'pickup_unconfirmed' : 'admin_cancelled';
};

/**
 * The store presses «الزبون ما إجا»: allowed from an hour after ready (the
 * server's clock, checked here and again inside the update itself). The
 * order is cancelled by the store and nothing is charged to anyone. Returns
 * the store order, { tooEarly: true, allowedAt } before the hour, or null
 * when it is not an open pickup of this store.
 */
async function pickupNoShow({ io, storeUserId, storeOrderId, now = new Date() }) {
  const current = await StoreOrder.findOne({ _id: storeOrderId, storeUserId, ...openPickupFilter() })
    .select('readyAt fulfillment').lean();
  if (!current) return null;
  const allowedAt = noShowAllowedAt(current);
  if (!allowedAt || allowedAt > now) return { tooEarly: true, allowedAt };
  // «الزبون ما استلم» on the store's own delivery: allowed at once, and the
  // team decides about the customer's insurance (a case, as with a driver).
  const own = isStoreDelivery(current);
  const wait = own ? 0 : PICKUP_NO_SHOW_MS;
  const updated = await closePickupUnsold({
    match: {
      _id: storeOrderId,
      storeUserId,
      fulfillment: current.fulfillment,
      readyAt: { $lte: new Date(now.getTime() - wait) },
    },
    by: 'store',
    reason: own ? STORE_DELIVERY_NOT_RECEIVED_REASON : PICKUP_NO_SHOW_REASON,
    noShow: true,
    voidReason: own ? 'store_delivery_not_received' : 'pickup_no_show',
    keepCustomerFee: own,
    now,
  });
  if (!updated) return null;
  emitChanged(io, updated);
  const storeName = await storeNameOf(updated.storeId);
  if (own) {
    const insuranceCase = await openCaseFromStoreDelivery({ storeOrder: updated, now });
    // No case (the insurance is off): the held fee goes, as on a pickup.
    // A case shows on the dashboard's «قضايا التأمين», as a driver's does.
    if (!insuranceCase) {
      await voidStoreOrderFee(updated._id, { now }).catch((error) => {
        console.error('Store delivery fee void failed:', error.message);
      });
    }
    notify(io, {
      userId: updated.customerId,
      storeOrder: updated,
      type: 'store_pickup_no_show',
      title: 'أُلغي طلبك لأنك لم تستلمه',
      body: `وصل ${storeName} لتوصيل طلبك وقال إنك لم تستلمه، فأُلغي. إن كان في خطأ تواصل مع الدعم.`,
    });
    return updated;
  }
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_pickup_no_show',
    title: 'أُلغي طلبك لأنك لم تستلمه',
    body: `انتظرك ${storeName} أكثر من ساعة بعد جاهزية الطلب ولم تحضر لاستلامه، فأُلغي.`,
  });
  return updated;
}

/**
 * The team cancels a pickup waiting for the customer, from the dashboard
 * (storeOrders.adminCancelStoreOrder ends one still with the store): not
 * sold, as when the customer did not come, and both sides are told why.
 * Returns the store order, or null when it is not an open pickup (a
 * handed-over one cannot be cancelled).
 */
async function cancelReadyPickupByAdmin({ io, storeOrderId, reason, now = new Date() }) {
  const updated = await closePickupUnsold({
    match: { _id: storeOrderId },
    by: 'admin',
    reason,
    voidReason: 'admin_cancelled',
    now,
  });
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
 * A pickup the store tried to make ready from an old app: the team is told,
 * once per order. Never throws.
 */
async function alertPickupOnOldApp(storeOrderId, { now = new Date() } = {}) {
  try {
    const first = await StoreOrder.updateOne(
      { _id: storeOrderId, fulfillment: 'pickup', status: 'preparing', pickupOldAppAlertAt: null },
      { $set: { pickupOldAppAlertAt: now } },
    );
    if (first.modifiedCount === 1) {
      // Late require, as storeHandover.js does.
      const { alertAdmins } = require('./adminAlerts');
      alertAdmins('store-pickup-old-app');
    }
  } catch (error) {
    console.error('Pickup old-app alert failed:', error.message);
  }
}

/**
 * Step 0 of the sweep: a pickup closed as not sold in the last 48 hours
 * that still has a commission or an insurance line the store owes (the void
 * runs after the commit, so a failure or a restart in between leaves them).
 * It only finishes what the ending already decided; nobody is told again.
 */
async function repairUnsoldPickupVoids(now) {
  const closed = await StoreOrder.find({
    status: 'cancelled',
    fulfillment: { $in: [...CLOSED_BY_STORE] },
    agreedAt: { $ne: null },
    deliveryClosedAt: { $gte: new Date(now.getTime() - PICKUP_VOID_REPAIR_MS) },
  }).select('_id noShowAt cancelReason fulfillment').lean();
  if (closed.length === 0) return 0;
  const owed = new Set(await ordersWithOwedLines(closed.map((row) => row._id)));
  let repaired = 0;
  for (const row of closed) {
    if (!owed.has(String(row._id))) continue;
    try {
      await voidStoreCommission(row._id, voidReasonOf(row), { now });
      repaired += 1;
    } catch (error) {
      console.error('Pickup store void repair failed:', error.message);
    }
  }
  return repaired;
}

/**
 * Step 1 of the sweep: the store is reminded, once per order, when
 * «الزبون ما إجا» becomes available. No money moves.
 */
async function remindStoresOfWaitingPickups(io, now) {
  const due = await StoreOrder.find({
    ...openPickupFilter(),
    pickupReminderAt: null,
    readyAt: { $lte: new Date(now.getTime() - PICKUP_NO_SHOW_MS) },
  }).select('_id').limit(SWEEP_BATCH).lean();
  let reminded = 0;
  for (const row of due) {
    const storeOrder = await StoreOrder.findOneAndUpdate(
      { _id: row._id, ...openPickupFilter(), pickupReminderAt: null },
      { $set: { pickupReminderAt: now } },
      { returnDocument: 'after' },
    ).lean();
    if (!storeOrder) continue;
    reminded += 1;
    emitChanged(io, storeOrder);
    notify(io, {
      userId: storeOrder.storeUserId,
      storeOrder,
      // Its own type for the store's own delivery: its app opens that tab.
      type: isStoreDelivery(storeOrder) ? 'store_own_delivery_waiting' : 'store_pickup_waiting',
      title: isStoreDelivery(storeOrder) ? 'طلب توصيل لسا مش مسكّر' : 'الزبون لم يستلم طلبه بعد',
      body: isStoreDelivery(storeOrder)
        ? 'مرّت ساعة وإنت طالع توصّل الطلب. إن وصّلته اضغط «تم التسليم»، وإن ما استلمه الزبون اضغط «الزبون ما استلم».'
        : 'مرّت ساعة على جاهزية طلب استلام من المحل. إن استلمه الزبون اضغط «تم التسليم»، وإن لم يأتِ اضغط «الزبون ما إجا».',
    });
  }
  return reminded;
}

/**
 * Step 2 of the sweep: a pickup nobody closed [autoCloseMs] after ready is
 * closed by the server as not sold (nothing is charged to anyone). Both
 * sides are told to contact support if the goods were in fact handed over,
 * and the team is alerted once per run.
 */
async function closeUnconfirmedPickups(io, now, autoCloseMs) {
  const readyBefore = new Date(now.getTime() - autoCloseMs);
  const due = await StoreOrder.find({ ...openPickupFilter(), readyAt: { $lte: readyBefore } })
    .select('_id').limit(SWEEP_BATCH).lean();
  let closed = 0;
  for (const row of due) {
    try {
      const updated = await closePickupUnsold({
        match: { _id: row._id, readyAt: { $lte: readyBefore } },
        by: 'admin',
        reason: PICKUP_AUTO_CLOSE_REASON,
        voidReason: 'pickup_unconfirmed',
        now,
      });
      if (!updated) continue;
      closed += 1;
      emitChanged(io, updated);
      const storeName = await storeNameOf(updated.storeId);
      notify(io, {
        userId: updated.customerId,
        storeOrder: updated,
        type: 'store_order_cancelled_customer',
        title: `أُغلق طلبك من ${storeName}`,
        body: 'لم يؤكّد المتجر تسليم الطلب خلال 24 ساعة فأُغلق. إن كنت استلمته أو دفعت شيئاً فتواصل مع الدعم.',
      });
      const own = isStoreDelivery(updated);
      notify(io, {
        userId: updated.storeUserId,
        storeOrder: updated,
        type: 'store_order_cancelled',
        title: own ? 'أُغلق طلب توصيل لم تؤكّد تسليمه' : 'أُغلق طلب استلام لم تؤكّد تسليمه',
        body: own
          ? 'مرّت 24 ساعة على خروج الطلب للتوصيل بدون «تم التسليم» أو «الزبون ما استلم»، فأُغلق ولم تُحسب عمولته. إن كنت سلّمته للزبون فتواصل مع الدعم.'
          : 'مرّت 24 ساعة على جاهزية الطلب بدون «تم التسليم» أو «الزبون ما إجا»، فأُغلق ولم تُحسب عمولته. إن كنت سلّمته للزبون فتواصل مع الدعم.',
      });
    } catch (error) {
      // One that failed stays open for the next run; the others still close.
      console.error('Pickup automatic close failed:', error.message);
    }
  }
  if (closed > 0) {
    // Late require, as storeHandover.js does.
    const { alertAdmins } = require('./adminAlerts');
    alertAdmins('store-pickup-unconfirmed');
  }
  return closed;
}

/**
 * The pickups' part of the 30-second sweep (index.js), three steps in this
 * order, each on its own (one that fails is logged, the others still run):
 * the repair of a store-side void that did not finish, the store's reminder
 * after an hour, and the automatic close after [autoCloseMs] (not > 0: no
 * automatic close). Returns { repaired, reminded, closed }.
 */
async function runPickupSweep({ io = null, now = new Date(), autoCloseMs = PICKUP_AUTO_CLOSE_MS } = {}) {
  const result = { repaired: 0, reminded: 0, closed: 0 };
  try {
    result.repaired = await repairUnsoldPickupVoids(now);
  } catch (error) {
    console.error('Pickup sweep, void repair failed:', error.message);
  }
  try {
    result.reminded = await remindStoresOfWaitingPickups(io, now);
  } catch (error) {
    console.error('Pickup sweep, store reminder failed:', error.message);
  }
  try {
    if (autoCloseMs > 0) result.closed = await closeUnconfirmedPickups(io, now, autoCloseMs);
  } catch (error) {
    console.error('Pickup sweep, automatic close failed:', error.message);
  }
  return result;
}

module.exports = {
  alertPickupOnOldApp,
  cancelReadyPickupByAdmin,
  handOverPickup,
  pickupNoShow,
  runPickupSweep,
};
