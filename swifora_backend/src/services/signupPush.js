// The app's notification when the team accepts or refuses a driver's or a
// store's sign-up (the owner, 2026-12-16: many never came back, as nothing
// told them). A sign-up cannot sign in, so the app cannot register its
// device the usual way (POST /users/push-token): it sends the device's
// token with the sign-up instead, kept on the request (signupPush, never
// shown), and:
//   * on approval the token becomes the new account's (PushToken), and the
//     account is told at once;
//   * on refusal the device alone is told; the reason is shown on signing in.
// Apps from before this send no token: nothing changes for them.
const PushToken = require('../models/PushToken');
const { sendPushToTokens, sendPushToUser } = require('./pushNotifications');

const PLATFORMS = Object.freeze(['android', 'ios', 'web']);
const MAX_TOKEN = 4096;

/** The device token a sign-up sent ({ token, platform, appBuild }), or null. */
function signupPushFrom(body) {
  const token = typeof body?.pushToken === 'string' ? body.pushToken.trim() : '';
  if (!token || token.length > MAX_TOKEN) return null;
  const platform = typeof body?.pushPlatform === 'string' ? body.pushPlatform.trim().toLowerCase() : '';
  const build = Number(body?.appBuild);
  return {
    token,
    platform: PLATFORMS.includes(platform) ? platform : 'unknown',
    appBuild: Number.isInteger(build) && build > 0 && build < 1e9 ? build : null,
  };
}

function approvedPayload(role) {
  return {
    title: 'تمت الموافقة على حسابك ✅',
    body: role === 'store'
      ? 'أهلاً بك في سويفورا! ادخل للتطبيق وافتح متجرك لتستقبل الطلبات.'
      : 'أهلاً بك في سويفورا! ادخل للتطبيق وشغّل «استقبال الطلبات» لتبدأ.',
    data: { type: 'signup_approved' },
  };
}

function rejectedPayload(role) {
  return {
    title: role === 'store' ? 'طلب تسجيل متجرك' : 'طلب تسجيلك كسائق',
    body: 'لم تتم الموافقة على طلبك. افتح التطبيق وسجّل الدخول لتعرف السبب.',
    data: { type: 'signup_rejected' },
  };
}

/**
 * The accepted sign-up's device becomes the new account's, and is told.
 * Never throws; route handlers do not wait.
 */
async function tellApprovedByPush({ userId, signupPush, role }) {
  try {
    if (!userId || !signupPush?.token) return false;
    const now = new Date();
    await PushToken.findOneAndUpdate(
      { token: signupPush.token },
      {
        $set: {
          userId,
          platform: signupPush.platform || 'unknown',
          appBuild: signupPush.appBuild ?? null,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
    await sendPushToUser(userId, approvedPayload(role));
    return true;
  } catch (error) {
    console.error('Signup approval push failed:', String(error?.message || error).split('\n')[0]);
    return false;
  }
}

/** The refused sign-up's device is told. Never throws. */
async function tellRejectedByPush({ signupPush, role }) {
  try {
    if (!signupPush?.token) return false;
    await sendPushToTokens([signupPush.token], rejectedPayload(role));
    return true;
  } catch (error) {
    console.error('Signup refusal push failed:', String(error?.message || error).split('\n')[0]);
    return false;
  }
}

module.exports = {
  approvedPayload,
  rejectedPayload,
  signupPushFrom,
  tellApprovedByPush,
  tellRejectedByPush,
};
