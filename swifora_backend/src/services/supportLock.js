// The support conversation's lock (the owner, 2026-12-23): while one employee
// answers a customer, everybody else sees the conversation and nobody else
// writes in it.
//   Taken:  by the first employee whose reply is sent; or by the owner's
//           «استلمها أنت», at any time.
//   Freed:  by «تم الحل», by the holder's «سلّم المحادثة», by the owner, and
//           by itself when the customer has waited an hour for an answer.
//   Owner:  can always write; writing alone does not take the conversation
//           from the employee who holds it.
// It is by the signed-in dashboard account, not by the name on the line
// (services/supportVoice.js). A conversation's key is the user's id, or
// `contact:<id>` for a guest.
const SupportLock = require('../models/SupportLock');
const { toSupport } = require('./supportLive');

const UNANSWERED_MS = 60 * 60 * 1000;

function holderText(lock) {
  if (lock?.isOwner) return 'المدير يباشر مع المستخدم';
  return lock?.adminName ? `الموظف ${lock.adminName} يباشر مع المستخدم` : 'موظف ثاني يباشر مع المستخدم';
}

function expired(lock, now = new Date()) {
  return Boolean(lock?.waitingSince) && now.getTime() - new Date(lock.waitingSince).getTime() >= UNANSWERED_MS;
}

/** What the dashboard shows of a lock; null when the conversation is free. */
function lockView(lock, now = new Date()) {
  if (!lock || expired(lock, now)) return null;
  return {
    adminId: String(lock.adminId),
    name: lock.isOwner ? 'المدير' : (lock.adminName || ''),
    isOwner: lock.isOwner === true,
    text: holderText(lock),
    since: lock.claimedAt,
    // When it frees itself, unless the customer is answered before.
    freesAt: lock.waitingSince ? new Date(new Date(lock.waitingSince).getTime() + UNANSWERED_MS) : null,
  };
}

class ChatLockedError extends Error {
  constructor(lock) {
    super(`${holderText(lock)}. ما انبعت ردّك.`);
    this.status = 409;
    this.code = 'CHAT_LOCKED';
    this.lock = lockView(lock);
  }
}

/** Answers a ChatLockedError; false for any other error. */
function sendLockedError(res, err) {
  if (!(err instanceof ChatLockedError)) return false;
  res.status(err.status).json({
    success: false, error: err.message, message: err.message, code: err.code, lock: err.lock,
  });
  return true;
}

function holderFields(adminUser, now) {
  return {
    adminId: adminUser.id,
    adminName: String(adminUser.fullName || '').replace(/\s+/g, ' ').trim(),
    isOwner: adminUser.isOwner === true,
    claimedAt: now,
    touchedAt: now,
  };
}

/** The live locks of these conversations, by key. */
async function locksFor(keys, now = new Date()) {
  const locks = await SupportLock.find({ _id: { $in: keys.map(String) } }).lean();
  return new Map(locks.filter((lock) => !expired(lock, now)).map((lock) => [lock._id, lock]));
}

async function lockOf(key, now = new Date()) {
  return (await locksFor([key], now)).get(String(key)) || null;
}

/** Tells every dashboard with the support page who holds [key] now. */
async function announce(io, key) {
  if (!io) return;
  toSupport(io, String(key), 'support_lock', { userId: String(key), lock: lockView(await lockOf(key)) });
}

/** Throws when an employee other than [adminUser] holds [key]. */
async function assertMayWrite(key, adminUser) {
  if (adminUser?.isOwner) return;
  const lock = await lockOf(key);
  if (lock && String(lock.adminId) !== String(adminUser?.id)) throw new ChatLockedError(lock);
}

