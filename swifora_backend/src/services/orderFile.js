// What the dashboard's order window shows beside the order itself, for a
// delivery order and for a store's: the people to write to, the money, the
// price changes, what happened when, and what the team can do on it now.
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const Store = require('../models/Store');
const User = require('../models/User');
const { ACCEPTABLE_ORDER_STATUSES } = require('./orderLifecycle');
const { canSeeMoney } = require('./moneyVisibility');
const { adminCan } = require('./adminPermissions');
const { eventsOf } = require('./orderEvents');
const { priceChangesOf } = require('./orderPriceHistory');
const { orderTimeline } = require('./orderTimeline');
const { splitOfOrder } = require('./orderSplit');
const { exemptionState } = require('./commissionExemptions');
const { refundsOnOrder } = require('./customerRefunds');
const { orderInvoice } = require('./orderInvoice');
const { storeSteps } = require('./storeOrderByTeam');
const { editableFields } = require('./orderEdit');
const { canWiden } = require('./orderWiden');
const { codesView } = require('./orderCodes');
const { undoHint } = require('./orderUndo');
const { inPalestine } = require('./storeFields');
const { metresBetween } = require('./orderRoute');
const { hisHere } = require('./placeScope');

const RUNNING = Object.freeze(['accepted', 'fulfilling']);
// The driver's app has not said where he is for this long.
const STALE_MS = 5 * 60 * 1000;

const numberOf = (doc) => String(doc._id).slice(-8).toUpperCase();

/**
 * The accounts on the order the team may write to, those still there;
 * [elsewhere]: of a governorate that is not this staff member's.
 */
async function peopleOf(order, storeOrder, store) {
  const ids = {
    customer: (order || storeOrder).customerId,
    driver: order?.providerId || null,
    store: storeOrder?.storeUserId || null,
  };
  const users = await User.find({ _id: { $in: Object.values(ids).filter(Boolean) } })
    .select('fullName publicId').lean();
  const byId = new Map(users.map((user) => [String(user._id), user]));
  const his = await hisHere('account', users.map((user) => user._id));
  const person = (id) => {
    const user = byId.get(String(id || ''));
    return user ? {
      id: String(user._id), name: user.fullName || '', publicId: user.publicId || '', ...(his(user._id) ? {} : { elsewhere: true }),
    } : null;
  };
  const people = { customer: person(ids.customer), driver: person(ids.driver), store: person(ids.store) };
  if (people.store && store?.name) people.store.name = store.name;
  if (people.customer && order?.byStore) people.customer.name = order.byStore.name;
  return people;
}

/** «ابعته لكل سائقين المحافظة»: possible now, or who did it and when. */
function widenView(order, events) {
  if (!order) return null;
  const event = [...events].reverse().find((item) => item.type === 'widened');
  return {
    can: canWiden(order),
    wide: order.sentWider === true,
    at: event?.at || null,
    byName: event ? event.adminName : '',
    // A store's order nobody offered on: it was sent wider by itself.
    automatic: order.sentWider === true && !event,
  };
}

