// The one notice about a new text of the terms: to each person of the asked
// role who did not accept it yet, once. How far it went is kept on the
// version, and moved before each group is told, so a server that stops in the
// middle goes on after the last group and tells nobody twice.
const LegalVersion = require('../models/LegalVersion');
const User = require('../models/User');
const { acceptedOf, askedFilter } = require('./legalConsent');
const { LEGAL_TITLES } = require('./legalVersions');
const { noteProblem } = require('./serverProblems');
const { createUserNotification } = require('./mobileNotifications');

const GROUP_SIZE = 200;
const ROUND_MS = 5 * 60 * 1000;
// A server that took a notice and stopped: another goes on after this.
const CLAIM_MS = 2 * 60 * 1000;

const noticeOf = (key) => ({
  type: 'legal_update',
  title: `غيّرنا ${LEGAL_TITLES[key]}`,
  body: `افتح التطبيق واقرأ «${LEGAL_TITLES[key]}» الجديدة ووافق عليها. إذا ما طلعت لك، نزّل آخر نسخة من التطبيق.`,
});

/** Changes [set] on the notice still held by [claim]; false when it was taken back or taken over. */
async function move(id, role, claim, set) {
  const { modifiedCount } = await LegalVersion.updateOne(
    { _id: id, asks: { $elemMatch: { role, noticeClaimedAt: claim, noticeDoneAt: null } } },
    { $set: Object.fromEntries(Object.entries(set).map(([name, value]) => [`asks.$.${name}`, value])) },
  );
  return modifiedCount === 1;
}

/** Whether [role] was asked for a newer text since: its own notice says it. */
const askedForNewer = (key, number, role) => LegalVersion.exists({ key, number: { $gt: number }, 'asks.role': role });

async function sendOne(io, { _id, key, number }, role) {
  let claim = new Date();
  const taken = await LegalVersion.findOneAndUpdate(
    {
      _id,
      asks: {
        $elemMatch: {
          role, noticeDoneAt: null, $or: [{ noticeClaimedAt: null }, { noticeClaimedAt: { $lt: new Date(claim - CLAIM_MS) } }],
        },
      },
    },
    { $set: { 'asks.$.noticeClaimedAt': claim } },
    { returnDocument: 'after' },
  ).lean();
  if (!taken) return;
  let after = taken.asks.find((ask) => ask.role === role).noticeAfter;
  for (;;) {
    const newer = await askedForNewer(key, number, role);
    const group = newer ? [] : await User.find({ ...askedFilter(role), ...(after ? { _id: { $gt: after } } : {}) })
      .select('_id').sort({ _id: 1 }).limit(GROUP_SIZE).lean();
    if (group.length === 0) {
      await move(_id, role, claim, { noticeDoneAt: new Date() });
      return;
    }
    after = group.at(-1)._id;
    const next = new Date();
    if (!await move(_id, role, claim, { noticeAfter: after, noticeClaimedAt: next })) return;
    claim = next;
    const accepted = await acceptedOf(group.map((user) => user._id), key, number);
    await Promise.allSettled(group.filter((user) => !accepted.has(String(user._id)))
      .map((user) => createUserNotification({ io, userId: user._id, ...noticeOf(key) })));
  }
}

/** Sends what waits. Never throws. */
async function sendLegalNotices(io) {
  try {
    const waiting = await LegalVersion.find({ asks: { $elemMatch: { noticeDoneAt: null } } }).select('key number asks').lean();
    for (const version of waiting) {
      for (const ask of version.asks) {
        if (!ask.noticeDoneAt) await sendOne(io, version, ask.role);
      }
    }
  } catch (error) {
    console.error('Legal notices not sent:', error.message);
    noteProblem(error, { source: 'legal notices' });
  }
}

let timer = null;
function startLegalNotices(getIo) {
  sendLegalNotices(getIo());
  timer = setInterval(() => sendLegalNotices(getIo()), ROUND_MS);
  timer.unref();
}
function stopLegalNotices() {
  clearInterval(timer);
  timer = null;
}

module.exports = { sendLegalNotices, startLegalNotices, stopLegalNotices };
