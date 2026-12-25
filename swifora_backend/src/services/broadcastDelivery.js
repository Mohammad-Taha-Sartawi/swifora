// Puts a message from the dashboard on the phones, and changes or removes a
// group message after it was sent (the owner, 2026-12-24: «عدّل النص» و«اسحب
// الرسالة»).
//
// Every copy in the apps' notifications carries the message's id and the
// version of the text it has. Sending goes in groups, and looks at the
// message before and after each one, so a change or a removal in the middle
// of sending reaches the copies on either side of it:
// - before a group: the text of now, or nothing more once it is taken back;
// - after a group: a change made while it was being written is applied to it.
// The change itself marks the message first and touches the copies after.
//
// Who gets a group message is written down before he gets it
// (models/BroadcastRecipient.js), and his copy has the same _id as his line:
// a server that stopped in the middle, or two at once, can go over the same
// people again and nobody gets the message or its push twice.
const mongoose = require('mongoose');
const BroadcastMessage = require('../models/BroadcastMessage');
const BroadcastRecipient = require('../models/BroadcastRecipient');
const Notification = require('../models/Notification');
const { sendPushToUsers } = require('./pushNotifications');
const { visibleUnreadCounts } = require('./notificationWindow');

// Broadcast messages stay pinned in the apps' notifications for 7 days, read
// or not (the owner, 2026-12-25).
const BROADCAST_PIN_MS = 7 * 24 * 60 * 60 * 1000;
const GROUP_SIZE = 500;

const currentState = (id) => BroadcastMessage.findById(id).select('title body image link buttonLabel textVersion withdrawnAt').lean();
const isGone = (state) => !state || Boolean(state.withdrawnAt);

/** What of the message is written on each copy. */
const contentOf = ({ title, body, image = '', link = '', buttonLabel = '' }) => ({ title, body, image, link, buttonLabel });

/**
 * Puts the message in each account's notifications (pinned 7 days), tells
 * the open apps (the same broadcast window as always) and pushes it to the
 * phones. [message]: the archive entry. [beat]: called between the groups; it
 * throws to stop here (services/broadcastSchedule.js). False when the message
 * was taken back before everyone got it. With [waitForPhones] the answer comes
 * after the phones too.
 */
async function deliver(io, users, message, { beat = async () => {}, waitForPhones = false } = {}) {
  for (let start = 0; start < users.length; start += GROUP_SIZE) {
    const group = users.slice(start, start + GROUP_SIZE);
    const state = await currentState(message._id);
    if (isGone(state)) return leaveNothing(io, users.slice(0, start), message._id);
    const reached = await writeCopies(group, message, state);
    const now = await currentState(message._id);
    if (isGone(now)) return leaveNothing(io, users.slice(0, start + GROUP_SIZE), message._id);
    if (now.textVersion !== state.textVersion) await writeText(now);
    await tellOpenApps(io, reached, now);
    await beat();
  }
  if (isGone(await currentState(message._id))) return leaveNothing(io, users, message._id);
  const pushed = pushToPhones(message._id, beat);
  if (waitForPhones) await pushed;
  else pushed.catch(() => {});
  return true;
}

/** Runs an insert of many; the ones already there are left as they are. */
async function insertMissing(insert) {
  try {
    await insert();
  } catch (error) {
    const others = (error?.writeErrors || []).some((one) => (one.err?.code ?? one.code) !== 11000);
    if (error?.code !== 11000 || others) throw error;
  }
}

/**
 * The line of each of [group], and his copy with the text of [state]. The
 * accounts it was written for now: the others had it already.
 */
async function writeCopies(group, message, state) {
  const userIds = group.map((u) => u._id);
  await insertMissing(() => BroadcastRecipient.insertMany(
    userIds.map((userId) => ({ broadcastId: message._id, userId, expireAt: message.expireAt })),
    { ordered: false },
  ));
  const lines = await BroadcastRecipient.find({ broadcastId: message._id, userId: { $in: userIds }, copied: false })
    .select('userId').lean();
  if (!lines.length) return [];
  await insertMissing(() => Notification.insertMany(lines.map((line) => ({
    _id: line._id,
    userId: line.userId,
    type: 'broadcast',
    ...contentOf(state),
    broadcastId: message._id,
    broadcastVersion: state.textVersion,
    pinned: true,
    // Pinned in the notifications list for 7 days.
    expireAt: new Date(Date.now() + BROADCAST_PIN_MS),
  })), { ordered: false }));
  await BroadcastRecipient.updateMany({ _id: { $in: lines.map((line) => line._id) } }, { $set: { copied: true } });
  return lines.map((line) => ({ _id: line.userId }));
}

