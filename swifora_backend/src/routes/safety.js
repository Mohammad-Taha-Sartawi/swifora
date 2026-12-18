// Safety on a trip (services/tripSafety.js): «طوارئ» and «شارك رحلتي», for
// the customer and the driver of an order under way. Allowed also before
// the email is confirmed (services/emailVerification.js).
const express = require('express');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { sendInternalServerError } = require('../security/errorResponse');
const { linkBaseUrl } = require('../services/emailVerification');
const tripSafety = require('../services/tripSafety');

const router = express.Router();
router.use(auth, requireRole('customer', 'provider'));

function sendSafetyError(res, err) {
  if (!(err instanceof tripSafety.TripSafetyError)) return false;
  res.status(err.status).json({ error: err.message, code: err.code });
  return true;
}

router.post('/sos', async (req, res) => {
  try {
    const { report, repeated } = await tripSafety.raiseSos({
      orderId: String(req.body?.orderId || ''),
      userId: req.userId,
      lat: req.body?.lat,
      lng: req.body?.lng,
    });
    return res.status(repeated ? 200 : 201).json({ ok: true, reportId: report.reportId });
  } catch (err) {
    if (sendSafetyError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

router.post('/share', async (req, res) => {
  try {
    const url = await tripSafety.shareLink({
      orderId: String(req.body?.orderId || ''),
      userId: req.userId,
      baseUrl: linkBaseUrl(req),
    });
    return res.json({ url });
  } catch (err) {
    if (sendSafetyError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
