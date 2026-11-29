// The dashboard's "الاقتراحات" page: suggestions, improvement ideas and
// feedback sent from the apps, newest first. An admin marks one (or all) as
// read; the sidebar badge counts the new ones.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const Feedback = require('../models/Feedback');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const LIST_LIMIT = 300;

function feedbackView(item) {
  return {
    id: String(item._id),
    userId: item.userId ? String(item.userId) : '',
    role: item.role,
    fullName: item.fullName || '',
    publicId: item.publicId || '',
    category: item.category,
    message: item.message,
    status: item.status,
    createdAt: item.createdAt,
    readAt: item.readAt || null,
  };
}

router.get('/', async (req, res) => {
  try {
    const filter = {};
    if (['new', 'read'].includes(req.query.status)) filter.status = req.query.status;
    if (['customer', 'provider'].includes(req.query.role)) filter.role = req.query.role;
    const [items, newCount] = await Promise.all([
      Feedback.find(filter).sort({ createdAt: -1 }).limit(LIST_LIMIT).lean(),
      Feedback.countDocuments({ status: 'new' }),
    ]);
    res.json({ items: items.map(feedbackView), newCount });
  } catch (err) {
    sendInternalServerFailure(res);
  }
});

router.put('/:id/read', async (req, res) => {
  try {
    const item = await Feedback.findOneAndUpdate(
      { _id: req.params.id },
      { $set: { status: 'read', readAt: new Date() } },
      { new: true },
    ).lean();
    if (!item) return res.status(404).json({ success: false, message: 'الاقتراح غير موجود' });
    res.json({ success: true, item: feedbackView(item) });
  } catch (err) {
    sendInternalServerFailure(res);
  }
});

router.post('/read-all', async (req, res) => {
  try {
    const result = await Feedback.updateMany(
      { status: 'new' },
      { $set: { status: 'read', readAt: new Date() } },
    );
    res.json({ success: true, updated: result.modifiedCount });
  } catch (err) {
    sendInternalServerFailure(res);
  }
});

module.exports = router;
