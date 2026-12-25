const { sendInternalServerError } = require('../security/errorResponse');
const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const ChatMessage = require('../models/ChatMessage');
const ContactRequest = require('../models/ContactRequest');
const User = require('../models/User');
const { alertAdmins } = require('../services/adminAlerts');
const { sendSupportMessage, showToSupport } = require('../services/supportMessage');
const { toSupport } = require('../services/supportLive');
const supportLock = require('../services/supportLock');
const {
  answerGuestOutsideHours,
  answerOutsideHours,
  lastWrittenLine,
} = require('../services/supportHours');
const { supportNames } = require('../services/supportNames');
const { endVoice, setVoiceMode, voiceFor, voiceView } = require('../services/supportVoice');
const { retentionEnd } = require('../services/dataRetention');
const { sendImage } = require('../services/orderChat');
const supportImages = require('../services/supportImages');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const requireAdminSession = require('../middleware/requireAdminSession');
const requireAdminPermission = require('../middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../security/adminCsrf');
const {
  chatSendLimiter,
  chatSendIpLimiter,
} = require('../security/actionRateLimit');
const {
  ContactValidationError,
  normalizeContactPayload,
  contactConversationId,
  parseContactConversationId,
  formatContactMessage,
} = require('../services/contactRequest');
const {
  getPasswordRecoveryMailer,
} = require('../services/passwordRecoveryMailer');

const router = express.Router();

function hashContactToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function contactTokenMatches(contact, supplied) {
  if (!contact?.accessTokenHash || typeof supplied !== 'string' || supplied.length < 32) {
    return false;
  }
  const expected = Buffer.from(contact.accessTokenHash, 'hex');
  const actual = Buffer.from(hashContactToken(supplied), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

/** The whole guest conversation, oldest first, as {sender, text, createdAt}. */
// Sent at the bottom of the conversation when the dashboard closes it
// («تم الحل», the owner, 2026-12-21): both sides see it ended. The app shows
// it as a support line (no app update needed). In the owner's words
// (services/supportNames.js).
const supportEndText = async () => (await supportNames()).endText;

function contactThread(contact) {
  return [
    { _id: contact._id, sender: 'guest', text: contact.text, createdAt: contact.createdAt },
    ...(contact.messages || []).map((message) => ({
      _id: message._id,
      sender: message.sender,
      text: message.text,
      emailed: message.emailed === true,
      ...(message.kind ? { kind: message.kind } : {}),
      createdAt: message.createdAt,
    })),
  ];
}

function boundedMessageText(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { error: 'Message is required', code: 'CONTACT_MESSAGE_REQUIRED' };
  if (text.length > 2000) return { error: 'Message is too long', code: 'MESSAGE_TOO_LONG' };
  return { text };
}

// Follow-up messages from a guest; a little more generous than new requests.
const guestFollowUpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: 'Too many messages. Please try again later.',
    code: 'CONTACT_RATE_LIMITED',
  },
});

const publicContactLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: 'Too many contact requests. Please try again later.',
    code: 'CONTACT_RATE_LIMITED',
  },
});

// A conversation solved in the dashboard stays in the user's app for a day
// (the owner, 2026-12-17), so they can read the last answer, then leaves it.
// One whose support lines the user has not seen yet stays until they open
// it, and then for a day from when they saw it (the owner, 2026-12-21): an
// answer never leaves unseen.
const RESOLVED_VISIBLE_MS = 24 * 60 * 60 * 1000;

/** The user's own lines and replies still shown in their app at [now]. */
async function visibleToUser(userId, now = new Date()) {
  const dayAgo = new Date(now.getTime() - RESOLVED_VISIBLE_MS);
  // Solved over a day ago, but a support line in it unseen, or seen within
  // the day: the whole conversation stays.
  const unseen = await ChatMessage.distinct('resolvedAt', {
    userId,
    sender: 'admin',
    resolvedAt: { $ne: null, $lte: dayAgo },
    $or: [{ read: false }, { readAt: { $gt: dayAgo } }],
  });
  return {
    userId,
    $or: [
      { resolvedAt: null },
      { resolvedAt: { $gt: dayAgo } },
      ...(unseen.length ? [{ resolvedAt: { $in: unseen } }] : []),
    ],
  };
}

