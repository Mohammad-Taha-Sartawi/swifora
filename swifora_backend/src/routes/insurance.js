// The insurance in the app (services/insurance.js; the owner, 2026-12-13).
// Mounted at /api/insurance behind the mobile session:
//   GET  /me                    a customer's wallet: credit, debt, the lines;
//                               a driver's or store's: what they took for the
//                               platform, what they were paid, their cases;
//   GET  /settings              whether it is on, the fee, the least part of a debt;
//   POST /goods-kept/:orderId   the driver: the store would not take the goods
//                               of a refused order back.
const express = require('express');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerError } = require('../security/errorResponse');
const {
  InsuranceError,
  MIN_INSTALLMENT,
  accountInsurance,
  anyExempt,
  insuranceSettings,
  reportGoodsKept,
  walletOf,
} = require('../services/insurance');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['orderId']);

router.get('/settings', auth, async (req, res) => {
  try {
    const { enabled, fee } = await insuranceSettings();
    // An account left out of it: none on its own orders' prices.
    const exempt = ['customer', 'store'].includes(req.userRole) && await anyExempt([req.userId]);
    res.json({ enabled, fee: exempt ? 0 : fee, minInstallment: MIN_INSTALLMENT });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/me', auth, requireRole('customer', 'provider', 'store'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (req.userRole === 'customer') return res.json(await walletOf(req.userId));
    const view = await accountInsurance(req.userId);
    const { enabled, fee } = await insuranceSettings();
    return res.json({ enabled, fee: view.exempt ? 0 : fee, ...view });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/goods-kept/:orderId', auth, requireRole('provider'), async (req, res) => {
  try {
    await reportGoodsKept({ orderId: req.params.orderId, providerId: req.userId });
    return res.json({ message: 'وصل بلاغك. فريق سويفورا يراجع الطلب ويعوّضك من دين الزبون إن ثبتت الإساءة.' });
  } catch (err) {
    if (err instanceof InsuranceError) return res.status(err.status).json({ error: err.message, code: err.code });
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
