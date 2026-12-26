// The day old driver apps stop taking new orders (services/codeRequired.js),
// in the owner's hands (2026-12-24): put it off, stop it altogether, or
// start it again. An order already with a driver is never touched by it.
const AppFeature = require('../models/AppFeature');
const PushToken = require('../models/PushToken');
const User = require('../models/User');
const { DEADLINE_KEY, appOfTokens, notifyOldDriverApps } = require('./codeRequired');
const { dayStart, formatDate, isoDay } = require('./displayTime');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AHEAD_DAYS = 90;

class DeadlineError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function stateOf(doc) {
  const deadline = doc?.deadline ? new Date(doc.deadline) : null;
  return { enabled: doc?.enabled !== false && Boolean(deadline), deadline };
}

/** { enabled, deadline }: the saved day, and whether it counts. */
async function deadlineState() {
  return stateOf(await AppFeature.findOne({ key: DEADLINE_KEY }).select('enabled deadline').lean());
}

/** Whole Palestine days from today to the day of [deadline]; 0 or less when it came. */
function daysLeft(deadline, now = new Date()) {
  return Math.round((dayStart(isoDay(deadline)) - dayStart(isoDay(now))) / DAY_MS);
}

/** How many active drivers are on an app without the code box, by the rule their offers are checked with. */
async function driverAppCounts(now = new Date()) {
  const drivers = await User.find({
    role: 'provider', status: 'active', deleted: { $ne: true }, demoKitId: null,
  }).select('codeAppAt').lean();
  const tokens = await PushToken.find({ userId: { $in: drivers.filter((driver) => !driver.codeAppAt).map((driver) => driver._id) } })
    .select('userId platform appBuild updatedAt').lean();
  const byDriver = new Map();
  for (const token of tokens) {
    const id = String(token.userId);
    if (!byDriver.has(id)) byDriver.set(id, []);
    byDriver.get(id).push(token);
  }
  const counts = { total: drivers.length, old: 0, unknown: 0, new: 0 };
  for (const driver of drivers) {
    counts[driver.codeAppAt ? 'new' : appOfTokens(byDriver.get(String(driver._id)) || [], now)] += 1;
  }
  return counts;
}

/** The chosen day as the moment it starts, checked. */
function chosenDay(value, now) {
  const deadline = dayStart(value);
  if (!deadline) throw new DeadlineError('اكتب اليوم هيك: يوم/شهر/سنة، مثل 10/01/2027.');
  if (deadline <= now) throw new DeadlineError('اختار يوم جاي، من بكرا وطالع.');
  if (daysLeft(deadline, now) > MAX_AHEAD_DAYS) throw new DeadlineError(`أبعد يوم بتقدر تختاره بعد ${MAX_AHEAD_DAYS} يوم من اليوم.`);
  return deadline;
}

/**
 * One of the owner's three choices: 'postpone' and 'start' need [day]
 * ("2027-01-10"), 'stop' does not. [seen]: the { enabled, deadline } on the
 * screen; saved only while it is still so. [tell]: the drivers on an old
 * app hear about the new day once more (services/codeRequired.js).
 */
async function changeDeadline({ action, day, seen, tell = false, io = null, now = new Date() }) {
  if (!['postpone', 'stop', 'start'].includes(action)) throw new DeadlineError('قيمة غير صحيحة');
  const before = await deadlineState();
  const same = seen?.enabled === before.enabled
    && String(seen?.deadline || '') === (before.deadline ? before.deadline.toISOString() : '');
  if (!same || (action === 'start') === before.enabled) {
    throw new DeadlineError('تغيّر الموعد قبلك. حدّث الصفحة وشوف وين صار.', 409);
  }
  const deadline = action === 'stop' ? before.deadline : chosenDay(day, now);
  if (action === 'postpone' && deadline <= before.deadline) {
    throw new DeadlineError(`اختر يوم بعد الموعد الحالي (${formatDate(before.deadline)}).`);
  }
  const enabled = action !== 'stop';
  // Without a document (the server's first run did not save one) there is
  // nothing to compare with; the unique key keeps two presses apart.
  const filter = before.deadline
    ? { key: DEADLINE_KEY, deadline: before.deadline, enabled: before.enabled ? { $ne: false } : false }
    : { key: DEADLINE_KEY, deadline: null };
  const saved = await AppFeature.updateOne(filter, { $set: { enabled, deadline, updatedAt: now } }, { upsert: !before.deadline })
    .catch((error) => {
      if (error?.code === 11000) return { matchedCount: 0, upsertedCount: 0 };
      throw error;
    });
  if (!saved.matchedCount && !saved.upsertedCount) {
    throw new DeadlineError('تغيّر الموعد قبلك. حدّث الصفحة وشوف وين صار.', 409);
  }
  let told = 0;
  if (enabled && tell) {
    await User.updateMany(
      { role: 'provider', status: 'active', codeAppAt: null, codeUpdateNoticeAt: { $ne: null } },
      { $set: { codeUpdateNoticeAt: null } },
      { timestamps: false },
    );
    told = await notifyOldDriverApps({ io, now, force: true });
  }
  return { state: { enabled, deadline }, told };
}

module.exports = {
  DeadlineError,
  MAX_AHEAD_DAYS,
  changeDeadline,
  daysLeft,
  deadlineState,
  driverAppCounts,
};
