// «صوّر التسليم» (the owner, 2026-12-18): the driver may photograph the
// goods where they left them, while delivering or within an hour after;
// the customer and the team see it for 30 days (models/DeliveryPhoto.js).
const mongoose = require('mongoose');
const multer = require('multer');
const DeliveryPhoto = require('../models/DeliveryPhoto');
const Order = require('../models/Order');
const { imageType, sendImage } = require('./orderChat');

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const KEEP_DAYS = 30;
// After «تم التوصيل» the driver may still add it, for a short while.
const AFTER_DELIVERY_MS = 60 * 60 * 1000;
const PHOTO_MESSAGE = 'الصورة يجب أن تكون JPG أو PNG، وحجمها 5 ميغابايت أو أقل.';

class DeliveryPhotoError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const notFound = () => new DeliveryPhotoError(404, 'DELIVERY_PHOTO_NOT_FOUND', 'ما في صورة تسليم لهذا الطلب.');

/** Express middleware: the picture from the multipart field `photo`. */
function photoUpload(req, res, next) {
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 5, parts: 6 },
  }).single('photo')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: PHOTO_MESSAGE, code: 'INVALID_DELIVERY_PHOTO' });
    }
    return next(error);
  });
}

/** The driver saves the photo of [orderId]; when it was taken. */
async function saveDeliveryPhoto({ orderId, providerId, buffer, now = new Date() }) {
  if (!mongoose.isValidObjectId(orderId)) throw notFound();
  const contentType = imageType(buffer);
  if (!contentType) throw new DeliveryPhotoError(400, 'INVALID_DELIVERY_PHOTO', PHOTO_MESSAGE);
  const order = await Order.findOne({ _id: orderId, providerId }).select('customerId providerId status completedAt').lean();
  if (!order) throw notFound();
  const recentlyDone = order.status === 'completed' && order.completedAt
    && now - new Date(order.completedAt) <= AFTER_DELIVERY_MS;
  if (order.status !== 'fulfilling' && !recentlyDone) {
    throw new DeliveryPhotoError(409, 'DELIVERY_PHOTO_CLOSED', 'صورة التسليم بتنضاف أثناء التوصيل أو بعده بساعة.');
  }
  await DeliveryPhoto.findOneAndUpdate(
    { orderId: order._id },
    {
      $set: {
        customerId: order.customerId,
        providerId: order.providerId,
        contentType,
        data: buffer,
        size: buffer.length,
        createdAt: now,
        expiresAt: new Date(now.getTime() + KEEP_DAYS * 24 * 3600 * 1000),
      },
    },
    { upsert: true },
  );
  await Order.updateOne({ _id: order._id }, { $set: { deliveryPhotoAt: now } });
  return now;
}

/** The photo, for the order's customer or its driver. */
async function photoFor({ orderId, userId }) {
  if (!mongoose.isValidObjectId(orderId)) throw notFound();
  const photo = await DeliveryPhoto.findOne({
    orderId,
    $or: [{ customerId: userId }, { providerId: userId }],
  }).select('+data contentType').lean();
  if (!photo) throw notFound();
  return photo;
}

/** The photo, for the dashboard (null when there is none). */
async function adminPhoto(orderId) {
  if (!mongoose.isValidObjectId(orderId)) return null;
  return DeliveryPhoto.findOne({ orderId }).select('+data contentType').lean();
}

module.exports = {
  AFTER_DELIVERY_MS,
  DeliveryPhotoError,
  KEEP_DAYS,
  adminPhoto,
  photoFor,
  photoUpload,
  saveDeliveryPhoto,
  sendImage,
};
