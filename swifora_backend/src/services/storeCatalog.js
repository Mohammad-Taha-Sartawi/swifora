// The official store's list of items («قائمتي», owner 2026-12-15): the
// store's own sections (StoreCategory) and items (StoreItem), with prices,
// options (size, extras), a state (available / «نفد» / hidden) and a picture
// the team checks first. A store with items customers can see is an
// official store: customers order from its list (a free-text order stays
// possible at every store).
const mongoose = require('mongoose');
const Store = require('../models/Store');
const StoreCategory = require('../models/StoreCategory');
const StoreItem = require('../models/StoreItem');
const { storeText } = require('./storeFields');
const { deleteStoreImage } = require('./storeImages');
const { storeNamePattern } = require('./storeNameSearch');
const { withDealsAsAllowed } = require('./featureSwitches');
const { dealOut, priceNow } = require('./storeDealPrice');

const CATEGORY_NAME_MAX = 40;
const ITEM_NAME_MAX = 60;
const ITEM_DESCRIPTION_MAX = 300;
const UNIT_MAX = 20;
const SELL_BY = Object.freeze(['piece', 'weight']);
const WEIGHT_UNIT = 'كيلو';
const OPTION_NAME_MAX = 40;
const REJECT_REASON_MAX = 200;
const MAX_CATEGORIES = 30;
const MAX_ITEMS = 500;
const MAX_GROUPS = 10;
const MAX_OPTIONS = 20;
const MAX_PRICE = 10000;
const MAX_OPTION_PRICE = 1000;
const STATUSES = Object.freeze(['available', 'sold_out', 'hidden']);
// What customers see: available and «نفد» (faded); never hidden ones.
const SHOWN = Object.freeze(['available', 'sold_out']);

class CatalogError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const invalid = (message, code = 'INVALID_CATALOG_FIELD') => new CatalogError(400, code, message);

/** A price in shekels rounded to agorot, or null when not in [min, max]. */
function priceOf(value, { min = 0, max = MAX_PRICE, allowZero = false } = {}) {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) return null;
  const price = Math.round(number * 100) / 100;
  if (price < min || price > max) return null;
  if (price === 0 && !allowZero) return null;
  return price;
}

function categoryName(value) {
  const name = storeText(value, CATEGORY_NAME_MAX);
  if (!name) throw invalid(`اسم القسم مطلوب، ${CATEGORY_NAME_MAX} حرفاً على الأكثر.`);
  return name;
}

/** The option groups of an item from what the app sent, checked. */
function optionGroupsOf(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw invalid('خيارات الصنف غير صحيحة.');
  if (value.length > MAX_GROUPS) throw invalid(`الصنف يقبل ${MAX_GROUPS} مجموعات خيارات على الأكثر.`);
  return value.map((group) => {
    if (!group || typeof group !== 'object') throw invalid('خيارات الصنف غير صحيحة.');
    const name = storeText(group.name, OPTION_NAME_MAX);
    if (!name) throw invalid(`اسم مجموعة الخيارات مطلوب، ${OPTION_NAME_MAX} حرفاً على الأكثر.`);
    if (!Array.isArray(group.options) || group.options.length === 0) {
      throw invalid(`أضف خياراً واحداً على الأقل في «${name}».`);
    }
    if (group.options.length > MAX_OPTIONS) throw invalid(`«${name}» تقبل ${MAX_OPTIONS} خياراً على الأكثر.`);
    const options = group.options.map((option) => {
      const optionName = storeText(option?.name, OPTION_NAME_MAX);
      if (!optionName) throw invalid(`اسم الخيار في «${name}» مطلوب، ${OPTION_NAME_MAX} حرفاً على الأكثر.`);
      const price = option?.price === undefined || option?.price === null || option?.price === ''
        ? 0
        : priceOf(option.price, { max: MAX_OPTION_PRICE, allowZero: true });
      if (price === null) throw invalid(`سعر «${optionName}» غير صحيح (من 0 إلى ${MAX_OPTION_PRICE} ₪).`);
      return { name: optionName, price };
    });
    const names = new Set(options.map((option) => option.name));
    if (names.size !== options.length) throw invalid(`في «${name}» خياران بنفس الاسم.`);
    // Every question is optional for the customer (the owner, 2026-12-17:
    // a required one kept customers from ordering what they wanted); what
    // an older app sends as "required" is not kept.
    const min = 0;
    const max = Number.isInteger(group.max) ? group.max : 1;
    if (max < 1 || max > options.length) {
      throw invalid(`عدد الاختيارات في «${name}» غير صحيح.`);
    }
    return { name, min, max, options };
  });
}

/**
 * The fields of an item from what the app sent, checked; [partial] for an
 * edit (only what was sent).
 */
