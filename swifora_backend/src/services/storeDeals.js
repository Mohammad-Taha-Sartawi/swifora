// «خصومات وعروض المتاجر» (the owner, 2026-12-17): a store puts an item of
// its list on offer at a lower price for 1 to 30 days. It shows at once
// (no review; the team can remove it), customers pay the offer price until
// it ends, then the item is at its own price again by itself.
const mongoose = require('mongoose');
const StoreItem = require('../models/StoreItem');
const { CatalogError, priceOf } = require('./storeCatalog');
const { activeDeal, dealOut, percentOff, priceNow } = require('./storeDealPrice');

const DEAL_MAX_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
// The deals page shows at most this many (biggest discount first).
const DEALS_LIMIT = 200;

const money = (value) => Math.round(value * 100) / 100;

async function itemOfStore(storeId, itemId) {
  const item = mongoose.isValidObjectId(itemId) ? await StoreItem.findOne({ _id: itemId, storeId }) : null;
  if (!item) throw new CatalogError(404, 'ITEM_NOT_FOUND', 'الصنف غير موجود.');
  return item;
}

/**
 * Puts the item on offer: { price, days }. The price must be below the
 * item's; 1 to 30 days from now. A running offer is replaced.
 */
async function setDeal(storeId, itemId, body, now = new Date()) {
  const item = await itemOfStore(storeId, itemId);
  if (item.adminHidden) throw new CatalogError(409, 'ITEM_HIDDEN', 'هذا الصنف مخفي من فريق Swifora.');
  const price = priceOf(body?.price);
  if (price === null || !(price < item.price)) {
    throw new CatalogError(400, 'INVALID_DEAL_PRICE', `سعر العرض لازم يكون أقل من سعر الصنف (${item.price} ₪).`);
  }
  const days = Number(body?.days);
  if (!Number.isInteger(days) || days < 1 || days > DEAL_MAX_DAYS) {
    throw new CatalogError(400, 'INVALID_DEAL_DAYS', `مدة العرض من يوم إلى ${DEAL_MAX_DAYS} يوماً.`);
  }
  item.deal = { price: money(price), startsAt: now, endsAt: new Date(now.getTime() + days * DAY_MS) };
  item.updatedAt = now;
  await item.save();
  return item;
}

/** Ends the item's offer now (the store, or the team). */
async function stopDeal(storeId, itemId) {
  const item = await itemOfStore(storeId, itemId);
  item.deal = null;
  item.updatedAt = new Date();
  await item.save();
  return item;
}

/**
 * The running offers customers see: items shown and available, of stores
 * customers can open ([storeMatch]: the same stores as their lists), in
 * [storeIds] when given. Biggest discount first; [arrange] may move them
 * before the list is cut to [limit] (the pinned stores, services/storePin.js).
 */
async function runningDeals({
  storeIds = null, now = new Date(), limit = DEALS_LIMIT, arrange = (rows) => rows,
} = {}) {
  const match = {
    'deal.endsAt': { $gt: now },
    status: 'available',
    adminHidden: { $ne: true },
    $expr: { $lt: ['$deal.price', '$price'] },
  };
  if (storeIds) match.storeId = { $in: storeIds };
  const items = await StoreItem.find(match).limit(DEALS_LIMIT * 5).lean();
  const rows = items
    .map((item) => ({ item, percent: percentOff(item.price, item.deal.price) }))
    .sort((a, b) => b.percent - a.percent || a.item.deal.endsAt - b.item.deal.endsAt)
  return arrange(rows).slice(0, limit);
}

module.exports = {
  DEAL_MAX_DAYS,
  activeDeal,
  dealOut,
  percentOff,
  priceNow,
  runningDeals,
  setDeal,
  stopDeal,
};
