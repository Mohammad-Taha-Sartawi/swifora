// The chat between a customer and the driver of their order (owner
// decision, 2026-12): for "the item is not there, do you want another?"
// and the like, in the order's page.
//
//  * Opens when the customer accepts the driver's offer, only between the
//    two of them (not before: offers stay in the app, not in private talk).
//  * Text and pictures while the order is accepted or in delivery; after it
//    is completed or cancelled it can still be read, not written.
//  * If the order goes to another driver (the first could not deliver) the
//    new driver starts a new conversation and does not see the old one.
//  * Kept a year, then MongoDB removes messages and pictures (expiresAt).
//    The team reads it in the order's details in the dashboard.
//  * What is agreed in the chat does not change the order's price.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const OrderChatMessage = require('../models/OrderChatMessage');
const OrderChatImage = require('../models/OrderChatImage');
const { retentionEnd } = require('./dataRetention');
const { publicMessage } = require('./chatMessageView');
const { pushNotice } = require('./noticePush');

const CHAT_OPEN_STATUSES = Object.freeze(['accepted', 'fulfilling']);
const MAX_TEXT_LENGTH = 1000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_MESSAGES = 500;

class OrderChatError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'OrderChatError';
    this.code = code;
    this.status = status;
  }
}

const notFound = () => new OrderChatError('CHAT_NOT_AVAILABLE', 404, 'لا توجد محادثة لهذا الطلب.');

/** The kind of picture in [buffer] by its first bytes, or null. */
function imageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

/**
 * The order's conversation for [userId] in [role]: the order's customer, or
 * the driver the order is with now. Throws CHAT_NOT_AVAILABLE otherwise.
 */
async function conversationFor(orderId, userId, role) {
  if (!mongoose.isValidObjectId(orderId)) throw notFound();
  const order = await Order.findById(orderId).select('customerId providerId status description').lean();
  if (!order || !order.providerId) throw notFound();
  const me = String(userId);
  const mine = role === 'customer' ? String(order.customerId) === me : String(order.providerId) === me;
  if (!mine) throw notFound();
  // The chat opens once an offer is accepted: an order that went back to
  // pending has no driver (handled above).
  const open = CHAT_OPEN_STATUSES.includes(order.status);
  return {
    order,
    open,
    otherId: role === 'customer' ? order.providerId : order.customerId,
    filter: { orderId: order._id, providerId: order.providerId },
  };
}

/** The conversation, oldest first; the other side's messages become read. */
async function listMessages({ orderId, userId, role, now = new Date() }) {
  const { order, open, filter } = await conversationFor(orderId, userId, role);
  const messages = await OrderChatMessage.find(filter)
    .sort({ createdAt: -1 })
    .limit(MAX_MESSAGES)
    .lean();
  await OrderChatMessage.updateMany(
    { ...filter, sender: { $ne: role }, readAt: null },
    { $set: { readAt: now } },
  );
  return {
    orderId: order._id,
    open,
    role,
    status: order.status,
    messages: messages.reverse().map(publicMessage),
  };
}

/**
 * Sends [text] and/or a picture ([image]: `{ buffer }`) in the order's
 * conversation, tells the other side live and by push.
 */
async function sendMessage({ io = null, orderId, userId, role, text, image = null, now = new Date() }) {
  const body = typeof text === 'string' ? text.trim() : '';
  if (body.length > MAX_TEXT_LENGTH) {
    throw new OrderChatError('MESSAGE_TOO_LONG', 400, `الرسالة طويلة: الحد ${MAX_TEXT_LENGTH} حرف.`);
  }
  let contentType = null;
  if (image) {
    contentType = imageType(image.buffer);
    if (!contentType) throw new OrderChatError('IMAGE_INVALID', 400, 'أرسل صورة بصيغة JPG أو PNG.');
    if (image.buffer.length > MAX_IMAGE_BYTES) throw new OrderChatError('IMAGE_TOO_LARGE', 413, 'الصورة كبيرة: الحد 3 ميغابايت.');
  }
  if (!body && !image) throw new OrderChatError('MESSAGE_REQUIRED', 400, 'اكتب رسالة أو أرفق صورة.');

  const { order, open, otherId, filter } = await conversationFor(orderId, userId, role);
  if (!open) {
    throw new OrderChatError('CHAT_CLOSED', 409, 'انتهى الطلب، ولم يعد بالإمكان إرسال رسائل. يمكنك قراءة المحادثة فقط.');
  }

  const expiresAt = retentionEnd(now);
  let imageId = null;
  if (image) {
    const saved = await OrderChatImage.create({
      orderId: order._id,
      customerId: order.customerId,
      providerId: order.providerId,
      contentType,
      data: image.buffer,
      size: image.buffer.length,
      createdAt: now,
      expiresAt,
    });
    imageId = saved._id;
  }
  const message = await OrderChatMessage.create({
    ...filter,
    customerId: order.customerId,
    sender: role,
    text: body,
    imageId,
    createdAt: now,
    expiresAt,
  });

  const payload = { orderId: String(order._id), message: publicMessage(message.toObject()) };
  if (io) {
    io.to(`user:${otherId}`).emit('order_chat_message', payload);
    io.to(`user:${userId}`).emit('order_chat_message', payload);
  }
  const preview = body ? (body.length > 120 ? `${body.slice(0, 117)}...` : body) : '📷 صورة';
  pushNotice([otherId], {
    notice: role === 'provider' ? 'chat_from_driver' : 'chat_to_driver',
    parts: { الرسالة: preview },
    data: { type: 'order_chat', orderId: String(order._id) },
  }).catch(() => {});

  return payload.message;
}

