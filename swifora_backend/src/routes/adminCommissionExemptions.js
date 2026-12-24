// «اعفِ الطلب من العمولة» of the order window (the owner, 2026-12-24;
// services/commissionExemptions.js). Mounted at /admin/commission-exemptions
// behind the admin session, CSRF and permission checks; a staff member asks
// the owner each time.
//   POST /:kind/:id        { reason }        kind: 'order' (the driver's
//                                            commission) or 'storeOrder'
//   POST /:kind/:id/undo   { exemptionId }
const express = require('express');
const mongoose = require('mongoose');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { exemptOrder, undoExemption } = require('../services/commissionExemptions');
const { actorOf } = require('../services/orderEvents');
const { sendMoneyFailure } = require('../services/moneyFailure');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

// Each kind is a path of its own, with its own permission rule and log line.
for (const kind of ['order', 'storeOrder']) {
  router.post(`/${kind}/:id`, async (req, res) => {
    try {
      const { message, exemption } = await exemptOrder({
        io: req.app.get('io'), kind, id: req.params.id, reason: req.body?.reason, admin: actorOf(req),
      });
      return res.json({ success: true, exemption, amount: exemption.amount, message });
    } catch (err) {
      return sendMoneyFailure(res, err);
    }
  });

  router.post(`/${kind}/:id/undo`, async (req, res) => {
    try {
      const id = req.body?.exemptionId;
      if (!mongoose.isValidObjectId(id)) return res.status(404).json({ success: false, message: 'الإعفاء غير موجود' });
      const { message } = await undoExemption({ io: req.app.get('io'), subject: req.params.id, id, admin: actorOf(req) });
      return res.json({ success: true, message });
    } catch (err) {
      return sendMoneyFailure(res, err);
    }
  });
}

module.exports = router;
