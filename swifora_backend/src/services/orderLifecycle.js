const { creditPaidCommission } = require('./commissionCredit');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const RejectedOrder = require('../models/RejectedOrder');
const User = require('../models/User');
const { executeTransaction } = require('./transaction');
const { ACCEPTABLE_OFFER_ORDER_STATES, canAcceptOfferRecord, nextProviderStatus } = require('./orderState');
const { bookedCommission, driverCommissionConfig, ownRateOf, planOf } = require('./commissionSettings');
const { recordActivity } = require('./accountActivity');
const { isFreeAt } = require('./freeMonth');
const { primaryPhoneOf, maskPhone } = require('./phoneNumbers');
const { CLEARED: priceChangeCleared, FORGOTTEN: priceChangesForgotten, noPendingOrderPriceChange } = require('./orderPriceChange');
const { priceChangeDropped } = require('./orderPriceHistory');
const { recordAcceptedFee, settleCompletedOrder } = require('./insurance');
const {
  providerVisibilityFilter,
  orderResponderFilter,
} = require('./orderVisibility');
const { driverVehicleFilter } = require('./vehicleMatch');
const { heldOutside } = require('./outsideRule');
const { driverStop, notStoppedFilter } = require('./driverStops');
const { TAKES_ORDERS_FIELDS, driverTakesOrders, offerStands } = require('./driverReach');
const { minutesAt, minutesFrom, orderTimes, unansweredFilter, unconfirmedSince } = require('./orderTimes');

const ACCEPTABLE_ORDER_STATUSES = ACCEPTABLE_OFFER_ORDER_STATES;
// Orders the dashboard may complete: the driver has the order (started or
// not), and the customer has not confirmed it.
const ADMIN_COMPLETABLE_STATUSES = Object.freeze(['accepted', 'fulfilling']);
// A driver whose offer is accepted takes no other order until the customer
// confirms delivery, or until 15 minutes after the driver starts the delivery
// (PROVIDER_ACCEPTANCE_BLOCK_MS). Before the delivery starts the hold has no
// 15-minute limit; PROVIDER_ACCEPTED_HOLD_MS only caps it so a forgotten,
// never-started order cannot lock a driver out for good.
const PROVIDER_ACCEPTANCE_BLOCK_MS = 15 * 60 * 1000;
const PROVIDER_ACCEPTED_HOLD_MS = 24 * 60 * 60 * 1000;
// Rejections that keep a driver away from an order: their own "reject".
// An offer that merely ran out (reason 'offer_expired') is kept for the
// driver's report but does not stop them offering again.
const BLOCKING_REJECTION = Object.freeze({ reason: { $ne: 'offer_expired' } });
// No waiting between two offers: a driver may send a price offer on every
// open order they see (owner decision). The cooldown mechanism stays in
// place, set to zero, so it can be brought back by changing this value.
const OFFER_COOLDOWN_MS = 0;
const CONFLICT_MESSAGES = {
  ORDER_NOT_AVAILABLE: 'The order is no longer available for this action.',
  OFFER_NOT_AVAILABLE: 'The offer is no longer available.',
  PROVIDER_BUSY: 'The provider is not currently available.',
  PROVIDER_TAKEN: 'The provider accepted another order and is no longer available. The offer has been cancelled.',
  PROVIDER_UNAVAILABLE: 'The provider is not receiving orders right now.',
  COMMISSION_FROZEN: 'The service is frozen until the due platform commission is paid.',
  OFFER_COOLDOWN: 'You cannot submit another offer yet.',
  INVALID_TRANSITION: 'The order cannot move to that status.',
  DELIVERY_STARTED: 'The driver has already started the delivery.',
  OFFER_PRICE_CHANGED: 'The driver changed the offer price. Check the new price before accepting.',
};

class LifecycleConflict extends Error {
  constructor(code, orderId, retryAfterSeconds) {
    super(CONFLICT_MESSAGES[code] || 'The operation conflicts with the current state.');
    this.name = 'LifecycleConflict';
    this.code = code;
    this.orderId = orderId?.toString();
    this.retryAfterSeconds = retryAfterSeconds;
    this.status = 409;
  }
}

function conflictResponse(error) {
  return {
    conflict: true,
    code: error.code,
    message: error.message,
    ...(error.orderId ? { orderId: error.orderId } : {}),
    ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
  };
}

function isTransactionUnavailable(error) {
  return error?.code === 20
    || error?.codeName === 'IllegalOperation'
    || /transaction|replica set|mongos/i.test(error?.message || '');
}

// Lazily: storeBatch needs the models only.
function storeBatch() {
  return require('./storeBatch');
}

// A driver free to take an order: not held by one under way, unless they
// join their open batch of one store's orders (services/storeBatch.js).
function freeUnlessJoining(batch, now = new Date()) {
  if (batch) return {};
  return { $or: [{ blockedUntil: null }, { blockedUntil: { $exists: false } }, { blockedUntil: { $lte: now } }] };
}

async function inTransaction(work) {
  return executeTransaction({ startSession: () => mongoose.startSession(), work });
}

/**
 * Until when a driver stays reserved by their active orders: an accepted
 * order holds them until it starts (capped), a started one for 15 minutes
 * after the start. Null when nothing holds them.
 */
async function providerHoldUntil(providerId, session, now = new Date()) {
  const activeOrders = await Order.find({
    providerId,
    status: { $in: ['accepted', 'fulfilling'] },
  })
    .select('status acceptedAt fulfillingAt')
    .session(session)
    .lean();

  let holdUntil = null;
  for (const order of activeOrders) {
    let candidate = null;
    if (order.status === 'accepted') {
      const acceptedAt = order.acceptedAt ? new Date(order.acceptedAt) : now;
      candidate = new Date(acceptedAt.getTime() + PROVIDER_ACCEPTED_HOLD_MS);
    } else if (order.fulfillingAt) {
      candidate = new Date(
        new Date(order.fulfillingAt).getTime() + PROVIDER_ACCEPTANCE_BLOCK_MS,
      );
    }
    if (candidate && candidate > now && (!holdUntil || candidate > holdUntil)) {
      holdUntil = candidate;
    }
  }
  return holdUntil;
}

async function refreshProviderHold(providerId, session) {
  if (!providerId) return;
  await User.updateOne(
    { _id: providerId },
    { $set: { blockedUntil: await providerHoldUntil(providerId, session) } },
    { session },
  );
}

/**
 * The driver's offers on other orders were closed ("provider_unavailable")
 * because this acceptance held them. The customer took the acceptance back
 * or cancelled the order, so they stop hiding those orders: the driver may
 * offer on them again while they are open. (They are not reopened as they
 * were: their customers were told the driver was taken.) Without this, a
 * customer could accept and take back at once and shut a driver out of
 * every order they had offered on.
 */
async function releaseProviderOffers(providerId, acceptedAt, session) {
  if (!providerId || !acceptedAt) return;
  await Offer.updateMany(
    {
      providerId,
      status: 'rejected',
      rejectionReason: 'provider_unavailable',
      rejectedAt: { $gte: acceptedAt },
    },
    { $set: { rejectionReason: 'provider_released' } },
    { session },
  );
}