function itemFieldsOf(body, { partial = false } = {}) {
  const source = body && typeof body === 'object' ? body : {};
  const fields = {};
  if (!partial || source.name !== undefined) {
    const name = storeText(source.name, ITEM_NAME_MAX);
    if (!name) throw invalid(`اسم الصنف مطلوب، ${ITEM_NAME_MAX} حرفاً على الأكثر.`);
    fields.name = name;
  }
  if (!partial || source.description !== undefined) {
    const description = source.description === undefined || source.description === null
      ? ''
      : storeText(source.description, ITEM_DESCRIPTION_MAX);
    if (description === null) throw invalid(`وصف الصنف ${ITEM_DESCRIPTION_MAX} حرفاً على الأكثر.`);
    fields.description = description;
  }
  if (!partial || source.price !== undefined) {
    const price = priceOf(source.price);
    if (price === null) throw invalid(`سعر الصنف مطلوب، أكثر من 0 وحتى ${MAX_PRICE} ₪.`);
    fields.price = price;
  }
  if (!partial || source.unit !== undefined) {
    const unit = source.unit === undefined || source.unit === null ? '' : storeText(source.unit, UNIT_MAX);
    if (unit === null) throw invalid(`وحدة البيع ${UNIT_MAX} حرفاً على الأكثر.`);
    fields.unit = unit;
  }
  if (!partial || source.sellBy !== undefined) {
    const sellBy = source.sellBy === undefined || source.sellBy === null || source.sellBy === '' ? 'piece' : source.sellBy;
    if (!SELL_BY.includes(sellBy)) throw invalid('طريقة البيع غير صحيحة (بالحبة أو بالوزن).');
    fields.sellBy = sellBy;
    // By the kilo: its price is for one kilo, and the unit says so (older
    // apps show the unit beside the price).
    if (sellBy === 'weight') fields.unit = WEIGHT_UNIT;
  }
  if (!partial || source.optionGroups !== undefined) fields.optionGroups = optionGroupsOf(source.optionGroups);
  if (!partial || source.status !== undefined) {
    const status = source.status === undefined ? 'available' : source.status;
    if (!STATUSES.includes(status)) throw invalid('حالة الصنف غير صحيحة.');
    fields.status = status;
  }
  return fields;
}

function imageOf(image) {
  return {
    url: image?.url || '',
    pendingUrl: image?.pendingUrl || '',
    rejectReason: image?.rejectReason || '',
  };
}

function groupsOut(groups) {
  return (groups || []).map((group) => ({
    id: String(group._id),
    name: group.name,
    // Optional, even on items saved while a question could be required.
    min: 0,
    max: group.max,
    options: group.options.map((option) => ({ id: String(option._id), name: option.name, price: option.price })),
  }));
}

/** An item as its store sees it (everything, the waiting picture too). */
function storeItemOut(item) {
  return {
    id: String(item._id),
    categoryId: String(item.categoryId),
    name: item.name,
    description: item.description || '',
    price: item.price,
    unit: item.unit || '',
    sellBy: item.sellBy === 'weight' ? 'weight' : 'piece',
    status: item.status,
    optionGroups: groupsOut(item.optionGroups),
    image: imageOf(item.image),
    // The 2nd and 3rd pictures, in order.
    moreImages: (item.moreImages || []).map(imageOf),
    adminHidden: item.adminHidden === true,
    adminHiddenReason: item.adminHidden ? item.adminHiddenReason || '' : '',
    // Its running offer («خصومات وعروض المتاجر»), or null.
    deal: dealOut(item),
  };
}

/** An item as customers see it (the approved picture only). */
function customerItemOut(item) {
  return {
    id: String(item._id),
    name: item.name,
    description: item.description || '',
    // What the customer pays now: the offer price while it runs (older
    // apps show it as the price; newer ones strike [deal.listPrice]).
    price: priceNow(item),
    unit: item.unit || '',
    // 'weight': [price] is for one kilo, ordered in quarters of a kilo.
    sellBy: item.sellBy === 'weight' ? 'weight' : 'piece',
    available: item.status === 'available',
    deal: dealOut(item),
    optionGroups: groupsOut(item.optionGroups),
    // The list's picture: the main one, or the first approved one.
    imageUrl: shownImageUrls(item)[0] || '',
    // Up to 3, the main one first; approved ones only.
    imageUrls: shownImageUrls(item),
  };
}

/** The item's approved pictures, the main one first. */
function shownImageUrls(item) {
  return [item.image, ...(item.moreImages || [])]
    .map((image) => image?.url || '')
    .filter(Boolean);
}

/** Every stored picture of an item (to delete them with it). */
function allImageUrls(item) {
  const urls = [];
  for (const image of [item.image, ...(item.moreImages || [])]) urls.push(image?.url, image?.pendingUrl);
  return urls.filter(Boolean);
}

function shownMatch(storeId) {
  return { storeId, status: { $in: SHOWN }, adminHidden: { $ne: true } };
}

/** Keeps Store.catalogCount: how many items customers see. */
async function refreshCatalogCount(storeId) {
  const count = await StoreItem.countDocuments(shownMatch(storeId));
  await Store.updateOne({ _id: storeId }, { $set: { catalogCount: count } });
  return count;
}

async function storeOfUser(userId) {
  const store = await Store.findOne({ userId }).select('_id name sectionId logo cover catalogCount').lean();
  if (!store) throw new CatalogError(404, 'STORE_NOT_FOUND', 'المتجر غير موجود.');
  return store;
}

