const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const Ad = require('../models/Ad');
const Store = require('../models/Store');
const User = require('../models/User');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { LEGACY_ADS, adDisplay } = require('../services/adDisplay');
const { AD_AUDIENCES, adStoreId, linkOpensFor, olderAppOpens, publicAd } = require('../services/adPayload');
const { featureRefusal } = require('../services/featureSwitches');
const { governorateKey } = require('../services/registrationLocation');
const { AdEventError, recordAdEvents } = require('../services/adTracking');
const { createActionLimiter } = require('../security/actionRateLimit');

const router = express.Router();

/** Where the person is registered; a store is where the store is. */
async function governorateOf(req) {
  const store = req.userRole === 'store'
    ? await Store.findOne({ userId: req.userId }).select('governorate area').lean()
    : null;
  return governorateKey(store || req.authUser);
}

/** The ids of [ads]' stores that [viewer], a customer, may open. */
async function openableStores(ads, viewer) {
  const ids = [...new Set(ads.map((ad) => adStoreId(ad.link)).filter(Boolean))];
  if (!ids.length) return new Set();
  const stores = await Store.find({ _id: { $in: ids } }).select('userId').lean();
  // A «حساب عرض» store is only for the customer of the same account.
  const owners = await User.find({
    _id: { $in: stores.map((store) => store.userId) }, demoKitId: viewer.demoKitId || null,
  }).distinct('_id');
  const allowed = new Set(owners.map(String));
  return new Set(stores.filter((store) => allowed.has(String(store.userId))).map((store) => String(store._id)));
}

// GET /api/ads -> the ads; GET /api/ads?display=1 -> { ads, seconds }, for an
// app that shows as many as the owner chose, each for his seconds, and has
// the newer screens. One that does not ask gets what it always did.
router.get('/', auth, requireRole('customer', 'provider', 'store'), async (req, res) => {
  try {
    const now = new Date();
    const asks = req.query.display === '1';
    const { seconds, count } = await adDisplay();
    const audiences = Object.keys(AD_AUDIENCES).filter((name) => AD_AUDIENCES[name].includes(req.userRole));
    // An ad of some governorates only is for the people registered in them:
    // the answer is this person's, and nothing on the way may keep it.
    const governorate = await governorateOf(req);
    res.set('Cache-Control', 'private, no-store');

    const ads = await Ad.find({
      isActive: true,
      audience: { $in: audiences },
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
      .limit(asks ? count : LEGACY_ADS)
      .lean();

    // A store's page is for customers, and only while the store is there:
    // otherwise the ad shows without opening anything.
    const [liveStores, dealsOff] = await Promise.all([
      req.userRole === 'customer' ? openableStores(ads, req.authUser) : new Set(),
      featureRefusal('deals'),
    ]);
    const opens = (link) => linkOpensFor(link, req.userRole)
      && (asks || olderAppOpens(link))
      && !(dealsOff && link === 'app:deals')
      && (!adStoreId(link) || liveStores.has(adStoreId(link)));
    const shown = ads.map((ad) => publicAd(ad.link && !opens(ad.link) ? { ...ad, link: '' } : ad));
    return res.json(asks ? { ads: shown, seconds } : shown);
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

router.post('/events', auth, requireRole('customer', 'provider', 'store'), adEventLimiter, async (req, res) => {
  try {
    // A «حساب عرض» only shows the app to people: its taps are not counted.
    if (req.authUser.demoKitId) return res.status(204).end();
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
