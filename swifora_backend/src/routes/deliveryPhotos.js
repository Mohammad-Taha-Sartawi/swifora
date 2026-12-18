// «صوّر التسليم» (the owner, 2026-12-18): the driver's optional photo of
// the goods where they left them (services/deliveryPhoto.js); the order's
// customer and the team see it for 30 days. Apart from routes/orders.js,
// whose orders take no pictures.
const express = require('express');
const Order = require('../models/Order');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerError } = require('../security/errorResponse');
const deliveryPhoto = require('../services/deliveryPhoto');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['orderId']);

function sendPhotoError(res, err) {
  if (!(err instanceof deliveryPhoto.DeliveryPhotoError)) return false;
  res.status(err.status).json({ error: err.message, code: err.code });
  return true;
}

router.post('/:orderId', auth, requireRole('provider'), deliveryPhoto.photoUpload, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'اختار صورة.', code: 'INVALID_DELIVERY_PHOTO' });
    const at = await deliveryPhoto.saveDeliveryPhoto({
      orderId: req.params.orderId,
      providerId: req.userId,
      buffer: req.file.buffer,
    });
    const order = await Order.findById(req.params.orderId).select('customerId').lean();
    const io = req.app.get('io');
    if (io && order) io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: req.params.orderId });
    return res.status(201).json({ deliveryPhotoAt: at });
  } catch (err) {
    if (sendPhotoError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

router.get('/:orderId', auth, async (req, res) => {
  try {
    const photo = await deliveryPhoto.photoFor({ orderId: req.params.orderId, userId: req.userId });
    return deliveryPhoto.sendImage(res, photo);
  } catch (err) {
    if (sendPhotoError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
