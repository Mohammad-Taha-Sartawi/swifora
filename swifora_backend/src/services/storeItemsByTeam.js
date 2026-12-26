// The team works on a store's list of items from the dashboard (the owner,
// 2026-12-24): adds an item, changes or deletes it, «نفد» or «متوفر», and
// its pictures. Every rule is the store's own (services/storeCatalog.js);
// what is only the team's is here:
//  - a change is made on the item as the team saw it ([version]): when the
//    store changed it meanwhile it is refused, never overwritten;
//  - a picture the team puts shows at once, no review;
//  - each change comes back with its facts, for the store's notification and
//    the activity log (services/storeItemNotices.js).
const mongoose = require('mongoose');
const StoreCategory = require('../models/StoreCategory');
const StoreItem = require('../models/StoreItem');
const StoreSection = require('../models/StoreSection');
const catalog = require('./storeCatalog');
const sectionKinds = require('./sectionKinds');
const { itemFacts, logChanges, newItemChanges, shekels } = require('./storeItemNotices');

const { CatalogError } = catalog;
const STALE_PAGE = 'حدّث الصفحة وجرّب كمان مرة.';

/** An item as the dashboard reads it: the store's view, and its version. */
function teamItemOut(item) {
  const version = catalog.versionOf(item);
  return { ...catalog.storeItemOut(item), version, updatedAt: version || null };
}

/** The store's whole list for the dashboard, with what its form needs. */
async function teamCatalog(store) {
  const [categories, section] = await Promise.all([
    catalog.storeCatalog(store._id, teamItemOut),
    StoreSection.findById(store.sectionId).select('name formKind').lean(),
  ]);
  return {
    categories,
    // «بالوزن» is asked only where the store's own form asks it.
    sellsByWeight: sectionKinds.sellsByWeight(sectionKinds.kindOf(section)),
    limits: catalog.ITEM_LIMITS,
  };
}

async function namedCategory(item) {
  const category = await StoreCategory.findById(item.categoryId).select('name').lean();
  return { ...teamItemOut(item), categoryName: category?.name || '' };
}

/**
 * The item before the change, exactly as the team saw it: [version], and
 * its name when sent (a staff request shows it to the owner).
 */
async function seenItem(storeId, itemId, body) {
  const version = body?.version;
  if (typeof version !== 'string') throw new CatalogError(400, 'VERSION_REQUIRED', STALE_PAGE);
  const item = await StoreItem.findOne({ _id: itemId, storeId }).lean();
  if (!item) throw new CatalogError(404, 'ITEM_NOT_FOUND', 'الصنف مش موجود.');
  if (body.itemName !== undefined && body.itemName !== item.name) {
    throw new CatalogError(409, 'ITEM_CHANGED', 'اسم الصنف تغيّر. شوف الجديد وجرّب كمان مرة.');
  }
  return { before: await namedCategory(item), version };
}

/**
 * The section's name when sent beside its id (the owner reads it in a staff
 * request): it must be that section's.
 */
async function checkCategoryName(storeId, body) {
  if (body?.categoryName === undefined) return;
  const category = mongoose.isValidObjectId(body.categoryId)
    ? await StoreCategory.findOne({ _id: body.categoryId, storeId }).select('name').lean()
    : null;
  if (category && category.name !== body.categoryName) {
    throw new CatalogError(409, 'CATEGORY_CHANGED', `اسم القسم تغيّر. ${STALE_PAGE}`);
  }
}

/** The id the dashboard chose for a new record; undefined when none. */
function newIdOf(body) {
  const id = body?.newId;
  if (id === undefined) return undefined;
  if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) throw new CatalogError(400, 'INVALID_NEW_ID', STALE_PAGE);
  return id;
}

/**
 * Creates a record once: [create]; pressed again with the same id, [Model]'s
 * record from the first time ({ again: true }).
 */