async function categoryOf(storeId, categoryId) {
  const category = mongoose.isValidObjectId(categoryId)
    ? await StoreCategory.findOne({ _id: categoryId, storeId })
    : null;
  if (!category) throw new CatalogError(404, 'CATEGORY_NOT_FOUND', 'القسم غير موجود.');
  return category;
}

/** Which state of the item this is: when it last changed ('' when unknown). */
function versionOf(item) {
  const unknown = !item?.updatedAt || item.$isDefault?.('updatedAt');
  return unknown ? '' : new Date(item.updatedAt).toISOString();
}

const itemChanged = () => new CatalogError(409, 'ITEM_CHANGED', 'الصنف تغيّر بعد ما فتحته (من المتجر أو من الفريق). شوف الجديد وعدّل من أول.');

/** The pictures exactly as [item] holds them, for an update's filter. */
function samePictures(item) {
  const filter = {};
  const more = item.moreImages || [];
  [['image', item.image], ...more.map((image, index) => [`moreImages.${index}`, image])].forEach(([path, image]) => {
    // An item that never had a picture may not have the field at all.
    for (const field of ['url', 'pendingUrl']) filter[`${path}.${field}`] = image?.[field] || { $in: ['', null] };
  });
  filter[`moreImages.${more.length}`] = { $exists: false };
  return filter;
}

/**
 * The store's item. [version]: the team changes it as it saw it
 * (services/storeItemsByTeam.js); when the store changed it since, the
 * change is refused, here and again as it is saved (saveItem). The store's
 * own changes send none.
 */
async function itemOf(storeId, itemId, version) {
  const item = mongoose.isValidObjectId(itemId) ? await StoreItem.findOne({ _id: itemId, storeId }) : null;
  if (!item) throw new CatalogError(404, 'ITEM_NOT_FOUND', 'الصنف غير موجود.');
  if (version !== undefined) {
    if (version !== versionOf(item)) throw itemChanged();
    item.$where = { updatedAt: version ? new Date(version) : null };
  }
  return item;
}

/** Saves the item; one read with a version only while it is still that one. */
async function saveItem(item) {
  try {
    await item.save();
  } catch (err) {
    const moved = err instanceof mongoose.Error.DocumentNotFoundError || err instanceof mongoose.Error.VersionError;
    if (item.$where && moved) throw itemChanged();
    throw err;
  }
}

/**
 * The whole list as the store sees it: its sections, each with its items
 * ([itemOut]: the dashboard reads a little more of each).
 */
async function storeCatalog(storeId, itemOut = storeItemOut) {
  const [categories, items] = await Promise.all([
    StoreCategory.find({ storeId }).sort({ sortOrder: 1, _id: 1 }).lean(),
    StoreItem.find({ storeId }).sort({ sortOrder: 1, _id: 1 }).lean(),
  ]);
  const byCategory = new Map(categories.map((category) => [String(category._id), []]));
  for (const item of items) byCategory.get(String(item.categoryId))?.push(itemOut(item));
  return categories.map((category) => ({
    id: String(category._id),
    name: category.name,
    items: byCategory.get(String(category._id)) || [],
  }));
}

/**
 * The store's items found by [status] ('unavailable': «نفد» and hidden;
 * or one state; or all) and a name search ([q], Arabic letter forms
 * matched), for «نفد أو مخفي».
 */
async function findStoreItems(storeId, { status = '', q = '' } = {}) {
  const match = { storeId };
  if (status === 'unavailable') match.status = { $in: ['sold_out', 'hidden'] };
  else if (STATUSES.includes(status)) match.status = status;
  const search = typeof q === 'string' ? q.trim().slice(0, ITEM_NAME_MAX) : '';
  if (search) match.name = { $regex: storeNamePattern(search), $options: 'i' };
  const items = await StoreItem.find(match).sort({ name: 1, _id: 1 }).limit(MAX_ITEMS).lean();
  return items.map(storeItemOut);
}

/** The list as customers see it: sections that have items, no hidden item. */
async function customerCatalog(storeId) {
  const [categories, items] = await Promise.all([
    StoreCategory.find({ storeId }).sort({ sortOrder: 1, _id: 1 }).lean(),
    StoreItem.find(shownMatch(storeId)).sort({ sortOrder: 1, _id: 1 }).lean().then(withDealsAsAllowed),
  ]);
  const byCategory = new Map(categories.map((category) => [String(category._id), []]));
  for (const item of items) byCategory.get(String(item.categoryId))?.push(customerItemOut(item));
  return categories
    .map((category) => ({ id: String(category._id), name: category.name, items: byCategory.get(String(category._id)) || [] }))
    .filter((category) => category.items.length > 0);
}

/**
 * [id]: the new record's own id when the dashboard chose it, so pressing
 * «حفظ» twice adds one, not two.
 */
async function addCategory(storeId, body, { id } = {}) {
  const name = categoryName(body?.name);
  const count = await StoreCategory.countDocuments({ storeId });
  if (count >= MAX_CATEGORIES) {
    throw new CatalogError(409, 'CATALOG_LIMIT', `القائمة تقبل ${MAX_CATEGORIES} قسماً على الأكثر.`);
  }
  const last = await StoreCategory.findOne({ storeId }).sort({ sortOrder: -1 }).select('sortOrder').lean();
  return StoreCategory.create({
    ...(id ? { _id: id } : {}), storeId, name, sortOrder: (last?.sortOrder ?? -1) + 1,
  });
}

