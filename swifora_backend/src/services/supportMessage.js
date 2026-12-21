const ChatMessage = require('../models/ChatMessage');
const { sendPushToUser, supportReplyPush } = require('./pushNotifications');
const { signatureFor } = require('./supportSignature');

/**
 * A line from the support team into a user's support chat: saved, sent live
 * to the open app, and pushed to a closed one. Used by the support inbox and
 * by a reply to a report (the owner, 2026-12-18: a report's reply belongs in
 * the chat, where the user can answer).
 */
// [kind] 'end': the line that closes the conversation (models/ChatMessage.js).
async function sendSupportMessage({ io, userId, text, adminUser, kind }) {
  // The name on the line: the owner's choice for this conversation, or a
  // staff account's own name (services/supportSignature.js).
  const signature = await signatureFor(adminUser, userId);
  const msg = await ChatMessage.create({
    userId,
    sender: 'admin',
    text,
    read: false,
    ...(kind ? { kind } : {}),
    ...(signature ? { signature } : {}),
  });

  if (io) {
    io.to(`user:${userId}`).emit('support_reply', {
      _id: msg._id,
      userId: String(userId),
      sender: 'admin',
      text: msg.text,
      createdAt: msg.createdAt,
      ...(kind ? { kind } : {}),
      ...(signature ? { signature } : {}),
    });
  }

  sendPushToUser(String(userId), supportReplyPush(text)).catch(() => {});
  return msg;
}

module.exports = { sendSupportMessage };
