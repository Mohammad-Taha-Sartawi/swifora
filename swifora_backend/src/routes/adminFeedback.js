// The dashboard's "الاقتراحات" page: suggestions, improvement ideas and
// feedback sent from the apps, newest first. Opening one shows its details
// and marks it read (or all at once); a tick marks it carried out. The
// sidebar badge counts the new ones.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const Feedback = require('../models/Feedback');

const { ReplyError, reply } = require('../services/feedbackReplies');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const { pageRequest, pageInfo } = require('../services/listPage');

// The sender's account as it is now: the dashboard shows the current ID
// (and name), e.g. after an admin changed the ID. The copy saved when the
// suggestion was sent is shown only when the account is gone.
const SENDER_FIELDS = 'fullName publicId deleted';

function feedbackView(item) {
  const sender = item.userId && typeof item.userId === 'object' && item.userId._id
    ? item.userId
    : null;
  const current = sender && sender.deleted !== true ? sender : null;
  return {
    id: String(item._id),
    userId: sender ? String(sender._id) : (item.userId ? String(item.userId) : ''),
    role: item.role,
    fullName: current?.fullName || item.fullName || '',
    publicId: current?.publicId || item.publicId || '',
    category: item.category,
    message: item.message,
    status: item.status,
    createdAt: item.createdAt,
    readAt: item.readAt || null,
    implemented: item.implemented === true,
    implementedAt: item.implementedAt || null,
    canReply: Boolean(current),
    reply: item.reply ? {
      text: item.reply.text, byName: item.reply.byName, at: item.reply.at, firstAt: item.reply.firstAt, version: item.reply.version,
    } : null,
  };
}

router.get('/', async (req, res) => {
  try {
    const filter = {};
    if (['new', 'read'].includes(req.query.status)) filter.status = req.query.status;
    if (['customer', 'provider', 'store'].includes(req.query.role)) filter.role = req.query.role;
    if (req.query.implemented === 'true') filter.implemented = true;
    if (req.query.implemented === 'false') filter.implemented = { $ne: true };
    const paging = pageRequest(req.query);
    const [items, newCount, total, implementedCount] = await Promise.all([
      Feedback.find(filter).sort({ createdAt: -1, _id: -1 }).skip(paging.skip).limit(paging.pageSize)
        .populate('userId', SENDER_FIELDS)
        .lean(),
      Feedback.countDocuments({ status: 'new' }),
      Feedback.countDocuments(filter),
      // Carried out among the ones this filter matches (on every page).
      Feedback.countDocuments({ $and: [filter, { implemented: true }] }),
    ]);
    res.json({ items: items.map(feedbackView), newCount, implementedCount, ...pageInfo(total, paging) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.put('/:id/read', async (req, res) => {
  try {
    const item = await Feedback.findOneAndUpdate(
      { _id: req.params.id },
      { $set: { status: 'read', readAt: new Date() } },
      { returnDocument: 'after' },
    ).populate('userId', SENDER_FIELDS).lean();
    if (!item) return res.status(404).json({ success: false, message: 'الاقتراح غير موجود' });
    res.json({ success: true, item: feedbackView(item) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// The "carried out" tick: { implemented: true|false }.
router.put('/:id/implemented', async (req, res) => {
  try {
    const implemented = req.body?.implemented;
    if (typeof implemented !== 'boolean') {
      return res.status(400).json({ success: false, message: 'قيمة غير صالحة' });
    }
    const item = await Feedback.findOneAndUpdate(
      { _id: req.params.id },
      {
        $set: {
          implemented,
          implementedAt: implemented ? new Date() : null,
          // A suggestion carried out has been read.
          ...(implemented ? { status: 'read' } : {}),
        },
      },
      { returnDocument: 'after' },
    ).populate('userId', SENDER_FIELDS).lean();
    if (!item) return res.status(404).json({ success: false, message: 'الاقتراح غير موجود' });
    if (implemented && !item.readAt) {
      await Feedback.updateOne({ _id: item._id, readAt: null }, { $set: { readAt: item.implementedAt } });
      item.readAt = item.implementedAt;
    }
    res.json({ success: true, item: feedbackView(item) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// The answer that reaches the writer: { text, seen: the version on the screen }.
router.put('/:id/reply', async (req, res) => {
  const now = async () => {
    const item = await Feedback.findById(req.params.id).populate('userId', SENDER_FIELDS).lean();
    return item ? { item: feedbackView(item) } : {};
  };
  try {
    await reply(req.params.id, req.body || {}, { io: req.app.get('io'), admin: req.adminUser });
    const seen = await now();
    res.json({ success: true, message: seen.item?.reply?.version > 1 ? 'تعدّل الرد.' : 'انبعت الرد لصاحب الاقتراح.', ...seen });
  } catch (err) {
    if (err instanceof ReplyError) {
      return res.status(err.status).json({ success: false, message: err.message, ...(err.status === 409 ? await now() : {}) });
    }
    return sendInternalServerFailure(res, err);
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
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
