const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const mongoose = require('mongoose');
const ChatMessage = require('../models/ChatMessage');
const { signatureFor } = require('../services/supportSignature');
const User = require('../models/User');
const { sendPushToUser, supportReplyPush } = require('../services/pushNotifications');
const { pageRequest, pageInfo } = require('../services/listPage');

const router = express.Router();

function targetRole(type) {
  return type === 'driver' ? 'provider' : 'customer';
}

// The page shows `at` in Palestine time (the server clock is UTC); `time`
// is kept for a page loaded before this change, in Palestine time too.
function formatMessage(message) {
  return {
    sender: message.sender === 'admin' ? 'admin' : 'other',
    text: message.text,
    at: message.createdAt,
    time: new Date(message.createdAt).toLocaleTimeString(
      'ar-EG-u-nu-latn',
      {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Hebron',
      },
    ),
  };
}

async function findTarget(type, id) {
  if (!mongoose.isValidObjectId(id)) {
    return null;
  }

  return User.findOne(
    {
      _id: id,
      role: targetRole(type),
      deleted: { $ne: true },
    },
    'fullName name role',
  ).lean();
}

// Page 1 holds the newest messages, page 2 the ones before them...; each
// page reads oldest first, like a chat.
async function loadMessages(userId, paging) {
  const [newestFirst, total] = await Promise.all([
    ChatMessage.find({ userId, resolvedAt: null })
      .sort({ createdAt: -1, _id: -1 })
      .skip(paging.skip)
      .limit(paging.pageSize)
      .lean(),
    ChatMessage.countDocuments({ userId, resolvedAt: null }),
  ]);
  return { messages: newestFirst.reverse(), total };
}

router.get('/messages/:type/:id', async (req, res) => {
  try {
    const { type, id } = req.params;

    if (type !== 'driver' && type !== 'user') {
      return res.status(400).json({ error: 'نوع المحادثة غير صالح' });
    }

    const target = await findTarget(type, id);

    if (!target) {
      return res.status(404).json({ error: 'الطرف غير موجود' });
    }

    const paging = pageRequest(req.query);
    const { messages, total } = await loadMessages(target._id, paging);

    return res.json({
      messages: messages.map(formatMessage),
      name: target.fullName || target.name || '',
      type,
      ...pageInfo(total, paging),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/send/:type/:id', async (req, res) => {
  try {
    const { type, id } = req.params;

    if (type !== 'driver' && type !== 'user') {
      return res.status(400).json({ success: false, message: 'نوع المحادثة غير صالح' });
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    if (!text) {
      return res.status(400).json({ success: false, message: 'الرجاء كتابة رسالة' });
    }

    if (text.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'الرسالة أطول من الحد المسموح',
        code: 'MESSAGE_TOO_LONG',
      });
    }

    const target = await findTarget(type, id);

    if (!target) {
      return res.status(404).json({ success: false, message: 'الطرف غير موجود' });
    }

    // The name on the line: the owner's choice for this conversation, or a
    // staff account's own name (services/supportSignature.js).
    const signature = await signatureFor(req.adminUser, target._id);
    const message = await ChatMessage.create({
      userId: target._id,
      sender: 'admin',
      text,
      read: false,
      ...(signature ? { signature } : {}),
    });

    const io = req.app.get('io');

    if (io) {
      io.to(`user:${target._id}`).emit('support_reply', {
        _id: message._id,
        userId: target._id,
        sender: 'admin',
        text: message.text,
        createdAt: message.createdAt,
        ...(signature ? { signature } : {}),
      });
    }

    sendPushToUser(target._id, supportReplyPush(text)).catch(() => {});

    // After sending, the conversation shows its newest page again.
    const paging = pageRequest({});
    const { messages, total } = await loadMessages(target._id, paging);

    return res.json({
      success: true,
      name: target.fullName || target.name || '',
      messages: messages.map(formatMessage),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
