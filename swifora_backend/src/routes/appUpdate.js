// Public: the app asks on start (signed in or not) whether a newer version
// is in the store, and whether its own must be updated before use.
const express = require('express');
const { sendInternalServerError } = require('../security/errorResponse');
const { createIpActionLimiter } = require('../security/actionRateLimit');
const { parseAppBuild, updateFor } = require('../services/appUpdates');

const router = express.Router();

// Every app start asks once; phones behind one carrier IP (CGNAT) share
// the limit, as with the location catalog.
router.use(createIpActionLimiter({
  prefix: 'app-update',
  windowMs: 60 * 1000,
  limit: 600,
}));

// GET /api/app/update?platform=android&build=3012
// -> { update: false } or
//    { update: true, mandatory, versionCode, title, body, storeUrl }
router.get('/update', async (req, res) => {
  const platform = typeof req.query.platform === 'string'
    ? req.query.platform.trim().toLowerCase()
    : '';
  const build = parseAppBuild(req.query.build);
  if (!platform || build === null) {
    return res.status(400).json({ error: 'platform and build are required' });
  }
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await updateFor(platform, build));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