/** The file of the order [id], or null. [kind]: 'order' or 'storeOrder'. */
async function orderFile({ kind, id, adminUser }) {
  const readOrder = (match) => Order.findOne(match).select('+dropoff +pickupPoint +cancelReason').lean();
  let order = kind === 'order' ? await readOrder({ _id: id }) : null;
  const storeOrderId = kind === 'order' ? order?.storeOrderId : id;
  const storeOrder = storeOrderId ? await StoreOrder.findById(storeOrderId).lean() : null;
  if (kind === 'storeOrder' && storeOrder?.orderId) order = await readOrder({ _id: storeOrder.orderId });
  if (!(kind === 'order' ? order : storeOrder)) return null;

  // Its other half may be of a governorate that is not this staff member's
  // (services/placeScope.js). A delivery like that is only money here: who
  // drives it, what was said on it and what is done on it are not his.
  const delivery = order;
  const isHis = async (of, doc) => !doc || (await hisHere(of, [doc._id]))(doc._id);
  const deliveryElsewhere = kind === 'storeOrder' && !await isHis('order', order);
  if (deliveryElsewhere) order = null;
  const storeIsHis = await isHis('storeOrder', storeOrder);

  const store = storeOrder ? await Store.findById(storeOrder.storeId).select('name').lean() : null;
  const [allEvents, orderPrices, storePrices, people] = await Promise.all([
    eventsOf([
      delivery && { kind: 'order', subject: delivery._id },
      storeOrder && { kind: 'storeOrder', subject: storeOrder._id },
    ].filter(Boolean)),
    delivery ? priceChangesOf('order', delivery) : [],
    storeOrder ? priceChangesOf('storeOrder', storeOrder) : [],
    peopleOf(order, storeOrder, store),
  ]);
  const allPriceChanges = [...storePrices, ...orderPrices];
  // What is told of them: the money below needs them all.
  const events = deliveryElsewhere ? allEvents.filter((event) => event.kind === 'storeOrder') : allEvents;
  const priceChanges = deliveryElsewhere ? storePrices : allPriceChanges;
  const driverId = order?.status === 'accepted' ? String(order.providerId) : '';
  const seesMoney = canSeeMoney(adminUser);

  return {
    kind,
    id: String(id),
    number: numberOf(order || storeOrder),
    orderId: order ? String(order._id) : null,
    status: (delivery || storeOrder).status,
    ...(deliveryElsewhere ? { deliveryElsewhere } : {}),
    people,
    // The store that asked for the driver itself: it is the order's customer.
    byStore: order?.byStore ? { id: String(order.byStore.storeId), name: order.byStore.name } : null,
    moneyHidden: !seesMoney,
    money: seesMoney ? await splitOfOrder({ order: delivery, storeOrder, events: allEvents, priceChanges: allPriceChanges }) : null,
    // The commission of each side of his, that can be let off or was
    // (services/commissionExemptions.js), and what the customer got back on the order.
    exemptions: seesMoney ? (await Promise.all([
      order && exemptionState('order', order._id),
      storeOrder && storeIsHis && exemptionState('storeOrder', storeOrder._id),
    ])).filter(Boolean) : [],
    refunds: adminCan(adminUser, 'customerRefunds.view')
      ? await refundsOnOrder({ orderId: order?._id, storeOrderId: storeOrder?._id })
      : [],
    // The store itself is the customer of a driver it ordered: nothing to give back.
    canRefund: Boolean(people.customer) && !people.customer.elsewhere && !order?.byStore,
    // A store's order line by line; null when it has no lines.
    invoice: orderInvoice({ storeOrder, order: delivery, seesMoney }),
    priceChanges,
    timeline: await orderTimeline({
      order,
      storeOrder,
      storeName: store?.name || '',
      events,
      // «عدّل الطلب» changes the two together, and is kept on the delivery.
      editsElsewhere: deliveryElsewhere ? allEvents.filter((event) => event.kind === 'order' && event.type === 'edited') : [],
      priceChanges,
      withReports: adminCan(adminUser, 'reports.view'),
    }),
    edit: editableFields({ order: delivery, storeOrder }),
    driver: {
      currentId: driverId,
      canRemove: Boolean(driverId),
      canAssign: Boolean(order) && (Boolean(driverId) || ACCEPTABLE_ORDER_STATUSES.includes(order.status)),
      withGoods: order?.status === 'fulfilling',
    },
    widen: widenView(order, events),
    // Each code in use now, and whether it is locked: never its digits.
    codes: codesView(order, storeOrder),
    // Ended less than a day ago: it may be put back (services/orderUndo.js).
    undo: deliveryElsewhere ? null : undoHint({ order, storeOrder }),
    // The store's next step, when the team may do it for the store.
    storeSteps: kind === 'storeOrder' ? await storeSteps(storeOrder) : null,
    // The place itself is asked for under orders.view (GET /:id/location):
    // whoever sees stores only is not offered a map that would be refused.
    map: RUNNING.includes(order?.status) && adminCan(adminUser, 'orders.view'),
  };
}

const placeOf = (point) => (point && inPalestine(point.lat, point.lng) ? { lat: point.lat, lng: point.lng } : null);

/**
 * Where the driver of a running order is, with its pick-up and drop-off.
 * Null when no driver has the order now: his place is nobody's business.
 */
async function orderLocation(orderId, now = new Date()) {
  const order = await Order.findOne({ _id: orderId, status: { $in: RUNNING }, providerId: { $ne: null } })
    .select('+dropoff +pickupPoint status providerId storeOrderId byStore').lean();
  if (!order) return null;
  let pickup = placeOf(order.pickupPoint);
  if (!pickup) {
    const storeId = order.byStore?.storeId
      || (order.storeOrderId && (await StoreOrder.findById(order.storeOrderId).select('storeId').lean())?.storeId);
    if (storeId) pickup = placeOf((await Store.findById(storeId).select('location').lean())?.location);
  }
  const dropoff = placeOf(order.dropoff);
  const user = await User.findById(order.providerId)
    .select('fullName lastLatitude lastLongitude lastLocationUpdate').lean();
  const place = user && placeOf({ lat: user.lastLatitude, lng: user.lastLongitude });
  const at = user?.lastLocationUpdate || null;
  // Where he is going now: to the goods first, then to the customer.
  const toPickup = order.status === 'accepted' && Boolean(pickup);
  const target = toPickup ? pickup : dropoff;
  return {
    status: order.status,
    driver: place ? {
      ...place,
      name: user.fullName || '',
      at,
      secondsAgo: at ? Math.max(0, Math.round((now - new Date(at)) / 1000)) : null,
      stale: !at || now - new Date(at) > STALE_MS,
    } : null,
    pickup,
    dropoff,
    target: target ? (toPickup ? 'pickup' : 'dropoff') : null,
    // In a straight line: the road is longer.
    metresLeft: place && target ? Math.round(metresBetween(place, target)) : null,
  };
}

module.exports = { orderFile, orderLocation };
