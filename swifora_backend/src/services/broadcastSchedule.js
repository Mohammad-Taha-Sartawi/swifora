// A group message with a day and a time (the owner, 2026-12-24). It waits in
// models/ScheduledBroadcast.js; every 20 seconds the server looks for those
// whose time came and sends them as one sent by hand, to whoever is in the
// group at that moment.
//
// Sent once: a server takes a message by moving it from «waiting» to
// «sending» in one step, so two servers never both take it. While it sends it
// says every so often that it is still at it (beatAt); when it stopped in the
// middle, the next one goes on with the same message, and those who got it
// are written down (services/broadcastDelivery.js), so nobody gets it again.
//
// Not sent, and the owner told: the server was down until long after the
// time, the staff member behind it may no longer send, nobody is in the
// group, or the store its button opens is gone.
const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const BroadcastMessage = require('../models/BroadcastMessage');
const BroadcastRecipient = require('../models/BroadcastRecipient');
const ScheduledBroadcast = require('../models/ScheduledBroadcast');
const { notifyAdmins } = require('./adminAlerts');
const { adminCan, broadcastPermission } = require('./adminPermissions');
const { permissionsOf } = require('./permissionVersions');
const { deleteAdImageByUrl } = require('./adImageStorage');
const { BROADCAST_AUDIENCES, placesText } = require('./broadcastAudience');
const { storeIsGone } = require('./broadcastButton');
const { sendToGroup } = require('./broadcastSending');
const { formRefusal } = require('./routePlaces');
const { outsideWork } = require('./staffWorkTime');
const { retentionEnd } = require('./dataRetention');
const { noteProblem } = require('./serverProblems');
const { formatDateTime, palestineMoment } = require('./displayTime');

const DAY_MS = 24 * 60 * 60 * 1000;
const AHEAD_DAYS = 90;
// The server was down at the time: up to this much later it is still sent.
const LATE_LIMIT_MS = 3 * 60 * 60 * 1000;
const SWEEP_MS = 20 * 1000;
// A server that has not said it is still sending for this long has stopped.
const STOPPED_AFTER_MS = 5 * 60 * 1000;
const PICTURES_EVERY_MS = DAY_MS;

const PROBLEMS = Object.freeze({
  late: 'السيرفر كان واقف وقتها، ومرّ أكثر من 3 ساعات على موعدها.',
  staff: 'الموظف اللي كانت باسمه ما عاد معه صلاحية يبعتها، أو هي مش لمحافظاته، أو حسابه وقف (مجمّد أو محذوف أو خلص آخر يوم إله).',
  nobody: 'ما كان في ولا حساب بالمجموعة اللي اخترتها.',
  store: 'المتجر اللي بيفتحه الزر انحذف.',
  cut: 'السيرفر وقف وهو بيبعتها، ومرّ أكثر من 3 ساعات، فوصلت لجزء منهم بس.',
});

/** The moment a form asked for: { sendAt }, or { error }. [value]: «2026-12-28T20:00» on Palestine's clock. */
function wantedMoment(value, now = new Date()) {
  const sendAt = palestineMoment(value);
  if (!sendAt) return { error: 'اختر اليوم والساعة.' };
  if (sendAt <= now) return { error: 'الوقت اللي اخترته مرق. اختر وقت جاي، أو ابعتها هلأ.' };
  if (sendAt - now > AHEAD_DAYS * DAY_MS) return { error: `أبعد موعد هو بعد ${AHEAD_DAYS} يوم من اليوم.` };
  return { sendAt };
}

/** Who answers for the message from now on. [admin]: req.adminUser; [run]: the owner's approval it runs with. */
const responsible = (admin, run) => ({
  responsibleId: admin.id,
  responsibleName: admin.fullName || '',
  ownerApproved: Boolean(run),
});

/** A message that waits. [fields]: as services/broadcastSending.js reads them, with target, image and sendAt. */
function schedule(fields, { admin, run }) {
  return ScheduledBroadcast.create({ ...fields, ...responsible(admin, run), createdByName: admin.fullName || '' });
}

/**
 * Changes one that still waits, or gives one that was missed a new time.
 * [seen]: the version on the screen. As it was before, or null when it was
 * sent, cancelled or changed meanwhile.
 */
