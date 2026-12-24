// «اخفِ التقييم» / «رجّعه» (services/ratingVisibility.js): one rating of a
// store, a driver or a customer. Mounted on /admin/ratings (permission
// ratings.hide). The path names the rated account, so the line is in its
// own log too.
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { actorOf } = require('../services/orderEvents');
const { KINDS, MAX_REASON, hiddenView, setRatingHidden } = require('../services/ratingVisibility');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['account', 'id']);

const stateOf = (hidden) => (hidden ? 'مخفي' : 'ظاهر');

router.put('/:kind/:account/:id', async (req, res) => {
  try {
    const { kind, account, id } = req.params;
    const hidden = req.body?.hidden;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.replace(/\s+/g, ' ').trim() : '';
    if (!Object.hasOwn(KINDS, kind)) return res.status(404).json({ success: false, message: 'التقييم غير موجود' });
    if (typeof hidden !== 'boolean') return res.status(400).json({ success: false, message: 'اختر: إخفاء التقييم أو إرجاعه.' });
    if (reason.length > MAX_REASON) return res.status(400).json({ success: false, message: `السبب طويل (أكثر من ${MAX_REASON} حرف).` });
    const rating = await setRatingHidden({ kind, accountId: account, id, hidden, reason, actor: actorOf(req) });
    if (rating === null) return res.status(404).json({ success: false, message: 'التقييم غير موجود' });
    if (rating === false) {
      return res.status(409).json({ success: false, message: hidden ? 'هالتقييم مخفي من قبل.' : 'هالتقييم ظاهر، ما في شي يرجع.' });
    }
    req.activityStory = {
      changes: [{ field: 'ratingHidden', label: 'التقييم', from: stateOf(!hidden), to: stateOf(hidden) }],
      details: [
        { key: 'stars', label: 'النجوم', value: `${rating.rating} من 5` },
        { key: 'orderNumber', label: 'الطلب', value: `#${String(rating[KINDS[kind].order]).slice(-8)}` },
        ...(hidden && reason ? [{ key: 'reason', label: 'السبب', value: reason }] : []),
      ],
    };
    return res.json({
      success: true,
      hidden: hiddenView(rating),
      message: hidden ? 'انخفى التقييم، وما عاد ينحسب بالمعدل.' : 'رجع التقييم، ورجع ينحسب بالمعدل.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