// What suspendIfUnanswered and canProviderSeeOrder read of an order: with a
// field missing, a widened order looked like its own village's only.
const RESPONDER_FIELDS = '_id customerId area governorate governorateLevel sentWider crossGovernorate '
  + 'targetProviderIds crossGovernorateDispatchedAt demoKitId type vehicleKind';

async function suspendIfUnanswered(order, now = new Date()) {
  // An order from another governorate is not judged before its drivers
  // were chosen (right after the drivers' locations are refreshed).
  if (order.crossGovernorate === true && !order.crossGovernorateDispatchedAt) {
    return null;
  }
  const activeOffer = await Offer.exists({
    orderId: order._id,
    status: 'pending',
    $or: [
      { expiresAt: { $gt: now } },
      { expiresAt: null },
      { expiresAt: { $exists: false } },
    ],
  });

  if (activeOffer) {
    return null;
  }

  const rejectedProviderIds = await RejectedOrder.find({
    orderId: order._id,
    ...BLOCKING_REJECTION,
  }).distinct('providerId');

  // A driver in the 60-second gap between two offers still counts: they can
  // offer on this order in a moment, so the order must stay open for them.
  // Only drivers held by an accepted order (blockedUntil) or paused do not.
  const responderFilter = {
    role: 'provider',
    status: 'active',
    deleted: { $ne: true },
    isAvailable: { $ne: false },
    ...notStoppedFilter(now),
    $and: [
      {
        $or: [
          { blockedUntil: null },
          { blockedUntil: { $exists: false } },
          { blockedUntil: { $lte: now } },
        ],
      },
    ],
  };

  // Drivers of the same kit only («حساب عرض»: services/demoKits.js).
  responderFilter.demoKitId = order.demoKitId || null;
  if (order.area) {
    const responderVisibility = orderResponderFilter(order);
    if (responderVisibility) {
      responderFilter.$or = responderVisibility.$or;
    }
  }

  if (rejectedProviderIds.length > 0) {
    responderFilter._id = { $nin: rejectedProviderIds };
  }

  // A people order: only the cars the customer asked for (vehicleMatch.js),
  // with or without an area.
  const vehicle = driverVehicleFilter(order);
  if (vehicle) responderFilter.$and.push(vehicle);

  const responders = await User.countDocuments(responderFilter);

  if (responders > 0) {
    return null;
  }

  const suspendedUntil = minutesFrom(now, (await orderTimes()).resendMinutes);
  const update = await Order.updateOne(
    {
      _id: order._id,
      status: { $in: ['pending', 'offered'] },
      offerSuspendedUntil: null,
    },
    {
      $set: {
        status: 'pending',
        offerWindowExpiredAt: now,
        offerSuspendedUntil: suspendedUntil,
      },
    },
  );

  if (update.modifiedCount !== 1) {
    return null;
  }

  return {
    offerWindowExpiredAt: now,
    offerSuspendedUntil: suspendedUntil,
  };
}

async function expireStaleOffers({ orderId } = {}) {
  const now = new Date();
  const suspensionEnd = minutesFrom(now, (await orderTimes()).resendMinutes);
  const filter = { status: 'pending', expiresAt: { $lte: now } };

  if (orderId) {
    filter.orderId = orderId;
  }

  const expired = await Offer.find(filter)
    .select('orderId providerId expiresAt price estimatedTime')
    .lean();
  const orderIds = [
    ...new Set(expired.map((offer) => offer.orderId.toString())),
  ];

  if (orderIds.length === 0) {
    return [];
  }

  const expiredLog = [];
  for (const offer of expired) {
    try {
      const recorded = await RejectedOrder.updateOne(
        { providerId: offer.providerId, orderId: offer.orderId },
        {
          $setOnInsert: {
            reason: 'offer_expired',
            createdAt: suspensionEnd,
          },
        },
        { upsert: true },
      );
      // Inserted now: this expiry is new (two sweeps at once log it once).
      if (recorded?.upsertedCount === 1) {
        expiredLog.push({
          type: 'offer_expired',
          at: offer.expiresAt || now,
          by: 'system',
          orderId: offer.orderId,
          offerId: offer._id,
          providerId: offer.providerId,
          amount: offer.price,
          estimatedTime: offer.estimatedTime,
        });
      }
    } catch (error) {
      if (error?.code !== 11000) {
        throw error;
      }
    }
  }

  await Offer.deleteMany(filter);
  await recordActivity(expiredLog);

  for (const id of orderIds) {
    await reopenIfNoLiveOffer(id, now);
  }

  return orderIds;
}

// An order whose last offer is gone (it expired, the driver took another
// order, or the driver's account was deleted) must not stay 'offered': the
// customer would wait for offers that no longer exist, and no sweep would
// ever end it. With no open offer left it goes back to 'pending' (or is
// suspended when no driver can answer it), from where it follows its normal
// path. Returns true when the order was moved.
async function reopenIfNoLiveOffer(orderId, now = new Date()) {
  const liveOffer = { orderId, status: { $in: ['pending', 'accepted'] } };
  if (await Offer.exists(liveOffer)) return false;

  const order = await Order.findById(orderId)
    .select(RESPONDER_FIELDS)
    .lean();
  if (!order) return false;

  if (await suspendIfUnanswered(order, now)) return true;

  const reopened = await Order.updateOne(
    { _id: orderId, status: 'offered' },
    {
      $set: {
        status: 'pending',
        offerWindowExpiredAt: null,
        offerSuspendedUntil: null,
        offersWaitFrom: now,
      },
    },
  );
  if (reopened.modifiedCount !== 1) return false;

  // A driver may have offered between the check and the update: the order
  // then belongs in 'offered' again.
  if (await Offer.exists({ orderId, status: 'pending' })) {
    await Order.updateOne(
      { _id: orderId, status: 'pending', offerSuspendedUntil: null },
      { $set: { status: 'offered' } },
    );
    return false;
  }
  return true;
}

// Safety net for the 30-second sweep: every 'offered' order with no open
// offer is reopened, whatever removed its offers (including orders already
// stuck before this check existed). Returns the ids of the orders it moved.
async function reopenOrdersWithoutLiveOffers({ now = new Date() } = {}) {
  const offered = await Order.find({ status: 'offered' }).select('_id').lean();
  const reopened = [];
  for (const { _id: id } of offered) {
    if (await reopenIfNoLiveOffer(id, now)) reopened.push(id);
  }
  return reopened;
}

