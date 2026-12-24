// «منع من طلب سائق مباشرة» in a store's file, and allowing it again
// (services/storeDirectOrders.js). Mounted on /admin/stores (permission
// stores.directOrders). The store is told once, each way.
const express = require('express');
const Store = require('../models/Store');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { canSeeMoney } = require('../services/moneyVisibility');
const { actorOf } = require('../services/orderEvents');
const {
  allowDirectOrders, blockDirectOrders, blockReason, directOrdersBlockView, tellStore,
} = require('../services/storeDirectOrders');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const LABEL = 'طلب سائق مباشرة';

/** A store that is gone, or already as asked (a second press, another person). */
async function notChanged(req, res, message) {
  const exists = await Store.exists({ _id: req.params.id });
  return res.status(exists ? 409 : 404).json({ success: false, message: exists ? message : 'المتجر غير موجود' });
}

/** Saved already: a notice that could not be written does not undo it. */
const tell = (req, store) => tellStore(req.app.get('io'), store)
  .catch((error) => console.error('Store direct orders notice failed:', error.message));

router.put('/:id/direct-orders-block', async (req, res) => {
  try {
    const { reason, error } = blockReason(req.body?.reason);
    if (error) return res.status(400).json({ success: false, message: error });
    const store = await blockDirectOrders(req.params.id, { reason, actor: actorOf(req) });
    if (!store) return notChanged(req, res, 'المتجر ممنوع من طلب سائق مباشرة من قبل.');
    await tell(req, store);
    req.activityStory = {
      changes: [{ field: 'directOrdersBlock', label: LABEL, from: 'مسموح', to: 'ممنوع' }],
      details: [{ key: 'reason', label: 'السبب', value: reason }],
    };
    return res.json({
      success: true,
      directOrdersBlock: directOrdersBlockView(store, { seesMoney: canSeeMoney(req.adminUser) }),
      message: `انمنع متجر «${store.name}» من طلب سائق مباشرة، ووصله السبب.`,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.delete('/:id/direct-orders-block', async (req, res) => {
  try {
    const store = await allowDirectOrders(req.params.id);
    if (!store) return notChanged(req, res, 'المتجر مسموح له يطلب سائق مباشرة أصلاً.');
    await tell(req, store);
    req.activityStory = {
      changes: [{ field: 'directOrdersBlock', label: LABEL, from: 'ممنوع', to: 'مسموح' }],
      details: [],
    };
    return res.json({ success: true, directOrdersBlock: null, message: `صار متجر «${store.name}» يقدر يطلب سائق مباشرة، ووصله خبر.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