async function createOnce(Model, storeId, id, create) {
  const made = () => (id ? Model.findOne({ _id: id, storeId }) : null);
  const earlier = await made();
  if (earlier) return { doc: earlier, again: true };
  try {
    return { doc: await create(), again: false };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const doc = await made();
    // The id is another store's record: a page mixed up, nothing is added.
    if (!doc) throw new CatalogError(409, 'INVALID_NEW_ID', STALE_PAGE);
    return { doc, again: true };
  }
}

async function addCategory(storeId, body) {
  const id = newIdOf(body);
  const { doc, again } = await createOnce(StoreCategory, storeId, id, () => catalog.addCategory(storeId, body, { id }));
  return { category: { id: String(doc._id), name: doc.name }, again };
}

async function addItem(storeId, body) {
  const id = newIdOf(body);
  await checkCategoryName(storeId, body);
  const { doc, again } = await createOnce(StoreItem, storeId, id, () => catalog.addItem(storeId, body, { id }));
  const item = await namedCategory(doc);
  // The first press went through though its answer was lost, and the form
  // was changed since: say so, do not drop what was written.
  if (again && itemFacts(item, { ...item, ...catalog.itemFieldsOf(body) }).length) {
    throw new CatalogError(409, 'ITEM_ALREADY_ADDED', 'الصنف انضاف من أول مرة. افتحه من القائمة وعدّله.');
  }
  const { name, price, categoryName } = item;
  return {
    item,
    facts: again ? [] : [
      { field: 'created', from: '', to: { category: categoryName, price: shekels(price) } },
      // Added as «نفد» or hidden: the store is told that too.
      ...itemFacts({ ...item, status: 'available' }, item),
    ],
    log: { name, changes: again ? [] : newItemChanges(item) },
  };
}

/** What a change did: the item now, its facts, and the log's lines. */
async function changed(before, doc) {
  const item = await namedCategory(doc);
  const facts = itemFacts(before, item);
  return { item, facts, log: { name: before.name, changes: logChanges(facts) } };
}

async function editItem(storeId, itemId, body) {
  const { before, version } = await seenItem(storeId, itemId, body);
  await checkCategoryName(storeId, body);
  const fields = { ...body };
  // By the kilo the unit is «كيلو» whatever else was sent.
  if (fields.sellBy === undefined && before.sellBy === 'weight') delete fields.unit;
  return changed(before, await catalog.editItem(storeId, itemId, fields, { version }));
}

async function setItemStatus(storeId, itemId, body) {
  const { before, version } = await seenItem(storeId, itemId, body);
  return changed(before, await catalog.setItemStatus(storeId, itemId, body.status, { version }));
}

async function deleteItem(storeId, itemId, body) {
  const { before, version } = await seenItem(storeId, itemId, body);
  await catalog.deleteItem(storeId, itemId, { version });
  return {
    item: before,
    log: { name: before.name, changes: newItemChanges(before).map((change) => ({ ...change, from: change.to, to: 'انحذف' })) },
  };
}

/** One change of an item's pictures, as a fact and a line of the log. */
async function pictureChanged(before, doc, what) {
  const facts = [{ field: 'picture', from: '', to: what }];
  return { item: await namedCategory(doc), facts, log: { name: before.name, changes: logChanges(facts) } };
}

async function addPicture(storeId, itemId, body, url) {
  const { before, version } = await seenItem(storeId, itemId, body);
  return pictureChanged(before, await catalog.addApprovedItemImage(storeId, itemId, url, version), 'added');
}

async function removePicture(storeId, itemId, body) {
  const { before, version } = await seenItem(storeId, itemId, body);
  return pictureChanged(before, await catalog.removeApprovedItemImage(storeId, itemId, body.url, version), 'removed');
}

async function makeMainPicture(storeId, itemId, body) {
  const { before, version } = await seenItem(storeId, itemId, body);
  return pictureChanged(before, await catalog.makeMainApprovedImage(storeId, itemId, body.url, version), 'main');
}

module.exports = {
  addCategory,
  addItem,
  addPicture,
  deleteItem,
  editItem,
  makeMainPicture,
  removePicture,
  setItemStatus,
  teamCatalog,
};