async function renameCategory(storeId, categoryId, body) {
  const category = await categoryOf(storeId, categoryId);
  category.name = categoryName(body?.name);
  category.updatedAt = new Date();
  await category.save();
  return category;
}

/** Deletes an empty section (its items are moved or deleted first). */
async function deleteCategory(storeId, categoryId) {
  const category = await categoryOf(storeId, categoryId);
  if (await StoreItem.exists({ storeId, categoryId: category._id })) {
    throw new CatalogError(409, 'CATEGORY_NOT_EMPTY', 'في هذا القسم أصناف. انقلها إلى قسم آخر أو احذفها أولاً.');
  }
  await category.deleteOne();
}

/** Puts [ids] (every one of the list, in the new order) in that order. */
function orderOf(ids, existing) {
  if (!Array.isArray(ids) || ids.length !== existing.length) throw invalid('الترتيب غير صحيح.');
  const known = new Set(existing.map((doc) => String(doc._id)));
  const seen = new Set();
  for (const id of ids) {
    if (typeof id !== 'string' || !known.has(id) || seen.has(id)) throw invalid('الترتيب غير صحيح.');
    seen.add(id);
  }
  return ids.map((id, index) => ({ updateOne: { filter: { _id: id }, update: { $set: { sortOrder: index } } } }));
}

async function reorderCategories(storeId, ids) {
  const existing = await StoreCategory.find({ storeId }).select('_id').lean();
  const operations = orderOf(ids, existing);
  if (operations.length) await StoreCategory.bulkWrite(operations);
}

async function reorderItems(storeId, categoryId, ids) {
  const category = await categoryOf(storeId, categoryId);
  const existing = await StoreItem.find({ storeId, categoryId: category._id }).select('_id').lean();
  const operations = orderOf(ids, existing);
  if (operations.length) await StoreItem.bulkWrite(operations);
}

async function addItem(storeId, body, { id } = {}) {
  const category = await categoryOf(storeId, body?.categoryId);
  const fields = itemFieldsOf(body);
  if (await StoreItem.countDocuments({ storeId }) >= MAX_ITEMS) {
    throw new CatalogError(409, 'CATALOG_LIMIT', `القائمة تقبل ${MAX_ITEMS} صنف على الأكثر.`);
  }
  const last = await StoreItem.findOne({ storeId, categoryId: category._id })
    .sort({ sortOrder: -1 }).select('sortOrder').lean();
  const item = await StoreItem.create({
    ...(id ? { _id: id } : {}),
    ...fields,
    storeId,
    categoryId: category._id,
    sortOrder: (last?.sortOrder ?? -1) + 1,
  });
  await refreshCatalogCount(storeId);
  return item;
}

async function editItem(storeId, itemId, body, { version } = {}) {
  const item = await itemOf(storeId, itemId, version);
  const fields = itemFieldsOf(body, { partial: true });
  if (body?.categoryId !== undefined && String(body.categoryId) !== String(item.categoryId)) {
    const category = await categoryOf(storeId, body.categoryId);
    const last = await StoreItem.findOne({ storeId, categoryId: category._id })
      .sort({ sortOrder: -1 }).select('sortOrder').lean();
    item.categoryId = category._id;
    item.sortOrder = (last?.sortOrder ?? -1) + 1;
  }
  Object.assign(item, fields, { updatedAt: new Date() });
  await saveItem(item);
  await refreshCatalogCount(storeId);
  return item;
}

async function setItemStatus(storeId, itemId, status, { version } = {}) {
  if (!STATUSES.includes(status)) throw invalid('حالة الصنف غير صحيحة.');
  const item = await itemOf(storeId, itemId, version);
  item.status = status;
  item.updatedAt = new Date();
  await saveItem(item);
  await refreshCatalogCount(storeId);
  return item;
}

async function deleteItem(storeId, itemId, { version } = {}) {
  const item = await itemOf(storeId, itemId, version);
  // With a version: only the item, and the pictures, the team saw.
  const seen = item.$where ? { ...item.$where, ...samePictures(item) } : {};
  const { deletedCount } = await StoreItem.deleteOne({ _id: item._id, ...seen });
  if (item.$where && deletedCount !== 1) throw itemChanged();
  await Promise.all(allImageUrls(item).map((url) => deleteStoreImage(url)));
  await refreshCatalogCount(storeId);
}

/**
 * A new picture waits for the team: the one customers see stays until it
 * is approved; an earlier waiting one is replaced.
 */
function submitImage(image, url) {
  const old = image?.pendingUrl || '';
  return {
    next: { url: image?.url || '', pendingUrl: url, pendingAt: new Date(), rejectReason: '' },
    remove: old,
  };
}

const MAX_ITEM_IMAGES = 3;

// The limits above, for the dashboard's form (js/store-items.js).
const ITEM_LIMITS = Object.freeze({
  categories: MAX_CATEGORIES,
  items: MAX_ITEMS,
  images: MAX_ITEM_IMAGES,
  groups: MAX_GROUPS,
  options: MAX_OPTIONS,
  price: MAX_PRICE,
  optionPrice: MAX_OPTION_PRICE,
  categoryName: CATEGORY_NAME_MAX,
  name: ITEM_NAME_MAX,
  description: ITEM_DESCRIPTION_MAX,
  unit: UNIT_MAX,
  optionName: OPTION_NAME_MAX,
});

