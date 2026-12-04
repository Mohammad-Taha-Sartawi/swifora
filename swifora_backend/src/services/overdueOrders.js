// Orders that have taken too long since a driver took them. Nothing ends
// them by itself (a real delivery can take long); the dashboard lists them
// under "يحتاج إلى متابعة" so the team calls and completes or cancels them.
//
//   accepted     the driver accepted and has not started for 6 hours
//   fulfilling   on the way for 3 hours (from the start, or the
//                acceptance for an order without a start time)
//
// An order whose driver asked the customer to confirm the delivery is
// confirmed by itself after 15 minutes, so it does not stay here.

const HOUR_MS = 60 * 60 * 1000;
const ACCEPTED_OVERDUE_MS = 6 * HOUR_MS;
const FULFILLING_OVERDUE_MS = 3 * HOUR_MS;

function overdueOrdersFilter(now = new Date()) {
  const acceptedBefore = new Date(now.getTime() - ACCEPTED_OVERDUE_MS);
  const startedBefore = new Date(now.getTime() - FULFILLING_OVERDUE_MS);
  return {
    $or: [
      { status: 'accepted', acceptedAt: { $lte: acceptedBefore } },
      { status: 'fulfilling', fulfillingAt: { $lte: startedBefore } },
      { status: 'fulfilling', fulfillingAt: null, acceptedAt: { $lte: startedBefore } },
    ],
  };
}

/** Since when the order has been waiting in its state. */
function overdueSince(order) {
  return order.status === 'fulfilling'
    ? (order.fulfillingAt || order.acceptedAt || null)
    : (order.acceptedAt || null);
}

module.exports = {
  ACCEPTED_OVERDUE_MS,
  FULFILLING_OVERDUE_MS,
  overdueOrdersFilter,
  overdueSince,
};
