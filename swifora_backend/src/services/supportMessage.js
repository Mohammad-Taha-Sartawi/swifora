const ChatMessage = require('../models/ChatMessage');
const { pushNotice } = require('./noticePush');
const { toSupport } = require('./supportLive');
const { signatureFor } = require('./supportSignature');
const { pictureFields, pictureView, previewOf, withPicture } = require('./supportImages');

/**
 * A line the team wrote, shown to every dashboard with this conversation open
 * (the owner, 2026-12-23): two employees see each other's replies at once.
 */
function showToSupport(io, conversationId, line) {
  if (!io) return;
  toSupport(io, String(conversationId), 'support_staff_reply', {
    ...(line._id ? { _id: line._id } : {}),
    userId: String(conversationId),
    text: line.text,
    createdAt: line.createdAt,
    ...(line.kind ? { kind: line.kind } : {}),
    ...(line.signature ? { signature: line.signature } : {}),
    ...pictureView(line),
  });
}

/**
 * A line from the support team into a user's support chat: saved, sent live
 * to the open app, and pushed to a closed one. Used by the support inbox and
 * by a reply to a report (the owner, 2026-12-18: a report's reply belongs in
 * the chat, where the user can answer).
 */
// [kind] 'end': the line that closes the conversation (models/ChatMessage.js).
// [picture]: sent with the line (services/supportImages.js); [text] may be empty then.
async function sendSupportMessage({ io, userId, text, adminUser, kind, picture = null }) {
  // The name on the line: the owner's choice for this conversation, or a
  // staff account's own name (services/supportSignature.js).
  const signature = await signatureFor(adminUser, userId);
  const msg = await withPicture(picture, { userId, uploadedBy: 'admin' }, (imageId) => ChatMessage.create({
    userId,
    sender: 'admin',
    ...pictureFields(imageId, text, 'admin'),
    read: false,
    ...(kind ? { kind } : {}),
    ...(signature ? { signature } : {}),
  }));

  if (io) {
    io.to(`user:${userId}`).emit('support_reply', {
      _id: msg._id,
      userId: String(userId),
      sender: 'admin',
      text: msg.text,
      createdAt: msg.createdAt,
      ...(kind ? { kind } : {}),
      ...(signature ? { signature } : {}),
      ...pictureView(msg),
    });
  }

  showToSupport(io, userId, {
    _id: msg._id, text: msg.text, createdAt: msg.createdAt, kind, signature, imageId: msg.imageId, caption: msg.caption,
  });

  // Shortened for the tray.
  const preview = String(previewOf(msg) || '').trim();
  pushNotice([String(userId)], {
    notice: 'support_reply',
    parts: { الرسالة: preview.length > 180 ? `${preview.slice(0, 177)}...` : preview },
    data: { type: 'support_reply' },
  }).catch(() => {});
  return msg;
}

module.exports = { sendSupportMessage, showToSupport };