/**
 * Which of an item's pictures: 0 the main one, 1 and 2 the others. A
 * missing or wrong value is the main one (older apps send none).
 */
function imageSlot(value) {
  if (value === undefined || value === null || value === '') return 0;
  const slot = Number(value);
  if (!Number.isInteger(slot) || slot < 0 || slot >= MAX_ITEM_IMAGES) {
    throw invalid('رقم الصورة غير صحيح.');
  }
  return slot;
}

/** A picture customers see at once (approved, or put by the team). */
function approvedImage(url) {
  return { url, pendingUrl: '', pendingAt: null, rejectReason: '' };
}

function hasPicture(image) {
  return Boolean(image?.url || image?.pendingUrl);
}

/**
 * A picture for [slot]: the main one, an existing other one (replaced), or
 * a new one after the others (never with a gap: a new picture of an item
 * without a main one becomes its main one).
 */
async function setItemImage(storeId, itemId, url, slot = 0) {
  const item = await itemOf(storeId, itemId);
  const more = item.moreImages || [];
  let index = slot - 1;
  if (slot > 0 && !hasPicture(item.image)) index = -1;
  if (index > more.length) index = more.length;
  const current = index < 0 ? item.image : more[index];
  const { next, remove } = submitImage(current, url);
  if (index < 0) {
    item.image = next;
  } else if (index < more.length) {
    more.set(index, next);
  } else {
    more.push(next);
  }
  item.updatedAt = new Date();
  await item.save();
  await deleteStoreImage(remove);
  return item;
}

/** Removes a picture; when the main one goes, the next one is the main. */
async function removeItemImage(storeId, itemId, slot = 0) {
  const item = await itemOf(storeId, itemId);
  const more = item.moreImages || [];
  let gone;
  if (slot === 0) {
    gone = item.image;
    item.image = more.length > 0 ? more.shift() : {};
  } else {
    if (slot - 1 >= more.length) return item;
    gone = more[slot - 1];
    more.splice(slot - 1, 1);
  }
  item.updatedAt = new Date();
  await item.save();
  await deleteStoreImage(gone?.url);
  await deleteStoreImage(gone?.pendingUrl);
  return item;
}

/** [slot] (1 or 2) swaps places with the main picture. */
function swapMainImage(item, slot) {
  const more = item.moreImages || [];
  const main = item.image?.toObject ? item.image.toObject() : { ...(item.image || {}) };
  const other = more[slot - 1].toObject ? more[slot - 1].toObject() : { ...more[slot - 1] };
  item.image = other;
  if (hasPicture(main)) {
    more.set(slot - 1, main);
  } else {
    more.splice(slot - 1, 1);
  }
  item.updatedAt = new Date();
}

/** «خليها الرئيسية»: [slot] becomes the main picture. */
async function makeMainItemImage(storeId, itemId, slot) {
  const item = await itemOf(storeId, itemId);
  if (slot < 1 || slot - 1 >= (item.moreImages || []).length) throw invalid('رقم الصورة غير صحيح.');
  swapMainImage(item, slot);
  await item.save();
  return item;
}

// ---- The team's changes to an item's pictures: shown at once, no review.
// A picture is named by its address ([url]), never by its place: approving
// or refusing another one meanwhile may move it.

/** The item as the team saw it, its pictures included until it is saved. */
async function itemForPictures(storeId, itemId, version) {
  const item = await itemOf(storeId, itemId, version);
  Object.assign(item.$where, samePictures(item));
  return item;
}

/** The place of the approved picture [url] (0 the main one). */
function approvedSlot(item, url) {
  const slot = typeof url === 'string' && url
    ? [item.image, ...(item.moreImages || [])].findIndex((image) => image?.url === url)
    : -1;
  if (slot < 0) throw new CatalogError(409, 'NO_SUCH_IMAGE', 'هالصورة ما عادت على الصنف. حدّث الصفحة وشوف الصور.');
  return slot;
}

async function addApprovedItemImage(storeId, itemId, url, version) {
  const item = await itemForPictures(storeId, itemId, version);
  const more = item.moreImages || [];
  if (!hasPicture(item.image)) item.image = approvedImage(url);
  else if (more.length < MAX_ITEM_IMAGES - 1) more.push(approvedImage(url));
  else throw new CatalogError(409, 'ITEM_IMAGES_FULL', `للصنف ${MAX_ITEM_IMAGES} صور على الأكثر. احذف وحدة وبعدين ضيف.`);
  item.updatedAt = new Date();
  await saveItem(item);
  return item;
}

/**
 * Removes a picture customers see. One the store sent to take its place
 * stays, waiting for the review.
 */
async function removeApprovedItemImage(storeId, itemId, url, version) {
  const item = await itemForPictures(storeId, itemId, version);
  const more = item.moreImages || [];
  const slot = approvedSlot(item, url);
  const image = slot === 0 ? item.image : more[slot - 1];
  if (image.pendingUrl) image.url = '';
  else if (slot > 0) more.splice(slot - 1, 1);
  else item.image = more.length > 0 ? more.shift() : {};
  item.updatedAt = new Date();
  await saveItem(item);
  await deleteStoreImage(url);
  return item;
}