// An order that got no offer in time (services/orderTimes.js) since it was
// sent to the drivers, or since it went back to waiting after its last offer
// was gone (offersWaitFrom), ends its offer period, as when every driver
// turned it down: it leaves the drivers' lists, the customer may resend it
// for a while, and then finalizeExpiredOrders closes it. Orders with an open
// offer are left alone. Returns the orders it ended, each once, with how
// many minutes it had waited.
async function endUnansweredOrders({ now = new Date() } = {}) {
  const times = await orderTimes();
  const filter = { status: 'pending', offerSuspendedUntil: null, ...unansweredFilter(times, now) };
  const candidates = await Order.find(filter).select('_id').lean();
  const ended = [];
  for (const candidate of candidates) {
    const openOffer = await Offer.exists({
      orderId: candidate._id,
      status: 'pending',
      $or: [
        { expiresAt: { $gt: now } },
        { expiresAt: null },
        { expiresAt: { $exists: false } },
      ],
    });
    if (openOffer) continue;
    // Conditional: an offer arriving meanwhile moves the order to 'offered',
    // and a suspended order takes no offers, so only one of them wins.
    const suspendedUntil = minutesFrom(now, times.resendMinutes);
    const updated = await Order.findOneAndUpdate(
      { ...filter, _id: candidate._id },
      {
        $set: {
          offerWindowExpiredAt: now,
          offerSuspendedUntil: suspendedUntil,
          // Told by endUnansweredOrdersAndNotify ("no offers").
          noDriversNoticeFor: suspendedUntil,
        },
      },
      { returnDocument: 'after' },
    ).select('_id customerId description offerSuspendedUntil sentToDriversAt createdAt offersWaitFrom').lean();
    if (!updated) continue;
    const waitedFrom = Math.max(new Date(updated.sentToDriversAt || updated.createdAt), new Date(updated.offersWaitFrom || 0));
    ended.push({ ...updated, waitedMinutes: minutesAt(times, 'unansweredMinutes', waitedFrom) });
  }
  return ended;
}

async function finalizeExpiredOrders({ orderId, io = null } = {}) {
  const now = new Date();
  const filter = {
    status: 'pending',
    offerSuspendedUntil: { $lte: now },
  };

  if (orderId) {
    filter._id = orderId;
  }

  // One by one, so each expired order is logged exactly once.
  const candidates = await Order.find(filter).select('_id').lean();
  const expiredLog = [];
  for (const candidate of candidates) {
    const updated = await Order.findOneAndUpdate(
      { ...filter, _id: candidate._id },
      { $set: { status: 'expired' } },
      { returnDocument: 'after' },
    ).select('_id customerId offerSuspendedUntil storeOrderId').lean();
    if (!updated) continue;
    // The delivery of a store order: the store is told now, and owes no
    // commission for it (review, 2026-12-10).
    if (updated.storeOrderId) {
      const { storeDeliveryEvent } = require('./storeHandover');
      await storeDeliveryEvent(io, updated, 'expired');
    }
    expiredLog.push({
      type: 'order_expired',
      at: updated.offerSuspendedUntil || now,
      by: 'system',
      orderId: updated._id,
      customerId: updated.customerId,
    });
  }
  await recordActivity(expiredLog);

  return expiredLog.length;
}

// [adminId]: the team gave the order to this driver (services/orderDrivers.js).
async function logAcceptance(result, { by = 'customer', adminId = null } = {}) {
  const at = result.acceptedAt || new Date();
  await recordActivity([
    {
      type: 'offer_accepted',
      at,
      by,
      adminId,
      orderId: result.orderId,
      offerId: result.offerId,
      customerId: result.customerId,
      providerId: result.providerId,
      amount: result.price,
      commission: result.platformCommission,
      estimatedTime: result.estimatedTime,
    },
    ...(result.competingOffers || []).map((competing) => ({
      type: 'offer_not_selected',
      at,
      by,
      adminId,
      reason: 'another_driver_selected',
      orderId: result.orderId,
      offerId: competing.offerId,
      customerId: result.customerId,
      providerId: competing.providerId,
      amount: competing.price,
      meta: { chosenPrice: result.price },
    })),
    ...(result.unavailableOffers || []).map((affected) => ({
      type: 'offer_cancelled',
      at,
      by: 'system',
      reason: 'provider_unavailable',
      orderId: affected.orderId,
      offerId: affected.offerId,
      customerId: affected.customerId,
      providerId: result.providerId,
      amount: affected.price,
    })),
  ]);
}

/** What follows an acceptance once it is saved: the log, and the orders the driver left. */
async function afterAcceptance(result, actor) {
  await logAcceptance(result, actor);
  // The driver's offers on other orders were cancelled (they are busy
  // now); an order left without any open offer goes back to 'pending'.
  for (const affected of result.unavailableOffers || []) {
    await reopenIfNoLiveOffer(affected.orderId).catch(() => {});
  }
}

/**
 * [byTeam]: the dashboard gives the order to a driver
 * (services/orderDrivers.js), inside its own transaction [byTeam.session]:
 * the driver may have "receiving orders" off, and the caller runs
 * [afterAcceptance] once everything is saved.
 */
