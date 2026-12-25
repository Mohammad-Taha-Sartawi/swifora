const { sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const User = require('../models/User');
const Notification = require('../models/Notification');
const BroadcastMessage = require('../models/BroadcastMessage');
const { sendPushToUsers } = require('../services/pushNotifications');
const { visibleUnreadCounts } = require('../services/notificationWindow');
const { pageRequest, pageInfo } = require('../services/listPage');

// Broadcast messages stay pinned in the apps' notifications for 7 days,
// read or not (the owner, 2026-12-25).
const BROADCAST_PIN_MS = 7 * 24 * 60 * 60 * 1000;

// Who a broadcast reaches, by the dashboard's target (stores: audit 2026-12-10).
const BROADCAST_AUDIENCES = Object.freeze({
  drivers: { role: 'provider', label: 'سائق' },
  users: { role: 'customer', label: 'مستخدم' },
  stores: { role: 'store', label: 'متجر' },
});

// Who among [target] (the owner, 2026-12-22): «موثّق» is the blue badge an
// admin gives an account (User.accountVerified).
const BROADCAST_GROUPS = Object.freeze({
  all: { filter: {}, label: '' },
  verified: { filter: { accountVerified: true }, label: 'موثّق' },
  unverified: { filter: { accountVerified: { $ne: true } }, label: 'غير موثّق' },
});

/** The accounts a group message reaches: active, not deleted, of [role]. */
function recipientsFilter(role, audience = 'all') {
  // Active accounts only: not deleted, and not frozen from the dashboard
  // (they cannot open the app). A driver frozen for unpaid commission
  // keeps an active account and is included.
  return { role, deleted: { $ne: true }, status: 'active', ...BROADCAST_GROUPS[audience].filter };
}

/** The title and text sent, or the answer refusing them. */
function readMessage(reqBody) {
  const { title, body } = reqBody || {};
  if (!title || !body) {
    return { status: 200, refusal: { success: false, message: 'الرجاء إدخال عنوان ونص للرسالة' } };
  }
  if (
    typeof title !== 'string'
    || typeof body !== 'string'
    || title.trim().length === 0
    || body.trim().length === 0
    || title.trim().length > 150
    || body.trim().length > 2000
  ) {
    return {
      status: 400,
      refusal: { success: false, message: 'عنوان الرسالة أو نصها أطول من الحد المسموح' },
    };
  }
  return { title: title.trim(), body: body.trim() };
}

/**
 * Puts the message in each account's notifications (pinned 7 days), tells
 * the open apps (the same broadcast window as always) and pushes it to the
 * phones.
 */
async function deliver(req, users, title, body) {
  const notifications = users.map((u) => ({
    userId: u._id,
    type: 'broadcast',
    title,
    body,
    pinned: true,
    // Pinned in the notifications list for 7 days.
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
      io.to(`user:${u._id}`).emit('broadcast', { title, body });
    }
  }

  // Phones with the app closed or in the background get it as a push.
  sendPushToUsers(users.map((u) => u._id), {
    title,
    body,
    data: { type: 'broadcast' },
  }).catch(() => {});
}

router.post('/:target', async (req, res) => {
  try {
    // Only these audiences exist; anything else must not fall through to
    // "customers".
    if (!BROADCAST_AUDIENCES[req.params.target]) {
      return res.status(400).json({ success: false, message: 'جهة الإرسال غير صالحة' });
    }

    const message = readMessage(req.body);
    if (message.refusal) return res.status(message.status).json(message.refusal);
    const { title: normalizedTitle, body: normalizedBody } = message;

    const { role, label } = BROADCAST_AUDIENCES[req.params.target];
    const audience = req.body?.audience === undefined || req.body?.audience === '' ? 'all' : req.body.audience;
    if (typeof audience !== 'string' || !Object.hasOwn(BROADCAST_GROUPS, audience)) {
      return res.status(400).json({ success: false, message: 'اختر لمين الرسالة: الكل، الموثّقين، أو غير الموثّقين.' });
    }

    const users = await User.find(recipientsFilter(role, audience))
      .select('_id')
      .lean();
    if (users.length === 0) {
      return res.status(409).json({
        success: false,
        code: 'NO_RECIPIENTS',
        message: `ما في ولا ${label} ${BROADCAST_GROUPS[audience].label}`.trim() + ' حالياً، فما انبعتت الرسالة.',
      });
    }

    const archiveEntry = await BroadcastMessage.create({
      target: req.params.target,
      audience,
      title: normalizedTitle,
      body: normalizedBody,
      recipientCount: users.length,
    });

    await deliver(req, users, normalizedTitle, normalizedBody);

    res.json({
      success: true,
      message: `تم إرسال الرسالة بنجاح إلى ${users.length} ${label}${BROADCAST_GROUPS[audience].label ? ` ${BROADCAST_GROUPS[audience].label}` : ''}`,
      audience,
      title: normalizedTitle,
      count: users.length,
      sentAt: new Date().toISOString(),
      archiveId: archiveEntry._id.toString(),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// One account (owner 2026-12-16): from the account's page, the same message
// as «رسالة لكل ...», to this account only; its app shows it the same way.
router.post('/:target/to/:userId', async (req, res) => {
  try {
    const audience = BROADCAST_AUDIENCES[req.params.target];
    if (!audience) {
      return res.status(400).json({ success: false, message: 'جهة الإرسال غير صالحة' });
    }
    if (!mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ success: false, message: 'الحساب غير صالح' });
    }
    const message = readMessage(req.body);
    if (message.refusal) return res.status(message.status).json(message.refusal);

    const user = await User.findOne({ _id: req.params.userId, role: audience.role, deleted: { $ne: true } })
      .select('_id status fullName')
      .lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'الحساب غير موجود' });
    }
    // As a message to everyone: an account frozen from the dashboard cannot
    // open the app.
    if (user.status !== 'active') {
      return res.status(409).json({
        success: false,
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'الحساب غير مفعّل، فلن تصله الرسالة.',
      });
    }

    const archiveEntry = await BroadcastMessage.create({
      target: req.params.target,
      recipientId: user._id,
      title: message.title,
      body: message.body,
      recipientCount: 1,
    });
    await deliver(req, [user], message.title, message.body);

    res.json({
      success: true,
      message: `تم إرسال الرسالة إلى ${user.fullName || audience.label}`,
      title: message.title,
      count: 1,
      sentAt: archiveEntry.sentAt,
      archiveId: archiveEntry._id.toString(),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// What was sent to this account alone, newest first (its page).
router.get('/to/:userId', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ error: 'الحساب غير صالح' });
    }
    const filter = { recipientId: req.params.userId };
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
        sentAt: message.sentAt,
      })),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// How many each choice reaches, shown on the choices before sending.
router.get('/counts/:target', async (req, res) => {
  try {
    const audience = BROADCAST_AUDIENCES[req.params.target];
    if (!audience) return res.status(400).json({ error: 'Invalid broadcast target' });
    const [all, verified] = await Promise.all([
      User.countDocuments(recipientsFilter(audience.role, 'all')),
      User.countDocuments(recipientsFilter(audience.role, 'verified')),
    ]);
    res.json({ all, verified, unverified: all - verified });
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
    // Messages to everyone only; one account's are on its page.
    const filter = {
      target,
      recipientId: null,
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
        audience: message.audience || 'all',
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
