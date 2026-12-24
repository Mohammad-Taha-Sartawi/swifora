// The chat between a customer and the store about a store order
// (services/storeOrderChat.js), under /api/store-order-chat. The same
// answers as /api/order-chat, so the app uses the same chat screen.
const express = require('express');
const multer = require('multer');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { sendInternalServerError } = require('../security/errorResponse');
const { orderChatSendLimiter, orderChatSendIpLimiter } = require('../security/actionRateLimit');
const { OrderChatError, MAX_IMAGE_BYTES, sendImage } = require('../services/orderChat');
const storeOrderChat = require('../services/storeOrderChat');
const { featureRefusal, refuseWhenOff } = require('../services/featureSwitches');
const { refuseStopped } = require('../services/partialStops');

const router = express.Router();

// One picture per message, kept in memory until it is checked and stored.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 4 },
}).single('image');

function sendChatError(res, err) {
  if (err instanceof OrderChatError) {
    return res.status(err.status).json({ code: err.code, message: err.message });
  }
  return sendInternalServerError(res, err);
}

router.use(auth, requireRole('customer', 'store'));

const roleOf = (req) => (req.userRole === 'store' ? 'store' : 'customer');

// Conversations of the user's store orders: { [storeOrderId]: { total, unread } }.
router.get('/summary', async (req, res) => {
  try {
    res.json(await storeOrderChat.chatSummary({ userId: req.userId, role: roleOf(req) }));
  } catch (err) {
    sendChatError(res, err);
  }
});

router.get('/:storeOrderId', async (req, res) => {
  try {
    res.json(await storeOrderChat.listMessages({
      storeOrderId: req.params.storeOrderId,
      userId: req.userId,
      role: roleOf(req),
    }));
  } catch (err) {
    sendChatError(res, err);
  }
});

// A message: `text` and/or one picture (`image`, multipart).
router.post('/:storeOrderId/messages', refuseStopped('chat'), refuseWhenOff('chat'), orderChatSendLimiter, orderChatSendIpLimiter, (req, res) => {
  upload(req, res, async (uploadError) => {
    if (uploadError) {
      if (uploadError.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ code: 'IMAGE_TOO_LARGE', message: 'الصورة كبيرة: الحد 3 ميغابايت.' });
      }
      return res.status(400).json({ code: 'IMAGE_INVALID', message: 'تعذر قراءة الصورة. حاول مرة أخرى.' });
    }
    try {
      const refused = req.file ? await featureRefusal('pictures') : null;
      if (refused) return res.status(refused.status).json(refused.body);
      const message = await storeOrderChat.sendMessage({
        io: req.app.get('io'),
        storeOrderId: req.params.storeOrderId,
        userId: req.userId,
        role: roleOf(req),
        text: req.body?.text,
        image: req.file ? { buffer: req.file.buffer } : null,
      });
      return res.status(201).json(message);
    } catch (err) {
      return sendChatError(res, err);
    }
  });
});

router.get('/:storeOrderId/images/:imageId', async (req, res) => {
  try {
    const image = await storeOrderChat.imageFor({
      storeOrderId: req.params.storeOrderId,
      imageId: req.params.imageId,
      userId: req.userId,
      role: roleOf(req),
    });
    sendImage(res, image, { maxAge: 300 });
  } catch (err) {
    sendChatError(res, err);
  }
});

module.exports = router;