async function acceptOffer({
  offerId, customerId, commissionConfig, vatPercent = 0, seenPrice = null, insuranceFee = 0, seenInsuranceFee = null,
  insuranceExempt = false, byTeam = null,
}) {
  try {
    const run = byTeam ? (work) => work(byTeam.session) : inTransaction;
    const result = await run(async (session) => {
      const offer = await Offer.findOne({ _id: offerId })
        .populate('orderId')
        .session(session)
        .lean();
      if (!offer) throw new LifecycleConflict('OFFER_NOT_AVAILABLE');

      const order = offer.orderId;
      if (!order || order.customerId?.toString() !== customerId.toString()) {
        throw new LifecycleConflict('ORDER_NOT_AVAILABLE', order?._id);
      }

      if (
        offer.status === 'rejected'
        && offer.rejectionReason === 'provider_unavailable'
        && ACCEPTABLE_ORDER_STATUSES.includes(order.status)
      ) {
        throw new LifecycleConflict('PROVIDER_TAKEN', order._id);
      }

      if (offer.expiresAt && offer.expiresAt <= new Date()) {
        if (offer.status === 'pending') {
          await Offer.deleteOne({ _id: offer._id, status: 'pending' }, { session });
        }
        throw new LifecycleConflict('OFFER_NOT_AVAILABLE', order._id);
      }

      if (!canAcceptOfferRecord(offer.status, order.status)) {
        throw new LifecycleConflict('ORDER_NOT_AVAILABLE', order._id);
      }

      // [seenPrice]: the price on the customer's screen. The driver may
      // have changed it meanwhile (audit 2026-12-10): then nothing is
      // accepted and the customer sees the new price.
      if (seenPrice != null && Number(offer.price) !== seenPrice) {
        throw new LifecycleConflict('OFFER_PRICE_CHANGED', order._id);
      }
      // The insurance on the screen (services/insurance.js): changed in the
      // dashboard meanwhile, the customer is shown the new total.
      if (seenInsuranceFee != null && Number(insuranceFee) !== seenInsuranceFee) {
        throw new LifecycleConflict('OFFER_PRICE_CHANGED', order._id);
      }

      // Held until the delivery starts (then 15 more minutes) or is confirmed.
      const blockUntil = new Date(Date.now() + PROVIDER_ACCEPTED_HOLD_MS);
      // A driver with orders of this same store, none picked up, fewer
      // than 3, offering from an app that knows it: they may take this one
      // too (services/storeBatch.js).
      const batch = offer.multiOrder === true
        ? await storeBatch().joinableBatch(offer.providerId, order, session)
        : null;
      // Only a driver who still takes orders: active, switched on, not
      // frozen for unpaid commission, and with a licence still good.
      const providerFilter = {
        _id: offer.providerId,
        role: 'provider',
        status: 'active',
        deleted: { $ne: true },
        ...(byTeam ? {} : { isAvailable: { $ne: false } }),
        'commissionBilling.frozenAt': null,
        ...notStoppedFilter(),
        ...freeUnlessJoining(batch),
      };
      const provider = await User.findOneAndUpdate(
        providerFilter,
        { $set: { blockedUntil: blockUntil } },
        { returnDocument: 'after', session },
      ).lean();
      // Forbidden to work outside his governorate since he offered: only the
      // team may still give it to him (services/outsideRule.js).
      if (!provider || (!byTeam && heldOutside(provider, order))) {
        throw new LifecycleConflict('PROVIDER_BUSY', order._id);
      }

      const competingOffers = await Offer.find({
        orderId: order._id,
        _id: { $ne: offer._id },
        status: 'pending',
      })
        .select('_id providerId price')
        .session(session)
        .lean();

      const driverOpenOffers = await Offer.find({
        providerId: offer.providerId,
        _id: { $ne: offer._id },
        orderId: { $ne: order._id },
        status: 'pending',
      })
        .populate('orderId', 'customerId status storeOrderId')
        .session(session)
        .lean();
      // Their offers on more orders of this store stay open while they
      // have fewer than 3 (services/storeBatch.js); the rest are closed.
      const keptOfferIds = order.storeOrderId
        ? await storeBatch().offersKeptAfterAcceptance(driverOpenOffers, {
          storeId: await storeBatch().storeIdOfStoreOrder(order.storeOrderId, session),
          countAfter: (batch ? batch.count : 0) + 1,
        }, session)
        : new Set();
      const providerOtherOffers = driverOpenOffers.filter((other) => !keptOfferIds.has(String(other._id)));

      // Under the driver's plan: per order with VAT, or nothing on a
      // subscription (charged when its cycle ends).
      // In the driver's free month: nothing (services/freeMonth.js).
      const commissionFree = isFreeAt(provider, new Date());
      const { platformCommission, commissionVat, commissionVatPercent } = commissionFree
        ? { platformCommission: 0, commissionVat: 0, commissionVatPercent: 0 }
        : bookedCommission(
          offer.price,
          { plan: planOf(provider), config: driverCommissionConfig(provider, commissionConfig), vatPercent },
        );
      const providerEarning =
        Math.round(
          Math.max(0, Number(offer.price) - platformCommission) * 100,
        ) / 100;

      const acceptedAt = new Date();
      const orderUpdate = await Order.updateOne({
        _id: order._id,
        customerId,
        status: { $in: ACCEPTABLE_ORDER_STATUSES },
      }, {
        $set: {
          status: 'accepted',
          providerId: offer.providerId,
          price: offer.price,
          providerEarning,
          platformCommission,
          commissionPlan: planOf(provider),
          commissionVat,
          commissionVatPercent,
          commissionFree,
          commissionOwnRate: ownRateOf(provider),
          insuranceFee: Number(insuranceFee) > 0 ? Number(insuranceFee) : 0,
          insuranceExempt: insuranceExempt === true,
          estimatedTime: offer.estimatedTime || 0,
          acceptedAt,
          // Of an earlier acceptance, put back once (services/orderUndo.js).
          commissionBookedAt: null,
          // Nor was this driver's commission waived with an earlier one's.
          commissionWaivedAt: null,
          offerWindowExpiredAt: null,
          offerSuspendedUntil: null,
          ...priceChangesForgotten,
        },
      }, { session });
      if (orderUpdate.modifiedCount !== 1) throw new LifecycleConflict('ORDER_NOT_AVAILABLE', order._id);
      await recordAcceptedFee({ order, fee: Number(insuranceFee) || 0, acceptedAt, session });

      const offerUpdate = await Offer.updateOne(
        { _id: offer._id, status: 'pending' },
        { $set: { status: 'accepted', rejectionReason: '', rejectedAt: null } },
        { session },
      );
      if (offerUpdate.modifiedCount !== 1) throw new LifecycleConflict('OFFER_NOT_AVAILABLE', order._id);

      const rejectedAt = new Date();
      await Offer.updateMany(
        { orderId: order._id, _id: { $ne: offer._id }, status: 'pending' },
        {
          $set: {
            status: 'rejected',
            rejectionReason: 'another_driver_selected',
            rejectedAt,
            competingPrice: offer.price,
          },
        },
        { session },
      );
      await Offer.updateMany(
        {
          providerId: offer.providerId,
          status: 'pending',
          _id: { $nin: [offer._id, ...keptOfferIds] },
          orderId: { $ne: order._id },
        },
        {
          $set: {
            status: 'rejected',
            rejectionReason: 'provider_unavailable',
            rejectedAt,
          },
        },
        { session },
      );

      const unavailableOffers = [];
      const seenOrderIds = new Set();

      for (const otherOffer of providerOtherOffers) {
        const otherOrder = otherOffer.orderId;
        if (!otherOrder?._id || !otherOrder.customerId) continue;
        if (!ACCEPTABLE_ORDER_STATUSES.includes(otherOrder.status)) continue;

        const otherOrderId = otherOrder._id.toString();
        if (seenOrderIds.has(otherOrderId)) continue;
        seenOrderIds.add(otherOrderId);

        unavailableOffers.push({
          orderId: otherOrder._id,
          customerId: otherOrder.customerId,
          offerId: otherOffer._id,
          price: otherOffer.price,
        });
      }

      return {
        orderId: order._id,
        offerId: offer._id,
        providerId: offer.providerId,
        customerId: order.customerId,
        price: offer.price,
        platformCommission,
        estimatedTime: offer.estimatedTime || 0,
        acceptedAt,
        event: { orderId: order._id, price: offer.price },
        competingProviderIds: [
          ...new Set(
            competingOffers.map((competing) => competing.providerId.toString()),
          ),
        ],
        competingOffers: competingOffers.map((competing) => ({
          offerId: competing._id,
          providerId: competing.providerId,
          price: competing.price,
        })),
        unavailableOffers,
      };
    });
    if (!byTeam) await afterAcceptance(result);
    return result;
  } catch (error) {
    if (byTeam) throw error;
    if (error instanceof LifecycleConflict && error.code === 'PROVIDER_BUSY') {
      const currentOffer = await Offer.findOne({ _id: offerId }).lean();

      if (
        currentOffer?.status === 'rejected'
        && currentOffer.rejectionReason === 'provider_unavailable'
      ) {
        throw new LifecycleConflict('PROVIDER_TAKEN', currentOffer.orderId);
      }

      if (currentOffer?.status === 'pending') {
        const provider = await User.findById(currentOffer.providerId)
          .select('blockedUntil')
          .lean();

        if (provider?.blockedUntil && provider.blockedUntil > new Date()) {
          const rejection = await Offer.updateOne(
            { _id: offerId, status: 'pending' },
            {
              $set: {
                status: 'rejected',
                rejectionReason: 'provider_unavailable',
                rejectedAt: new Date(),
              },
            },
          );

          if (rejection.modifiedCount === 1) {
            await recordActivity({
              type: 'offer_cancelled',
              by: 'system',
              reason: 'provider_unavailable',
              orderId: currentOffer.orderId,
              offerId: currentOffer._id,
              providerId: currentOffer.providerId,
              amount: currentOffer.price,
            });
            await reopenIfNoLiveOffer(currentOffer.orderId).catch(() => {});
            const conflict = new LifecycleConflict(
              'PROVIDER_TAKEN',
              currentOffer.orderId,
            );
            conflict.offerJustCancelled = true;
            conflict.offerId = currentOffer._id;
            conflict.providerId = currentOffer.providerId;
            throw conflict;
          }
        }

        // Switched off, frozen or kept from this order since the offer: it
        // waits (hidden from the customer) and counts again if that ends.
        const [driver, order] = await Promise.all([
          User.findById(currentOffer.providerId).select(TAKES_ORDERS_FIELDS).lean(),
          Order.findById(currentOffer.orderId).select('crossGovernorate governorate area').lean(),
        ]);
        if (driver && !offerStands(driver, order)) {
          throw new LifecycleConflict('PROVIDER_UNAVAILABLE', currentOffer.orderId);
        }
      }
    }

    throw error;
  }
}