async function makeMainApprovedImage(storeId, itemId, url, version) {
  const item = await itemForPictures(storeId, itemId, version);
  const slot = approvedSlot(item, url);
  if (slot === 0) throw new CatalogError(409, 'ALREADY_MAIN_IMAGE', 'هاي هي الصورة الرئيسية.');
  swapMainImage(item, slot);
  await saveItem(item);
  return item;
}

const BRAND_KINDS = Object.freeze(['logo', 'cover']);

async function setStoreImage(storeId, kind, url) {
  if (!BRAND_KINDS.includes(kind)) throw invalid('نوع الصورة غير صحيح.');
  const store = await Store.findById(storeId).select(kind).lean();
  const { next, remove } = submitImage(store?.[kind], url);
  await Store.updateOne({ _id: storeId }, { $set: { [kind]: next } });
  await deleteStoreImage(remove);
  return next;
}

/** The team puts a picture straight on the store's page (no review). */
async function setApprovedStoreImage(storeId, kind, url) {
  if (!BRAND_KINDS.includes(kind)) throw invalid('نوع الصورة غير صحيح.');
  const store = await Store.findById(storeId).select(kind).lean();
  await Store.updateOne(
    { _id: storeId },
    { $set: { [kind]: approvedImage(url) } },
  );
  await deleteStoreImage(store?.[kind]?.url);
  await deleteStoreImage(store?.[kind]?.pendingUrl);
}

async function removeStoreImage(storeId, kind) {
  if (!BRAND_KINDS.includes(kind)) throw invalid('نوع الصورة غير صحيح.');
  const store = await Store.findById(storeId).select(kind).lean();
  await Store.updateOne({ _id: storeId }, { $set: { [kind]: {} } });
  await deleteStoreImage(store?.[kind]?.url);
  await deleteStoreImage(store?.[kind]?.pendingUrl);
}

/** The team's answer on a waiting picture: approve shows it, reject drops it. */
function reviewed(image, approve, reason) {
  if (!image?.pendingUrl) return null;
  if (approve) {
    return {
      next: approvedImage(image.pendingUrl),
      remove: image.url || '',
    };
  }
  return {
    next: { url: image.url || '', pendingUrl: '', pendingAt: null, rejectReason: reason },
    remove: image.pendingUrl,
  };
}

/**
 * The team approves or refuses a store's waiting picture: its logo, its
 * cover, or an item's ([itemId]). Refusing needs a reason the store sees.
 */
async function reviewImage(storeId, { kind, itemId, approve, reason, pendingUrl }) {
  if (typeof approve !== 'boolean') throw invalid('اختر موافقة أو رفض.');
  const why = approve ? '' : storeText(reason, REJECT_REASON_MAX);
  if (!approve && !why) throw invalid(`اكتب سبب الرفض (${REJECT_REASON_MAX} حرفاً على الأكثر).`);
  if (kind === 'item') {
    const item = await itemOf(storeId, itemId);
    // Which picture: the one the team saw ([pendingUrl]); the main one for
    // a dashboard that does not say.
    const more = item.moreImages || [];
    const index = typeof pendingUrl === 'string' && pendingUrl
      ? more.findIndex((image) => image?.pendingUrl === pendingUrl)
      : -1;
    if (pendingUrl && index < 0 && item.image?.pendingUrl !== pendingUrl) {
      throw new CatalogError(409, 'NO_PENDING_IMAGE', 'لا توجد صورة بانتظار المراجعة.');
    }
    const result = reviewed(index < 0 ? item.image : more[index], approve, why);
    if (!result) throw new CatalogError(409, 'NO_PENDING_IMAGE', 'لا توجد صورة بانتظار المراجعة.');
    if (index < 0) item.image = result.next;
    else more.set(index, result.next);
    // No empty places between pictures: a refused new picture with none
    // before it goes (the store is told why), and an empty main one takes
    // the next picture.
    if (index >= 0 && !hasPicture(result.next)) more.splice(index, 1);
    if (!hasPicture(item.image) && more.length > 0) item.image = more.shift();
    await item.save();
    await deleteStoreImage(result.remove);
    return;
  }
  if (!BRAND_KINDS.includes(kind)) throw invalid('نوع الصورة غير صحيح.');
  const store = await Store.findById(storeId).select(kind).lean();
  if (!store) throw new CatalogError(404, 'STORE_NOT_FOUND', 'المتجر غير موجود.');
  const result = reviewed(store[kind], approve, why);
  if (!result) throw new CatalogError(409, 'NO_PENDING_IMAGE', 'لا توجد صورة بانتظار المراجعة.');
  await Store.updateOne({ _id: storeId }, { $set: { [kind]: result.next } });
  await deleteStoreImage(result.remove);
}

