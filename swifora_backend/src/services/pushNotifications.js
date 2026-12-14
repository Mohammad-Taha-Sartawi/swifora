const fs = require('fs');
const PushToken = require('../models/PushToken');

// firebase-admin v14 only exposes the modular API (firebase-admin/app,
// firebase-admin/messaging); the old `admin.credential` / `admin.messaging()`
// namespace is gone, which silently disabled every push before this.
let firebaseApp = null;
let messagingClient = null;
let initializationAttempted = false;

function loadServiceAccount() {
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    try {
      return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } catch (_) {
      return null;
    }
  }

  const accountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  if (accountPath) {
    try {
      return JSON.parse(fs.readFileSync(accountPath, 'utf8'));
    } catch (_) {
      return null;
    }
  }

  return null;
}

function getFirebaseApp() {
  if (firebaseApp) return firebaseApp;
  if (initializationAttempted) return null;
  initializationAttempted = true;

  try {
    const credentials = loadServiceAccount();
    if (!credentials) return null;

    const { initializeApp, cert } = require('firebase-admin/app');
    const { getMessaging } = require('firebase-admin/messaging');
    firebaseApp = initializeApp(
      { credential: cert(credentials) },
      'swifora-push',
    );
    messagingClient = getMessaging(firebaseApp);
    return firebaseApp;
  } catch (error) {
    console.error(
      'Firebase Admin initialization skipped:',
      String(error?.message || error).split('\n')[0],
    );
    return null;
  }
}

function stringData(data = {}) {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, String(value)]),
  );
}

// Firebase accepts at most 500 devices in one multicast call.
const MAX_TOKENS_PER_CALL = 500;

async function sendPushToTokens(tokens, payload) {
  const app = getFirebaseApp();
  if (!app || !messagingClient || tokens.length === 0) return;

  for (let start = 0; start < tokens.length; start += MAX_TOKENS_PER_CALL) {
    await sendPushBatch(tokens.slice(start, start + MAX_TOKENS_PER_CALL), payload);
  }
}

// A new order a driver can take has its own Android channel and sound
// (res/raw/new_order.wav, channel created in MainActivity.kt), so it is told
// apart from other order updates. A channel's sound cannot change once a
// phone has created it: a different sound needs a new channel id there and
// here. Other pushes use the default channel and sound.
const NEW_ORDER_ANDROID = { channelId: 'swifora_new_order', sound: 'new_order' };
const DEFAULT_ANDROID = { channelId: 'swifora_default', sound: 'default' };

function androidNotificationFor(data = {}) {
  return data.type === 'new_order' ? NEW_ORDER_ANDROID : DEFAULT_ANDROID;
}

// The same sound on iPhone: the file new_order.wav is in the iOS app's
// bundle (ios/Runner/new_order.wav), named here with its extension.
function apnsSoundFor(data = {}) {
  return data.type === 'new_order' ? 'new_order.wav' : 'default';
}

async function sendPushBatch(tokens, { title, body, data = {} }) {
  const message = {
    tokens,
    notification: { title, body },
    data: stringData(data),
    android: {
      priority: 'high',
      notification: { ...androidNotificationFor(data) },
    },
    apns: {
      payload: {
        aps: {
          sound: apnsSoundFor(data),
          'content-available': 1,
        },
      },
    },
  };

  try {
    const result = await messagingClient.sendEachForMulticast(message);
    const invalidTokens = [];

    result.responses.forEach((response, index) => {
      if (response.success) return;
      const code = response.error?.code || '';
      if (
        code === 'messaging/registration-token-not-registered'
        || code === 'messaging/invalid-registration-token'
        || code === 'messaging/invalid-argument'
      ) {
        invalidTokens.push(tokens[index]);
      }
    });

    if (invalidTokens.length > 0) {
      await PushToken.deleteMany({ token: { $in: invalidTokens } });
    }
  } catch (error) {
    console.error(
      'Push delivery failed:',
      String(error?.message || error).split('\n')[0],
    );
  }
}

/**
 * A silent push: data only, nothing is shown. It wakes the app, even when
 * closed, to do something in the background (e.g. send the location).
 */
async function sendDataPushToUsers(userIds, data = {}) {
  const ids = [...new Set((userIds || []).map(String))].filter(Boolean);
  if (ids.length === 0 || !getFirebaseApp() || !messagingClient) return;
  const rows = await PushToken.find({ userId: { $in: ids } }).select('token').lean();
  const tokens = rows.map((row) => row.token);
  for (let start = 0; start < tokens.length; start += MAX_TOKENS_PER_CALL) {
    const batch = tokens.slice(start, start + MAX_TOKENS_PER_CALL);
    try {
      const result = await messagingClient.sendEachForMulticast({
        tokens: batch,
        data: stringData(data),
        android: { priority: 'high', ttl: 5 * 60 * 1000 },
        apns: {
          headers: { 'apns-push-type': 'background', 'apns-priority': '5' },
          payload: { aps: { 'content-available': 1 } },
        },
      });
      const invalid = [];
      result.responses.forEach((response, index) => {
        const code = response.success ? '' : response.error?.code || '';
        if (
          code === 'messaging/registration-token-not-registered'
          || code === 'messaging/invalid-registration-token'
        ) {
          invalid.push(batch[index]);
        }
      });
      if (invalid.length > 0) await PushToken.deleteMany({ token: { $in: invalid } });
    } catch (error) {
      console.error('Silent push failed:', String(error?.message || error).split('\n')[0]);
    }
  }
}

async function sendPushToUser(userId, payload) {
  if (!userId) return;
  const tokens = await PushToken.find({ userId }).select('token').lean();
  await sendPushToTokens(tokens.map((row) => row.token), payload);
}

async function sendPushToUsers(userIds, payload) {
  const ids = [...new Set((userIds || []).map(String))].filter(Boolean);
  if (ids.length === 0) return;

  const tokens = await PushToken.find({ userId: { $in: ids } })
    .select('token')
    .lean();
  await sendPushToTokens(tokens.map((row) => row.token), payload);
}

/** Push for a support-team reply; the text is shortened for the tray. */
function supportReplyPush(text) {
  const value = String(text || '').trim();
  return {
    title: 'رد من فريق الدعم',
    body: value.length > 180 ? `${value.slice(0, 177)}...` : value,
    data: { type: 'support_reply' },
  };
}

/** Test seam: replace the FCM client (and mark Firebase as ready). */
function setMessagingClientForTesting(client) {
  messagingClient = client;
  firebaseApp = client ? { name: 'test' } : null;
  initializationAttempted = true;
}

module.exports = {
  sendPushToUser,
  sendPushToUsers,
  sendDataPushToUsers,
  sendPushToTokens,
  supportReplyPush,
  setMessagingClientForTesting,
};
