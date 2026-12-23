const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PushToken = require('../src/models/PushToken');
const push = require('../src/services/pushNotifications');

test('push service uses the firebase-admin v14 modular API', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../src/services/pushNotifications.js'),
    'utf8',
  );
  // The legacy namespace (admin.credential / admin.messaging()) does not
  // exist in firebase-admin v14 and silently disabled all pushes.
  assert.match(source, /require\('firebase-admin\/app'\)/);
  assert.match(source, /require\('firebase-admin\/messaging'\)/);
  assert.doesNotMatch(source, /firebaseAdmin\./);
  assert.doesNotMatch(source, /require\('firebase-admin'\)/);

  const app = require('firebase-admin/app');
  const messaging = require('firebase-admin/messaging');
  assert.equal(typeof app.initializeApp, 'function');
  assert.equal(typeof app.cert, 'function');
  assert.equal(typeof messaging.getMessaging, 'function');
});

test('a refused message keeps the tokens; a long text is cut for the tray', async (t) => {
  const sent = [];
  const deleted = [];
  t.mock.method(PushToken, 'deleteMany', async (filter) => {
    deleted.push(filter);
  });
  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      return {
        responses: message.tokens.map(() => ({ success: false, error: { code: 'messaging/invalid-argument' } })),
      };
    },
  });
  t.after(() => push.setMessagingClientForTesting(null));

  await push.sendPushToTokens(['a', 'b'], { title: 'إعلان', body: 'نص طويل '.repeat(300), data: { type: 'broadcast' } });
  assert.equal(deleted.length, 0);
  const body = Array.from(sent[0].notification.body);
  assert.equal(body.length, 300);
  assert.equal(body.at(-1), '…');
  assert.equal(sent[0].notification.title, 'إعلان');
});

test('sends a visible, high-priority message and drops dead tokens', async (t) => {
  const sent = [];
  const deleted = [];
  t.mock.method(PushToken, 'deleteMany', async (filter) => {
    deleted.push(filter);
  });
  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      return {
        responses: [
          { success: true },
          { success: false, error: { code: 'messaging/registration-token-not-registered' } },
          { success: false, error: { code: 'messaging/internal-error' } },
        ],
      };
    },
  });
  t.after(() => push.setMessagingClientForTesting(null));

  await push.sendPushToTokens(['ok', 'gone', 'flaky'], {
    title: 'طلب جديد',
    body: 'Al-Bireh',
    data: { type: 'new_order', orderId: 123, empty: null },
  });

  const message = sent[0];
  assert.deepEqual(message.tokens, ['ok', 'gone', 'flaky']);
  assert.deepEqual(message.notification, { title: 'طلب جديد', body: 'Al-Bireh' });
  // Data values must be strings for FCM; null values are dropped.
  assert.deepEqual(message.data, { type: 'new_order', orderId: '123' });
  assert.equal(message.android.priority, 'high');
  // A new order has its own channel and sound on Android.
  assert.deepEqual(message.android.notification, {
    channelId: 'swifora_new_order_v2',
    sound: 'new_order',
  });
  // And on an iPhone: the same sound, a file in the app (2026-12-18).
  assert.equal(message.apns.payload.aps.sound, 'new_order.wav');
  // Never taken for a silent background push.
  assert.deepEqual(message.apns.headers, { 'apns-push-type': 'alert', 'apns-priority': '10' });
  // Only the unregistered token is removed, not transient failures.
  assert.deepEqual(deleted, [{ token: { $in: ['gone'] } }]);
});

// An app from before «توقيع سويفورا»: one sound for every notification (the
// owner, 2026-12-18), as it does not have the newer files.
test('other pushes ring with the Swifora sound on their own channel', async (t) => {
  const sent = [];
  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      return { responses: [{ success: true }] };
    },
  });
  t.after(() => push.setMessagingClientForTesting(null));

  for (const type of ['new_offer', 'offer_accepted', 'order_chat', undefined]) {
    await push.sendPushToTokens(['ok'], {
      title: 'عرض جديد',
      body: '15',
      data: { type, orderId: 'o1' },
    });
  }
  assert.equal(sent.length, 4);
  for (const message of sent) {
    assert.deepEqual(message.android.notification, {
      channelId: 'swifora_notify_v2',
      sound: 'new_order',
    });
    assert.equal(message.apns.payload.aps.sound, 'new_order.wav');
  }
});

// 2026-12-22: stores got new orders without a sound, on a channel whose
// sound was lost in an app update; a cancelled order rang.
test("a store's new order rings on the new-order channel, never on an old one", async (t) => {
  const sent = [];
  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      return { responses: [{ success: true }] };
    },
  });
  t.after(() => push.setMessagingClientForTesting(null));

  for (const type of ['store_new_order', 'store_order_cancelled']) {
    await push.sendPushToTokens(['ok'], { title: 'طلب', body: 'خبز', data: { type } });
  }
  assert.deepEqual(
    sent.map((message) => message.android.notification.channelId),
    ['swifora_new_order_v2', 'swifora_notify_v2'],
  );
  for (const message of sent) {
    assert.equal(message.android.notification.sound, 'new_order');
    assert.equal(message.apns.payload.aps.sound, 'new_order.wav');
  }
});

// «توقيع سويفورا» (the owner, 2026-12-23): long for a new order, short for
// the rest; only an app that has the files is told to play them.
test('a phone with the new sounds is sent them, an older one keeps its own', async (t) => {
  const sent = [];
  push.setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
  t.after(() => push.setMessagingClientForTesting(null));

  const devices = [
    { token: 'new', soundSet: 2 },
    { token: 'old', soundSet: 1, appBuild: 3201 },
    { token: 'unknown' },
    { token: 'iphone', soundSet: 2, appBuild: 16 },
  ];
  const told = async (type) => {
    sent.length = 0;
    await push.sendPushToTokens(devices, { title: 'طلب', body: 'خبز', data: { type } });
    return sent.map((message) => [
      message.tokens.join(),
      message.android.notification.channelId,
      message.android.notification.sound,
      message.apns.payload.aps.sound,
    ]);
  };
  for (const type of ['new_order', 'store_new_order']) {
    assert.deepEqual(await told(type), [
      ['new,iphone', 'swifora_new_order_v3', 'swifora_order', 'swifora_order.wav'],
      ['old,unknown', 'swifora_new_order_v2', 'new_order', 'new_order.wav'],
    ]);
  }
  assert.deepEqual(await told('offer_accepted'), [
    ['new,iphone', 'swifora_notify_v3', 'swifora_notice', 'swifora_notice.wav'],
    ['old,unknown', 'swifora_notify_v2', 'new_order', 'new_order.wav'],
  ]);
});