const WAITING = Object.freeze({ $type: 'date' });
const BRAND_WAITING = Object.freeze({ $or: BRAND_KINDS.map((kind) => ({ [`${kind}.pendingAt`]: WAITING })) });
// An item with any of its pictures waiting.
const ITEM_WAITING = Object.freeze({ $or: [{ 'image.pendingAt': WAITING }, { 'moreImages.pendingAt': WAITING }] });
const MAX_WAITING = MAX_ITEMS * MAX_ITEM_IMAGES + BRAND_KINDS.length;

/** An item's waiting pictures: { slot, image } (0 the main one). */
function waitingOf(item) {
  return [item.image, ...(item.moreImages || [])]
    .map((image, slot) => ({ slot, image }))
    .filter(({ image }) => image?.pendingAt && image.pendingUrl);
}

/**
 * The pictures waiting for the team, oldest first; [storeId]: one store's
 * only (the team opens a store and checks its pictures together).
 */
async function pendingImages({ storeId = null, limit = MAX_WAITING } = {}) {
  const one = storeId ? { storeId } : {};
  const [items, stores] = await Promise.all([
    StoreItem.find({ ...one, ...ITEM_WAITING })
      .limit(limit).select('storeId name image moreImages').lean(),
    Store.find(storeId ? { _id: storeId, ...BRAND_WAITING } : BRAND_WAITING)
      .limit(limit).select('name logo cover').lean(),
  ]);
  const storeIds = [...new Set(items.map((item) => String(item.storeId)))];
  const names = new Map((await Store.find({ _id: { $in: storeIds } }).select('name').lean())
    .map((store) => [String(store._id), store.name]));
  const rows = items.flatMap((item) => waitingOf(item).map(({ slot, image }) => ({
    kind: 'item',
    storeId: String(item.storeId),
    storeName: names.get(String(item.storeId)) || '',
    itemId: String(item._id),
    itemName: item.name,
    // Which of its up to 3 pictures (0 the main one).
    slot,
    pendingUrl: image.pendingUrl,
    currentUrl: image.url || '',
    at: image.pendingAt,
  })));
  for (const store of stores) {
    for (const kind of BRAND_KINDS) {
      if (!store[kind]?.pendingAt) continue;
      rows.push({
        kind,
        storeId: String(store._id),
        storeName: store.name,
        itemId: null,
        itemName: '',
        slot: 0,
        pendingUrl: store[kind].pendingUrl,
        currentUrl: store[kind].url || '',
        at: store[kind].pendingAt,
      });
    }
  }
  rows.sort((a, b) => new Date(a.at) - new Date(b.at));
  return rows.slice(0, limit);
}

const PREVIEWS = 4;

/**
 * The stores with pictures waiting, the one waiting longest first: how many
 * each has and a few of them to glance at (the owner, 2026-12-20: each
 * store's pictures on their own, never mixed).
 */
async function pendingImageStores() {
  const [groups, brands] = await Promise.all([
    StoreItem.aggregate([
      { $match: ITEM_WAITING },
      {
        $project: {
          storeId: 1,
          waiting: {
            $filter: {
              input: { $concatArrays: [['$image'], { $ifNull: ['$moreImages', []] }] },
              as: 'picture',
              cond: { $eq: [{ $type: '$$picture.pendingAt' }, 'date'] },
            },
          },
        },
      },
      { $unwind: '$waiting' },
      { $sort: { 'waiting.pendingAt': 1 } },
      { $group: { _id: '$storeId', count: { $sum: 1 }, oldestAt: { $first: '$waiting.pendingAt' }, urls: { $push: '$waiting.pendingUrl' } } },
      { $project: { count: 1, oldestAt: 1, urls: { $slice: ['$urls', PREVIEWS] } } },
    ]),
    Store.find(BRAND_WAITING).select('logo cover').lean(),
  ]);
  const byStore = new Map(groups.map((group) => [String(group._id), {
    count: group.count, oldestAt: group.oldestAt, previews: group.urls,
  }]));
  for (const store of brands) {
    const key = String(store._id);
    const row = byStore.get(key) || { count: 0, oldestAt: null, previews: [] };
    for (const kind of BRAND_KINDS) {
      const at = store[kind]?.pendingAt;
      if (!at) continue;
      row.count += 1;
      if (!row.oldestAt || at < row.oldestAt) row.oldestAt = at;
      if (row.previews.length < PREVIEWS) row.previews.unshift(store[kind].pendingUrl);
    }
    byStore.set(key, row);
  }
  const names = new Map((await Store.find({ _id: { $in: [...byStore.keys()] } }).select('name').lean())
    .map((store) => [String(store._id), store.name]));
  return [...byStore.entries()]
    .map(([storeId, row]) => ({
      storeId,
      storeName: names.get(storeId) || '',
      count: row.count,
      oldestAt: row.oldestAt,
      previews: row.previews.slice(0, PREVIEWS),
    }))
    .sort((a, b) => new Date(a.oldestAt) - new Date(b.oldestAt));
}

/**
 * «قبول الكل»: approves the store's pictures the team looked at, [seen]
 * ({ kind, itemId, pendingUrl }), and only while each is the picture they
 * saw: one the store changed meanwhile keeps waiting. Returns how many were
 * approved and how many were left.
 */
