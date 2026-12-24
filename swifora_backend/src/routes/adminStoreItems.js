// The items of a store, changed by the team from the dashboard's «أصناف
// المتجر» (the owner, 2026-12-24): add, edit, delete, «نفد» or «متوفر», and
// the pictures. Mounted at /admin/store-items behind the admin session, CSRF
// and permission checks ('stores.items'); reading the list is
// GET /admin/stores/:id/catalog (routes/adminStores.js). The rules:
// services/storeItemsByTeam.js. The store is told of every change.
const express = require('express');
const Store = require('../models/Store');
const items = require('../services/storeItemsByTeam');
const { sendCatalogError } = require('../services/storeCatalog');
const { tellStoreOfItem } = require('../services/storeItemNotices');
const { createUserNotification } = require('../services/mobileNotifications');
const { storeImageUpload, saveStoreImage, deleteStoreImage, STORE_IMAGE_MESSAGE } = require('../services/storeImages');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id', 'itemId']);

const noticeFailed = (error) => console.error('Store item notice failed:', error.message);

/** Runs [work] for the store in the address; catalog errors answer as JSON. */
function forStore(work) {
  return async (req, res) => {
    try {
      const store = await Store.findById(req.params.id).select('userId').lean();
      if (!store) return res.status(404).json({ success: false, message: 'المتجر غير موجود.' });
      return await work(req, res, store);
    } catch (err) {
      if (sendCatalogError(res, err)) return undefined;
      return sendInternalServerFailure(res, err);
    }
  };
}

/** The activity log's line: this item, with its old and new values. */
function logItem(req, { name, changes }) {
  req.activityStory = { changes, details: [{ key: 'itemName', label: 'الصنف', value: name }] };
}

/** Answers with the changed item; the store is told and the log written. */
async function answerChanged(req, res, store, { item, facts, log }, status = 200) {
  logItem(req, log);
  await tellStoreOfItem({ io: req.app.get('io'), userId: store.userId, itemId: item.id, name: item.name, facts })
    .catch(noticeFailed);
  return res.status(status).json({ success: true, item });
}

// A section of the store's own list. It has no items yet, so the phone does
// not ring for it: the store reads it in its notifications.
router.post('/:id/categories', forStore(async (req, res, store) => {
  const { category, again } = await items.addCategory(store._id, req.body);
  req.activityStory = { changes: [], details: [{ key: 'categoryName', label: 'القسم', value: category.name }] };
  if (!again) {
    await createUserNotification({
      io: req.app.get('io'),
      userId: store.userId,
      type: 'store_catalog',
      title: 'أضفنا قسماً لقائمتك',
      body: `أضاف فريق Swifora قسم «${category.name}» لقائمتك.`,
      push: false,
    }).catch(noticeFailed);
  }
  return res.status(201).json({ success: true, category });
}));

router.post('/:id/items', forStore(async (req, res, store) => (
  answerChanged(req, res, store, await items.addItem(store._id, req.body), 201))));

router.put('/:id/items/:itemId', forStore(async (req, res, store) => (
  answerChanged(req, res, store, await items.editItem(store._id, req.params.itemId, req.body)))));

router.put('/:id/items/:itemId/status', forStore(async (req, res, store) => (
  answerChanged(req, res, store, await items.setItemStatus(store._id, req.params.itemId, req.body)))));

router.delete('/:id/items/:itemId', forStore(async (req, res, store) => {
  const { item, log } = await items.deleteItem(store._id, req.params.itemId, req.body);
  logItem(req, log);
  await createUserNotification({
    io: req.app.get('io'),
    userId: store.userId,
    type: 'store_catalog',
    title: 'حذفنا صنفاً من قائمتك',
    body: `حذف فريق Swifora «${item.name}» من قائمتك.`,
  }).catch(noticeFailed);
  return res.json({ success: true });
}));

// A picture of the item (multipart field "image", with "version"): shown to
// customers at once.
router.post('/:id/items/:itemId/pictures', storeImageUpload('image'), forStore(async (req, res, store) => {
  const url = await saveStoreImage(req.file);
  if (!url) return res.status(400).json({ success: false, message: STORE_IMAGE_MESSAGE, code: 'INVALID_STORE_IMAGE' });
  let result;
  try {
    result = await items.addPicture(store._id, req.params.itemId, req.body, url);
  } catch (err) {
    await deleteStoreImage(url);
    throw err;
  }
  return answerChanged(req, res, store, result, 201);
}));

router.delete('/:id/items/:itemId/pictures', forStore(async (req, res, store) => (
  answerChanged(req, res, store, await items.removePicture(store._id, req.params.itemId, req.body)))));

router.put('/:id/items/:itemId/pictures/main', forStore(async (req, res, store) => (
  answerChanged(req, res, store, await items.makeMainPicture(store._id, req.params.itemId, req.body)))));

module.exports = router;