/** One step: hold a free (or unanswered for an hour) conversation. */
async function claim(key, adminUser, now = new Date()) {
  const id = String(key);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const mine = await SupportLock.findOneAndUpdate(
      { _id: id, adminId: adminUser.id },
      { $set: { touchedAt: now } },
      { returnDocument: 'after' },
    ).lean();
    if (mine) return { taken: false };
    try {
      await SupportLock.findOneAndUpdate(
        { _id: id, waitingSince: { $ne: null, $lte: new Date(now.getTime() - UNANSWERED_MS) } },
        { $set: { ...holderFields(adminUser, now), waitingSince: null } },
        { upsert: true },
      );
      return { taken: true };
    } catch (err) {
      // Somebody holds it (the key is the _id).
      if (err?.code !== 11000) throw err;
      const lock = await lockOf(id, now);
      if (lock && String(lock.adminId) !== String(adminUser.id)) throw new ChatLockedError(lock);
      // Freed at this very moment: try again.
    }
  }
  throw new ChatLockedError(null);
}

/**
 * Sends a reply under the lock: [send] runs only when [adminUser] may write.
 * A reply that could not be sent does not leave the conversation locked.
 */
async function replyUnderLock({ io, key, adminUser }, send) {
  const { taken } = adminUser?.isOwner || !adminUser?.id ? { taken: false } : await claim(key, adminUser);
  let sent;
  try {
    sent = await send();
  } catch (err) {
    if (taken) await SupportLock.deleteOne({ _id: String(key), adminId: adminUser.id });
    throw err;
  }
  // Answered: the customer's hour starts again with their next line.
  await SupportLock.updateOne({ _id: String(key) }, { $set: { waitingSince: null, touchedAt: new Date() } });
  await announce(io, key);
  return sent;
}

/** The customer wrote: their hour starts, if nobody answered them yet. */
async function customerWrote(io, key, at = new Date()) {
  const result = await SupportLock.updateOne(
    { _id: String(key), waitingSince: null },
    { $set: { waitingSince: at, touchedAt: at } },
  );
  if (result.modifiedCount) await announce(io, key);
}

/** «استلمها أنت»: the owner holds it from now, whoever held it. */
async function takeLock(io, key, adminUser) {
  await SupportLock.updateOne(
    { _id: String(key) },
    { $set: holderFields(adminUser, new Date()) },
    { upsert: true },
  );
  // An hour that had already passed must not free it at once.
  await SupportLock.updateOne(
    { _id: String(key), waitingSince: { $lte: new Date(Date.now() - UNANSWERED_MS) } },
    { $set: { waitingSince: new Date() } },
  );
  await announce(io, key);
  return lockView(await lockOf(key));
}

/** «سلّم المحادثة»: its holder, or the owner. False when it is not theirs. */
async function handOver(io, key, adminUser) {
  const lock = await lockOf(key);
  if (lock) {
    if (String(lock.adminId) !== String(adminUser?.id) && !adminUser?.isOwner) return false;
    await SupportLock.deleteOne({ _id: String(key), adminId: lock.adminId });
  }
  await announce(io, key);
  return true;
}

/** «تم الحل»: any employee can start the next one. */
async function endLock(io, key) {
  const { deletedCount } = await SupportLock.deleteOne({ _id: String(key) });
  if (deletedCount) await announce(io, key);
}

/**
 * Every conversation [adminId] holds is free: his time in the dashboard is
 * over (services/staffWorkTime.js); or only those [which] says yes to.
 */
async function freeLocksOf(io, adminId, which = async () => true) {
  const held = await SupportLock.find({ adminId }).select('_id').lean();
  for (const { _id } of held) {
    // eslint-disable-next-line no-await-in-loop
    if (!await which(_id)) continue;
    // eslint-disable-next-line no-await-in-loop
    const { deletedCount } = await SupportLock.deleteOne({ _id, adminId });
    // eslint-disable-next-line no-await-in-loop
    if (deletedCount) await announce(io, _id);
  }
}

module.exports = {
  ChatLockedError,
  UNANSWERED_MS,
  assertMayWrite,
  customerWrote,
  endLock,
  freeLocksOf,
  handOver,
  lockOf,
  lockView,
  locksFor,
  replyUnderLock,
  sendLockedError,
  takeLock,
};
