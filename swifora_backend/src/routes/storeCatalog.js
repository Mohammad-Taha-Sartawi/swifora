// The official store's list of items (owner 2026-12-15): the store builds
// «قائمتي» (sections, items, options, pictures, logo and cover); customers
// read a store's list. Mounted on /api/stores next to routes/stores.js.
// The rules are in services/storeCatalog.js.
const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const User = require('../models/User');
const Store = require('../models/Store');
const StoreSection = require('../models/StoreSection');
const catalog = require('../services/storeCatalog');
const sectionKinds = require('../services/sectionKinds');
const deals = require('../services/storeDeals');
const { refuseWhenOff } = require('../services/featureSwitches');
const { storeImageUpload, saveStoreImage, deleteStoreImage, STORE_IMAGE_MESSAGE } = require('../services/storeImages');
const { openStoreOrderOf } = require('../services/storeOrders');
const { storesRefusal } = require('../services/orderGate');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerError } = require('../security/errorResponse');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id', 'categoryId', 'itemId']);

const onlyStore = [auth, requireRole('store')];

/** Runs [work] for the signed-in store; catalog errors answer as JSON. */
function forStore(work) {
  return async (req, res) => {
    try {
      const store = await catalog.storeOfUser(req.userId);
      return await work(req, res, store);
    } catch (err) {
      if (catalog.sendCatalogError(res, err)) return undefined;
      return sendInternalServerError(res, err);
    }
  };
}

/** The picture in the request, saved; null (answered 400) when it is not one. */
async function savedPicture(req, res) {
  const url = await saveStoreImage(req.file);
  if (!url) {
    res.status(400).json({ success: false, error: STORE_IMAGE_MESSAGE, message: STORE_IMAGE_MESSAGE, code: 'INVALID_STORE_IMAGE' });
    return null;
  }
  return url;
}

function brandOut(store) {
  return { logo: catalog.imageOf(store.logo), cover: catalog.imageOf(store.cover) };
}

// The store's whole list: its sections with their items, its logo and cover.
router.get('/me/catalog', ...onlyStore, forStore(async (req, res, store) => {
  const section = await StoreSection.findById(store.sectionId).select('name formKind').lean();
  res.json({
    categories: await catalog.storeCatalog(store._id),
    ...brandOut(store),
    // Its section and the add-item form it gives (the owner, 2026-12-18:
    // «لكل قسم نموذج خاص فيه»; services/sectionKinds.js).
    section: { name: section?.name || '', kind: sectionKinds.kindOf(section) },
    limits: { categories: catalog.MAX_CATEGORIES, items: catalog.MAX_ITEMS },
  });
}));

// «نفد أو مخفي» and the search in «قائمتي»: ?status=unavailable|available|
// sold_out|hidden and ?q= (a part of the name).
router.get('/me/catalog/items', ...onlyStore, forStore(async (req, res, store) => {
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({ items: await catalog.findStoreItems(store._id, { status, q }) });
}));

router.post('/me/catalog/categories', ...onlyStore, forStore(async (req, res, store) => {
  const category = await catalog.addCategory(store._id, req.body);
  res.status(201).json({ category: { id: String(category._id), name: category.name, items: [] } });
}));

router.put('/me/catalog/categories/order', ...onlyStore, forStore(async (req, res, store) => {
  await catalog.reorderCategories(store._id, req.body?.ids);
  res.json({ success: true });
}));

router.put('/me/catalog/categories/:categoryId', ...onlyStore, forStore(async (req, res, store) => {
  const category = await catalog.renameCategory(store._id, req.params.categoryId, req.body);
  res.json({ category: { id: String(category._id), name: category.name } });
}));

router.delete('/me/catalog/categories/:categoryId', ...onlyStore, forStore(async (req, res, store) => {
  await catalog.deleteCategory(store._id, req.params.categoryId);
  res.json({ success: true });
}));

router.put('/me/catalog/categories/:categoryId/order', ...onlyStore, forStore(async (req, res, store) => {
  await catalog.reorderItems(store._id, req.params.categoryId, req.body?.ids);
  res.json({ success: true });
}));

router.post('/me/catalog/items', ...onlyStore, forStore(async (req, res, store) => {
  const item = await catalog.addItem(store._id, req.body);
  res.status(201).json({ item: catalog.storeItemOut(item) });
}));