function reschedule({ id, target, seen }, fields, { admin, run }) {
  return ScheduledBroadcast.findOneAndUpdate(
    { _id: id, target, version: seen, state: { $in: ['waiting', 'missed'] } },
    {
      $set: {
        ...fields, ...responsible(admin, run), state: 'waiting', messageId: null, problem: '', problemSeenAt: null, closedAt: null, expireAt: null,
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'before', runValidators: true },
  ).lean();
}

/** Cancels one that was not sent. False when it is being sent, was sent, or was cancelled. */
async function cancel({ id, target }, now = new Date()) {
  const before = await ScheduledBroadcast.findOneAndUpdate(
    { _id: id, target, state: { $in: ['waiting', 'missed'] } },
    { $set: { state: 'cancelled', image: '', closedAt: now, expireAt: retentionEnd(now) }, $inc: { version: 1 } },
    { returnDocument: 'before' },
  ).lean();
  if (before?.image) await deleteAdImageByUrl(before.image);
  return Boolean(before);
}

const PROBLEM_WAITS = Object.freeze({ problem: { $ne: '' }, problemSeenAt: null, state: { $in: ['missed', 'sent'] } });

/** «تمام، شفتها»: the owner knows it was not sent. */
async function markSeen(id, now = new Date()) {
  const { modifiedCount } = await ScheduledBroadcast.updateOne({ _id: id, ...PROBLEM_WAITS }, { $set: { problemSeenAt: now } });
  return modifiedCount === 1;
}

/** What the page of [target] shows: those waiting, by their time, then those not sent that the owner has not seen. */
async function listed(target) {
  const [waiting, missed] = await Promise.all([
    ScheduledBroadcast.find({ target, state: { $in: ['waiting', 'sending'] } }).sort({ sendAt: 1, _id: 1 }).lean(),
    ScheduledBroadcast.find({ target, ...PROBLEM_WAITS }).sort({ sendAt: -1, _id: -1 }).lean(),
  ]);
  return Promise.all([...missed, ...waiting].map(async (message) => ({
    _id: String(message._id),
    state: message.state,
    title: message.title,
    body: message.body,
    audience: message.audience,
    governorate: message.governorate,
    areas: message.areas,
    where: await placesText(message),
    image: message.image,
    link: message.link,
    buttonLabel: message.buttonLabel,
    sendAt: message.sendAt,
    version: message.version,
    byName: message.responsibleName || message.createdByName,
    problem: PROBLEMS[message.problem] || '',
  })));
}

/** Those not sent, for the owner's «بتستناك هلأ» (services/adminAttention.js). */
async function missedWaiting(limit) {
  const [count, items] = await Promise.all([
    ScheduledBroadcast.countDocuments(PROBLEM_WAITS),
    ScheduledBroadcast.find(PROBLEM_WAITS).sort({ sendAt: -1 }).limit(limit).select('target title sendAt problem').lean(),
  ]);
  return {
    count,
    items: items.map((message) => ({
      id: String(message._id), target: message.target, title: message.title, detail: PROBLEMS[message.problem], at: message.sendAt,
    })),
  };
}

// ---- its time came ----

/** The next one to send, now this server's ([worker]); or null. */
function takeNext(worker, now) {
  return ScheduledBroadcast.findOneAndUpdate(
    {
      $or: [
        { state: 'waiting', sendAt: { $lte: now } },
        { state: 'sending', beatAt: { $lt: new Date(now.getTime() - STOPPED_AFTER_MS) } },
      ],
    },
    [{ $set: { state: 'sending', worker, beatAt: now, messageId: { $ifNull: ['$messageId', new mongoose.Types.ObjectId()] } } }],
    { returnDocument: 'after', sort: { sendAt: 1 }, updatePipeline: true },
  ).lean();
}

/**
 * Whether the one behind the message may still send it. Outside his hours is
 * fine: he wrote it in them. After his last day it is as when he is frozen.
 */
async function maySend(message, now) {
  const admin = await Admin.findOne({ _id: message.responsibleId, status: 'active', deleted: { $ne: true } })
    .select('isOwner permissions permissionsVersion governorates workHours lastWorkDay').lean();
  if (!admin || outsideWork(admin, now) === 'ended') return false;
  // Only to his governorates, even with a yes the owner gave before.
  if (await formRefusal(admin, 'groupMessage', message)) return false;
  return message.ownerApproved
    || adminCan({ isOwner: admin.isOwner === true, permissions: permissionsOf(admin) }, broadcastPermission({ target: message.target }));
}

/** Why [message] is not to be sent now: a key of PROBLEMS, or ''. */
async function problemOf(message, started, now) {
  if (now - message.sendAt > LATE_LIMIT_MS) return started ? 'cut' : 'late';
  // Some have it already: the rest get it too.
  if (started) return '';
  if (!await maySend(message, now)) return 'staff';
  return await storeIsGone(message.link) ? 'store' : '';
}

/** Ends one this server has. [state]: sent or missed; [problem]: the owner is told. */
async function close(message, state, problem, now) {
  const { modifiedCount } = await ScheduledBroadcast.updateOne(
    { _id: message._id, state: 'sending', worker: message.worker },
    { $set: { state, problem, worker: null, closedAt: now, expireAt: retentionEnd(now) } },
  );
  if (!modifiedCount || !problem) return;
  await notifyAdmins('broadcast-missed', {
    body: `«${message.title}» ${BROADCAST_AUDIENCES[message.target].to}، موعدها ${formatDateTime(message.sendAt)}: ${PROBLEMS[problem]}`,
    tag: String(message._id),
  });
}

async function sendOne(io, message, now) {
  const started = Boolean(await BroadcastMessage.exists({ _id: message.messageId }));
  const problem = await problemOf(message, started, now);
  if (problem) {
    if (started) await countReached(message);
    return close(message, started ? 'sent' : 'missed', problem, now);
  }
  const beat = async () => {
    const mine = await ScheduledBroadcast.updateOne(
      { _id: message._id, state: 'sending', worker: message.worker },
      { $set: { beatAt: new Date() } },
    );
    if (!mine.matchedCount) throw new Error('another server took this message');
  };
  const { count } = await sendToGroup(io, message, { id: message.messageId, beat, waitForPhones: true });
  if (started) await countReached(message);
  return count || started ? close(message, 'sent', '', now) : close(message, 'missed', 'nobody', now);
}

/** How many really got one that stopped in the middle. */
async function countReached({ messageId }) {
  const recipientCount = await BroadcastRecipient.countDocuments({ broadcastId: messageId, copied: true });
  await BroadcastMessage.updateOne({ _id: messageId }, { $set: { recipientCount } });
}

/** Sends every message whose time came. How many it dealt with. */
async function sendDue({ io = null, now = () => new Date() } = {}) {
  for (let done = 0; ; done += 1) {
    const message = await takeNext(new mongoose.Types.ObjectId(), now());
    if (!message) return done;
    try {
      await sendOne(io, message, now());
    } catch (error) {
      // Still «sending»: tried again when its beat is old.
      noteProblem(error, { source: 'scheduled messages' });
      console.error('Scheduled message not sent:', String(error?.message || error).split('\n')[0]);
    }
  }
}

/** The pictures of messages the archive is about to let go, and of those never sent. */
async function dropOldPictures(now = new Date()) {
  const old = { expireAt: { $lt: new Date(now.getTime() + 2 * DAY_MS) }, image: { $gt: '' } };
  for (const [Model, filter] of [[BroadcastMessage, old], [ScheduledBroadcast, { ...old, state: 'missed' }]]) {
    for (const { _id, image } of await Model.find(filter).select('image').lean()) {
      await deleteAdImageByUrl(image);
      await Model.updateOne({ _id }, { $set: { image: '' } });
    }
  }
}

let timer = null;
let working = false;
let picturesAt = 0;

async function round(io) {
  if (working) return;
  working = true;
  try {
    await sendDue({ io });
    if (Date.now() - picturesAt > PICTURES_EVERY_MS) {
      picturesAt = Date.now();
      await dropOldPictures();
    }
  } catch (error) {
    noteProblem(error, { source: 'scheduled messages: round' });
    console.error('Scheduled messages not looked at:', String(error?.message || error).split('\n')[0]);
  } finally {
    working = false;
  }
}

function startBroadcastSchedule({ isConnected = () => true, getIo = () => null } = {}) {
  if (timer) return;
  timer = setInterval(() => {
    if (isConnected()) round(getIo());
  }, SWEEP_MS);
  timer.unref?.();
}

function stopBroadcastSchedule() {
  clearInterval(timer);
  timer = null;
}

module.exports = {
  AHEAD_DAYS,
  LATE_LIMIT_MS,
  PROBLEMS,
  STOPPED_AFTER_MS,
  cancel,
  dropOldPictures,
  listed,
  markSeen,
  missedWaiting,
  reschedule,
  schedule,
  sendDue,
  startBroadcastSchedule,
  stopBroadcastSchedule,
  wantedMoment,
};
