// «رجّعنا مصاري للزبون» (the owner, 2026-12-24; services/customerRefunds.js):
// a record of money given back on Swifora's account. Mounted at
// /admin/customer-refunds behind the admin session, CSRF and permission
// checks; a staff member asks the owner each time.
//   GET  /:customerId              { refunds, total }   (customerRefunds.view)
//   POST /:customerId              { amount, reason, payVia, orderId, orderKind,
//                                    tellCustomer, confirmed, requestId }
//   POST /:customerId/:id/cancel
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { cancelRefund, recordRefund, refundsOf } = require('../services/customerRefunds');
const { sendMoneyFailure } = require('../services/moneyFailure');
const { actorOf } = require('../services/orderEvents');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['customerId', 'id']);

router.get('/:customerId', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...await refundsOf(req.params.customerId) });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
});

router.post('/:customerId', async (req, res) => {
  try {
    const { refund, message } = await recordRefund({
      io: req.app.get('io'), input: { ...req.body, customerId: req.params.customerId }, admin: actorOf(req),
    });
    return res.json({ success: true, refund, amount: refund.amount, message });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
});

router.post('/:customerId/:id/cancel', async (req, res) => {
  try {
    const { refund, message } = await cancelRefund({ customerId: req.params.customerId, id: req.params.id, admin: actorOf(req) });
    return res.json({ success: true, refund, amount: refund.amount, message });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
});

module.exports = router;
