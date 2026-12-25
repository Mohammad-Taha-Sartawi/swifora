// Safety net for a store order's money: its commission and insurance are
// booked, and taken off again, just after the order itself is saved. When
// the server stops in between, or a write fails, the 30-second sweep does
// what is missing (2026-12-23 audit). It only finishes what the order's own
// change already decided; nobody is told again.
const StoreOrder = require('../models/StoreOrder');
const { bookAgreedOrder, ordersWithOwedLines, voidStoreCommission } = require('./storeBilling');
const { DELIVERY_ENDED_UNSOLD, SOLD_STORE_ORDER } = require('./storeOrderSales');
const { CLOSED_BY_STORE } = require('./storePickup');

// The request itself has this long to finish.
const SETTLE_MS = 60 * 1000;
const VOID_REPAIR_MS = 48 * 60 * 60 * 1000;
// Orders older than this are over (it also keeps the query on its index).
const ORDER_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const BATCH = 100;

/** Agreed with the customer, but its money was not booked. */
async function bookMissing(now) {
  const rows = await StoreOrder.find({
    moneyPending: true,
    agreedAt: { $lte: new Date(now.getTime() - SETTLE_MS) },
  }).limit(BATCH).lean();
  let booked = 0;
  for (const row of rows) {
    const sold = await StoreOrder.exists({ _id: row._id, ...SOLD_STORE_ORDER });
    if (!sold) {
      await StoreOrder.updateOne({ _id: row._id }, { $unset: { moneyPending: 1 } });
      continue;
    }
    if (await bookAgreedOrder(row, { now })) booked += 1;
  }
  return booked;
}

function voidReasonOf(row) {
  if (row.returnedAt) return 'goods_returned';
  if (row.status === 'cancelled') return `${row.cancelledBy || 'admin'}_cancelled`;
  return row.deliveryCancelledAt ? 'delivery_cancelled' : 'delivery_closed';
}

/**
 * Not sold after all, but still charged. (A pickup closed at the counter:
 * storePickupFlow.js; one cancelled before it was ready: here.)
 */
async function voidLeft(now) {
  const between = { $gte: new Date(now.getTime() - VOID_REPAIR_MS), $lte: new Date(now.getTime() - SETTLE_MS) };
  const rows = await StoreOrder.find({
    status: { $in: ['cancelled', 'ready'] },
    createdAt: { $gte: new Date(now.getTime() - ORDER_AGE_MS) },
    agreedAt: { $ne: null },
    $or: [
      // A pickup or the store's own delivery («بوصّلها أنا») closed after
      // ready is its own sweep's (storePickupFlow.js).
      { fulfillment: { $nin: [...CLOSED_BY_STORE] }, status: 'cancelled', cancelledAt: between },
      { fulfillment: { $in: [...CLOSED_BY_STORE] }, status: 'cancelled', cancelledAt: between, deliveryClosedAt: null },
      { fulfillment: { $nin: [...CLOSED_BY_STORE] }, returnedAt: between },
      { fulfillment: { $nin: [...CLOSED_BY_STORE] }, deliveryClosedAt: between, ...DELIVERY_ENDED_UNSOLD },
    ],
  }).select('_id status cancelledBy returnedAt deliveryCancelledAt').lean();
  if (rows.length === 0) return 0;
  const owed = new Set(await ordersWithOwedLines(rows.map((row) => row._id)));
  let voided = 0;
  for (const row of rows) {
    if (!owed.has(String(row._id))) continue;
    await voidStoreCommission(row._id, voidReasonOf(row), { now });
    voided += 1;
  }
  return voided;
}

async function repairStoreOrderMoney({ now = new Date() } = {}) {
  return { booked: await bookMissing(now), voided: await voidLeft(now) };
}

module.exports = { repairStoreOrderMoney };