/**
 * Taken back while it was being sent: no copy stays, and [reached] have
 * their unread number as it is without it, whichever of the two (this or the
 * removal itself) got to a copy first. Always false: not everyone got it.
 */
async function leaveNothing(io, reached, messageId) {
  await Notification.deleteMany({ broadcastId: messageId });
  for (let start = 0; start < reached.length; start += GROUP_SIZE) {
    await tellUnread(io, reached.slice(start, start + GROUP_SIZE));
  }
  return false;
}

/** The unread number of each one, to the open apps. */
async function tellUnread(io, users) {
  if (!io) return;
  const unread = await visibleUnreadCounts(users.map((u) => u._id));
  for (const u of users) io.to(`user:${u._id}`).emit('notification_count', { unreadCount: unread.get(String(u._id)) || 0 });
}

// Broadcasts are notification-only: nothing is written in the support chat,
// so users cannot reply to them there.
async function tellOpenApps(io, users, { title, body }) {
  if (!io) return;
  await tellUnread(io, users);
  for (const u of users) io.to(`user:${u._id}`).emit('broadcast', { title, body });
}

/**
 * Phones with the app closed or in the background, with the text of that
 * moment. Each group is marked before its push: stopped in the middle, a
 * phone may miss the ring (the message is in the app), never ring twice.
 */
async function pushToPhones(messageId, beat) {
  const round = new mongoose.Types.ObjectId();
  for (;;) {
    const state = await currentState(messageId);
    if (isGone(state)) return;
    const waiting = await BroadcastRecipient.find({ broadcastId: messageId, copied: true, pushedBy: null })
      .select('_id').limit(GROUP_SIZE).lean();
    if (!waiting.length) return;
    const ids = waiting.map((line) => line._id);
    await BroadcastRecipient.updateMany({ _id: { $in: ids }, pushedBy: null }, { $set: { pushedBy: round } });
    const mine = await BroadcastRecipient.find({ _id: { $in: ids }, pushedBy: round }).select('userId').lean();
    if (mine.length) {
      await sendPushToUsers(mine.map((line) => line.userId), {
        title: state.title,
        body: state.body,
        data: { type: 'broadcast' },
      });
    }
    await beat();
  }
}

/** The text on every copy that has an older one; read or confirmed stays so. */
function writeText(message) {
  return Notification.updateMany(
    { broadcastId: message._id, broadcastVersion: { $lt: message.textVersion } },
    { $set: { ...contentOf(message), broadcastVersion: message.textVersion } },
  );
}

/**
 * Whether the text of [message] can still be changed or taken back: a group
 * message whose copies know it (sent since 2026-12-24) and are still in the
 * apps (7 days).
 */
function canChange(message, now = new Date()) {
  return message.recipientId === null
    && message.textVersion >= 1
    && !message.withdrawnAt
    && now.getTime() - new Date(message.sentAt).getTime() < BROADCAST_PIN_MS;
}

/**
 * Changes the text (and [extra]: its picture and button) for everyone who got
 * it. [seen]: the version on the screen. The message as it is now, or null
 * when it changed meanwhile.
 */
async function changeText(message, { title, body, seen, byName = '', extra = {} }) {
  const changed = await BroadcastMessage.findOneAndUpdate(
    { _id: message._id, withdrawnAt: null, textVersion: seen },
    { $set: { title, body, ...extra, editedAt: new Date(), editedByName: byName }, $inc: { textVersion: 1 } },
    { returnDocument: 'after' },
  ).lean();
  if (!changed) return null;
  await writeText(changed);
  return changed;
}

/**
 * Takes the message back: it goes from every app's notifications and from
 * what opens on the home screen, and the unread numbers follow. How many
 * copies were still there, or null when it was taken back before.
 */
async function withdraw(message, { io, byName = '' }) {
  const marked = await BroadcastMessage.updateOne(
    { _id: message._id, withdrawnAt: null },
    { $set: { withdrawnAt: new Date(), withdrawnByName: byName } },
  );
  // Also when it was taken back already: a server that stopped in the
  // middle left copies behind, and the second press removes them.
  const removed = await removeCopies(message._id, io);
  return marked.modifiedCount ? removed : null;
}

async function removeCopies(broadcastId, io) {
  let removed = 0;
  for (;;) {
    const copies = await Notification.find({ broadcastId }).select('userId').limit(GROUP_SIZE).lean();
    if (copies.length === 0) return removed;
    const { deletedCount } = await Notification.deleteMany({ _id: { $in: copies.map((copy) => copy._id) } });
    removed += deletedCount;
    await tellUnread(io, copies.map((copy) => ({ _id: copy.userId })));
  }
}

module.exports = {
  BROADCAST_PIN_MS,
  GROUP_SIZE,
  canChange,
  changeText,
  deliver,
  withdraw,
};
