// The dashboard's reports of any period, under /admin/api (routes/adminApi.js):
// «مبيعات المتاجر» (services/storeSalesReport.js), for every store or one, and
// «تقرير المنصة» (services/platformReport.js). ?range=today|week|month|lastMonth
// or ?from=YYYY-MM-DD&to=YYYY-MM-DD (services/reportRange.js). Amounts are
// sent only to an account that may see the platform's money.
const express = require('express');
const mongoose = require('mongoose');

const Store = require('../models/Store');
const { sendInternalServerError } = require('../security/errorResponse');
const { adminCan } = require('../services/adminPermissions');
const { canSeeMoney } = require('../services/moneyVisibility');
const { DENIED_MESSAGE } = require('../services/permissionRequests');
const { platformReport } = require('../services/platformReport');
const { rangeView, reportRange } = require('../services/reportRange');
const { storeSalesReport } = require('../services/storeSalesReport');

const router = express.Router();

function refuse(res, status, message) {
  return res.status(status).json({ success: false, message });
}

router.get('/store-sales', async (req, res) => {
  try {
    const { range, error } = reportRange(req.query);
    if (error) return refuse(res, 400, error);
    let store = null;
    if (req.query.store) {
      const id = String(req.query.store);
      store = mongoose.isValidObjectId(id) ? await Store.findById(id).select('name userId').lean() : null;
      if (!store) return refuse(res, 404, 'المتجر مش موجود.');
    }
    const report = await storeSalesReport({
      range, storeUserId: store?.userId || null, withMoney: canSeeMoney(req.adminUser),
    });
    res.set('Cache-Control', 'no-store');
    return res.json({
      success: true, range: rangeView(range), store: store && { id: String(store._id), name: store.name }, ...report,
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.get('/platform-report', async (req, res) => {
  try {
    if (!adminCan(req.adminUser, 'dashboard.view')) return refuse(res, 403, DENIED_MESSAGE);
    const { range, error } = reportRange(req.query);
    if (error) return refuse(res, 400, error);
    const report = await platformReport({ range, withMoney: canSeeMoney(req.adminUser) });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...report });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