async function approveSeenImages(storeId, seen) {
  if (!Array.isArray(seen) || seen.length === 0) throw invalid('لا توجد صور للموافقة.');
  if (seen.length > MAX_WAITING) throw invalid('عدد الصور أكبر من المسموح.');
  const wanted = seen.filter((image) => image && typeof image.pendingUrl === 'string' && image.pendingUrl);
  const itemIds = wanted.filter((image) => image.kind === 'item' && mongoose.isValidObjectId(image.itemId))
    .map((image) => image.itemId);
  const [items, store] = await Promise.all([
    StoreItem.find({ _id: { $in: itemIds }, storeId, ...ITEM_WAITING }).select('image moreImages').lean(),
    Store.findById(storeId).select('logo cover').lean(),
  ]);
  if (!store) throw new CatalogError(404, 'STORE_NOT_FOUND', 'المتجر غير موجود.');
  const itemsById = new Map(items.map((item) => [String(item._id), item]));
  let approved = 0;
  const removed = [];
  for (const image of wanted) {
    if (image.kind === 'item') {
      const item = itemsById.get(String(image.itemId));
      if (!item) continue;
      // The picture the team saw, wherever it is now (the main one or
      // another), and only if the store did not change it meanwhile.
      const main = item.image?.pendingUrl === image.pendingUrl;
      const other = (item.moreImages || []).find((picture) => picture?.pendingUrl === image.pendingUrl);
      if (!main && !other) continue;
      const result = reviewed(main ? item.image : other, true, '');
      const done = main
        ? await StoreItem.updateOne(
          { _id: item._id, storeId, 'image.pendingUrl': image.pendingUrl },
          { $set: { image: result.next } },
        )
        : await StoreItem.updateOne(
          { _id: item._id, storeId, 'moreImages.pendingUrl': image.pendingUrl },
          { $set: { 'moreImages.$': result.next } },
        );
      if (done.modifiedCount !== 1) continue;
      approved += 1;
      removed.push(result.remove);
    } else if (BRAND_KINDS.includes(image.kind)) {
      if (store[image.kind]?.pendingUrl !== image.pendingUrl) continue;
      const result = reviewed(store[image.kind], true, '');
      const done = await Store.updateOne(
        { _id: storeId, [`${image.kind}.pendingUrl`]: image.pendingUrl },
        { $set: { [image.kind]: result.next } },
      );
      if (done.modifiedCount !== 1) continue;
      store[image.kind] = result.next;
      approved += 1;
      removed.push(result.remove);
    }
  }
  await Promise.all(removed.filter(Boolean).map((url) => deleteStoreImage(url).catch(() => {})));
  return { approved, left: seen.length - approved };
}

/** The team hides an item from customers (or shows it again). */
async function setAdminHidden(storeId, itemId, { hidden, reason }) {
  if (typeof hidden !== 'boolean') throw invalid('قيمة غير صحيحة.');
  const why = hidden ? storeText(reason, REJECT_REASON_MAX) : '';
  if (hidden && !why) throw invalid(`اكتب سبب الإخفاء (${REJECT_REASON_MAX} حرفاً على الأكثر).`);
  const item = await itemOf(storeId, itemId);
  item.adminHidden = hidden;
  item.adminHiddenReason = why;
  item.updatedAt = new Date();
  await item.save();
  await refreshCatalogCount(storeId);
  return item;
}

/** Removes a store's whole list and its pictures (the store is gone). */
async function deleteStoreCatalog(storeId, { logo = null, cover = null } = {}) {
  const items = await StoreItem.find({ storeId }).select('image moreImages').lean();
  await Promise.all([StoreItem.deleteMany({ storeId }), StoreCategory.deleteMany({ storeId })]);
  const urls = [];
  for (const item of items) urls.push(...allImageUrls(item));
  for (const image of [logo, cover]) urls.push(image?.url, image?.pendingUrl);
  await Promise.all(urls.filter(Boolean).map((url) => deleteStoreImage(url).catch(() => {})));
}

/** Sends a CatalogError as JSON; false for anything else. */
function sendCatalogError(res, err) {
  if (!(err instanceof CatalogError)) return false;
  res.status(err.status).json({ success: false, error: err.message, message: err.message, code: err.code });
  return true;
}

module.exports = {
  CatalogError,
  ITEM_LIMITS,
  addApprovedItemImage,
  makeMainApprovedImage,
  removeApprovedItemImage,
  versionOf,
  MAX_CATEGORIES,
  MAX_ITEMS,
  MAX_ITEM_IMAGES,
  STATUSES,
  imageSlot,
  makeMainItemImage,
  addCategory,
  addItem,
  customerCatalog,
  customerItemOut,
  deleteCategory,
  deleteItem,
  deleteStoreCatalog,
  editItem,
  findStoreItems,
  imageOf,
  itemFieldsOf,
  optionGroupsOf,
  approveSeenImages,
  pendingImageStores,
  pendingImages,
  priceOf,
  refreshCatalogCount,
  removeItemImage,
  removeStoreImage,
  renameCategory,
  reorderCategories,
  reorderItems,
  reviewImage,
  sendCatalogError,
  setAdminHidden,
  setItemImage,
  setItemStatus,
  setApprovedStoreImage,
  setStoreImage,
  storeCatalog,
  storeItemOut,
  storeOfUser,
};
