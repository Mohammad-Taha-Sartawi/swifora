// Where the money of one order goes, for the dashboard's order window (the
// owner, 2026-12-24): what the customer pays, the insurance and the
// commission that are the platform's, and what the driver and the store keep.
// For a delivery, a store's order with its delivery, «استلام من المحل», and
// an order the store delivered itself («بوصّلها أنا»: its delivery price is
// the store's, and it owes the platform what a driver would have).
// Every figure is one the order or the store's account holds: nothing is
// worked out again from today's settings.
//   the customer's total = the insurance + the commission + an earlier debt
//                          + the driver's net + the store's net
const { orderMoney } = require('./orderMoney');
const { closedByStore, isPickup, isStoreDelivery, pickupStage, storeDeliveryFeeOf } = require('./storePickup');
const DeliveryReturn = require('../models/DeliveryReturn');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const { commissionOfOrder, isFreeOwnDelivery } = require('./storeBilling');

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const NO_COMMISSION = Object.freeze({ amount: 0, vat: 0 });
const STORE_OVER = Object.freeze(['refused', 'cancelled', 'expired']);
/** A line of the store's account that still counts on it, paid or not. */
const counts = (line) => Boolean(line) && !line.voidedAt && !line.creditedAt;

/** Why the driver's commission is 0, or ''. */
function driverReason(money) {
  if (money.commission > 0) return '';
  if (money.commissionWaived) return 'waived';
  if (money.commissionFree) return 'free';
  return money.subscription ? 'subscription' : 'none';
}

/**
 * The store's commission on the order from its account's [line], and why it
 * is 0. [over]: the order did not go through, so a line taken off the
 * account says what it would have been.
 */
function storeCommission({ storeOrder, line, over }) {
  if (storeOrder.commissionExemptAt) return { ...NO_COMMISSION, reason: 'waived' };
  if (!line) return { ...NO_COMMISSION, reason: storeOrder.moneyPending && !over ? 'pending' : 'none' };
  if (!counts(line) && !over) return { ...NO_COMMISSION, reason: 'waived' };
  return { ...commissionOfOrder(line, storeOrder.goodsPrice), reason: '' };
}

/**
 * What the store owes for delivering the order itself, from its account's
 * [line] ('own_delivery'), and why it is 0; null for any other order. It is
 * written at 0 in the store's free month, and when the amount itself is 0.
 */
function ownDeliveryCommission({ storeOrder, line, over }) {
  if (!isStoreDelivery(storeOrder)) return null;
  if (storeOrder.commissionExemptAt) return { ...NO_COMMISSION, reason: 'waived' };
  if (!line) return { ...NO_COMMISSION, reason: storeOrder.moneyPending && !over ? 'pending' : 'none' };
  if (!counts(line) && !over) return { ...NO_COMMISSION, reason: 'waived' };
  const zero = isFreeOwnDelivery(line) ? 'free' : 'none';
  return { amount: round2(line.amount), vat: round2(line.vat), reason: line.amount > 0 ? '' : zero };
}

/**
 * [order]: the delivery, [storeOrder]: the store's order, either may be
 * null. [line], [insuranceLine], [ownLine]: the store's commission,
 * insurance and own-delivery lines for it. [answered]: the driver gave it
 * back and the customer then said it arrived (deliveryReturns.answerReturn):
 * no insurance or debt moved with the driver. [byTeam]: the team set the
 * price. Null while no price is agreed.
 */
