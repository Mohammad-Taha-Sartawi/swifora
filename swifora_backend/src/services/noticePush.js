'use strict';

// The automatic notices that are the phone's notice alone, with no line in the
// app's list (services/noticeRegistry.js, only 'push'): a new order, a chat
// message, support's reply, the answer to a sign-up. Their words are the
// owner's, or the usual ones; one he switched off is not sent.
const { sendPushToTokens, sendPushToUsers } = require('./pushNotifications');
const { noticeWords } = require('./noticeTexts');

async function payloadOf(notice, parts, data) {
  const { title, body, silent } = await noticeWords(notice, parts);
  return silent ? null : { title, body, data };
}

/**
 * [notice] to the phones of [userIds]; what was sent ({ title, body }), or
 * null when the owner switched it off. [collapseKey]: a later push with the
 * same one takes its place on the phone (services/orderRings.js).
 */
async function pushNotice(userIds, { notice, parts = {}, data = {}, collapseKey = null }) {
  const payload = await payloadOf(notice, parts, data);
  if (payload) await sendPushToUsers(userIds, { ...payload, ...(collapseKey ? { collapseKey } : {}) });
  return payload;
}

/** [notice] to phones known by their token alone (a sign-up without an account). */
async function pushNoticeToTokens(tokens, { notice, parts = {}, data = {} }) {
  const payload = await payloadOf(notice, parts, data);
  if (payload) await sendPushToTokens(tokens, payload);
}

module.exports = { pushNotice, pushNoticeToTokens };
