// What the team puts right on an order (the owner, 2026-12-24): a locked
// code opened or replaced (services/orderCodes.js), and an abusive message
// taken out of its chat (services/chatRemoval.js). Mounted inside the
// orders' routes (routes/adminOrders.js) and the stores' orders'
// (routes/adminStores.js); who may do what is in services/adminPermissions.js.
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { actorOf } = require('../services/orderEvents');
const { renewCode, unlockCode } = require('../services/orderCodes');
const { removeChatMessage } = require('../services/chatRemoval');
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
