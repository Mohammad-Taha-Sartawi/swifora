const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const Ad = require('../models/Ad');
const Store = require('../models/Store');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { adStoreId, publicAd } = require('../services/adPayload');
const { governorateKey } = require('../services/registrationLocation');
const { AdEventError, recordAdEvents } = require('../services/adTracking');
const { createActionLimiter } = require('../security/actionRateLimit');

const router = express.Router();

router.get('/', auth, requireRole('customer', 'provider'), async (req, res) => {
  try {
    const now = new Date();
    const audience = req.userRole === 'provider'
      ? 'providers'
      : 'customers';
    // An ad of some governorates only is for the people registered in them:
    // the answer is this person's, and nothing on the way may keep it.
    const governorate = governorateKey(req.authUser);
    res.set('Cache-Control', 'private, no-store');

    const ads = await Ad.find({
      isActive: true,
      audience: { $in: ['all', audience] },
      $and: [
        {
          $or: [
            { startsAt: null },
            { startsAt: { $lte: now } },
          ],
        },
        {
          $or: [
            { endsAt: null },
            { endsAt: { $gte: now } },
          ],
        },
        {
          $or: [
            { 'governorates.0': { $exists: false } },
            ...(governorate ? [{ governorates: governorate }] : []),
          ],
        },
      ],
    })
      .sort({ sortOrder: 1, createdAt: -1 })
      .limit(5)
      .lean();

    // A store's page is for customers, and only while the store is there:
    // otherwise the ad shows without opening anything.
    const storeIds = [...new Set(ads.map((ad) => adStoreId(ad.link)).filter(Boolean))];
    const liveStores = req.userRole === 'customer' && storeIds.length
      ? new Set((await Store.find({ _id: { $in: storeIds } }).select('_id').lean())
        .map((store) => String(store._id)))
      : new Set();

    return res.json(ads.map((ad) => {
      const storeId = adStoreId(ad.link);
      return publicAd(storeId && !liveStores.has(storeId) ? { ...ad, link: '' } : ad);
    }));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// Views and taps of the home banner, sent by the apps in small batches.
const adEventLimiter = createActionLimiter({
  prefix: 'ad-events',
  windowMs: 60 * 1000,
  limit: 60,
});

router.post('/events', auth, requireRole('customer', 'provider'), adEventLimiter, async (req, res) => {
  try {
    await recordAdEvents({ userId: req.userId, events: req.body?.events });
    return res.status(204).end();
  } catch (err) {
    if (err instanceof AdEventError) {
      return res.status(400).json({ error: err.message });
    }
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
