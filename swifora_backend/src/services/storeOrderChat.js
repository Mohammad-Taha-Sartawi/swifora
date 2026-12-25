// The chat between a customer and the store about a store order
// (docs/stores/requirements.md, item 6): "is it with or without onions?",
// "we have no 1.5 L, is 2 L fine?" and the like.
//
//  * Open from the order until the store presses "جاهز للتسليم" (and while
//    it waits for the store's price or the customer's answer). Once the
//    order is ready, refused or cancelled it can be read, not written: the
//    customer then talks with the driver in the delivery order's chat.
//    A ready «استلام من المحل» has no driver and the store has no phone
//    number of the customer: its chat stays open until the store hands the
//    order over or says the customer did not come.
//  * Text and pictures, as in the order chat; neither side sees the other's
//    phone number.
//  * Kept a year, then MongoDB removes messages and pictures (expiresAt).
//    The team reads it in the store orders page of the dashboard.
//  * What is agreed in the chat does not change the price the store wrote.
const mongoose = require('mongoose');
const StoreOrder = require('../models/StoreOrder');
const StoreOrderChatMessage = require('../models/StoreOrderChatMessage');
const StoreOrderChatImage = require('../models/StoreOrderChatImage');
const { retentionEnd } = require('./dataRetention');
const { sendPushToUser } = require('./pushNotifications');
const { OrderChatError, imageType, MAX_TEXT_LENGTH, MAX_IMAGE_BYTES } = require('./orderChat');

const STORE_CHAT_OPEN_STATUSES = Object.freeze(['pending', 'priced', 'preparing']);
const MAX_MESSAGES = 500;

const notFound = () => new OrderChatError('CHAT_NOT_AVAILABLE', 404, 'لا توجد محادثة لهذا الطلب.');

/**
 * The conversation of [storeOrderId] for [userId] in [role] ('customer' or
 * 'store'): the order's customer or its store. Throws CHAT_NOT_AVAILABLE
 * otherwise.
 */
async function conversationFor(storeOrderId, userId, role) {
  if (!mongoose.isValidObjectId(storeOrderId)) throw notFound();
  const order = await StoreOrder.findById(storeOrderId)
    .select('customerId storeUserId status fulfillment deliveryClosedAt').lean();
  if (!order) throw notFound();
  const me = String(userId);
  const mine = role === 'customer' ? String(order.customerId) === me : String(order.storeUserId) === me;
  if (!mine) throw notFound();
  return {
    order,
    open: STORE_CHAT_OPEN_STATUSES.includes(order.status)
      || (order.status === 'ready' && ['pickup', 'store'].includes(order.fulfillment) && !order.deliveryClosedAt),
    otherId: role === 'customer' ? order.storeUserId : order.customerId,
    filter: { storeOrderId: order._id },
  };
}

function publicMessage(message) {
  return {
    _id: message._id,
    sender: message.sender,
    text: message.text || '',
    imageId: message.imageId || null,
    readAt: message.readAt || null,
    createdAt: message.createdAt,
  };
}

/** The conversation, oldest first; the other side's messages become read. */
async function listMessages({ storeOrderId, userId, role, now = new Date() }) {
  const { order, open, filter } = await conversationFor(storeOrderId, userId, role);
  const messages = await StoreOrderChatMessage.find(filter)
    .sort({ createdAt: -1 })
    .limit(MAX_MESSAGES)
    .lean();
  await StoreOrderChatMessage.updateMany(
    { ...filter, sender: { $ne: role }, readAt: null },
    { $set: { readAt: now } },
  );
  return {
    orderId: order._id,
    open,
    role,
    status: order.status,
    // «استلام من المحل»: the chat's own notes differ (no driver, open until
    // handed over); so does the store's own delivery («بوصّلها أنا»).
    fulfillment: ['pickup', 'store'].includes(order.fulfillment) ? order.fulfillment : 'delivery',
    messages: messages.reverse().map(publicMessage),
  };
}

/**
 * Sends [text] and/or a picture ([image]: `{ buffer }`), tells the other
 * side live ("store_order_chat_message") and by push.
 */
async function sendMessage({ io = null, storeOrderId, userId, role, text, image = null, now = new Date() }) {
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

  const { order, open, otherId, filter } = await conversationFor(storeOrderId, userId, role);
  if (!open) {
    throw new OrderChatError(
      'CHAT_CLOSED',
      409,
      'انتهت محادثة المتجر لهذا الطلب. يمكنك قراءتها فقط.',
    );
  }

  const expiresAt = retentionEnd(now);
  let imageId = null;
  if (image) {
    const saved = await StoreOrderChatImage.create({
      ...filter,
      customerId: order.customerId,
      storeUserId: order.storeUserId,
      contentType,
      data: image.buffer,
      size: image.buffer.length,
      createdAt: now,
      expiresAt,
    });
    imageId = saved._id;
  }
  const message = await StoreOrderChatMessage.create({
    ...filter,
    customerId: order.customerId,
    storeUserId: order.storeUserId,
    sender: role,
    text: body,
    imageId,
    createdAt: now,
    expiresAt,
  });

  const payload = { orderId: String(order._id), message: publicMessage(message.toObject()) };
  if (io) {
    io.to(`user:${otherId}`).emit('store_order_chat_message', payload);
    io.to(`user:${userId}`).emit('store_order_chat_message', payload);
  }
  const preview = body ? (body.length > 120 ? `${body.slice(0, 117)}...` : body) : '📷 صورة';
  sendPushToUser(otherId, {
    title: role === 'store' ? 'رسالة من المتجر' : 'رسالة من الزبون',
    body: preview,
    data: { type: 'store_order_chat', orderId: String(order._id) },
  }).catch(() => {});

  return payload.message;
}

/** For each of the user's store orders with messages: `{ [id]: { total, unread } }`. */
async function chatSummary({ userId, role }) {
  const id = new mongoose.Types.ObjectId(String(userId));
  const groups = await StoreOrderChatMessage.aggregate([
    { $match: role === 'customer' ? { customerId: id } : { storeUserId: id } },
    {
      $group: {
        _id: '$storeOrderId',
        total: { $sum: 1 },
        unread: { $sum: { $cond: [{ $and: [{ $ne: ['$sender', role] }, { $eq: ['$readAt', null] }] }, 1, 0] } },
      },
    },
  ]);
  return Object.fromEntries(groups.map((group) => [String(group._id), { total: group.total, unread: group.unread }]));
}

/** A picture from the conversation, for one of its two sides. */
async function imageFor({ storeOrderId, imageId, userId, role }) {
  const { filter } = await conversationFor(storeOrderId, userId, role);
  if (!mongoose.isValidObjectId(imageId)) throw notFound();
  const image = await StoreOrderChatImage.findOne({ _id: imageId, ...filter }).select('+data contentType').lean();
  if (!image) throw notFound();
  return image;
}

/** The whole chat of a store order, for the dashboard. */
function chatOfStoreOrder(storeOrderId) {
  return StoreOrderChatMessage.find({ storeOrderId }).sort({ createdAt: 1 }).limit(2000).lean();
}

/** A picture from a store order's chat, for the dashboard. */
async function adminImage(storeOrderId, imageId) {
  if (!mongoose.isValidObjectId(storeOrderId) || !mongoose.isValidObjectId(imageId)) return null;
  return StoreOrderChatImage.findOne({ _id: imageId, storeOrderId }).select('+data contentType').lean();
}

module.exports = {
  STORE_CHAT_OPEN_STATUSES,
  listMessages,
  sendMessage,
  chatSummary,
  imageFor,
  chatOfStoreOrder,
  adminImage,
};
