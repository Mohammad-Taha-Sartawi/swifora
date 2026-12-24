// The delivery prices the owner sets (2026-12-24): the lowest price a driver
// may offer or change to, in shekels, and the quick price buttons of the
// driver's screen. Offers below the lowest are rejected by the server; the
// app reads both from it and keeps the same defaults when it cannot.
const { ownerValue } = require('./ownerSettings');

const KEY = 'offerPricing';
// Nothing set: the figures from before the setting.
const MIN_OFFER_PRICE = 9;
const MAX_OFFER_PRICE = 100000;
const DEFAULT = Object.freeze({ minPrice: MIN_OFFER_PRICE, quickPrices: Object.freeze([9, 12, 15, 20]) });
// What the owner may choose: a slip like 90 or 900 is caught.
const LOWEST_MIN = 1;
const HIGHEST_MIN = 100;
const HIGHEST_QUICK = 1000;
const MAX_QUICK_PRICES = 4;

const wholeIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const numberOf = (value) => (typeof value === 'string' && value.trim() ? Number(value.trim()) : value);

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const minPrice = numberOf(body.minPrice);
  if (!wholeIn(minPrice, LOWEST_MIN, HIGHEST_MIN)) {
    return { error: `أقل سعر توصيل: رقم صحيح بالشيكل من ${LOWEST_MIN} إلى ${HIGHEST_MIN}.` };
  }
  if (!Array.isArray(body.quickPrices)) return { error: 'اكتب أزرار الأسعار السريعة.' };
  const quickPrices = body.quickPrices.map(numberOf)
    .filter((price) => price !== '' && price !== null && price !== undefined);
  if (quickPrices.length < 1 || quickPrices.length > MAX_QUICK_PRICES) {
    return { error: `اكتب من زر واحد إلى ${MAX_QUICK_PRICES} أزرار أسعار.` };
  }
  if (!quickPrices.every((price) => wholeIn(price, 1, HIGHEST_QUICK))) {
    return { error: `أزرار الأسعار أرقام صحيحة بالشيكل، لحد ${HIGHEST_QUICK}.` };
  }
  if (quickPrices.some((price) => price < minPrice)) {
    return { error: `كل زر لازم يكون ${minPrice} ₪ أو أكثر، لأنه هاد أقل سعر.` };
  }
  if (quickPrices.some((price, index) => index > 0 && price <= quickPrices[index - 1])) {
    return { error: 'رتّب الأزرار من الأقل للأكثر، وبدون تكرار.' };
  }
  return { value: { minPrice, quickPrices } };
}

function changes(from, to) {
  const buttons = (value) => value.quickPrices.join('، ');
  return [
    { label: 'أقل سعر توصيل', from: `${from.minPrice} ₪`, to: `${to.minPrice} ₪` },
    { label: 'أزرار الأسعار', from: buttons(from), to: buttons(to) },
  ].filter((change) => change.from !== change.to);
}

/** { minPrice, quickPrices } as they are now. */
async function offerPricing() {
  return (await ownerValue(KEY)) || DEFAULT;
}

module.exports = {
  DEFAULT,
  KEY,
  MAX_OFFER_PRICE,
  MIN_OFFER_PRICE,
  changes,
  offerPricing,
  parse,
};
