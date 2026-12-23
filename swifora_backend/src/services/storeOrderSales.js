// Which store orders count as sold, once the customer agreed to the price:
// the same rule for the store's sales, the month's sheet and its commission.

/** Sold: not refused, cancelled, expired or brought back. */
const SOLD_STORE_ORDER = Object.freeze({
  status: { $nin: ['cancelled', 'refused', 'expired'] },
  deliveryCancelledAt: null,
  returnedAt: null,
  // Goods the store would not take back stayed sold (its commission stays
  // too: services/storeReturns.js).
  $or: [{ deliveryClosedAt: null }, { deliveredAt: { $ne: null } }, { returnRefusedAt: { $ne: null } }],
});

/** Its delivery ended without a sale: cancelled, or with no driver in time. */
const DELIVERY_ENDED_UNSOLD = Object.freeze({
  $or: [
    { deliveryCancelledAt: { $ne: null } },
    { deliveryClosedAt: { $ne: null }, deliveredAt: null, returnRefusedAt: null },
  ],
});

/** Did not go through, whenever that was. */
const STORE_ORDER_NOT_COMPLETED = Object.freeze({
  $or: [
    { status: { $in: ['refused', 'cancelled', 'expired'] } },
    { returnedAt: { $ne: null } },
    ...DELIVERY_ENDED_UNSOLD.$or,
  ],
});

module.exports = { DELIVERY_ENDED_UNSOLD, SOLD_STORE_ORDER, STORE_ORDER_NOT_COMPLETED };