router.put('/me/catalog/items/:itemId', ...onlyStore, forStore(async (req, res, store) => {
  const item = await catalog.editItem(store._id, req.params.itemId, req.body);
  res.json({ item: catalog.storeItemOut(item) });
}));

// متوفر / نفد / مخفي, from «قائمتي» or the orders screen.
router.put('/me/catalog/items/:itemId/status', ...onlyStore, forStore(async (req, res, store) => {
  const item = await catalog.setItemStatus(store._id, req.params.itemId, req.body?.status);
  res.json({ item: catalog.storeItemOut(item) });
}));

// «ضع في العروض» (the owner, 2026-12-17): { price, days }. It shows to
// customers at once and ends by itself; DELETE stops it now.
router.put('/me/catalog/items/:itemId/deal', ...onlyStore, refuseWhenOff('deals'), forStore(async (req, res, store) => {
  const item = await deals.setDeal(store._id, req.params.itemId, req.body);
  res.json({ item: catalog.storeItemOut(item) });
}));

router.delete('/me/catalog/items/:itemId/deal', ...onlyStore, forStore(async (req, res, store) => {
  const item = await deals.stopDeal(store._id, req.params.itemId);
  res.json({ item: catalog.storeItemOut(item) });
}));

router.delete('/me/catalog/items/:itemId', ...onlyStore, forStore(async (req, res, store) => {
  await catalog.deleteItem(store._id, req.params.itemId);
  res.json({ success: true });
}));

// An item's picture (multipart field "image"): it waits for the team.
// ?slot=0 (the main one, also with no slot: older apps), 1 or 2: up to 3
// pictures (the owner, 2026-12-20).
router.put('/me/catalog/items/:itemId/image', ...onlyStore, storeImageUpload('image'), forStore(async (req, res, store) => {
  const slot = catalog.imageSlot(req.query?.slot);
  const url = await savedPicture(req, res);
  if (!url) return;
  try {
    const item = await catalog.setItemImage(store._id, req.params.itemId, url, slot);
    res.json({ item: catalog.storeItemOut(item) });
  } catch (err) {
    await deleteStoreImage(url);
    throw err;
  }
}));

router.delete('/me/catalog/items/:itemId/image', ...onlyStore, forStore(async (req, res, store) => {
  const item = await catalog.removeItemImage(store._id, req.params.itemId, catalog.imageSlot(req.query?.slot));
  res.json({ item: catalog.storeItemOut(item) });
}));

// «خليها الرئيسية»: { slot: 1|2 } becomes the main picture.
router.put('/me/catalog/items/:itemId/image/main', ...onlyStore, forStore(async (req, res, store) => {
  const item = await catalog.makeMainItemImage(store._id, req.params.itemId, catalog.imageSlot(req.body?.slot));
  res.json({ item: catalog.storeItemOut(item) });
}));

// The store's logo or cover (multipart field "image"): waits for the team.
for (const kind of ['logo', 'cover']) {
  router.put(`/me/${kind}`, ...onlyStore, storeImageUpload('image'), forStore(async (req, res, store) => {
    const url = await savedPicture(req, res);
    if (!url) return;
    const image = await catalog.setStoreImage(store._id, kind, url);
    res.json({ image: catalog.imageOf(image) });
  }));

  router.delete(`/me/${kind}`, ...onlyStore, forStore(async (req, res, store) => {
    await catalog.removeStoreImage(store._id, kind);
    res.json({ success: true });
  }));
}

// A store's list as a customer sees it (the store's own page reads its
// details from GET /api/stores/:id).
router.get('/:id/catalog', auth, requireRole('customer'), async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('userId sectionId').lean();
    const [owner, section] = store
      ? await Promise.all([
        // «حساب عرض»: a kit's store for its own customer only (demoKits.js).
        User.findOne({
          _id: store.userId, status: 'active', deleted: { $ne: true }, demoKitId: req.authUser?.demoKitId || null,
        }).select('_id').lean(),
        StoreSection.findOne({ _id: store.sectionId, active: true }).select('_id').lean(),
      ])
      : [null, null];
    if (!store || !owner || !section) {
      return res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
    }
    // The stores stopped by the owner: only for a customer changing the order
    // they have with this store.
    const refused = await storesRefusal();
    if (refused && !await openStoreOrderOf(req.userId, store._id, { io: req.app.get('io') })) {
      return res.status(refused.status).json(refused.body);
    }
    return res.json({ categories: await catalog.customerCatalog(new mongoose.Types.ObjectId(req.params.id)) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
