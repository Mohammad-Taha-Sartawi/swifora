// What became of the last notification to each phone, for «تطبيقه وإشعاراته»
// in the account's file (services/accountAccess.js): it was taken by Google or
// Apple, it failed, or the phone's address is dead (the app was removed or
// signed out by the system) and we dropped it.
//
// Only a note beside the sending: never waited on by it for anything but the
// dead addresses, whose owners must be read before they are deleted, and never
// able to fail it. A success is written at most every few hours per phone.
// `updatedAt` stays the phone's own: it says when its app last reported itself.
const mongoose = require('mongoose');
const PushToken = require('../models/PushToken');
const User = require('../models/User');

const NOTE_SENT_EVERY_MS = 6 * 60 * 60 * 1000;

const connected = () => mongoose.connection.readyState === 1;
const quietly = (work) => work.catch((error) => {
  console.error('Push result not noted:', String(error?.message || error).split('\n')[0]);
});

/** [sent] and [failed]: tokens of one batch that is over. Not waited on. */
function notePushResults({ sent = [], failed = [] }, now = new Date()) {
  if (!connected()) return Promise.resolve();
  const stale = new Date(now.getTime() - NOTE_SENT_EVERY_MS);
  return quietly(Promise.all([
    sent.length > 0 && PushToken.updateMany(
      { token: { $in: sent }, $or: [{ lastSentAt: null }, { lastSentAt: { $lt: stale } }, { lastFailedAt: { $ne: null } }] },
      { $set: { lastSentAt: now, lastFailedAt: null } },
    ),
    failed.length > 0 && PushToken.updateMany({ token: { $in: failed } }, { $set: { lastFailedAt: now } }),
  ]));
}

/** Before [tokens] are deleted as dead: when it happened, on their accounts. */
async function noteDeadPhones(tokens, now = new Date()) {
  if (!connected() || tokens.length === 0) return;
  await quietly((async () => {
    const owners = await PushToken.distinct('userId', { token: { $in: tokens } });
    await User.updateMany({ _id: { $in: owners } }, { $set: { pushDroppedAt: now } });
  })());
}

/** The app reported a phone again: what was dropped before is no longer news. */
async function phoneRegistered(userId) {
  await User.updateOne({ _id: userId, pushDroppedAt: { $ne: null } }, { $set: { pushDroppedAt: null } });
}

module.exports = { NOTE_SENT_EVERY_MS, noteDeadPhones, notePushResults, phoneRegistered };
