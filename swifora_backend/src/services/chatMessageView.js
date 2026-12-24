// A message of an order's chat as the apps get it (orderChat.js,
// storeOrderChat.js). One the team took out (chatRemoval.js) is a neutral
// line without its picture, in words any version of the app shows.
const REMOVED_TEXT = 'حذف فريق سويفورا هذه الرسالة.';

function publicMessage(message) {
  const removed = Boolean(message.removedAt);
  return {
    _id: message._id,
    sender: message.sender,
    text: removed ? REMOVED_TEXT : message.text || '',
    imageId: removed ? null : message.imageId || null,
    readAt: message.readAt || null,
    createdAt: message.createdAt,
    ...(removed ? { removed: true } : {}),
  };
}

module.exports = { REMOVED_TEXT, publicMessage };
