const { sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Notification = require('../models/Notification');
const BroadcastMessage = require('../models/BroadcastMessage');
const { sendPushToUsers } = require('../services/pushNotifications');
const { visibleUnreadCounts } = require('../services/notificationWindow');
const { pageRequest, pageInfo } = require('../services/listPage');

// Broadcast messages stay pinned in the apps' notifications for 72 hours.
const BROADCAST_PIN_MS = 72 * 60 * 60 * 1000;

// Who a broadcast reaches, by the dashboard's target (stores: audit 2026-12-10).
const BROADCAST_AUDIENCES = Object.freeze({
  drivers: { role: 'provider', label: 'سائق' },
  users: { role: 'customer', label: 'مستخدم' },
  stores: { role: 'store', label: 'متجر' },
});

router.post('/:target', async (req, res) => {
  try {
    // Only these audiences exist; anything else must not fall through to
    // "customers".
    if (!BROADCAST_AUDIENCES[req.params.target]) {
      return res.status(400).json({ success: false, message: 'جهة الإرسال غير صالحة' });
    }

    const { title, body } = req.body;
    if (!title || !body) {
      return res.json({ success: false, message: 'الرجاء إدخال عنوان ونص للرسالة' });
    }

    if (
      typeof title !== 'string'
      || typeof body !== 'string'
      || title.trim().length === 0
      || body.trim().length === 0
      || title.trim().length > 150
      || body.trim().length > 2000
    ) {
      return res.status(400).json({
        success: false,
        message: 'عنوان الرسالة أو نصها أطول من الحد المسموح',
      });
    }

    const normalizedTitle = title.trim();
    const normalizedBody = body.trim();

    const { role, label } = BROADCAST_AUDIENCES[req.params.target];

    // Active accounts only: not deleted, and not frozen from the dashboard
    // (they cannot open the app). A driver frozen for unpaid commission
    // keeps an active account and is included.
    const users = await User.find({ role, deleted: { $ne: true }, status: 'active' })
      .select('_id')
      .lean();

    const archiveEntry = await BroadcastMessage.create({
      target: req.params.target,
      title: normalizedTitle,
      body: normalizedBody,
      recipientCount: users.length,
    });

    const notifications = users.map(u => ({
      userId: u._id,
      type: 'broadcast',
      title: normalizedTitle,
      body: normalizedBody,
      pinned: true,
      // Pinned in the notifications list for 72 hours.
      expireAt: new Date(Date.now() + BROADCAST_PIN_MS),
    }));

    if (notifications.length > 0) {
      await Notification.insertMany(notifications);
    }

    // Broadcasts are notification-only: no support-chat message is created and
    // no support-chat reply event is emitted, so users cannot reply to them
    // through the support chat.
    const io = req.app.get('io');
    if (io) {
      const unread = await visibleUnreadCounts(users.map((u) => u._id));
      for (const u of users) {
        const unreadCount = unread.get(String(u._id)) || 0;
        io.to(`user:${u._id}`).emit('notification_count', { unreadCount });
        io.to(`user:${u._id}`).emit('broadcast', { title: normalizedTitle, body: normalizedBody });
      }
    }

    // Phones with the app closed or in the background get it as a push.
    sendPushToUsers(users.map((u) => u._id), {
      title: normalizedTitle,
      body: normalizedBody,
      data: { type: 'broadcast' },
    }).catch(() => {});

    res.json({
      success: true,
      message: `تم إرسال الرسالة بنجاح إلى ${users.length} ${label}`,
      title: normalizedTitle,
      count: users.length,
      sentAt: new Date().toISOString(),
      archiveId: archiveEntry._id.toString(),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.get('/archive/:target', async (req, res) => {
  try {
    const target = req.params.target;
    if (!BROADCAST_AUDIENCES[target]) {
      return res.status(400).json({ error: 'Invalid broadcast target' });
    }

    const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    const filter = {
      target,
      sentAt: { $gte: since },
    };
    const paging = pageRequest(req.query);
    const [messages, total] = await Promise.all([
      BroadcastMessage.find(filter)
        .sort({ sentAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      BroadcastMessage.countDocuments(filter),
    ]);

    res.json({
      messages: messages.map((message) => ({
        _id: message._id.toString(),
        title: message.title,
        body: message.body,
        recipientCount: message.recipientCount || 0,
        sentAt: message.sentAt,
      })),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
