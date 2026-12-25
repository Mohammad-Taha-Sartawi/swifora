// What the customer's home says about their orders under way (the look the
// owner approved 2026-12-23): how many drivers' prices wait on an order, and
// the name of the driver who has it.
const Offer = require('../models/Offer');
const User = require('../models/User');
const { TAKES_ORDERS_FIELDS, offerStands } = require('./driverReach');

/** Adds offersCount to the orders with prices, providerName to those taken. */
async function attachOrderSummary(orders) {
  const offered = orders.filter((order) => order.status === 'offered');
  if (offered.length > 0) {
    const offers = await Offer.find({
      orderId: { $in: offered.map((order) => order._id) },
      status: 'pending',
    })
      .select('orderId providerId')
      .populate('providerId', TAKES_ORDERS_FIELDS)
      .lean();
    const counts = new Map();
    const byId = new Map(offered.map((order) => [String(order._id), order]));
    // As the offers screen lists them: not a driver who switched off since.
    for (const offer of offers) {
      const id = String(offer.orderId);
      if (!offerStands(offer.providerId, byId.get(id))) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    for (const order of offered) order.offersCount = counts.get(String(order._id)) || 0;
  }

  const taken = orders.filter(
    (order) => order.providerId && ['accepted', 'fulfilling'].includes(order.status),
  );
  if (taken.length > 0) {
    const drivers = await User.find({ _id: { $in: taken.map((order) => order.providerId) } })
      .select('fullName').lean();
    const names = new Map(drivers.map((driver) => [String(driver._id), driver.fullName || '']));
    for (const order of taken) order.providerName = names.get(String(order.providerId)) || '';
  }
}

module.exports = { attachOrderSummary };
