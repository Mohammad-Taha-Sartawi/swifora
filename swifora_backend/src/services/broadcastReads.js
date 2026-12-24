// Who read a group message (the owner, 2026-12-24). Read is what the app says
// on purpose: «تم» on the message's window (every app since 2026-11-16), or
// opening it from the notifications list. «قراءة الكل» clears the list
// without opening anything, so it is not counted.
const BroadcastRecipient = require('../models/BroadcastRecipient');
const Notification = require('../models/Notification');
const Store = require('../models/Store');
const User = require('../models/User');
const { searchConditions } = require('./accountSearch');
const { BROADCAST_PIN_MS } = require('./broadcastDelivery');
const { pageInfo, pageRequest } = require('./listPage');

/** An account read its copy of a message ([copyId]: the notification). The first time stays. */
async function noteRead(copyId, userId, now = new Date()) {
  await BroadcastRecipient.updateOne({ _id: copyId, userId, readAt: null }, { $set: { readAt: now } });
}

/** id -> how many, of [Model]'s documents that match, by their message. */
async function countByMessage(Model, match) {
  const rows = await Model.aggregate([{ $match: match }, { $group: { _id: '$broadcastId', count: { $sum: 1 } } }]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

/**
 * What is known of who read each of [messages], by id:
 * - { state: 'counted', read, total }: of those who still have an account;
 * - { state: 'atLeast', read }: sent before the counting, and still in the
 *   apps: the copies that say «تم» (a copy already gone says nothing);
 * - { state: 'unknown' }: sent before the counting, and gone from the apps.
 */
async function readsOf(messages, now = new Date()) {
  const counted = messages.filter((message) => message.readsCounted).map((message) => message._id);
  const older = messages.filter((message) => !message.readsCounted && message.textVersion >= 1 && !message.withdrawnAt
    && now - new Date(message.sentAt) < BROADCAST_PIN_MS).map((message) => message._id);
  const none = new Map();
  const [total, read, confirmed] = await Promise.all([
    counted.length ? countByMessage(BroadcastRecipient, { broadcastId: { $in: counted } }) : none,
    counted.length ? countByMessage(BroadcastRecipient, { broadcastId: { $in: counted }, readAt: { $gt: new Date(0) } }) : none,
    older.length ? countByMessage(Notification, { broadcastId: { $in: older }, acknowledgedAt: { $ne: null } }) : none,
  ]);
  const olderIds = new Set(older.map(String));
  return new Map(messages.map((message) => {
    const id = String(message._id);
    if (message.readsCounted) return [id, { state: 'counted', read: read.get(id) || 0, total: total.get(id) || 0 }];
    return [id, olderIds.has(id) ? { state: 'atLeast', read: confirmed.get(id) || 0 } : { state: 'unknown' }];
  }));
}

/** A page of the accounts that got [message] and did not read it yet, by name; [q]: name, ID or phone. */
async function notReadYet(message, query) {
  const paging = pageRequest(query);
  const userIds = await BroadcastRecipient.distinct('userId', { broadcastId: message._id, readAt: null });
  const search = await searchConditions(typeof query.q === 'string' ? query.q : '');
  const filter = { $and: [{ _id: { $in: userIds }, deleted: { $ne: true } }, ...(search ? [search.any] : [])] };
  const [users, total] = await Promise.all([
    User.find(filter).sort({ fullName: 1, _id: 1 }).skip(paging.skip).limit(paging.pageSize)
      .select('fullName publicId governorate area status').lean(),
    User.countDocuments(filter),
  ]);
  const stores = message.target === 'stores'
    ? new Map((await Store.find({ userId: { $in: users.map((user) => user._id) } }).select('userId name').lean())
      .map((store) => [String(store.userId), store.name]))
    : new Map();
  return {
    people: users.map((user) => ({
      id: String(user._id),
      name: stores.get(String(user._id)) || user.fullName || '',
      publicId: user.publicId || '',
      place: [user.governorate, user.area].filter(Boolean).join(' - '),
      frozen: user.status !== 'active',
    })),
    ...pageInfo(total, paging),
  };
}

module.exports = { notReadYet, noteRead, readsOf };
