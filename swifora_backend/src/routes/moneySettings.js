// What the app of a driver or a store reads of the owner's money settings:
// how to pay the platform, and the delivery prices. The app keeps its own
// defaults for when it cannot be reached; older apps never ask.
const express = require('express');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { paymentContact } = require('../services/paymentContact');
const { offerPricing } = require('../services/offerPricing');
const { sendInternalServerError } = require('../security/errorResponse');

const router = express.Router();

const answer = (read) => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await read());
  } catch (err) {
    return sendInternalServerError(res, err);
  }
};

router.get('/payment-contact', auth, requireRole('provider', 'store'), answer(paymentContact));
router.get('/offer-pricing', auth, requireRole('provider'), answer(offerPricing));

module.exports = router;
