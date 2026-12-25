// A store's order as an invoice, for the dashboard's order window: its items
// with their options, quantity and prices, then what is added to them and
// what the customer pays at the end. Every figure is one the order holds:
// nothing is read from the store's list, which may have changed since.
// Orders written freely, and those from before lines were kept, have none:
// null, and the window shows their text as before.
const { amountText } = require('./storeCart');
const { orderMoney } = require('./orderMoney');
const { closedByStore, isPickup, isStoreDelivery, pickupView, storeDeliveryFeeOf } = require('./storePickup');

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** What the offer took off this line (lines from before 2026-12-24 do not say). */
const savedOn = (line) => (line.priceBeforeDeal > line.unitPrice
  ? round2((line.priceBeforeDeal - line.unitPrice) * line.quantity)
  : 0);

function lineOut(line) {
  const byWeight = line.sellBy === 'weight';
  return {
    name: line.name,
    options: (line.options || []).map((option) => ({ group: option.group || '', name: option.name, price: round2(option.price) })),
    note: line.note || '',
    // «نص كيلو», «بـ20 ₪ (حوالي 286 غرام)», or «3» with the item's unit.
    quantity: byWeight ? amountText(line.quantity, line.sellBy, line.amount) : `${line.quantity}${line.unit ? ` ${line.unit}` : ''}`,
    byWeight,
    unitPrice: line.unitPrice,
    priceBeforeDeal: savedOn(line) > 0 ? line.priceBeforeDeal : null,
    total: line.lineTotal,
  };
}

/** What is paid on top of the goods, and the end total (null: not known yet). */
function chargesOf(storeOrder, order, seesMoney) {
  if (closedByStore(storeOrder)) {
    // The customer pays it all to the store, its own delivery too.
    return {
      insurance: round2(storeOrder.insuranceFee),
      oldDebt: round2(storeOrder.debtCharge),
      delivery: isStoreDelivery(storeOrder) ? storeDeliveryFeeOf(storeOrder) : null,
      total: pickupView(storeOrder).collectTotal,
    };
  }
  const money = seesMoney ? orderMoney(order) : null;
  return money && {
    insurance: round2(money.insurance + money.storeInsurance),
    oldDebt: money.oldDebt,
    delivery: money.delivery,
    total: money.customerPays,
  };
}

/**
 * [order]: its delivery, once made. [seesMoney] (services/moneyVisibility.js):
 * without it the delivery and the end total of a delivered order stay out,
 * as in the window's money part.
 */
function orderInvoice({ storeOrder, order = null, seesMoney = false }) {
  if (!storeOrder?.items?.length) return null;
  const itemsTotal = round2(storeOrder.listTotal ?? storeOrder.items.reduce((sum, line) => sum + line.lineTotal, 0));
  const dealDiscount = round2(storeOrder.items.reduce((sum, line) => sum + savedOn(line), 0));
  const storeDiscount = round2(storeOrder.discount);
  const goods = storeOrder.goodsPrice ?? null;
  return {
    lines: storeOrder.items.map(lineOut),
    note: storeOrder.cartNote || '',
    // The items without their offers, what the offers took off, and the items
    // as ordered.
    beforeDeals: round2(itemsTotal + dealDiscount),
    dealDiscount,
    itemsTotal,
    storeDiscount,
    // The store changed the price after it confirmed (for something added in
    // the chat, say): the difference, so the figures add up.
    priceChange: goods === null ? 0 : round2(goods - (itemsTotal - storeDiscount)),
    goods,
    pickup: isPickup(storeOrder),
    // «استلام من المحل», or «بوصّلها أنا»: no driver takes the money.
    paysStore: closedByStore(storeOrder),
    // Nobody pays it any more.
    over: ['refused', 'cancelled', 'expired'].includes(storeOrder.status),
    charges: chargesOf(storeOrder, order, seesMoney),
  };
}

module.exports = { orderInvoice };