async function submitOffer({ orderId, providerId, price, estimatedTime, multiOrder = false }) {
  const result = await submitOfferTransaction({ orderId, providerId, price, estimatedTime, multiOrder });
  await recordActivity({
    type: 'offer_sent',
    at: result.offer.createdAt,
    by: 'driver',
    orderId,
    offerId: result.offer._id,
    customerId: result.customerId,
    providerId,
    amount: result.offer.price,
    estimatedTime: result.offer.estimatedTime,
  });
  return result;
}

async function submitOfferTransaction({ orderId, providerId, price, estimatedTime, multiOrder = false }) {
  const { offerMinutes } = await orderTimes();
  return inTransaction(async (session) => {
    const now = new Date();
    const cooldownUntil = new Date(now.getTime() + OFFER_COOLDOWN_MS);
    // Busy with orders of this same store, none picked up, fewer than 3:
    // an app that knows it may offer on this one too (services/storeBatch.js).
    const target = multiOrder
      ? await Order.findById(orderId).select('storeOrderId').session(session).lean()
      : null;
    const batch = target ? await storeBatch().joinableBatch(providerId, target, session) : null;

    const provider = await User.findOneAndUpdate({
      _id: providerId,
      role: 'provider',
      status: 'active',
      deleted: { $ne: true },
      isAvailable: { $ne: false },
      // Frozen for unpaid commission (services/commissionBilling.js).
      'commissionBilling.frozenAt': null,
      ...notStoppedFilter(now),
      ...freeUnlessJoining(batch, now),
      $and: [{
        $or: [
          { offerCooldownUntil: null },
          { offerCooldownUntil: { $exists: false } },
          { offerCooldownUntil: { $lte: now } },
        ],
      }],
    }, {
      $inc: { offerSequence: 1 },
      $set: { offerCooldownUntil: cooldownUntil },
    }, { returnDocument: 'after', session }).lean();

    if (!provider) {
      const current = await User.findById(providerId)
        .select('offerCooldownUntil blockedUntil isAvailable commissionBilling.frozenAt licenseExpiresOn papersDue.frozenAt')
        .session(session)
        .lean();

      if (current?.commissionBilling?.frozenAt) {
        throw new LifecycleConflict('COMMISSION_FROZEN', orderId);
      }

      const stop = driverStop(current, now);
      if (stop) {
        const conflict = new LifecycleConflict(stop.code, orderId);
        // Why, and what to do, is in the words, which every app shows as they come.
        conflict.message = stop.message;
        throw conflict;
      }

      if (current?.blockedUntil && current.blockedUntil > now) {
        throw new LifecycleConflict('PROVIDER_BUSY', orderId);
      }

      if (current?.isAvailable === false) {
        throw new LifecycleConflict('PROVIDER_UNAVAILABLE', orderId);
      }

      if (current?.offerCooldownUntil && current.offerCooldownUntil > now) {
        throw new LifecycleConflict(
          'OFFER_COOLDOWN',
          orderId,
          Math.max(1, Math.ceil((current.offerCooldownUntil.getTime() - now.getTime()) / 1000)),
        );
      }

      throw new LifecycleConflict('PROVIDER_BUSY', orderId);
    }

      // The provider write above is the serialization point for concurrent
      // submissions by the same provider. If another transaction commits
      // first, withTransaction retries this transaction on a fresh snapshot;
      // this lookup then observes the existing offer and rejects the duplicate.
      // This avoids automatically creating a unique index against unknown
      // existing production data before an explicit duplicate-data audit.
      const rejectedOrder = await RejectedOrder.findOne({ orderId, providerId })
        .select('_id reason')
        .session(session)
        .lean();
      if (rejectedOrder && rejectedOrder.reason === 'offer_expired') {
        // Their earlier offer ran out: this new one replaces that record.
        await RejectedOrder.deleteOne({ _id: rejectedOrder._id }, { session });
      } else if (rejectedOrder) {
        throw new LifecycleConflict('OFFER_NOT_AVAILABLE', orderId);
      }

      const existingOffer = await Offer.findOne({ orderId, providerId })
        .select('_id status expiresAt rejectionReason')
        .session(session)
        .lean();
      const expiredExisting = existingOffer
        && existingOffer.status === 'pending'
        && existingOffer.expiresAt
        && existingOffer.expiresAt <= now;
      // Lost to another driver whose acceptance the customer then took back:
      // the order is open again (checked below), so a new offer is welcome.
      // Or closed when the order was resent: they may offer again too.
      const mayOfferAgain = existingOffer
        && existingOffer.status === 'rejected'
        && REOFFERABLE_REJECTIONS.includes(existingOffer.rejectionReason);

      if (expiredExisting || mayOfferAgain) {
        await Offer.deleteOne({ _id: existingOffer._id }, { session });
      } else if (existingOffer) {
        throw new LifecycleConflict('OFFER_NOT_AVAILABLE', orderId);
      }

    const orderFilter = {
      _id: orderId,
      status: { $in: ACCEPTABLE_ORDER_STATUSES },
      $and: [
        {
          $or: [
            { offerSuspendedUntil: null },
            { offerSuspendedUntil: { $exists: false } },
          ],
        },
      ],
    };
    const visibility = providerVisibilityFilter(provider);
    if (visibility) {
      orderFilter.$and.push(visibility);
    }

    const orderUpdate = await Order.updateOne(orderFilter, {
      $set: {
        status: 'offered',
        offerWindowExpiredAt: null,
        offerSuspendedUntil: null,
      },
    }, { session });
    if (orderUpdate.matchedCount !== 1) throw new LifecycleConflict('ORDER_NOT_AVAILABLE', orderId);

    let offer;
    try {
      [offer] = await Offer.create([{
        orderId,
        providerId,
        price,
        estimatedTime: estimatedTime || 0,
        expiresAt: minutesFrom(now, offerMinutes),
        multiOrder: multiOrder === true,
      }], { session });
    } catch (error) {
      if (error?.code === 11000) throw new LifecycleConflict('OFFER_NOT_AVAILABLE', orderId);
      throw error;
    }

    const order = await Order.findById(orderId).select('customerId').session(session).lean();
    return {
      offer: offer.toObject(),
      customerId: order.customerId,
      providerName: provider.fullName,
      // Hidden in part until the customer accepts this offer.
      providerPhone: maskPhone(primaryPhoneOf(provider)),
    };
  });
}

/**
 * The driver takes back their price offer while the customer has not
 * chosen yet. The offer is removed (not marked rejected), so the order is
 * back in the driver's open orders and they may offer again. With no other
 * live offer left, the order returns to "pending" for the customer.
 */
