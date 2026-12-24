// The money of one delivery order for the dashboard's order window, line by
// line, from what is stored on the order: the same figures the apps and the
// statements show (never worked out again from today's settings).
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** Null while no driver has the order: there is no price yet. */
function orderMoney(order) {
  if (!order?.providerId || !(Number(order.price) > 0)) return null;
  const delivery = round2(order.price);
  const goods = round2(order.goodsPrice);
  const insurance = round2(order.insuranceFee);
  const storeInsurance = round2(order.storeInsuranceFee);
  const oldDebt = round2(order.debtCharge);
  // The stored commission has its VAT inside (commissionSettings.js).
  const commission = round2(order.platformCommission);
  // (Waived, it is 0 and its VAT went with it.)
  const vat = commission > 0 ? round2(order.commissionVat) : 0;
  return {
    delivery,
    goods,
    insurance,
    storeInsurance,
    oldDebt,
    commission,
    commissionBeforeVat: round2(commission - vat),
    vat,
    vatPercent: round2(order.commissionVatPercent),
    commissionFree: order.commissionFree === true,
    subscription: order.commissionPlan === 'subscription',
    commissionWaived: Boolean(order.commissionWaivedAt),
    driverKeeps: round2(order.providerEarning),
    // As lib/widgets/order_card_parts.dart adds it up for both apps.
    customerPays: round2(delivery + insurance + goods + storeInsurance + oldDebt),
    // A cancelled order: what it would have been.
    collected: order.status === 'completed',
    cancelled: order.status === 'cancelled',
  };
}

module.exports = { orderMoney };