function orderSplit({ order = null, storeOrder = null, line = null, insuranceLine = null, ownLine = null, answered = false, byTeam = false }) {
  const money = orderMoney(order);
  const agreed = storeOrder && storeOrder.goodsPrice != null && Boolean(storeOrder.agreedAt || storeOrder.orderId);
  if (!money && !agreed) return null;

  const pickup = isPickup(storeOrder);
  const over = order
    ? ['cancelled', 'expired'].includes(order.status)
    : STORE_OVER.includes(storeOrder.status);
  // With no driver yet, what the store's side is known to be.
  const goods = money ? money.goods : round2(storeOrder.goodsPrice);
  const storeFee = money ? money.storeInsurance : round2(storeOrder.insuranceFee);
  const storeInsurance = answered && !counts(insuranceLine) ? 0 : storeFee;
  // The delivery's own: an undone cancellation may have lowered it there.
  const oldDebt = answered ? 0 : round2((order || storeOrder).debtCharge);
  const driverInsurance = money && !answered ? money.insurance : 0;

  const store = agreed ? storeCommission({ storeOrder, line, over }) : null;
  const own = agreed ? ownDeliveryCommission({ storeOrder, line: ownLine, over }) : null;
  const ownPrice = own ? storeDeliveryFeeOf(storeOrder) : 0;
  const delivery = money ? money.delivery : (own ? ownPrice : null);
  const fromStore = round2((store ? store.amount : 0) + (own ? own.amount : 0));
  const fromDriver = money ? money.commission : 0;
  const vat = round2((money ? money.vat : 0) + (store ? store.vat : 0) + (own ? own.vat : 0));
  const commission = round2(fromDriver + fromStore);

  return {
    pickup,
    ownDelivery: Boolean(own),
    over,
    done: order ? order.status === 'completed' : pickupStage(storeOrder) === 'handed_over',
    answered,
    byTeam,
    // «حساب عرض» (services/demoKits.js): nothing of it is counted.
    demo: Boolean(order?.demoKitId),
    // The store agreed and no driver has the order: the delivery is not in it.
    waitingDriver: !money && !closedByStore(storeOrder) && !over,
    // The store's own account of the order is not kept (an old order, say).
    storeUnknown: !agreed && goods > 0,
    // It ended without a sale and still counts on the store's account: the
    // goods stayed with the driver, say.
    storeStillOwes: {
      commission: over && Boolean(store) && ((store.amount > 0 && counts(line)) || (Boolean(own) && own.amount > 0 && counts(ownLine))),
      insurance: over && counts(insuranceLine) && insuranceLine.amount > 0,
    },
    customer: {
      delivery,
      goods,
      insurance: round2(driverInsurance + storeInsurance),
      oldDebt,
      total: round2((delivery || 0) + goods + driverInsurance + storeInsurance + oldDebt),
    },
    insurance: {
      total: round2(driverInsurance + storeInsurance),
      driver: driverInsurance,
      store: storeInsurance,
      exempt: order?.insuranceExempt === true,
    },
    commission: {
      total: commission,
      vat,
      beforeVat: round2(commission - vat),
      driver: fromDriver,
      store: fromStore,
      // The store's two parts: on the goods, and for delivering it itself.
      ...(own ? { goods: store.amount, ownDelivery: own.amount } : {}),
    },
    driver: money && {
      price: money.delivery,
      net: money.driverKeeps,
      reason: driverReason(money),
      // The platform's part that comes through him. An old debt is not in
      // it: it goes on to whoever the customer harmed (insurance.payDebts).
      share: round2(driverInsurance + money.commission),
    },
    store: store && {
      goods,
      net: round2(goods + ownPrice - fromStore),
      reason: store.reason,
      // Its own delivery: the price it keeps, and why it owes nothing for it.
      ...(own ? { delivery: ownPrice, ownReason: own.reason } : {}),
      share: round2(storeInsurance + fromStore),
    },
  };
}

/**
 * The team gave the order to its driver at a price it typed, and the customer
 * has agreed to no other one since. [events]: orderEvents.eventsOf,
 * [priceChanges]: orderPriceHistory.priceChangesOf.
 */
function pricedByTeam({ order, events, priceChanges }) {
  if (!order?.acceptedAt) return false;
  const assigned = events.filter((event) => event.type === 'driver_assigned').at(-1);
  // Saved right after the acceptance it made; an older one is another driver's.
  if (!assigned || String(assigned.providerId) !== String(order.providerId) || new Date(assigned.at) < new Date(order.acceptedAt)) return false;
  return !priceChanges.some((change) => change.by === 'driver' && change.answer === 'agreed' && new Date(change.answeredAt) > new Date(assigned.at));
}

/** The same, with what it needs read. */
async function splitOfOrder({ order, storeOrder, events = [], priceChanges = [] }) {
  const lineOf = (kind) => (storeOrder ? StoreBillingEntry.findOne({ storeOrderId: storeOrder._id, kind }).lean() : null);
  const [line, insuranceLine, ownLine, answered] = await Promise.all([
    lineOf('commission'),
    lineOf('insurance'),
    isStoreDelivery(storeOrder) ? lineOf('own_delivery') : null,
    order?.status === 'completed'
      ? DeliveryReturn.exists({ orderId: order._id, customerAnswer: 'received', answeredAt: order.completedAt })
      : null,
  ]);
  return orderSplit({
    order, storeOrder, line, insuranceLine, ownLine, answered: Boolean(answered), byTeam: pricedByTeam({ order, events, priceChanges }),
  });
}

module.exports = { orderSplit, pricedByTeam, splitOfOrder };
