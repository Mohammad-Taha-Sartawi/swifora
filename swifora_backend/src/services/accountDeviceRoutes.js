// The dashboard's "phones and blocks" section of a driver's, a customer's
// or a store's file (services/accountBans.js):
//   GET    /:id/devices                the phones, the other accounts on
//                                       them, the blocks, a held sign-up
//   DELETE /:id/blocks/:blockId        lifts one block
// Mounted on the drivers', the customers' and the stores' dashboard routes;
// who may call them is in services/adminPermissions.js.
const express = require('express');
const Store = require('../models/Store');
const User = require('../models/User');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerError } = require('../security/errorResponse');
const { accountDevicesView, liftBlock } = require('./accountBans');

const ROLE = Object.freeze({ driver: 'provider', user: 'customer', store: 'store' });
const MISSING = Object.freeze({
  driver: 'السائق غير موجود',
  user: 'الزبون غير موجود',
  store: 'المتجر غير موجود',
});

/** The account the file is about: a store's file is its owner's account. */
async function accountIdOf(kind, id) {
  if (kind === 'store') {
    const store = await Store.findById(id).select('userId').lean();
    return store?.userId || null;
  }
  const user = await User.exists({ _id: id, role: ROLE[kind], deleted: { $ne: true } });
  return user ? user._id : null;
}

function accountDeviceRoutes(kind) {
  if (!ROLE[kind]) throw new Error(`unknown account kind: ${kind}`);
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id', 'blockId']);

  router.get('/:id/devices', async (req, res) => {
    try {
      const userId = await accountIdOf(kind, req.params.id);
      if (!userId) return res.status(404).json({ success: false, message: MISSING[kind] });
      const view = await accountDevicesView(userId, { timeFormat: req.adminUser?.timeFormat });
      return res.json({ success: true, ...view });
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  });

  router.delete('/:id/blocks/:blockId', async (req, res) => {
    try {
      const userId = await accountIdOf(kind, req.params.id);
      if (!userId) return res.status(404).json({ success: false, message: MISSING[kind] });
      if (!await liftBlock(userId, req.params.blockId, req.adminUser)) {
        return res.status(404).json({ success: false, message: 'الحظر غير موجود أو رُفع من قبل' });
      }
      return res.json({ success: true, message: 'رُفع الحظر' });
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  });

  return router;
}

module.exports = { accountDeviceRoutes };
