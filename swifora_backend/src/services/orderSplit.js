// Where the money of one order goes, for the dashboard's order window (the
// owner, 2026-12-24): what the customer pays, the insurance and the
// commission that are the platform's, and what the driver and the store keep.
// For a delivery, a store's order with its delivery, and «استلام من المحل».
// Every figure is one the order or the store's account holds: nothing is
// worked out again from today's settings.
//   the customer's total = the insurance + the commission + an earlier debt
//                          + the driver's net + the store's net
const { orderMoney } = require('./orderMoney');
const { isPickup } = require('./storePickup');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const { commissionOfOrder } = require('./storeBilling');

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const NO_COMMISSION = Object.freeze({ amount: 0, vat: 0 });
const STORE_OVER = Object.freeze(['refused', 'cancelled', 'expired']);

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
  if (!line) return { ...NO_COMMISSION, reason: storeOrder.moneyPending ? 'pending' : 'none' };
  if ((line.voidedAt || line.creditedAt) && !over) return { ...NO_COMMISSION, reason: 'none' };
  return { ...commissionOfOrder(line, storeOrder.goodsPrice), reason: '' };
}

/**
 * [order]: the delivery, [storeOrder]: the store's order, either may be
 * null. [line]: the store's commission line for it. Null while no price is
 * agreed.
 */
function orderSplit({ order = null, storeOrder = null, line = null }) {
  const money = orderMoney(order);
  const agreed = storeOrder && storeOrder.goodsPrice != null && Boolean(storeOrder.agreedAt || storeOrder.orderId);
  if (!money && !agreed) return null;

  const pickup = isPickup(storeOrder);
  const over = order
    ? ['cancelled', 'expired'].includes(order.status)
    : STORE_OVER.includes(storeOrder.status);
  // With no driver yet, what the store's side is known to be.
  const goods = money ? money.goods : round2(storeOrder.goodsPrice);
  const storeInsurance = money ? money.storeInsurance : round2(storeOrder.insuranceFee);
  const oldDebt = money ? money.oldDebt : round2(storeOrder.debtCharge);
  const driverInsurance = money ? money.insurance : 0;

  const store = agreed ? storeCommission({ storeOrder, line, over }) : null;
  const fromStore = store ? round2(store.amount) : 0;
  const fromDriver = money ? money.commission : 0;
  const vat = round2((money ? money.vat : 0) + (store ? store.vat : 0));
  const commission = round2(fromDriver + fromStore);

  return {
    pickup,
    over,
    // The store agreed and no driver has the order: the delivery is not in it.
    waitingDriver: !money && !pickup && !over,
    // The store's own account of the order is not kept (an old order, say).
    storeUnknown: !agreed && goods > 0,
    // It ended without a sale and is still on the store's account: the goods
    // stayed with the driver, say.
    storeStillOwes: over && Boolean(store) && store.amount > 0 && !line.voidedAt && !line.creditedAt,
    customer: {
      delivery: money ? money.delivery : null,
      goods,
      insurance: round2(driverInsurance + storeInsurance),
      oldDebt,
      total: round2((money ? money.delivery : 0) + goods + driverInsurance + storeInsurance + oldDebt),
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
    },
    driver: money && {
      price: money.delivery,
      net: money.driverKeeps,
      reason: driverReason(money),
      // He takes the cash, so he owes the platform its part.
      owes: round2(money.insurance + money.oldDebt + money.commission),
    },
    store: store && {
      goods,
      net: round2(goods - fromStore),
      reason: store.reason,
      // At a pickup the store takes the cash, the earlier debt with it.
      owes: round2(storeInsurance + fromStore + (pickup ? oldDebt : 0)),
    },
  };
}

/** The same, with the store's line read. */
async function splitOfOrder({ order, storeOrder }) {
  const line = storeOrder
    ? await StoreBillingEntry.findOne({ storeOrderId: storeOrder._id, kind: 'commission' }).lean()
    : null;
  return orderSplit({ order, storeOrder, line });
}

module.exports = { orderSplit, splitOfOrder };
