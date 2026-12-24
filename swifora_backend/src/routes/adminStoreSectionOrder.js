// The arrows beside a section in «أقسام المتاجر» (services/storeSectionOrder.js).
// Mounted on /admin/stores (permission stores.sections).
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { SectionOrderError, moveSection } = require('../services/storeSectionOrder');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

router.put('/sections/:id/order', async (req, res) => {
  try {
    const body = req.body || {};
    const moved = await moveSection(req.params.id, { from: body.rankNow, to: body.rankNew, past: body.rankPast });
    req.activityStory = {
      changes: [{ field: 'sortOrder', label: 'ترتيبه بصفحة «تسوّق»', from: String(moved.from), to: String(moved.to) }],
      details: [],
    };
    return res.json({ success: true, message: `قسم «${moved.name}» صار رقم ${moved.to} من ${moved.count}.` });
  } catch (err) {
    if (err instanceof SectionOrderError) return res.status(err.status).json({ success: false, message: err.message });
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