async function withdrawOffer({ orderId, providerId }) {
  const result = await withdrawOfferTransaction({ orderId, providerId });
  await recordActivity({
    type: 'offer_withdrawn',
    by: 'driver',
    orderId: result.orderId,
    offerId: result.offerId,
    customerId: result.customerId,
    providerId,
    amount: result.price,
  });
  return result;
}

async function withdrawOfferTransaction({ orderId, providerId }) {
  return inTransaction(async (session) => {
    const now = new Date();
    const live = {
      status: 'pending',
      $or: [{ expiresAt: { $gt: now } }, { expiresAt: null }, { expiresAt: { $exists: false } }],
    };
    const offer = await Offer.findOne({ orderId, providerId, ...live })
      .select('_id price')
      .session(session)
      .lean();
    if (!offer) throw new LifecycleConflict('OFFER_NOT_AVAILABLE', orderId);

    const order = await Order.findOne({ _id: orderId, status: { $in: ACCEPTABLE_ORDER_STATUSES } })
      .select('_id customerId')
      .session(session)
      .lean();
    if (!order) throw new LifecycleConflict('ORDER_NOT_AVAILABLE', orderId);

    const removed = await Offer.deleteOne({ _id: offer._id, status: 'pending' }, { session });
    if (removed.deletedCount !== 1) throw new LifecycleConflict('OFFER_NOT_AVAILABLE', orderId);

    const otherOffer = await Offer.exists({ orderId, ...live }).session(session);
    if (!otherOffer) {
      await Order.updateOne(
        { _id: orderId, status: 'offered' },
        {
          $set: {
            status: 'pending',
            offerWindowExpiredAt: null,
            offerSuspendedUntil: null,
            offersWaitFrom: now,
          },
        },
        { session },
      );
    }
    return {
      orderId: order._id,
      customerId: order.customerId,
      offerId: offer._id,
      price: offer.price,
      orderStatus: otherOffer ? 'offered' : 'pending',
    };
  });
}

/**
 * The customer takes back their acceptance before the driver started the
 * delivery. The order is open again ("pending", no driver, no price), so
 * the platform commission and the driver's earning for it are gone, and the
 * driver is free for other orders. The accepted offer is removed, and the
 * other drivers' offers that lost to it no longer block a new offer: every
 * driver, the same one included, may offer again.
 */
async function revokeAcceptance({ orderId, customerId }) {
  const result = await revokeAcceptanceTransaction({ orderId, customerId });
  await priceChangeDropped({ kind: 'order', subject: result.orderId, askedBy: result.providerId });
  await recordActivity({
    type: 'acceptance_revoked',
    by: 'customer',
    orderId: result.orderId,
    customerId,
    providerId: result.providerId,
    amount: result.price,
    commission: result.platformCommission,
  });
  return result;
}

/**
 * [byTeam]: the dashboard takes [byTeam.providerId] off the order inside its
 * own transaction [byTeam.session] (services/orderDrivers.js).
 */
async function revokeAcceptanceTransaction({ orderId, customerId, byTeam = null }) {
  const run = byTeam ? (work) => work(byTeam.session) : inTransaction;
  return run(async (session) => {
    const before = await Order.findOneAndUpdate(
      { _id: orderId, customerId, status: 'accepted', ...(byTeam ? { providerId: byTeam.providerId } : {}) },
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
          sentToDriversAt: new Date(),
          ...priceChangesForgotten,
        },
      },
      { returnDocument: 'before', session },
    ).lean();

    if (!before) {
      const current = await Order.findOne({ _id: orderId, customerId })
        .select('status')
        .session(session)
        .lean();
      if (current && ['fulfilling', 'completed'].includes(current.status)) {
        throw new LifecycleConflict('DELIVERY_STARTED', orderId);
      }
      throw new LifecycleConflict('ORDER_NOT_AVAILABLE', orderId);
    }

    await Offer.deleteMany(
      { orderId, $or: [{ status: 'accepted' }, { providerId: before.providerId }] },
      { session },
    );
    await creditPaidCommission(before, { session });
    await refreshProviderHold(before.providerId, session);
    await releaseProviderOffers(before.providerId, before.acceptedAt, session);

    return {
      orderId: before._id,
      providerId: before.providerId,
      price: before.price,
      platformCommission: before.platformCommission,
      order: { ...before, status: 'pending', providerId: null },
    };
  });
}

/** The movements for an order sent out again or cancelled, and its open offers. */
function closedOrderLog(type, order, offers, { by, adminId, reason, meta }) {
  const at = new Date();
  return [
    {
      type,
      at,
      by,
      adminId,
      orderId: order._id,
      customerId: order.customerId,
      providerId: order.providerId,
      amount: order.providerId ? order.price : null,
      commission: order.providerId ? order.platformCommission : null,
      ...(meta ? { meta } : {}),
    },
    ...offers.map((offer) => ({
      type: 'offer_cancelled',
      at,
      by,
      adminId,
      reason,
      orderId: order._id,
      offerId: offer._id,
      customerId: order.customerId,
      providerId: offer.providerId,
      amount: offer.price,
    })),
  ];
}

/** The order's pending offers, read inside the transaction before they close. */
async function pendingOffersOf(orderId, session) {
  return Offer.find({ orderId, status: 'pending' })
    .select('_id providerId price')
    .session(session)
    .lean();
}

// Rejection reasons that do not keep a driver from offering on the order
// again: they lost to an acceptance the customer took back, or the order was
// resent (their offer was closed, not refused).
const REOFFERABLE_REJECTIONS = Object.freeze(['another_driver_selected', 'order_reset', 'provider_released']);

/**
 * The order is sent to the drivers again. Returns it with the open offers
 * that were closed, so their drivers can be told.
 */
async function resetOrderWithOffers({ orderId, customerId, by = 'customer', adminId = null }) {
  let offers = [];
  const updated = await inTransaction(async (session) => {
    offers = await pendingOffersOf(orderId, session);
    return resetOrderInSession({ orderId, customerId, session });
  });
  await recordActivity(closedOrderLog('order_resent', { ...updated, providerId: null }, offers, {
    by,
    adminId,
    reason: 'order_reset',
  }));
  return { order: updated, closedOffers: offers };
}

async function resetOrderInSession({ orderId, customerId, session }) {
  const updated = await Order.findOneAndUpdate({ _id: orderId, customerId, status: { $in: ACCEPTABLE_ORDER_STATUSES } }, {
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
      sentToDriversAt: new Date(),
    },
  }, { returnDocument: 'after', session }).lean();
  if (!updated) throw new LifecycleConflict('ORDER_NOT_AVAILABLE', orderId);
  const resetAt = new Date();
  await Offer.updateMany(
    { orderId, status: 'pending' },
    {
      $set: {
        status: 'rejected',
        rejectionReason: 'order_reset',
        rejectedAt: resetAt,
      },
    },
    { session },
  );
  await Offer.updateMany(
    { orderId, rejectionReason: 'provider_unavailable' },
    { $set: { rejectionReason: 'order_reset' } },
    { session },
  );
  return updated;
}

