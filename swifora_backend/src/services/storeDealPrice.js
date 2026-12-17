// An item's offer price (services/storeDeals.js): pure, so the list, the
// cart and the deals page read it the same way without loading each other.

/** The item's running offer, or null (none, ended, or no longer lower). */
function activeDeal(item, now = new Date()) {
  const deal = item?.deal;
  if (!deal || !(deal.endsAt instanceof Date) || deal.endsAt <= now) return null;
  if (!(deal.price < item.price)) return null;
  return deal;
}

/** What a customer pays for the item now (its offer price while it runs). */
function priceNow(item, now = new Date()) {
  const deal = activeDeal(item, now);
  return deal ? deal.price : item.price;
}

/** The discount in whole percent (35 → 28 is 20). */
function percentOff(listPrice, price) {
  if (!(listPrice > 0) || !(price < listPrice)) return 0;
  return Math.round(((listPrice - price) / listPrice) * 100);
}

/** The offer as the apps see it, or null. */
function dealOut(item, now = new Date()) {
  const deal = activeDeal(item, now);
  if (!deal) return null;
  return {
    price: deal.price,
    listPrice: item.price,
    percent: percentOff(item.price, deal.price),
    startsAt: deal.startsAt.toISOString(),
    endsAt: deal.endsAt.toISOString(),
  };
}

module.exports = { activeDeal, dealOut, percentOff, priceNow };
