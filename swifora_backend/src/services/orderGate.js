// The one gate every new order goes through (routes/orders.js and
// routes/storeOrders.js), and the stores' pages for customers: what the
// owner stopped from the dashboard, a part of the app (services/
// appPauses.js) or a place (services/placeStops.js). With nothing stopped it
// lets everything through. An order already made never comes here: sending
// it again, its offers, its price and its delivery go on to the end.
//
// The refusal is a 409 with the owner's words in `error` (what the apps
// show) and `message`; never the 503 MAINTENANCE, which locks the whole app.
const { stoppedPart } = require('./appPauses');
const { stoppedPlaceMessage } = require('./placeStops');

const refusal = (message, code) => ({ status: 409, body: { error: message, message, code } });

/**
 * Why a new order is refused now ({ status, body }), or null.
 * [fromStore]: an order from a store. [places]: the stored places it touches
 * (the customer's, the pick-up's, the store's); [points]: its map points.
 */
async function newOrderRefusal({ fromStore = false, places = [], points = [] }) {
  const orders = await stoppedPart('orders');
  if (orders) return refusal(orders.message, 'ORDERS_PAUSED');
  const stores = fromStore ? await stoppedPart('stores') : null;
  if (stores) return refusal(stores.message, 'STORES_PAUSED');
  const stopped = await stoppedPlaceMessage({ places, points });
  return stopped ? refusal(stopped, 'PLACE_STOPPED') : null;
}

/** Why the stores are not shown to customers now ({ status, body }), or null. */
async function storesRefusal() {
  const stores = await stoppedPart('stores');
  return stores ? refusal(stores.message, 'STORES_PAUSED') : null;
}

/** Middleware for the lists of stores a customer browses. */
async function storesOpen(req, res, next) {
  try {
    const refused = await storesRefusal();
    return refused ? res.status(refused.status).json(refused.body) : next();
  } catch (error) {
    return next(error);
  }
}

module.exports = { newOrderRefusal, storesOpen, storesRefusal };
