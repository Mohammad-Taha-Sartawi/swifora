// The names and phones an account had before (the owner, 2026-12-24): every
// change of a driver, a customer or a store owner is kept, old and new, when,
// and whether they did it or the team. Read before and after a save and
// compared here, so each place that changes an account records the same way.
const AccountChange = require('../models/AccountChange');
const User = require('../models/User');
const { primaryPhoneOf } = require('./phoneNumbers');

const SHOWN = 100;
// «أسماء وأرقام السائقين» keeps what was looked at for a while.
const RECENT_MS = 30 * 24 * 60 * 60 * 1000;

/** What of [user] is compared: its name and its numbers, the main one apart. */
function snapshotOf(user) {
  const numbers = (user?.phoneNumbers || []).map((entry) => entry?.number).filter(Boolean);
  return { name: user?.fullName || user?.name || '', numbers, main: primaryPhoneOf(user) };
}

/** The changes from [before] to [after] (snapshots): { field, from, to } each. */
function changesBetween(before, after) {
  const changes = [];
  if (before.name && after.name && before.name !== after.name) {
    changes.push({ field: 'name', from: before.name, to: after.name });
  }
  const gone = before.numbers.filter((number) => !after.numbers.includes(number));
  const came = after.numbers.filter((number) => !before.numbers.includes(number));
  if (gone.length === 1 && came.length === 1) {
    changes.push({ field: 'phone', from: gone[0], to: came[0] });
  } else {
    came.forEach((number) => changes.push({ field: 'phoneAdded', from: '', to: number }));
    gone.forEach((number) => changes.push({ field: 'phoneRemoved', from: number, to: '' }));
  }
  const both = (number) => before.numbers.includes(number) && after.numbers.includes(number);
  if (before.main !== after.main && both(before.main) && both(after.main)) {
    changes.push({ field: 'mainPhone', from: before.main, to: after.main });
  }
  return changes;
}

/**
 * Records what changed on [user] since [before] (snapshotOf). [admin]: the
 * team did it, or approved it when [self]. A driver who changes his own number
 * rings the team's bell. The change is saved already: a record that fails is
 * reported on the server and never undoes it.
 */
async function recordAccountChanges({ user, before, admin = null, self = !admin, now = new Date() }) {
  try {
    const changes = changesBetween(before, snapshotOf(user));
    if (changes.length === 0) return changes;
    // A «حساب عرض» rings nobody.
    const bell = self && !admin && user.role === 'provider' && !user.demoKitId;
    await AccountChange.insertMany(changes.map((change) => ({
      ...change,
      userId: user._id,
      at: now,
      by: self ? 'self' : 'team',
      adminName: String(admin?.fullName || admin?.email || '').slice(0, 120),
      unseen: bell && change.field !== 'name',
    })));
    if (bell && changes.some((change) => change.field !== 'name')) {
      require('./adminAlerts').alertAdmins('driver-phone-change', [['driver', user._id]]);
    }
    return changes;
  } catch (error) {
    console.error('Account change not recorded:', String(error?.message || error).split('\n')[0]);
    return [];
  }
}

function changeView(change) {
  return {
    id: String(change._id),
    field: change.field,
    from: change.from,
    to: change.to,
    at: change.at,
    by: change.by,
    adminName: change.adminName || '',
    unseen: change.unseen === true,
  };
}

/** The old names and phones of [userId], the newest first. */
async function changesOf(userId) {
  const changes = await AccountChange.find({ userId }).sort({ at: -1, _id: -1 }).limit(SHOWN).lean();
  return changes.map(changeView);
}

/** The numbers drivers changed by themselves: those not looked at, and the last 30 days'. */
async function driverPhoneChanges(now = new Date()) {
  const changes = await AccountChange.find({
    by: 'self',
    field: { $ne: 'name' },
    $or: [{ unseen: true }, { unseen: false, at: { $gte: new Date(now.getTime() - RECENT_MS) } }],
  }).sort({ unseen: -1, at: -1 }).limit(SHOWN * 2).lean();
  const drivers = await User.find({
    _id: { $in: changes.map((change) => change.userId) }, role: 'provider', deleted: { $ne: true }, demoKitId: null,
  }).select('fullName publicId').lean();
  const byId = new Map(drivers.map((driver) => [String(driver._id), driver]));
  return changes.filter((change) => byId.has(String(change.userId))).slice(0, SHOWN).map((change) => {
    const driver = byId.get(String(change.userId));
    return { ...changeView(change), driverId: String(driver._id), driverName: driver.fullName || '', publicId: driver.publicId || '' };
  });
}

/** The team looked at the changes up to [until] (the moment its list was read). */
async function markPhoneChangesSeen(until = new Date()) {
  const seen = await AccountChange.updateMany({ unseen: true, at: { $lte: until } }, { $set: { unseen: false } });
  return seen.modifiedCount;
}

module.exports = {
  changesBetween,
  changesOf,
  driverPhoneChanges,
  markPhoneChangesSeen,
  recordAccountChanges,
  snapshotOf,
};
