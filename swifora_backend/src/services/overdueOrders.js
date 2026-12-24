// Orders that have taken too long since a driver took them, by the hours the
// owner chose (2026-12-24; below, those until he chooses). Nothing ends
// them by itself (a real delivery can take long); the dashboard lists them
// under "يحتاج إلى متابعة" so the team calls and completes or cancels them.
//
//   accepted     the driver accepted and has not started for 6 hours
//   fulfilling   on the way for 3 hours (from the start, or the
//                acceptance for an order without a start time)
//   unconfirmed  finished without the customer's delivery code, and the
//                customer has not answered for 15 minutes (confirmMinutes
//                of services/orderTimes.js): it never completes by itself
//                (services/codeRequired.js)
//
// Any other order whose driver asked the customer to confirm the delivery
// is confirmed by itself after those minutes, so it does not stay here.
const { ownerValue } = require('./ownerSettings');
const { orderTimes, unconfirmedSince } = require('./orderTimes');
const { wholeNumberSetting } = require('./wholeNumberSetting');

const HOUR_MS = 60 * 60 * 1000;
const setting = wholeNumberSetting('lateOrders', {
  acceptedHours: { label: 'سائق أخذ الطلب وما بلّش التوصيل', unit: 'hour', min: 1, max: 72, normal: 6 },
  fulfillingHours: { label: 'الطلب بالطريق وما وصل', unit: 'hour', min: 1, max: 72, normal: 3 },
});

async function unconfirmedFilter(now = new Date()) {
  return {
    status: 'fulfilling',
    customerMustConfirm: true,
    ...unconfirmedSince(await orderTimes(), now),
  };
}

/** The hours after which an order is late: { acceptedHours, fulfillingHours }. */
async function lateHours() {
  return (await ownerValue(setting.KEY)) || setting.DEFAULT;
}

async function overdueOrdersFilter(now = new Date()) {
  const { acceptedHours, fulfillingHours } = await lateHours();
  const acceptedBefore = new Date(now.getTime() - acceptedHours * HOUR_MS);
  const startedBefore = new Date(now.getTime() - fulfillingHours * HOUR_MS);
  return {
    $or: [
      { status: 'accepted', acceptedAt: { $lte: acceptedBefore } },
      { status: 'fulfilling', fulfillingAt: { $lte: startedBefore } },
      { status: 'fulfilling', fulfillingAt: null, acceptedAt: { $lte: startedBefore } },
      await unconfirmedFilter(now),
    ],
  };
}

/** Since when the order has been waiting in its state. */
function overdueSince(order) {
  if (order.customerMustConfirm && order.completionRequestedAt) return order.completionRequestedAt;
  return order.status === 'fulfilling'
    ? (order.fulfillingAt || order.acceptedAt || null)
    : (order.acceptedAt || null);
}

module.exports = {
  ...setting,
  lateHours,
  overdueOrdersFilter,
  overdueSince,
  unconfirmedFilter,
};
