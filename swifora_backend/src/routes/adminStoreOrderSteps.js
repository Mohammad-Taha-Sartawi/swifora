// The team accepts, refuses or presses «جاهز» on a store's order for it
// (services/storeOrderByTeam.js). Mounted on /admin/stores/orders, under its
// own permission (orders.store_act).
const express = require('express');
const Store = require('../models/Store');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { actorOf, requiredReason } = require('../services/orderEvents');
const { priceText } = require('../services/storeOrders');
const { acceptForStore, readyForStore, refuseForStore } = require('../services/storeOrderByTeam');
const { answer } = require('./adminOrderTeam');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

/** The staff log: for which store, and what was decided (never a code). */
async function logStep(req, storeId, details = []) {
  const store = await Store.findById(storeId).select('name').lean().catch(() => null);
  req.activityStory = {
    changes: [],
    details: [{ key: 'storeName', label: 'المتجر', value: store?.name || 'متجر محذوف' }, ...details],
  };
}

router.post('/:id/accept', answer(async (req, res) => {
  const { updated, price, waits } = await acceptForStore({
    io: req.app.get('io'),
    storeOrderId: req.params.id,
    goodsPrice: req.body?.goodsPrice,
    seenText: req.body?.seenText,
    seenTotal: req.body?.seenTotal,
    prepMinutes: req.body?.prepMinutes,
    actor: actorOf(req),
  });
  await logStep(req, updated.storeId, [{ key: 'goodsPrice', label: 'ثمن البضاعة', value: priceText(price) }]);
  res.json({
    success: true,
    message: waits
      ? 'انقبل الطلب بدل المتجر، وانبعت السعر للزبون ليوافق عليه.'
      : 'انقبل الطلب بدل المتجر، وانحكى للزبون إنه عم يتجهّز.',
  });
}));

router.post('/:id/refuse', answer(async (req, res) => {
  const reason = requiredReason(req.body?.reason, 'ليش انرفض الطلب، الزبون بيقرأه');
  const updated = await refuseForStore({ io: req.app.get('io'), storeOrderId: req.params.id, reason, actor: actorOf(req) });
  await logStep(req, updated.storeId, [{ key: 'reason', label: 'السبب', value: reason }]);
  res.json({ success: true, message: 'انرفض الطلب بدل المتجر، ووصل السبب للزبون.' });
}));

router.post('/:id/ready', answer(async (req, res) => {
  const { updated, pickup, ownDelivery } = await readyForStore({ io: req.app.get('io'), storeOrderId: req.params.id, actor: actorOf(req) });
  await logStep(req, updated.storeId);
  res.json({
    success: true,
    message: (pickup && 'صار الطلب جاهز، وانحكى للزبون ييجي يستلمه من المحل.')
      || (ownDelivery && 'صار الطلب جاهز، وانحكى للزبون إنه المتجر بالطريق إله.')
      || 'صار الطلب جاهز، وانبعت للسائقين.',
  });
}));

module.exports = router;