// Why a customer cancels (picked in the app). Kept for the team; an older
// app sends none.
const CUSTOMER_CANCEL_REASONS = Object.freeze({
  changed_mind: 'غيّر الزبون رأيه',
  found_alternative: 'وجد الزبون طريقة أخرى للتوصيل',
  driver_late: 'تأخّر السائق',
  other: 'سبب آخر',
});
// The customer may cancel until the driver starts the delivery (terms,
// clause 5): while offers come in, and after accepting one.
const CUSTOMER_CANCELLABLE_STATUSES = Object.freeze([...ACCEPTABLE_ORDER_STATUSES, 'accepted']);

/**
 * The customer cancels. Returns the cancelled order, the driver it had been
 * given to (null before an offer was accepted) and the drivers whose open
 * offers closed with it, so they can be told.
 */
async function cancelOrder({ orderId, customerId, reason = '' }) {
  const reasonText = CUSTOMER_CANCEL_REASONS[reason] || '';
  let offers = [];
  let assignedProviderId = null;
  const updated = await inTransaction(async (session) => {
    offers = await pendingOffersOf(orderId, session);
    const order = await cancelOrderInSession({ orderId, customerId, reasonText, session });
    assignedProviderId = order.providerId || null;
    // A driver whose offer was accepted is free for other orders again.
    if (assignedProviderId) {
      await refreshProviderHold(assignedProviderId, session);
      await releaseProviderOffers(assignedProviderId, order.acceptedAt, session);
    }
    return order;
  });
  await priceChangeDropped({ kind: 'order', subject: updated._id, askedBy: assignedProviderId });
  await recordActivity(closedOrderLog('order_cancelled', updated, offers, {
    by: 'customer',
    reason: 'order_cancelled',
    meta: reasonText ? { cancelReason: reasonText } : undefined,
  }));
  return { order: updated, assignedProviderId, closedOffers: offers };
}

const STORE_ORDER_NOT_CANCELLABLE_MESSAGE =
  'لا يمكن إلغاء طلبية المتجر بعد موافقتك على سعرها، لأن المتجر جهّزها خصيصاً لك. للمساعدة تواصل مع الدعم.';

async function cancelOrderInSession({ orderId, customerId, reasonText = '', session }) {
  const cancelled = {
    status: 'cancelled',
    cancelledAt: new Date(),
    cancelledBy: 'customer',
    cancelReason: reasonText,
  };
  const before = await Order.findOneAndUpdate(
    // Never an order from a store (see STORE_ORDER_NOT_CANCELLABLE_MESSAGE).
    { _id: orderId, customerId, status: { $in: CUSTOMER_CANCELLABLE_STATUSES }, storeOrderId: null },
    { $set: cancelled },
    { returnDocument: 'before', session },
  ).lean();
  // A commission he already paid on it comes back (commissionCredit.js).
  if (before) await creditPaidCommission(before, { session });
  const updated = before ? { ...before, ...cancelled } : null;
  if (!updated) {
    const current = await Order.findOne({ _id: orderId, customerId })
      .select('status storeOrderId')
      .session(session)
      .lean();
    if (current && ['fulfilling', 'completed'].includes(current.status)) {
      throw new LifecycleConflict('DELIVERY_STARTED', orderId);
    }
    if (current?.storeOrderId) throw new LifecycleConflict('STORE_ORDER_NOT_CANCELLABLE', orderId);
    throw new LifecycleConflict('ORDER_NOT_AVAILABLE', orderId);
  }
  await Offer.updateMany(
    { orderId, status: 'pending' },
    {
      $set: {
        status: 'rejected',
        rejectionReason: 'order_cancelled',
        rejectedAt: new Date(),
      },
    },
    { session },
  );
  return updated;
}

async function transitionOrder({ orderId, providerId, from, to }) {
  if (nextProviderStatus(from) !== to) throw new LifecycleConflict('INVALID_TRANSITION', orderId);
  const updated = await transitionOrderTransaction({ orderId, providerId, from, to });
  await recordActivity({
    type: to === 'completed' ? 'order_completed' : 'delivery_started',
    by: 'driver',
    orderId: updated._id,
    customerId: updated.customerId,
    providerId: updated.providerId,
    amount: updated.price,
    commission: updated.platformCommission,
  });
  return updated;
}

async function transitionOrderTransaction({ orderId, providerId, from, to }) {
  return inTransaction(async (session) => {
    const updates = to === 'completed'
      ? { status: to, completedAt: new Date() }
      : {
          status: to,
          ...(to === 'fulfilling' ? { fulfillingAt: new Date(), ...priceChangeCleared } : {}),
        };
    const updated = await Order.findOneAndUpdate({
      _id: orderId,
      providerId,
      status: from,
      // "بدء التوصيل" waits for the customer's answer to a new price.
      ...(to === 'fulfilling' ? noPendingOrderPriceChange() : {}),
    }, { $set: updates }, { returnDocument: 'after', session }).lean();
    if (!updated) throw new LifecycleConflict('INVALID_TRANSITION', orderId);
    // Starting the delivery turns the open hold into 15 minutes from now;
    // completing it releases the driver unless another order still holds them.
    await refreshProviderHold(providerId, session);
    return updated;
  });
}

async function requestDeliveryConfirmation({ orderId, providerId, withoutCode = false, mustConfirm = false }) {
  const updated = await requestDeliveryConfirmationTransaction({ orderId, providerId, withoutCode, mustConfirm });
  await recordActivity({
    type: 'completion_requested',
    by: 'driver',
    reason: withoutCode ? 'without_delivery_code' : '',
    orderId: updated._id,
    customerId: updated.customerId,
    providerId: updated.providerId,
    amount: updated.price,
    commission: updated.platformCommission,
  });
  return updated;
}

async function requestDeliveryConfirmationTransaction({ orderId, providerId, withoutCode = false, mustConfirm = false }) {
  return inTransaction(async (session) => {
    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      {
        _id: orderId,
        providerId,
        status: 'fulfilling',
        $or: [
          { completionRequestedAt: null },
          { completionRequestedAt: { $exists: false } },
        ],
      },
      {
        $set: {
          completionRequestedAt: now,
          deliveryRejectedAt: null,
          deliveryRejectionReason: '',
          customerMustConfirm: mustConfirm,
          unconfirmedAlertAt: null,
          ...(withoutCode ? { deliveredWithoutCode: true } : {}),
        },
      },
      { returnDocument: 'after', session },
    ).lean();

    if (!updated) throw new LifecycleConflict('INVALID_TRANSITION', orderId);
    return updated;
  });
}

// The driver typed the customer's right delivery code
// (services/deliveryCode.js): that is the customer's confirmation, so the
// order completes at once, also while a confirmation is still asked.
async function completeWithDeliveryCode({ orderId, providerId }) {
  const updated = await inTransaction(async (session) => {
    const now = new Date();
    const order = await Order.findOneAndUpdate(
      { _id: orderId, providerId, status: 'fulfilling' },
      {
        $set: {
          status: 'completed',
          completedAt: now,
          deliveryConfirmedAt: now,
          deliveryCodeConfirmedAt: now,
          deliveredWithoutCode: false,
          customerMustConfirm: false,
          deliveryRejectedAt: null,
          deliveryRejectionReason: '',
        },
      },
      { returnDocument: 'after', session },
    ).lean();
    if (!order) throw new LifecycleConflict('INVALID_TRANSITION', orderId);
    await refreshProviderHold(order.providerId, session);
    await settleCompletedOrder(order, { session, now });
    return order;
  });
  await recordActivity({
    type: 'delivery_confirmed',
    by: 'driver',
    reason: 'delivery_code',
    orderId: updated._id,
    customerId: updated.customerId,
    providerId: updated.providerId,
    amount: updated.price,
    commission: updated.platformCommission,
  });
  return updated;
}

