// The new texts a signed-in person is asked to accept, for the window of the
// app (services/legalConsent.js). Before /api/legal, whose texts are public.
const express = require('express');
const auth = require('../middleware/auth');
const { LEGAL_HEADER, acceptInApp, pendingTexts, sawLegalApp } = require('../services/legalConsent');
const { sendInternalServerError } = require('../security/errorResponse');

const router = express.Router();
router.use(auth);

// GET /api/legal/consent -> { pending: [{ key, number, title, content, updatedAt }] }
router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (req.get(LEGAL_HEADER) === '1') await sawLegalApp(req.authUser);
    return res.json({ pending: await pendingTexts(req.authUser) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// POST /api/legal/consent { accepted: [{ key, number }] } -> what is still pending
router.post('/', async (req, res) => {
  try {
    if (!await acceptInApp(req.authUser, req.body?.accepted)) {
      const message = 'ما قدرنا نسجّل موافقتك. افتح التطبيق من جديد وجرّب كمان مرة.';
      return res.status(400).json({ error: message, message, code: 'INVALID_LEGAL_VERSION' });
    }
    // The store is open for customers again.
    if (req.authUser.role === 'store') req.app.get('io')?.to('role:customer').emit('stores_changed');
    return res.json({ pending: await pendingTexts(req.authUser) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