/**
 * For each of the user's orders with a conversation (with the order's
 * current driver): `{ [orderId]: { total, unread } }`.
 */
async function chatSummary({ userId, role }) {
  const id = new mongoose.Types.ObjectId(String(userId));
  const groups = await OrderChatMessage.aggregate([
    { $match: role === 'customer' ? { customerId: id } : { providerId: id } },
    {
      $group: {
        _id: { orderId: '$orderId', providerId: '$providerId' },
        total: { $sum: 1 },
        unread: { $sum: { $cond: [{ $and: [{ $ne: ['$sender', role] }, { $eq: ['$readAt', null] }] }, 1, 0] } },
      },
    },
  ]);
  if (!groups.length) return {};
  const orders = await Order.find({ _id: { $in: groups.map((g) => g._id.orderId) } })
    .select('providerId')
    .lean();
  const currentDriver = new Map(orders.map((o) => [String(o._id), String(o.providerId || '')]));
  const summary = {};
  for (const group of groups) {
    const orderKey = String(group._id.orderId);
    if (currentDriver.get(orderKey) !== String(group._id.providerId)) continue;
    summary[orderKey] = { total: group.total, unread: group.unread };
  }
  return summary;
}

/** A picture from the conversation, for one of its two sides. */
async function imageFor({ orderId, imageId, userId, role }) {
  const { filter } = await conversationFor(orderId, userId, role);
  if (!mongoose.isValidObjectId(imageId)) throw notFound();
  // Taken out by the team (services/chatRemoval.js).
  if (await OrderChatMessage.exists({ ...filter, imageId, removedAt: { $ne: null } })) throw notFound();
  const image = await OrderChatImage.findOne({ _id: imageId, ...filter }).select('+data contentType').lean();
  if (!image) throw notFound();
  return image;
}

/** The whole chat of an order (every driver it had), for the dashboard. */
function chatOfOrder(orderId) {
  return OrderChatMessage.find({ orderId })
    .sort({ createdAt: 1 })
    .limit(2000)
    .populate('providerId', 'fullName publicId')
    .lean();
}

/** A picture from an order's chat, for the dashboard. */
async function adminImage(orderId, imageId) {
  if (!mongoose.isValidObjectId(orderId) || !mongoose.isValidObjectId(imageId)) return null;
  return OrderChatImage.findOne({ _id: imageId, orderId }).select('+data contentType').lean();
}

/**
 * Sends a stored picture with headers that keep it from running as a page.
 * [maxAge]: how many seconds a browser may keep it; a chat's picture only a
 * few minutes, as the team may take it out (services/chatRemoval.js).
 */
function sendImage(res, image, { maxAge = 86400 } = {}) {
  const data = Buffer.from(image.data.buffer || image.data);
  res.set({
    'Content-Type': image.contentType,
    'Content-Length': String(data.length),
    'Cache-Control': `private, max-age=${maxAge}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': 'inline',
  });
  res.end(data);
}

module.exports = {
  CHAT_OPEN_STATUSES,
  MAX_TEXT_LENGTH,
  MAX_IMAGE_BYTES,
  OrderChatError,
  imageType,
  listMessages,
  sendMessage,
  chatSummary,
  imageFor,
  chatOfOrder,
  adminImage,
  sendImage,
};
