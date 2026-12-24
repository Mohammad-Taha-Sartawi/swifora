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
const { mobileSessionRotationFilter } = require('./mobileSession');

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

/**
 * The app of [user] (as its request was let in) reported the phone [token];
 * [before]: how that phone was kept until now. What was dropped before is no
 * longer news, and what became of another account's notifications there says
 * nothing about his. Signed out meanwhile, by the team or a new password: the
 * phone is forgotten again, or a lost one would go on receiving.
 */
async function phoneRegistered(user, token, before = null) {
  const signedIn = await User.findOneAndUpdate(
    { _id: user._id, ...mobileSessionRotationFilter(user) },
    { $set: { pushDroppedAt: null } },
  ).select('_id').lean();
  if (!signedIn) {
    await PushToken.deleteOne({ token, userId: user._id });
    return;
  }
  if (before && String(before.userId) !== String(user._id)) {
    await PushToken.updateOne({ token, userId: user._id }, { $set: { lastSentAt: null, lastFailedAt: null } });
  }
}

module.exports = { NOTE_SENT_EVERY_MS, noteDeadPhones, notePushResults, phoneRegistered };
