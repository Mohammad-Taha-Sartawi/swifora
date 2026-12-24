// المزيد ← السيرفر: the server's disk, memory and processor
// (services/serverHealth.js), and المزيد ← النسخ الاحتياطي, the nightly
// backup's light (services/backupStatus.js). The owner only, behind the admin session and
// permission checks at /admin/server-health.
const express = require('express');
const { backupStatus } = require('../services/backupStatus');
const { serverAlerts, serverHealth } = require('../services/serverHealth');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await serverHealth());
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

/** Only what is above its line: the banner on every page. */
router.get('/alerts', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ alerts: await serverAlerts() });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/backup', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await backupStatus());
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
