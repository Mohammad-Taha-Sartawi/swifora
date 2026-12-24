// «ثبّت المتجر أول القائمة» (services/storePin.js): pins a store on top of
// the customers' lists until a chosen day, or takes the pin off. Mounted on
// /admin/stores (permission stores.pin). The store is not told, and nothing
// in the app says that it is pinned.
const express = require('express');
const Store = require('../models/Store');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { formatDate } = require('../services/displayTime');
const { actorOf } = require('../services/orderEvents');
const { pinStore, pinUntil, pinView, unpinStore } = require('../services/storePin');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const lastDay = (pin) => (pin ? formatDate(pin.until) : 'مش مثبّت');

/** The staff log: until when it was pinned, and until when it is now. */
const logged = (req, before, after) => {
  req.activityStory = {
    changes: [{ field: 'pin', label: 'مثبّت لحد', from: lastDay(before), to: lastDay(after) }],
    details: [],
  };
};

router.put('/:id/pin', async (req, res) => {
  try {
    const now = new Date();
    const { until, error } = pinUntil(req.body?.day, now);
    if (error) return res.status(400).json({ success: false, message: error });
    const store = await Store.findById(req.params.id).select('pin').lean();
    const pinned = store && await pinStore(store._id, { until, actor: actorOf(req), now });
    if (!pinned) return res.status(404).json({ success: false, message: 'المتجر غير موجود' });
    const pin = pinView(pinned, now);
    logged(req, pinView(store, now), pin);
    return res.json({ success: true, pin, message: `تثبّت متجر «${pinned.name}» أول القائمة لحد آخر يوم ${lastDay(pin)}.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.delete('/:id/pin', async (req, res) => {
  try {
    const now = new Date();
    const store = await Store.findById(req.params.id).select('pin').lean();
    if (!store) return res.status(404).json({ success: false, message: 'المتجر غير موجود' });
    const unpinned = await unpinStore(store._id, now);
    if (!unpinned) return res.status(409).json({ success: false, message: 'المتجر مش مثبّت هلأ.' });
    logged(req, pinView(store, now), null);
    return res.json({ success: true, pin: null, message: `انلغى تثبيت متجر «${unpinned.name}»، ورجع لترتيبه العادي.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
