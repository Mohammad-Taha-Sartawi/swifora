// Working hours that act (owner 2026-12-16): a driver who turned on «شغّل
// توفري تلقائياً حسب مواعيدي» becomes available when one of their ranges
// starts and unavailable when it ends; a store that turned on «افتح وسكّر
// المتجر تلقائياً حسب ساعات الدوام» opens and closes the same way.
//
// Only the starts and ends act: lastAuto keeps what the hours last said,
// and the account is switched only when that changes. So the driver's or
// the store's own switch still works in between (a driver who stops early
// stays off until the next start), and a server that was down over a start
// or end catches up on its next round.
//
// Never switched on: a frozen account (unpaid commission or store bill), a
// driver or store owner who is not active, or deleted. The hours' shape and
// the wall clock in Palestine are services/storeHours.js's.
const User = require('../models/User');
const Store = require('../models/Store');
const { isWithinHours, nextOpening } = require('./storeHours');
const { isCommissionFrozen } = require('./commissionBilling');
const { noteProblem } = require('./serverProblems');

const SWEEP_INTERVAL_MS = 60 * 1000;
const FIRST_SWEEP_MS = 20 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function driverMayWork(driver, now) {
  if (driver.deleted === true || driver.status !== 'active') return false;
  if (driver.blockedUntil && new Date(driver.blockedUntil) > now) return false;
  return !isCommissionFrozen(driver);
}

/**
 * Applies a driver's hours now: availability as the hours say, and
 * lastAuto. Off always applies; on only when the driver may work. Returns
 * the availability set, or null when nothing changed (another round got
 * there first).
 */
async function applyDriverHours(driver, now = new Date()) {
  const want = isWithinHours(driver.workHours?.hours, now);
  const set = { 'workHours.lastAuto': want };
  if (!want || driverMayWork(driver, now)) set.isAvailable = want;
  const result = await User.updateOne(
    {
      _id: driver._id,
      role: 'provider',
      'workHours.auto': true,
      'workHours.lastAuto': driver.workHours?.lastAuto ?? null,
    },
    { $set: set },
  );
  if (result.modifiedCount !== 1 && result.matchedCount !== 1) return null;
  return set.isAvailable ?? null;
}

async function storeMayOpen(store) {
  if (store.billing?.frozenAt) return false;
  const owner = await User.findById(store.userId).select('status deleted').lean();
  return Boolean(owner) && owner.deleted !== true && owner.status === 'active';
}

/** Applies a store's hours now: open as the hours say, and lastAuto. */
async function applyStoreHours(store, now = new Date()) {
  const want = isWithinHours(store.hours, now);
  const set = { 'autoOpen.lastAuto': want };
  if (!want || await storeMayOpen(store)) set.open = want;
  const result = await Store.updateOne(
    {
      _id: store._id,
      'autoOpen.enabled': true,
      'autoOpen.lastAuto': store.autoOpen?.lastAuto ?? null,
    },
    { $set: set },
  );
  if (result.matchedCount !== 1) return null;
  return set.open ?? null;
}

/**
 * Whether one of the hours' starts came between [from] and [to]. A day or more
 * always counts: the hours that were running then are over.
 */
function startedBetween(hours, from, to) {
  if (!from || to - new Date(from) >= DAY_MS) return true;
  const [before, after] = [nextOpening(hours, new Date(from)), nextOpening(hours, to)];
  return Boolean(before && after)
    && (before.day !== after.day || before.time !== after.time || after.daysAhead > before.daysAhead);
}

/**
 * The team's freeze of [user] ({ _id, role }) is over: a start that came since
 * [frozenAt] was counted without switching him on, so it is forgotten and the
 * next round applies the hours he is in. With no start since, whoever stopped
 * early (or the freeze closed) stays off until the next one, as always.
 */
async function resumeWorkHours(user, { frozenAt = null, now = new Date() } = {}) {
  const side = {
    provider: { Model: User, match: { _id: user._id, 'workHours.auto': true }, last: 'workHours.lastAuto', hoursOf: (driver) => driver.workHours.hours },
    store: { Model: Store, match: { userId: user._id, 'autoOpen.enabled': true }, last: 'autoOpen.lastAuto', hoursOf: (store) => store.hours },
  }[user.role];
  if (!side) return false;
  const counted = { ...side.match, [side.last]: true };
  const account = await side.Model.findOne(counted).select('hours workHours.hours').lean();
  if (!account || !startedBetween(side.hoursOf(account), frozenAt, now)) return false;
  const result = await side.Model.updateOne(counted, { $set: { [side.last]: null } });
  return result.modifiedCount === 1;
}

/**
 * One round: every driver and store with the automatic switch on whose
 * hours now say something else than last time. Returns how many of each
 * were switched. A store opened or closed here is told so (its app reloads
 * the switch); a driver's app hears it from the live updates already.
 */
async function runWorkHoursSweep({ now = new Date(), io = null } = {}) {
  let drivers = 0;
  let stores = 0;
  const driverRows = await User.find({ role: 'provider', 'workHours.auto': true, deleted: { $ne: true } })
    .select('workHours status deleted blockedUntil commissionBilling.frozenAt')
    .lean();
  for (const driver of driverRows) {
    if (isWithinHours(driver.workHours?.hours, now) === driver.workHours?.lastAuto) continue;
    try {
      if (await applyDriverHours(driver, now) !== null) drivers += 1;
    } catch (err) {
      noteProblem(err, { source: 'work hours: driver' });
      console.error('Driver work hours failed:', String(err?.message || err).split('\n')[0]);
    }
  }
  const storeRows = await Store.find({ 'autoOpen.enabled': true })
    .select('userId hours autoOpen billing.frozenAt')
    .lean();
  for (const store of storeRows) {
    if (isWithinHours(store.hours, now) === store.autoOpen?.lastAuto) continue;
    try {
      const open = await applyStoreHours(store, now);
      if (open !== null) {
        stores += 1;
        if (io) io.to(`user:${store.userId}`).emit('account_changed', {});
      }
    } catch (err) {
      noteProblem(err, { source: 'work hours: store' });
      console.error('Store work hours failed:', String(err?.message || err).split('\n')[0]);
    }
  }
  return { drivers, stores };
}

let firstTimer = null;
let sweepTimer = null;

/** Runs a round soon after the start, then every minute while connected. */
function startWorkHoursSweep({ isConnected = () => true, getIo = () => null } = {}) {
  if (sweepTimer) return;
  const tick = async () => {
    if (!isConnected()) return;
    try {
      await runWorkHoursSweep({ io: getIo() });
    } catch (err) {
      noteProblem(err, { source: 'work hours' });
      console.error('Work hours sweep failed:', String(err?.message || err).split('\n')[0]);
    }
  };
  firstTimer = setTimeout(tick, FIRST_SWEEP_MS);
  firstTimer.unref?.();
  sweepTimer = setInterval(tick, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
}

/** Stops the rounds (server shutdown). */
function stopWorkHoursSweep() {
  clearTimeout(firstTimer);
  clearInterval(sweepTimer);
  firstTimer = null;
  sweepTimer = null;
}

module.exports = {
  SWEEP_INTERVAL_MS,
  applyDriverHours,
  applyStoreHours,
  resumeWorkHours,
  runWorkHoursSweep,
  startWorkHoursSweep,
  stopWorkHoursSweep,
};
