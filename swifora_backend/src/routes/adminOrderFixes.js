// What the team puts right on an order (the owner, 2026-12-24): a locked
// code opened or replaced (services/orderCodes.js), an abusive message
// taken out of its chat (services/chatRemoval.js), and an end that was a
// mistake taken back (services/orderUndo.js). Mounted inside the
// orders' routes (routes/adminOrders.js) and the stores' orders'
// (routes/adminStores.js); who may do what is in services/adminPermissions.js.
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { actorOf } = require('../services/orderEvents');
const { renewCode, unlockCode } = require('../services/orderCodes');
const { removeChatMessage } = require('../services/chatRemoval');
const { undoOrder, undoPlan } = require('../services/orderUndo');
const { answer } = require('./adminOrderTeam');

/** The same for both kinds of orders ('order' or 'storeOrder'). */
function sharedRoutes(kind) {
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);
  router.post('/:id/chat/:messageId/remove', answer(async (req, res) => {
    await removeChatMessage({
      io: req.app.get('io'), kind, id: req.params.id, messageId: req.params.messageId, reason: req.body?.reason, actor: actorOf(req),
    });
    res.json({ success: true, message: 'انحذفت الرسالة من عند الطرفين، وضلت نسخة منها هون للفريق.' });
  }));
  // What will happen, or why it cannot be undone; then the undo itself.
  router.get('/:id/undo', answer(async (req, res) => {
    res.json({ success: true, plan: await undoPlan({ kind, id: req.params.id, adminUser: req.adminUser }) });
  }));
  router.post('/:id/undo', answer(async (req, res) => {
    const message = await undoOrder({
      io: req.app.get('io'), kind, id: req.params.id, key: req.body?.key, reason: req.body?.reason, actor: actorOf(req), adminUser: req.adminUser,
    });
    res.json({ success: true, message });
  }));
  return router;
}

const orderFixRoutes = sharedRoutes('order');

for (const [path, work] of [['unlock', unlockCode], ['renew', renewCode]]) {
  orderFixRoutes.post(`/:id/codes/:code/${path}`, answer(async (req, res) => {
    const message = await work({
      io: req.app.get('io'), orderId: req.params.id, which: req.params.code, actor: actorOf(req),
    });
    res.json({ success: true, message });
  }));
}

module.exports = { orderFixRoutes, storeOrderFixRoutes: sharedRoutes('storeOrder') };
