const OrderRing = require('../models/OrderRing');
const PushToken = require('../models/PushToken');
const { sendPushToTokens } = require('./pushNotifications');

/**
 * A new order rings again every 15 seconds until it is opened (the owner,
 * 2026-12-24: «كل 15 ثانية ترن كمان مرة لحد ما ينفتح الطلب وبعدها خلص عشان
 * الي ما سمع يسمع»), for the driver and for the store, with the app open or
 * closed, and with no limit but the order itself: it stops when they open
 * it, or when it is no longer theirs to answer (taken, answered, cancelled,
 * expired, they offered or hid it, stopped receiving, or were frozen).
 *
 * Only phones whose app says it can stop the ringing (PushToken.ringRepeat,
 * from the build that reports an opened order: POST /api/order-rings/seen)
 * hear it again; an older app would ring until the order ends, so it keeps
 * the single ring it always had.
 */

const RING_EVERY_MS = 15 * 1000;
const TICK_MS = 5 * 1000;
// A safety net only: a row is never rung for more than this, whatever
// happens to the order (orders end long before).
const SAFETY_LIMIT_MS = 6 * 60 * 60 * 1000;
const BATCH = 200;

/** The tray key of an order, so each ring replaces the one before. */
function collapseKey(kind, refId) {
  return `${kind === 'store_order' ? 'store-order' : 'order'}-${refId}`;
}

/** Of [userIds], those with at least one phone that can stop the ringing. */
async function ringingUsers(userIds) {
  const ids = [...new Set((userIds || []).map(String))].filter(Boolean);
  if (ids.length === 0) return [];
  const rows = await PushToken.distinct('userId', { userId: { $in: ids }, ringRepeat: true });
  return rows.map(String);
}

/**
 * Starts ringing again for [userIds] about one order (the first ring was
 * the push just sent). An order sent out again starts over.
 */
async function startRings({ kind, refId, userIds, title = '', body = '', now = new Date() }) {
  if (!refId) return 0;
  const users = await ringingUsers(userIds);
  if (users.length === 0) return 0;
  const nextAt = new Date(now.getTime() + RING_EVERY_MS);
  await OrderRing.bulkWrite(users.map((userId) => ({
    updateOne: {
      filter: { userId, kind, refId },
      update: {
        $set: { title, body, nextAt, endedAt: null, endReason: null, createdAt: now, rings: 0 },
      },
      upsert: true,
    },
  })), { ordered: false });
  return users.length;
}

/** Stops one person's rings: all of them, or of [kind] / [refId]. */
async function markSeen(userId, { kind = null, refId = null, now = new Date() } = {}) {
  if (!userId) return 0;
  const filter = { userId, nextAt: { $ne: null } };
  if (kind) filter.kind = kind;
  if (refId) filter.refId = refId;
  const result = await OrderRing.updateMany(filter, {
    $set: { nextAt: null, endedAt: now, endReason: 'seen' },
  });
  return result.modifiedCount || 0;
}

/** Whether the driver may still answer the order: rings on, else stops. */
async function driverOrderStillOpen(ring) {
  const Order = require('../models/Order');
  const User = require('../models/User');
  const Offer = require('../models/Offer');
  const RejectedOrder = require('../models/RejectedOrder');
  const lifecycle = require('./orderLifecycle');
  const now = new Date();
  const [order, driver, offered, hidden] = await Promise.all([
    Order.findById(ring.refId).select('status offerSuspendedUntil').lean(),
    User.findById(ring.userId).select('status deleted isAvailable commissionBilling.frozenAt').lean(),
    // As GET /api/provider/pending-orders hides an order (excludedOrderIds).
    Offer.exists({
      orderId: ring.refId,
      providerId: ring.userId,
      $or: [
        { status: { $ne: 'pending' }, rejectionReason: { $nin: lifecycle.REOFFERABLE_REJECTIONS } },
        { status: 'pending', expiresAt: { $gt: now } },
      ],
    }),
    RejectedOrder.exists({ orderId: ring.refId, providerId: ring.userId, ...lifecycle.BLOCKING_REJECTION }),
  ]);
  if (!order || !['pending', 'offered'].includes(order.status) || order.offerSuspendedUntil) return false;
  if (!driver || driver.deleted || driver.status !== 'active' || driver.isAvailable === false) return false;
  if (driver.commissionBilling?.frozenAt) return false;
  return !offered && !hidden;
}

/** Whether the store's order still waits for its answer. */
async function storeOrderStillOpen(ring) {
  const StoreOrder = require('../models/StoreOrder');
  const order = await StoreOrder.findById(ring.refId).select('status').lean();
  return Boolean(order && order.status === 'pending');
}

/** Rings one row once, if its order is still open; ends it otherwise. */
async function ringOnce(ring, now) {
  const open = now - new Date(ring.createdAt) < SAFETY_LIMIT_MS
    && (ring.kind === 'store_order' ? await storeOrderStillOpen(ring) : await driverOrderStillOpen(ring));
  if (!open) {
    await OrderRing.updateOne(
      { _id: ring._id, nextAt: { $ne: null } },
      { $set: { nextAt: null, endedAt: now, endReason: 'gone' } },
    );
    return false;
  }
  const devices = await PushToken.find({ userId: ring.userId, ringRepeat: true })
    .select('token soundSet')
    .lean();
  if (devices.length === 0) {
    await OrderRing.updateOne({ _id: ring._id }, { $set: { nextAt: null, endedAt: now, endReason: 'no_device' } });
    return false;
  }
  await sendPushToTokens(devices, {
    title: ring.title || 'طلب جديد',
    body: ring.body || '',
    collapseKey: collapseKey(ring.kind, ring.refId),
    data: {
      type: ring.kind === 'store_order' ? 'store_new_order' : 'new_order',
      orderId: String(ring.refId),
      // The open app rings by itself and passes over these.
      ringRepeat: '1',
    },
  });
  return true;
}

/**
 * Rings every row that is due. Each row is claimed first (its next ring
 * moved on), so a second server or a slow round never rings it twice.
 */
async function runRingRound(now = new Date()) {
  let rung = 0;
  for (let i = 0; i < BATCH; i += 1) {
    const ring = await OrderRing.findOneAndUpdate(
      { nextAt: { $ne: null, $lte: now } },
      { $set: { nextAt: new Date(now.getTime() + RING_EVERY_MS) }, $inc: { rings: 1 } },
      { sort: { nextAt: 1 }, returnDocument: 'after' },
    ).lean();
    if (!ring) break;
    try {
      if (await ringOnce(ring, now)) rung += 1;
    } catch (err) {
      console.error('Order ring failed:', String(err?.message || err).split('\n')[0]);
    }
  }
  return rung;
}

let ringTimer = null;

/** Rings what is due every few seconds while the database is connected. */
function startOrderRings({ isConnected = () => true } = {}) {
  if (ringTimer) return;
  let running = false;
  ringTimer = setInterval(async () => {
    if (running || !isConnected()) return;
    running = true;
    try {
      await runRingRound(new Date());
    } catch (err) {
      console.error('Order ring round failed:', String(err?.message || err).split('\n')[0]);
    } finally {
      running = false;
    }
  }, TICK_MS);
  ringTimer.unref?.();
}

function stopOrderRings() {
  clearInterval(ringTimer);
  ringTimer = null;
}

module.exports = {
  RING_EVERY_MS,
  SAFETY_LIMIT_MS,
  collapseKey,
  startRings,
  markSeen,
  runRingRound,
  startOrderRings,
  stopOrderRings,
};
