// A message or a picture taken out of an order's chat by the team because it
// is abusive (the owner, 2026-12-24): of the customer with the driver
// (orderChat.js) or with the store (storeOrderChat.js). Both sides then read
// a neutral line in its place and the picture's address answers nothing. The
// message itself stays, marked, for the dashboard alone, and goes with the
// chat: after a year, or with the account.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const OrderChatMessage = require('../models/OrderChatMessage');
const StoreOrderChatMessage = require('../models/StoreOrderChatMessage');
const { OrderActionError, requiredReason, saveOrderEvent } = require('./orderEvents');
const { publicMessage } = require('./chatMessageView');

const CHATS = Object.freeze({
  order: {
    Order, Message: OrderChatMessage, field: 'orderId', other: 'providerId', event: 'order_chat_message',
  },
  storeOrder: {
    Order: StoreOrder, Message: StoreOrderChatMessage, field: 'storeOrderId', other: 'storeUserId', event: 'store_order_chat_message',
  },
});

/** Takes [messageId] out of the chat of the order [id]; once. */
async function removeChatMessage({ io = null, kind, id, messageId, reason, actor, now = new Date() }) {
  const chat = CHATS[kind];
  const why = requiredReason(reason, 'ليش بدك تحذف الرسالة');
  const missing = () => new OrderActionError(404, 'MESSAGE_NOT_FOUND', 'الرسالة غير موجودة.');
  if (!mongoose.isValidObjectId(messageId)) throw missing();
  const match = { _id: messageId, [chat.field]: id };
  const message = await chat.Message.findOneAndUpdate(
    { ...match, removedAt: null },
    { $set: { removedAt: now, removedById: actor.adminId, removedByName: actor.adminName, removedReason: why } },
    { returnDocument: 'after' },
  ).lean();
  if (!message) {
    if (await chat.Message.exists(match)) throw new OrderActionError(409, 'MESSAGE_REMOVED', 'هالرسالة محذوفة من قبل.');
    throw missing();
  }
  const order = await chat.Order.findById(id).select('customerId').lean();
  if (order) {
    await saveOrderEvent({
      kind, subject: id, customerId: order.customerId, type: 'message_removed', reason: why, at: now, ...actor,
    });
  }
  // The same message again, as it reads now: an open chat puts it in the
  // place of the one it shows; an older app does so when it reads the chat.
  if (io) {
    const payload = { orderId: String(id), message: publicMessage(message) };
    for (const person of [message.customerId, message[chat.other]]) io.to(`user:${person}`).emit(chat.event, payload);
  }
}

module.exports = { removeChatMessage };