/**
 * Marks [sender]'s unread lines in [userId]'s conversation as seen now and
 * tells the side that wrote them, so its ticks turn blue at once
 * (`support_read`: to the support team, or to the user's app).
 */
async function markSeen(req, userId, sender) {
  const readAt = new Date();
  const result = await ChatMessage.updateMany(
    { userId, sender, read: false },
    { $set: { read: true, readAt } },
  );
  if (!result.modifiedCount) return;
  const io = req.app.get('io');
  if (!io) return;
  const payload = { userId: String(userId), sender, readAt };
  if (sender === 'user') io.to(`user:${userId}`).emit('support_read', payload);
  else toSupport(io, String(userId), 'support_read', payload);
}

router.get('/history', auth, requireRole('customer', 'provider', 'store'), async (req, res) => {
  try {
    // The newest 200, oldest first: a long conversation opens at its end.
    const messages = (await ChatMessage.find(await visibleToUser(req.userId))
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .lean()).reverse();

    res.json(messages);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

function autoReplyFailed(error) {
  console.error('Support hours message not sent:', String(error?.message || error).split('\n')[0]);
}

router.post('/send', auth, requireRole('customer', 'provider', 'store'), chatSendLimiter, chatSendIpLimiter, supportImages.readPicture, async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    if (!text && !req.picture) {
      return res.status(400).json({ error: 'Message is required' });
    }

    if (text.length > 2000) {
      return res.status(400).json({
        error: 'Message is too long',
        code: 'MESSAGE_TOO_LONG',
      });
    }

    const msg = await supportImages.withPicture(
      req.picture,
      { userId: req.userId, uploadedBy: 'user' },
      (imageId) => ChatMessage.create({
        userId: req.userId,
        sender: 'user',
        ...supportImages.pictureFields(imageId, text, 'user'),
      }),
    );
    alertAdmins('support', [['conversation', req.userId]]);

    // Writing back means the support lines were seen.
    await markSeen(req, req.userId, 'admin');

    const io = req.app.get('io');

    if (io) {
      const user = await User.findById(
        req.userId,
        'fullName publicId role',
      );

      toSupport(io, String(req.userId), 'support_message', {
        _id: msg._id,
        userId: req.userId,
        userName: user?.fullName || '',
        userPublicId: user?.publicId || '',
        userRole: user?.role || '',
        text: msg.text,
        createdAt: msg.createdAt,
        ...supportImages.pictureView(msg),
      });
    }
    // Whoever holds the conversation has an hour to answer.
    await supportLock.customerWrote(io, req.userId, msg.createdAt).catch(() => {});

    res.status(201).json(msg.toObject());

    // After the answer, so the app has the person's own line first; the
    // message is sent whatever happens here.
    answerOutsideHours({ io, user: req.authUser }).catch(autoReplyFailed);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// A picture of the signed-in account: from its support chat, or from a
// report it sent (services/supportImages.js).
router.get('/images/:imageId', auth, requireRole('customer', 'provider', 'store'), async (req, res) => {
  try {
    const image = await supportImages.pictureForUser(req.params.imageId, req.userId);
    if (!image) return res.status(404).json({ error: 'الصورة غير موجودة' });
    return sendImage(res, image);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.get('/unread-count', auth, requireRole('customer', 'provider', 'store'), async (req, res) => {
  try {
    const count = await ChatMessage.countDocuments({
      ...(await visibleToUser(req.userId)),
      sender: 'admin',
      read: false,
    });

    res.json({ count });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/read', auth, requireRole('customer', 'provider', 'store'), async (req, res) => {
  try {
    await markSeen(req, req.userId, 'admin');

    res.json({ success: true });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// All /admin routes below require the hardened administrator session and
// the account's permission (services/adminPermissions.js), and are logged.
router.use(
  '/admin',
  requireAdminSession,
  adminCsrfProtection,
  requireAdminPermission,
);

router.get('/admin/conversations', async (req, res) => {
  try {
    const conversations = await ChatMessage.aggregate([
      // Open conversations; resolved ones are in the archive.
      // The message outside support's hours is nobody's answer: the
      // person's own line stays the last one.
      { $match: { resolvedAt: null, kind: { $ne: 'auto' } } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$userId',
          lastMessage: { $first: supportImages.PREVIEW_EXPRESSION },
          lastTime: { $first: '$createdAt' },
          unread: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$sender', 'user'] },
                    { $eq: ['$read', false] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    const userIds = conversations.map((conversation) => conversation._id);

    const users = await User.find(
      { _id: { $in: userIds } },
      'fullName publicId role email phoneNumbers phone',
    ).lean();

    const userMap = new Map(
      users.map((user) => [user._id.toString(), user]),
    );

    const registeredConversations = conversations.map((conversation) => {
      const user = userMap.get(conversation._id.toString());

      return {
        userId: conversation._id.toString(),
        userName: user?.fullName || 'Unknown',
        userPublicId: user?.publicId || '',
        userRole: user?.role || '',
        // For the search box above the conversations.
        userEmail: user?.email || '',
        userPhones: [
          ...(user?.phoneNumbers || []).map((entry) => entry && entry.number),
          user?.phone,
        ].filter(Boolean),
        lastMessage: conversation.lastMessage,
        lastTime: conversation.lastTime,
        unread: conversation.unread || 0,
      };
    });

    const contacts = await ContactRequest.find({ resolved: false })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const publicContacts = contacts.map((contact) => {
      const last = lastWrittenLine(contact.messages);
      return {
        userId: contactConversationId(contact._id),
        userName: contact.name || 'Guest',
        userPublicId: '',
        userRole: 'guest',
        userEmail: contact.email || '',
        userPhones: contact.phone ? [contact.phone] : [],
        lastMessage: last ? last.text : formatContactMessage(contact),
        lastTime: last ? last.createdAt : contact.createdAt,
        unread: contact.read ? 0 : 1,
      };
    });

    const result = [
      ...registeredConversations,
      ...publicContacts,
    ].sort(
      (a, b) => new Date(b.lastTime).getTime() - new Date(a.lastTime).getTime(),
    );

    // Who is answering each one now (services/supportLock.js).
    const locks = await supportLock.locksFor(result.map((conversation) => conversation.userId));
    res.json(result.map((conversation) => ({
      ...conversation,
      lock: supportLock.lockView(locks.get(conversation.userId)),
    })));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/admin/messages/:userId', async (req, res) => {
  try {
    const rawConversationId = req.params.userId;
    const contactId = parseContactConversationId(rawConversationId);

    if (contactId) {
      const contact = await ContactRequest.findOne({
        _id: contactId,
        resolved: false,
      }).lean();

      if (!contact) {
        return res.status(404).json({ error: 'Contact request not found' });
      }

      // The first message shows the contact details the guest left.
      return res.json(contactThread(contact).map((message, index) => ({
        _id: message._id,
        sender: message.sender === 'admin' ? 'admin' : 'user',
        text: index === 0 ? formatContactMessage(contact) : message.text,
        ...(message.kind ? { kind: message.kind } : {}),
        read: true,
        createdAt: message.createdAt,
      })));
    }

    if (
      rawConversationId.startsWith('contact:')
      || !mongoose.isValidObjectId(rawConversationId)
    ) {
      return res.status(400).json({ error: 'Invalid conversation id' });
    }

    // The whole conversation, with what was solved before (the owner,
    // 2026-12-21): when the person writes again after «تم الحل», the
    // dashboard shows it all, not only the new part. The newest 200 lines,
    // oldest first; solved ones carry resolvedAt (the archive keeps them a
    // year, services/dataRetention.js).
    const messages = (await ChatMessage.find({ userId: rawConversationId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(200)
      .lean()).reverse();

    res.json(messages);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// A picture from a support conversation, open or in the archive.
router.get('/admin/images/:imageId', async (req, res) => {
  try {
    const image = await supportImages.chatPicture(req.params.imageId);
    if (!image) return res.status(404).json({ error: 'الصورة غير موجودة' });
    return sendImage(res, image);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/admin/messages/:userId/read', async (req, res) => {
  try {
    const rawConversationId = req.params.userId;
    const contactId =
      parseContactConversationId(
        rawConversationId,
      );

    if (contactId) {
      const result =
        await ContactRequest.updateOne(
          {
            _id: contactId,
            resolved: false,
          },
          {
            $set: {
              read: true,
            },
          },
        );

      if (result.matchedCount !== 1) {
        return res
          .status(404)
          .json({
            error:
              'Contact request not found',
          });
      }

      return res.json({
        success: true,
      });
    }

    if (
      rawConversationId.startsWith(
        'contact:',
      )
      || !mongoose.isValidObjectId(
        rawConversationId,
      )
    ) {
      return res
        .status(400)
        .json({
          error:
            'Invalid conversation id',
        });
    }

    await markSeen(req, rawConversationId, 'user');

    return res.json({
      success: true,
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// Who the owner speaks as in [userId]'s conversation (the owner, 2026-12-21):
// «موظفات» (a name by turn), «المدير» or «ميرنا» (services/supportVoice.js).
// The owner only; staff lines carry their own name.
router.get('/admin/voice/:userId', async (req, res) => {
  try {
    if (!req.adminUser?.isOwner) return res.status(403).json({ success: false, message: 'لصاحب المنصة فقط.' });
    if (!mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({ error: 'Invalid conversation id' });
    return res.json({ success: true, ...voiceView(await voiceFor(req.params.userId)) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.put('/admin/voice/:userId', async (req, res) => {
  try {
    if (!req.adminUser?.isOwner) return res.status(403).json({ success: false, message: 'لصاحب المنصة فقط.' });
    if (!mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({ error: 'Invalid conversation id' });
    const voice = await setVoiceMode(req.params.userId, req.body?.mode);
    if (!voice) return res.status(400).json({ success: false, message: 'اختار: موظفات، المدير، أو ذكاء اصطناعي.' });
    return res.json({ success: true, ...voiceView(voice) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

/** The conversation's key (a user's id or `contact:<id>`), or null. */
function conversationKey(raw) {
  const contactId = parseContactConversationId(raw);
  if (contactId) return contactConversationId(contactId);
  return !String(raw).startsWith('contact:') && mongoose.isValidObjectId(raw) ? String(raw) : null;
}

// Who is answering this conversation now (services/supportLock.js), for the
// support tab of an account's file; the inbox has it on each conversation.
router.get('/admin/lock/:userId', async (req, res) => {
  try {
    const key = conversationKey(req.params.userId);
    if (!key) return res.status(400).json({ error: 'Invalid conversation id' });
    return res.json({ success: true, lock: supportLock.lockView(await supportLock.lockOf(key)) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «استلمها أنت»: the owner answers from now on; the employee sees it at once.
router.post('/admin/lock/:userId/take', async (req, res) => {
  try {
    if (!req.adminUser?.isOwner) return res.status(403).json({ success: false, message: 'لصاحب المنصة فقط.' });
    const key = conversationKey(req.params.userId);
    if (!key) return res.status(400).json({ error: 'Invalid conversation id' });
    return res.json({ success: true, lock: await supportLock.takeLock(req.app.get('io'), key, req.adminUser) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «سلّم المحادثة»: whoever holds it lets the others answer (or the owner does).
router.post('/admin/lock/:userId/release', async (req, res) => {
  try {
    const key = conversationKey(req.params.userId);
    if (!key) return res.status(400).json({ error: 'Invalid conversation id' });
    if (!await supportLock.handOver(req.app.get('io'), key, req.adminUser)) {
      const lock = supportLock.lockView(await supportLock.lockOf(key));
      return res.status(409).json({
        success: false,
        code: 'CHAT_LOCKED',
        message: `${lock?.text || 'المحادثة مع موظف ثاني'}، وهو أو المدير بيسلّمها.`,
        lock,
      });
    }
    return res.json({ success: true, lock: null });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/admin/reply/:userId', supportImages.readPicture, async (req, res) => {
  try {
    const rawConversationId = req.params.userId;

    const contactId = parseContactConversationId(rawConversationId);
    if (contactId) {
      // A guest reads the answer by email or without an account: no private
      // way to show them a picture.
      if (req.picture) {
        const message = 'الزائر ما عنده حساب، فما بتنبعتله صور. ابعتله نص.';
        return res.status(400).json({ success: false, error: message, message, code: 'GUEST_NO_PICTURES' });
      }
      const checked = boundedMessageText(req.body?.text);
      if (checked.error) return res.status(400).json(checked);

      const contact = await ContactRequest.findById(contactId);
      if (!contact) {
        return res.status(404).json({ error: 'Contact request not found' });
      }

      const io = req.app.get('io');
      const sent = await supportLock.replyUnderLock({
        io, key: contactConversationId(contact._id), adminUser: req.adminUser,
      }, async () => {
        // Guests who left an email also get the reply there.
        let emailed = false;
        if (contact.email) {
          try {
            await getPasswordRecoveryMailer().sendSupportReply({
              to: contact.email,
              name: contact.name,
              text: checked.text,
            });
            emailed = true;
          } catch (_) {
            // The reply is still available in the guest's app.
          }
        }

        contact.messages.push({ sender: 'admin', text: checked.text, emailed });
        contact.lastMessageAt = new Date();
        contact.read = true;
        await contact.save();
        return { saved: contact.messages[contact.messages.length - 1], emailed };
      });
      showToSupport(io, contactConversationId(contact._id), sent.saved);

      return res.status(201).json({
        _id: sent.saved._id,
        userId: rawConversationId,
        sender: 'admin',
        text: sent.saved.text,
        emailed: sent.emailed,
        createdAt: sent.saved.createdAt,
      });
    }

    if (
      rawConversationId.startsWith('contact:')
      || !mongoose.isValidObjectId(rawConversationId)
    ) {
      return res.status(400).json({ error: 'Invalid conversation id' });
    }

    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    if (!text && !req.picture) {
      return res.status(400).json({ error: 'Message is required' });
    }

    if (text.length > 2000) {
      return res.status(400).json({
        error: 'Message is too long',
        code: 'MESSAGE_TOO_LONG',
      });
    }

    const io = req.app.get('io');
    const msg = await supportLock.replyUnderLock(
      { io, key: rawConversationId, adminUser: req.adminUser },
      () => sendSupportMessage({ io, userId: rawConversationId, text, adminUser: req.adminUser, picture: req.picture }),
    );

    res.status(201).json(msg.toObject());
  } catch (err) {
    if (supportLock.sendLockedError(res, err)) return;
    sendInternalServerError(res, err);
  }
});

// Public contact endpoint. A contact request is not an application User.
router.post('/contact', publicContactLimiter, async (req, res) => {
  try {
    const contactData = normalizeContactPayload(req.body);
    const accessToken = crypto.randomBytes(32).toString('base64url');

    const contact = await ContactRequest.create({
      ...contactData,
      accessTokenHash: hashContactToken(accessToken),
    });
    const conversationId = contactConversationId(contact._id);
    const formattedText = formatContactMessage(contact);
    alertAdmins('support');

    const io = req.app.get('io');

    if (io) {
      toSupport(io, conversationId, 'support_message', {
        _id: contact._id,
        userId: conversationId,
        userName: contact.name,
        userPublicId: '',
        userRole: 'guest',
        text: formattedText,
        createdAt: contact.createdAt,
      });
    }

    res.status(201).json({
      success: true,
      message: 'تم إرسال رسالتك. سنتواصل معك قريباً.',
      // Kept only on the guest's device; it opens this conversation.
      contactId: contact._id,
      accessToken,
    });

    answerGuestOutsideHours({ io, contactId: contact._id }).catch(autoReplyFailed);
  } catch (err) {
    if (err instanceof ContactValidationError) {
      return res.status(err.status).json({
        error: err.message,
        code: err.code,
      });
    }

    sendInternalServerError(res, err);
  }
});

async function findGuestContact(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(404).json({ error: 'Conversation not found', code: 'CONTACT_NOT_FOUND' });
    return null;
  }
  const contact = await ContactRequest.findById(req.params.id).select('+accessTokenHash');
  if (!contact || !contactTokenMatches(contact, req.get('x-contact-token'))) {
    res.status(404).json({ error: 'Conversation not found', code: 'CONTACT_NOT_FOUND' });
    return null;
  }
  return contact;
}

// A guest reads their support conversation (our replies included).
router.get('/contact/:id/messages', async (req, res) => {
  try {
    const contact = await findGuestContact(req, res);
    if (!contact) return;
    res.json({ resolved: contact.resolved === true, messages: contactThread(contact) });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// A guest answers back in the same conversation; it reopens if resolved.
router.post('/contact/:id/messages', guestFollowUpLimiter, async (req, res) => {
  try {
    const checked = boundedMessageText(req.body?.text);
    if (checked.error) return res.status(400).json(checked);
    const contact = await findGuestContact(req, res);
    if (!contact) return;

    contact.messages.push({ sender: 'guest', text: checked.text });
    contact.lastMessageAt = new Date();
    contact.read = false;
    contact.resolved = false;
    contact.resolvedAt = null;
    contact.expiresAt = null;
    await contact.save();
    const saved = contact.messages[contact.messages.length - 1];
    alertAdmins('support');

    const io = req.app.get('io');
    if (io) {
      toSupport(io, contactConversationId(contact._id), 'support_message', {
        _id: saved._id,
        userId: contactConversationId(contact._id),
        userName: contact.name,
        userPublicId: '',
        userRole: 'guest',
        text: saved.text,
        createdAt: saved.createdAt,
      });
    }

    await supportLock.customerWrote(io, contactConversationId(contact._id), saved.createdAt).catch(() => {});

    res.status(201).json({ _id: saved._id, sender: 'guest', text: saved.text, createdAt: saved.createdAt });

    answerGuestOutsideHours({ io, contactId: contact._id }).catch(autoReplyFailed);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// «تم الحل» for a guest's contact request: «تم إنهاء المحادثة» at the bottom,
// then the archive for a year. False when it was not open.
async function resolveContactConversation(req, contactId) {
  const text = await supportEndText();
  const result = await ContactRequest.updateOne(
    {
      _id: contactId,
      resolved: false,
    },
    {
      $set: {
        resolved: true,
        resolvedAt: new Date(),
        lastMessageAt: new Date(),
        expiresAt: retentionEnd(),
        read: true,
      },
      $push: { messages: { sender: 'admin', text, kind: 'end' } },
    },
  );
  if (result.matchedCount !== 1) return false;
  const io = req.app.get('io');
  const key = contactConversationId(contactId);
  showToSupport(io, key, { text, kind: 'end', createdAt: new Date() });
  await supportLock.endLock(io, key);
  return true;
}

// «تم الحل» for a user's conversation. Kept in the archive for a year, then
// removed by MongoDB (services/dataRetention.js). The user's lines count as
// seen; a support reply they have not opened yet stays unread, so their app
// still shows it until they see it (then for 24 hours).
// «تم إنهاء المحادثة» at the bottom, for the user and the dashboard.
async function resolveUserConversation(req, userId) {
  if (await ChatMessage.exists({ userId, resolvedAt: null })) {
    await sendSupportMessage({
      io: req.app.get('io'),
      userId,
      text: await supportEndText(),
      adminUser: req.adminUser,
      kind: 'end',
    });
  }
  const resolvedAt = new Date();
  const expiresAt = retentionEnd(resolvedAt);
  await ChatMessage.updateMany({ userId, resolvedAt: null }, { $set: { resolvedAt, expiresAt } });
  await supportImages.keepChatPicturesUntil(userId, resolvedAt, expiresAt);
  await markSeen(req, userId, 'user');
  // The next conversation gets the next staff name (services/supportVoice.js).
  await endVoice(userId);
  await supportLock.endLock(req.app.get('io'), userId);
}

// «تم الحل» writes a line and ends the conversation, so while somebody is
// answering only they (or the owner) do it (services/supportLock.js).
router.delete('/admin/resolve/:userId', async (req, res) => {
  try {
    const rawConversationId = req.params.userId;
    const contactId = parseContactConversationId(rawConversationId);
    const key = conversationKey(rawConversationId);
    if (key) await supportLock.assertMayWrite(key, req.adminUser);

    if (contactId) {
      if (!await resolveContactConversation(req, contactId)) {
        return res.status(404).json({ error: 'Contact request not found' });
      }

      return res.json({
        success: true,
        message: 'تم حل طلب التواصل، وانبعتله «تم إنهاء المحادثة»، ونُقل إلى الأرشيف لمدة سنة.',
      });
    }

    if (
      rawConversationId.startsWith('contact:')
      || !mongoose.isValidObjectId(rawConversationId)
    ) {
      return res.status(400).json({ error: 'Invalid conversation id' });
    }

    await resolveUserConversation(req, rawConversationId);

    res.json({
      success: true,
      message: 'تم حل المشكلة، وانبعتله «تم إنهاء المحادثة»، ونُقلت المحادثة إلى الأرشيف لمدة سنة. تبقى عند المستخدم لحد ما يشوف الرد، وبعدها 24 ساعة ثم تختفي من تطبيقه.',
    });
  } catch (err) {
    if (supportLock.sendLockedError(res, err)) return;
    sendInternalServerError(res, err);
  }
});

// «تم الحل للكل» (the owner, 2026-12-21): every open conversation the
// dashboard listed, at once, each as «تم الحل» does it. [ids]: the
// conversations shown; [seenAt]: when the list was loaded. One that got a
// new line from the user or guest after that stays open, so nothing they
// wrote meanwhile is closed unread.
const RESOLVE_ALL_LIMIT = 500;

router.post('/admin/resolve-all', async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
    const seenAt = new Date(req.body?.seenAt);
    if (!ids.length || ids.length > RESOLVE_ALL_LIMIT || Number.isNaN(seenAt.getTime())) {
      return res.status(400).json({ success: false, message: 'ما في محادثات مفتوحة لحلها.' });
    }

    let resolved = 0;
    let skipped = 0;
    // Another employee's conversation stays with them; the owner closes all.
    let held = 0;
    const locks = req.adminUser?.isOwner ? new Map() : await supportLock.locksFor(ids);
    for (const id of ids) {
      if (locks.has(id) && String(locks.get(id).adminId) !== String(req.adminUser?.id)) {
        held += 1;
        continue;
      }
      const contactId = parseContactConversationId(id);
      if (contactId) {
        const contact = await ContactRequest.findOne({ _id: contactId, resolved: false }, 'messages').lean();
        const last = lastWrittenLine(contact?.messages);
        if (!contact) continue;
        if (last && last.sender !== 'admin' && new Date(last.createdAt) > seenAt) {
          skipped += 1;
          continue;
        }
        if (await resolveContactConversation(req, contactId)) resolved += 1;
        continue;
      }
      if (!mongoose.isValidObjectId(id)) continue;
      if (!await ChatMessage.exists({ userId: id, resolvedAt: null })) continue;
      if (await ChatMessage.exists({ userId: id, resolvedAt: null, sender: 'user', createdAt: { $gt: seenAt } })) {
        skipped += 1;
        continue;
      }
      await resolveUserConversation(req, id);
      resolved += 1;
    }

    return res.json({
      success: true,
      resolved,
      skipped,
      held,
      message: [
        `تم حل ${resolved} محادثة ونقلها للأرشيف.`,
        ...(skipped ? [`${skipped} وصلها رسالة جديدة هلّق فضلّت مفتوحة.`] : []),
        ...(held ? [`${held} مع موظف ثاني فضلّت مفتوحة معه.`] : []),
      ].join(' '),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// ------------------------------------------------------------------
// Archive: resolved conversations, kept a year (services/dataRetention.js)
// and then removed by MongoDB. Read only.
// ------------------------------------------------------------------
const ARCHIVE_LIMIT = 500;

function userConversationKey(userId, resolvedAt) {
  return `${userId}:${new Date(resolvedAt).getTime()}`;
}

function parseUserConversationKey(key) {
  const match = /^([a-f0-9]{24}):(\d{1,15})$/i.exec(String(key || ''));
  if (!match || !mongoose.isValidObjectId(match[1])) return null;
  const resolvedAt = new Date(Number(match[2]));
  return Number.isNaN(resolvedAt.getTime()) ? null : { userId: match[1], resolvedAt };
}

router.get('/admin/archive', async (req, res) => {
  try {
    const [groups, contacts] = await Promise.all([
      ChatMessage.aggregate([
        { $match: { resolvedAt: { $ne: null } } },
        { $sort: { createdAt: -1 } },
        {
          $group: {
            _id: { userId: '$userId', resolvedAt: '$resolvedAt' },
            lastMessage: { $first: supportImages.PREVIEW_EXPRESSION },
            lastTime: { $first: '$createdAt' },
            messageCount: { $sum: 1 },
            expiresAt: { $first: '$expiresAt' },
          },
        },
        { $sort: { '_id.resolvedAt': -1 } },
        { $limit: ARCHIVE_LIMIT },
      ]),
      ContactRequest.find({ resolved: true })
        .sort({ resolvedAt: -1 })
        .limit(ARCHIVE_LIMIT)
        .lean(),
    ]);

    const users = await User.find(
      { _id: { $in: groups.map((group) => group._id.userId) } },
      'fullName publicId role email phoneNumbers phone',
    ).lean();
    const userMap = new Map(users.map((user) => [user._id.toString(), user]));

    const registered = groups.map((group) => {
      const user = userMap.get(group._id.userId.toString());
      return {
        key: userConversationKey(group._id.userId, group._id.resolvedAt),
        userName: user?.fullName || 'Unknown',
        userPublicId: user?.publicId || '',
        userRole: user?.role || '',
        userEmail: user?.email || '',
        userPhones: [
          ...(user?.phoneNumbers || []).map((entry) => entry && entry.number),
          user?.phone,
        ].filter(Boolean),
        lastMessage: group.lastMessage,
        lastTime: group.lastTime,
        messageCount: group.messageCount,
        resolvedAt: group._id.resolvedAt,
        expiresAt: group.expiresAt,
      };
    });

    const guests = contacts.map((contact) => {
      const thread = contactThread(contact);
      const last = thread[thread.length - 1];
      return {
        key: contactConversationId(contact._id),
        userName: contact.name || 'Guest',
        userPublicId: '',
        userRole: 'guest',
        userEmail: contact.email || '',
        userPhones: contact.phone ? [contact.phone] : [],
        lastMessage: last ? last.text : contact.text,
        lastTime: last ? last.createdAt : contact.createdAt,
        messageCount: thread.length,
        resolvedAt: contact.resolvedAt || contact.lastMessageAt || contact.createdAt,
        expiresAt: contact.expiresAt || null,
      };
    });

    res.json(
      [...registered, ...guests]
        .sort((a, b) => new Date(b.resolvedAt).getTime() - new Date(a.resolvedAt).getTime())
        .slice(0, ARCHIVE_LIMIT),
    );
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/admin/archive/:key', async (req, res) => {
  try {
    const contactId = parseContactConversationId(req.params.key);
    if (contactId) {
      const contact = await ContactRequest.findOne({ _id: contactId, resolved: true }).lean();
      if (!contact) return res.status(404).json({ error: 'Conversation not found' });
      return res.json(contactThread(contact).map((message, index) => ({
        _id: message._id,
        sender: message.sender === 'admin' ? 'admin' : 'user',
        text: index === 0 ? formatContactMessage(contact) : message.text,
        ...(message.kind ? { kind: message.kind } : {}),
        createdAt: message.createdAt,
      })));
    }

    const parsed = parseUserConversationKey(req.params.key);
    if (!parsed) return res.status(400).json({ error: 'Invalid conversation id' });
    const messages = await ChatMessage.find({ userId: parsed.userId, resolvedAt: parsed.resolvedAt })
      .sort({ createdAt: 1 })
      .limit(1000)
      .lean();
    if (!messages.length) return res.status(404).json({ error: 'Conversation not found' });
    return res.json(messages);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
