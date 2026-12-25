// The owner's settings about money, refusals, the times of store orders and
// support's hours and names, the addresses of the app's «تواصل معنا», an order's
// times and limits, and how the app's ads show (services/ownerSettings.js), each its own option in the
// dashboard. Mounted at /admin/money-settings behind the
// admin session, CSRF and permission checks: the owner only.
//   GET /:setting  { value, defaultValue, version }
//   PUT /:setting  the value's fields and { version }, as the form had it
const express = require('express');
const mongoose = require('mongoose');
const { readFresh, saveOwnerValue } = require('../services/ownerSettings');
const { sendInternalServerFailure } = require('../security/errorResponse');

const SETTINGS = Object.freeze({
  'payment-contact': { rules: require('../services/paymentContact'), name: 'طريقة الدفع' },
  'offer-pricing': { rules: require('../services/offerPricing'), name: 'أسعار التوصيل' },
  'free-days': { rules: require('../services/newAccountFreeDays'), name: 'الأيام المجانية للجداد' },
  'payment-code-hours': { rules: require('../services/paymentCodeHours'), name: 'مدة رمز الدفع' },
  'refusal-limit': { rules: require('../services/customerRefusals'), name: 'رفض الطلبيات' },
  'support-hours': { rules: require('../services/supportHours'), name: 'دوام الدعم' },
  'support-names': { rules: require('../services/supportNames'), name: 'أسماء الدعم' },
  'store-times': { rules: require('../services/storeOrderTimes'), name: 'مهل طلبات المتاجر' },
  'contact-links': { rules: require('../services/contactLinks'), name: 'تواصل معنا' },
  'order-times': { rules: require('../services/orderTimes'), name: 'مهل الطلب' },
  'late-orders': { rules: require('../services/overdueOrders'), name: 'الطلب اللي طوّل' },
  'cannot-deliver-limit': { rules: require('../services/cannotDeliverLimit'), name: '«لا أستطيع التوصيل»' },
  'ad-display': { rules: require('../services/adDisplay'), name: 'سرعة وعدد الإعلانات' },
});

const router = express.Router();

const payload = (rules, doc) => ({
  value: doc?.value || rules.DEFAULT,
  defaultValue: rules.DEFAULT,
  version: doc?.version || 0,
});

for (const [path, { rules, name }] of Object.entries(SETTINGS)) {
  router.get(`/${path}`, async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.json({ success: true, ...payload(rules, await readFresh(rules.KEY)) });
    } catch (err) {
      return sendInternalServerFailure(res, err);
    }
  });

  router.put(`/${path}`, async (req, res) => {
    try {
      const input = rules.parse(req.body);
      if (input.error) return res.status(400).json({ success: false, message: input.error });
      const before = payload(rules, await readFresh(rules.KEY));
      if (req.body?.version !== before.version) return stale(res);
      const changed = rules.changes(before.value, input.value);
      if (changed.length === 0) return res.json({ success: true, ...before, message: 'ما تغيّر إشي.' });
      const adminId = req.adminUser?.id;
      const value = rules.carry ? rules.carry(before.value, input.value) : input.value;
      const saved = await saveOwnerValue(rules.KEY, value, {
        version: before.version,
        adminId: mongoose.isValidObjectId(adminId) ? adminId : null,
      });
      if (!saved) return stale(res);
      if (rules.settingSaved) await rules.settingSaved();
      return res.json({
        success: true,
        ...payload(rules, saved),
        // For the staff log too: each thing that changed, before and after.
        message: `${name}: ${changed.map(({ label, from, to }) => `${label} من «${from}» إلى «${to}»`).join('، ')}`,
      });
    } catch (err) {
      return sendInternalServerFailure(res, err);
    }
  });
}

function stale(res) {
  return res.status(409).json({
    success: false,
    code: 'SETTING_CHANGED',
    message: 'هالإعداد تغيّر من شاشة ثانية. سكّر الشاشة وافتحها من جديد.',
  });
}

module.exports = router;
