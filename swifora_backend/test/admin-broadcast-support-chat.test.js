const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const backendRoot = path.resolve(__dirname, '..');

function read(relative) {
  return fs.readFileSync(
    path.join(backendRoot, relative),
    'utf8',
  );
}

test('admin broadcasts are notification-only', () => {
  // The route, and what puts the message on the phones (2026-12-24).
  const broadcast = read('src/routes/adminBroadcast.js') + read('src/services/broadcastDelivery.js');

  // No support-chat message is created and no support reply is emitted.
  assert.doesNotMatch(broadcast, /ChatMessage/);
  assert.doesNotMatch(broadcast, /support_reply/);

  // The notification itself is still created and pushed in real time.
  assert.match(broadcast, /Notification\.insertMany\(/);
  assert.match(broadcast, /type: 'broadcast'/);
  assert.match(broadcast, /io\.to\(`user:\$\{u\._id\}`\)\.emit\('notification_count'/);
  assert.match(broadcast, /io\.to\(`user:\$\{u\._id\}`\)\.emit\('broadcast'/);
});

test('support chat exposes unread count and read acknowledgement endpoints', () => {
  const chat = read('src/routes/chat.js');

  assert.match(chat, /router\.get\('\/unread-count'/);

  assert.match(chat, /router\.put\('\/read'/);

  assert.match(chat, /sender: 'admin',\s*read: false/);

  assert.match(chat, /updateMany\([\s\S]*?sender: 'admin'[\s\S]*?read: true/);
});

test('legacy dashboard user/driver messaging uses the app support chat store', () => {
  const adminChat = read('src/routes/adminChat.js');

  assert.match(adminChat, /const ChatMessage = require\('\.\.\/models\/ChatMessage'\);/);

  // Sent as the support inbox sends it (services/supportMessage.js), and
  // only by who may answer the conversation (services/supportLock.js).
  assert.match(adminChat, /replyUnderLock\([\s\S]*?sendSupportMessage\(/);

  // The open conversation; resolved ones are in the support archive.
  assert.match(adminChat, /ChatMessage\.find\(\{ userId, resolvedAt: null \}\)/);

  const send = read('src/services/supportMessage.js');

  assert.match(send, /ChatMessage\.create\(/);

  assert.match(send, /sender: 'admin'/);

  assert.match(send, /support_reply/);

  assert.doesNotMatch(adminChat, /target\.messages/);

  assert.doesNotMatch(adminChat, /autoReply/);
});

test('dashboard support page connects its socket globally and refreshes conversations', () => {
  const main = read('src/public/js/main.js');

  assert.match(main, /initSupportChat\(\);/);

  assert.match(main, /withCredentials: true/);

  assert.match(main, /updateSupportBadge\(\)/);

  assert.match(main, /refreshLegacyChat\(\)/);
});
