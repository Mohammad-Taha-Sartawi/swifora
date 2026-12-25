const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const mongoose = require('mongoose');
const Notification = require('../models/Notification');
const { noteRead } = require('../services/broadcastReads');
const {
  visibleNotifications,
  visibleUnreadCount,
} = require('../services/notificationWindow');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);
router.use(auth, requireRole('customer', 'provider', 'store'));

router.get('/', async (req, res) => {
  try {
    // The latest 30 from the last 30 days; older ones stay hidden.
    res.json(await visibleNotifications(req.userId));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/:id/read', async (req, res) => {
  try {
    const notif = await Notification.findOne({
      _id: req.params.id,
      userId: req.userId,
    });
    if (!notif) return res.status(404).json({ error: 'Not found' });
    // Opened from the list: a dashboard message is read (services/broadcastReads.js).
    if (notif.type === 'broadcast') await noteRead(notif._id, req.userId);
    // Pinned notices disappear when read; a group message (broadcast) stays
    // pinned until it expires, read or not (the owner, 2026-12-25).
    if (notif.pinned && notif.type !== 'broadcast') {
      await Notification.findByIdAndDelete(req.params.id);
    } else {
      notif.read = true;
      await notif.save();
    }
    res.json({ message: 'Marked as read' });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The user confirmed the pop-up of a broadcast message. The message stays
// in the notifications list (pinned) until it expires; only the pop-up stops.
router.put('/:id/ack', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'Not found' });
    }
    const notif = await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId, type: 'broadcast' },
      { $set: { acknowledgedAt: new Date() } },
      { returnDocument: 'after' },
    ).lean();
    if (!notif) return res.status(404).json({ error: 'Not found' });
    await noteRead(notif._id, req.userId);
    res.json({ acknowledgedAt: notif.acknowledgedAt });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/read-all', async (req, res) => {
  try {
    // Pinned notices get deleted, except group messages (they stay pinned
    // until they expire); the rest are marked read.
    await Notification.deleteMany({ userId: req.userId, pinned: true, type: { $ne: 'broadcast' } });
    await Notification.updateMany({ userId: req.userId, read: false }, { read: true });
    res.json({ message: 'All marked as read' });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/unread-count', async (req, res) => {
  try {
    // Only what the list shows: a hidden old notification never keeps the
    // badge lit.
    res.json({ count: await visibleUnreadCount(req.userId) });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

module.exports = router;