async function confirmDelivery({ orderId, customerId }) {
  const updated = await confirmDeliveryTransaction({ orderId, customerId });
  await recordActivity({
    type: 'delivery_confirmed',
    by: 'customer',
    orderId: updated._id,
    customerId: updated.customerId,
    providerId: updated.providerId,
    amount: updated.price,
    commission: updated.platformCommission,
  });
  return updated;
}

async function confirmDeliveryTransaction({ orderId, customerId }) {
  return inTransaction(async (session) => {
    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      {
        _id: orderId,
        customerId,
        status: 'fulfilling',
        completionRequestedAt: { $ne: null },
      },
      {
        $set: {
          status: 'completed',
          completedAt: now,
          deliveryConfirmedAt: now,
          deliveryRejectedAt: null,
          deliveryRejectionReason: '',
        },
      },
      { returnDocument: 'after', session },
    ).lean();

    if (!updated) throw new LifecycleConflict('INVALID_TRANSITION', orderId);
    // Confirmed: free the driver, unless another order still holds them.
    await refreshProviderHold(updated.providerId, session);
    await settleCompletedOrder(updated, { session, now });
    return updated;
  });
}

// Completes every order whose delivery confirmation the customer left
// unanswered too long (services/orderTimes.js). A customer who confirms or rejects
// meanwhile wins: each order changes once, conditionally. The driver is freed
// as on a confirmation. One finished without its delivery code waits for the
// customer or the team instead (services/codeRequired.js). Returns the
// completed orders.
async function autoConfirmDeliveries({ now = new Date() } = {}) {
  const times = await orderTimes();
  const filter = {
    status: 'fulfilling',
    ...unconfirmedSince(times, now),
    customerMustConfirm: { $ne: true },
  };
  const candidates = await Order.find(filter).select('_id').lean();
  const completed = [];
  for (const candidate of candidates) {
    const updated = await inTransaction(async (session) => {
      const order = await Order.findOneAndUpdate(
        { ...filter, _id: candidate._id },
        { $set: { status: 'completed', completedAt: now, completedBy: 'system' } },
        { returnDocument: 'after', session },
      ).lean();
      if (order) {
        await refreshProviderHold(order.providerId, session);
        await settleCompletedOrder(order, { session, now });
      }
      return order;
    });
    if (!updated) continue;
    const waitedMinutes = minutesAt(times, 'confirmMinutes', updated.completionRequestedAt);
    completed.push({ ...updated, waitedMinutes });
    await recordActivity({
      type: 'order_completed',
      at: now,
      by: 'system',
      reason: 'auto_confirmed',
      meta: { waitedMinutes },
      orderId: updated._id,
      customerId: updated.customerId,
      providerId: updated.providerId,
      amount: updated.price,
      commission: updated.platformCommission,
    });
  }
  return completed;
}

// The dashboard completes an order the customer did not confirm (delivered
// but never confirmed, or the customer turned the delivery down and the
// team checked it). [reason] and [adminId] are kept for the team only.
async function adminCompleteOrder({ orderId, adminId = null, reason }) {
  const now = new Date();
  const updated = await inTransaction(async (session) => {
    const order = await Order.findOneAndUpdate(
      { _id: orderId, status: { $in: ADMIN_COMPLETABLE_STATUSES } },
      {
        $set: {
          status: 'completed',
          completedAt: now,
          completedBy: 'admin',
          completedByAdminId: mongoose.isValidObjectId(adminId) ? adminId : null,
          completeReason: reason,
        },
      },
      { returnDocument: 'after', session },
    ).lean();
    if (!order) throw new LifecycleConflict('INVALID_TRANSITION', orderId);
    await refreshProviderHold(order.providerId, session);
    await settleCompletedOrder(order, { session, now });
    return order;
  });
  await priceChangeDropped({ kind: 'order', subject: updated._id, askedBy: updated.providerId });
  await recordActivity({
    type: 'order_completed',
    at: now,
    by: 'admin',
    adminId: mongoose.isValidObjectId(adminId) ? adminId : null,
    reason: 'admin_completed',
    orderId: updated._id,
    customerId: updated.customerId,
    providerId: updated.providerId,
    amount: updated.price,
    commission: updated.platformCommission,
  });
  return updated;
}

async function rejectDelivery({ orderId, customerId, reason = '' }) {
  const updated = await rejectDeliveryTransaction({ orderId, customerId, reason });
  await recordActivity({
    type: 'delivery_rejected',
    by: 'customer',
    orderId: updated._id,
    customerId: updated.customerId,
    providerId: updated.providerId,
    amount: updated.price,
    commission: updated.platformCommission,
    note: updated.deliveryRejectionReason,
  });
  return updated;
}

async function rejectDeliveryTransaction({ orderId, customerId, reason = '' }) {
  return inTransaction(async (session) => {
    const now = new Date();
    const updated = await Order.findOneAndUpdate(
      {
        _id: orderId,
        customerId,
        status: 'fulfilling',
        completionRequestedAt: { $ne: null },
      },
      {
        $set: {
          completionRequestedAt: null,
          customerMustConfirm: false,
          deliveryRejectedAt: now,
          deliveryRejectionReason: String(reason || '').slice(0, 500),
        },
      },
      { returnDocument: 'after', session },
    ).lean();

    if (!updated) throw new LifecycleConflict('INVALID_TRANSITION', orderId);
    return updated;
  });
}

module.exports = {
  ACCEPTABLE_ORDER_STATUSES,
  PROVIDER_ACCEPTANCE_BLOCK_MS,
  PROVIDER_ACCEPTED_HOLD_MS,
  ADMIN_COMPLETABLE_STATUSES,
  providerHoldUntil,
  BLOCKING_REJECTION,
  RESPONDER_FIELDS,
  OFFER_COOLDOWN_MS,
  LifecycleConflict,
  conflictResponse,
  isTransactionUnavailable,
  acceptOffer,
  submitOffer,
  withdrawOffer,
  revokeAcceptance,
  revokeAcceptanceTransaction,
  afterAcceptance,
  expireStaleOffers,
  suspendIfUnanswered,
  reopenIfNoLiveOffer,
  reopenOrdersWithoutLiveOffers,
  endUnansweredOrders,
  finalizeExpiredOrders,
  resetOrderWithOffers,
  REOFFERABLE_REJECTIONS,
  driverTakesOrders,
  offerStands,
  cancelOrder,
  CUSTOMER_CANCEL_REASONS,
  STORE_ORDER_NOT_CANCELLABLE_MESSAGE,
  CUSTOMER_CANCELLABLE_STATUSES,
  transitionOrder,
  requestDeliveryConfirmation,
  completeWithDeliveryCode,
  confirmDelivery,
  autoConfirmDeliveries,
  adminCompleteOrder,
  rejectDelivery,
};