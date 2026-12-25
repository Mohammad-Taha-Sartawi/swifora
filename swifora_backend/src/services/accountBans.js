// Blocking a frozen account's phones and phone number, so its owner cannot
// simply sign up again (the owner's decisions, 2026-12-11):
// - Every sign-in and every app request notes the phone it came from
//   (services/deviceIdentity.js, models/Device.js).
// - Freezing an account in the dashboard can also block the phones it was
//   used on and its phone numbers (models/AccountBan.js). Activating the
//   account again lifts those blocks; the team can also lift one on its own.
// - A new customer from a blocked phone or with a blocked number gets an
//   account that waits ('pending', User.reviewHold) until the team
//   activates it ("تفعيل" on its file). A driver's or a store's sign-up
//   waits for review anyway: it is marked (banMatch) so the reviewer sees it.
// - Signing in to an existing, active account from a blocked phone is
//   allowed (a shared family phone), and the team is alerted.
// - One phone number belongs to one account only (services/accountIdentity.js).
// Not proof against everything: a factory reset gives an Android phone a new
// id, and a rooted phone can fake one. It makes coming back a lot harder.
const mongoose = require('mongoose');
const AccountBan = require('../models/AccountBan');
const Device = require('../models/Device');
const User = require('../models/User');
const { phoneKey } = require('./accountIdentity');
const { alertAdmins } = require('./adminAlerts');
const { formatDateTime } = require('./displayTime');
const { NOT_HIS, hisHere, placesHere } = require('./placeScope');

// --- Devices ---------------------------------------------------------------

/** Records that [user] used the phone the request came from. */
async function noteDevices(user, device, { now = new Date() } = {}) {
  if (!user?._id || !device?.ids?.length) return;
  for (const { kind, hash } of device.ids) {
    const set = { lastSeenAt: now };
    if (device.platform) set.platform = device.platform;
    await Device.updateOne(
      { hash },
      { $set: set, $setOnInsert: { kind, firstSeenAt: now } },
      { upsert: true },
    ).catch((err) => {
      // Two first requests at once: the other one made it.
      if (err?.code !== 11000) throw err;
    });
    const seen = await Device.updateOne(
      { hash, 'users.userId': user._id },
      { $set: { 'users.$.lastSeenAt': now, 'users.$.role': user.role || '' } },
    );
    if (seen.matchedCount === 0) {
      await Device.updateOne(
        { hash, 'users.userId': { $ne: user._id } },
        {
          $push: {
            users: {
              $each: [{ userId: user._id, role: user.role || '', firstSeenAt: now, lastSeenAt: now }],
              $slice: -Device.MAX_USERS,
            },
          },
        },
      );
    }
  }
}

// Requests come often; a phone is noted for an account at most this often.
const NOTE_EVERY_MS = 6 * 60 * 60 * 1000;
const MAX_REMEMBERED = 10000;
const lastNoted = new Map();

/** noteDevices for app requests: at most every few hours, never throws. */
function noteDevicesNow(user, device, { now = Date.now() } = {}) {
  if (!user?._id || !device?.ids?.length) return;
  const key = `${user._id}:${device.ids.map((id) => id.hash).join(',')}`;
  const last = lastNoted.get(key);
  if (last && now - last < NOTE_EVERY_MS) return;
  if (lastNoted.size >= MAX_REMEMBERED) lastNoted.clear();
  lastNoted.set(key, now);
  noteDevices(user, device, { now: new Date(now) }).catch(() => {
    lastNoted.delete(key);
  });
}

// --- Blocks ----------------------------------------------------------------

/**
 * The active blocks a sign-up meets: { device, phone, sourceUserIds }, or
 * null when it meets none.
 */
async function findBlocks({ device = null, phone = '' } = {}) {
  const or = [];
  const hashes = (device?.ids || []).map((id) => id.hash);
  if (hashes.length) or.push({ kind: 'device', key: { $in: hashes } });
  const key = phoneKey(phone);
  if (key) or.push({ kind: 'phone', key });
  if (or.length === 0) return null;
  const blocks = await AccountBan.find({ active: true, $or: or }).select('kind sourceUserId').lean();
  if (blocks.length === 0) return null;
  return {
    device: blocks.some((block) => block.kind === 'device'),
    phone: blocks.some((block) => block.kind === 'phone'),
    sourceUserIds: [...new Set(blocks.map((block) => String(block.sourceUserId)))]
      .map((id) => new mongoose.Types.ObjectId(id)),
  };
}

/** What a held sign-up saves (User.reviewHold, Pending*.banMatch). */
function holdRecord(match, now = new Date()) {
  return match ? { at: now, ...match } : null;
}

/** [match] as the sign-ups' lists send it: without whose the blocks are, for a staff member of some governorates. */
const matchView = (match) => (match && placesHere() ? { ...match, sourceUserIds: [] } : match || null);

const UNDER_REVIEW = Object.freeze({
  pending: true,
  code: 'ACCOUNT_UNDER_REVIEW',
  message: 'تم إنشاء حسابك وهو قيد المراجعة من قبل الإدارة. ستتمكن من تسجيل الدخول بعد الموافقة عليه.',
});

/**
 * An active account signed in from a phone blocked because of another
 * account: allowed, and the team is told.
 */
async function alertIfBlockedDevice(user, device) {
  const hashes = (device?.ids || []).map((id) => id.hash);
  if (!user?._id || hashes.length === 0) return;
  const blocked = await AccountBan.exists({
    active: true, kind: 'device', key: { $in: hashes }, sourceUserId: { $ne: user._id },
  });
  if (blocked) alertAdmins('blocked-device-login', [['account', user._id]]);
}

function adminFields(admin, prefix) {
  return {
    [`${prefix}Id`]: mongoose.isValidObjectId(admin?.id) ? admin.id : null,
    [`${prefix}Name`]: admin?.fullName || admin?.email || '',
  };
}

async function addBlock(fields) {
  try {
    const result = await AccountBan.updateOne(
      { kind: fields.kind, key: fields.key, active: true },
      { $setOnInsert: fields },
      { upsert: true },
    );
    return result.upsertedCount === 1;
  } catch (err) {
    if (err?.code === 11000) return false;
    throw err;
  }
}

/**
 * Freezing [user] with "block the phones" ([devices]) and/or "block the
 * number" ([phone]). Returns how many new blocks were added.
 */
async function blockAccount(user, { devices = false, phone = false, reason = '', admin = null } = {}) {
  const added = { devices: 0, phones: 0 };
  const common = {
    sourceUserId: user._id,
    sourceRole: user.role || '',
    reason: String(reason || '').slice(0, 300),
    ...adminFields(admin, 'by'),
  };
  if (devices) {
    const used = await Device.find({ 'users.userId': user._id }).select('hash platform').lean();
    for (const device of used) {
      if (await addBlock({ ...common, kind: 'device', key: device.hash, platform: device.platform || '' })) {
        added.devices += 1;
      }
    }
  }
  if (phone) {
    const keys = new Set((user.phoneNumbers || []).map((entry) => phoneKey(entry?.number)).filter(Boolean));
    for (const key of keys) {
      if (await addBlock({ ...common, kind: 'phone', key })) added.phones += 1;
    }
  }
  return added;
}

const lifted = (admin, now) => ({ active: false, liftedAt: now, ...adminFields(admin, 'liftedBy') });

/** Activating [userId] again: the blocks its freeze made are lifted. */
async function liftAccountBlocks(userId, admin = null, now = new Date()) {
  const result = await AccountBan.updateMany(
    { sourceUserId: userId, active: true },
    { $set: lifted(admin, now) },
  );
  return result.modifiedCount;
}

/**
 * A freeze or an activation from the dashboard: freezing with
 * { blockDevices: true } and/or { blockPhone: true } adds those blocks;
 * activating lifts the blocks the account's freeze made (and opens a
 * customer held for review).
 */
async function applyAccountBlocks(user, status, body, reason = '', admin = null) {
  if (status === 'blocked') {
    return blockAccount(user, {
      devices: body?.blockDevices === true,
      phone: body?.blockPhone === true,
      reason,
      admin,
    });
  }
  if (status === 'active') {
    // Activating a customer held for review is approving it.
    await User.updateOne({ _id: user._id, reviewHold: { $ne: null } }, { $set: { reviewHold: null } });
    return { lifted: await liftAccountBlocks(user._id, admin) };
  }
  return null;
}

/**
 * Lifts one block that concerns [userId] (made by its freeze, or meeting one
 * of its phones or numbers). False if there is no such active block, or it
 * was made for an account of a governorate that is not the staff member's.
 */
async function liftBlock(userId, banId, admin = null, now = new Date()) {
  const block = await AccountBan.findOne({ _id: banId, active: true }).lean();
  if (!block) return false;
  const view = await blocksConcerning(userId);
  if (!view.some((item) => String(item._id) === String(block._id))) return false;
  if (!(await hisHere('account', [block.sourceUserId]))(block.sourceUserId)) return false;
  const result = await AccountBan.updateOne({ _id: block._id, active: true }, { $set: lifted(admin, now) });
  return result.modifiedCount === 1;
}

/** Active blocks made by [userId]'s freeze or meeting its phones or numbers. */
async function blocksConcerning(userId, devices = null, user = null) {
  const owner = user || await User.findById(userId).select('phoneNumbers').lean();
  const hashes = (devices || await Device.find({ 'users.userId': userId }).select('hash').lean())
    .map((device) => device.hash);
  const keys = [...new Set((owner?.phoneNumbers || []).map((entry) => phoneKey(entry?.number)).filter(Boolean))];
  const or = [{ sourceUserId: userId }];
  if (hashes.length) or.push({ kind: 'device', key: { $in: hashes } });
  if (keys.length) or.push({ kind: 'phone', key: { $in: keys } });
  return AccountBan.find({ active: true, $or: or }).sort({ createdAt: -1 }).limit(100).lean();
}

/**
 * A blocked number is shown: the team can see the account's numbers anyway.
 * A device is shown by its platform only.
 */
function blockLabel(block) {
  if (block.kind === 'phone') return block.key;
  return { ios: 'iPhone', android: 'Android', web: 'الرابط (ويب)' }[block.platform] || 'جهاز';
}

const ROLE_LABEL = Object.freeze({ customer: 'زبون', provider: 'سائق', store: 'متجر' });

function accountView(user) {
  if (!user) return { id: '', name: 'حساب محذوف', publicId: '', role: '', roleLabel: '', status: 'deleted' };
  return {
    id: String(user._id),
    name: user.fullName || '',
    publicId: user.publicId || '',
    role: user.role || '',
    roleLabel: ROLE_LABEL[user.role] || '',
    status: user.deleted ? 'deleted' : (user.status || ''),
  };
}

/**
 * The dashboard's "phones and blocks" section of [userId]'s file: the phones
 * the account was used on (with the other accounts used on each), the active
 * blocks that concern it, and whether it waits for review because of one.
 */
async function accountDevicesView(userId, { timeFormat = '12h' } = {}) {
  const user = await User.findById(userId).select('fullName publicId phoneNumbers reviewHold status role deleted').lean();
  if (!user) return null;
  const devices = await Device.find({ 'users.userId': userId }).sort({ lastSeenAt: -1 }).limit(20).lean();
  const blocks = await blocksConcerning(userId, devices, user);
  const others = new Set();
  devices.forEach((device) => device.users.forEach((entry) => {
    if (String(entry.userId) !== String(userId)) others.add(String(entry.userId));
  }));
  blocks.forEach((block) => others.add(String(block.sourceUserId)));
  (user.reviewHold?.sourceUserIds || []).forEach((id) => others.add(String(id)));
  others.delete(String(userId));
  const accounts = new Map((await User.find({ _id: { $in: [...others] } })
    .select('fullName publicId role status deleted').lean())
    .map((account) => [String(account._id), account]));
  // For a staff member of some governorates the others are there, unnamed.
  const his = await hisHere('account', [...others, userId]);
  const viewOf = (id) => (his(id) || !accounts.has(String(id))
    ? accountView(accounts.get(String(id)))
    : { ...accountView(null), name: NOT_HIS.account, status: '' });
  const blockedHashes = new Set(blocks.filter((block) => block.kind === 'device').map((block) => block.key));

  return {
    reviewHold: user.status === 'pending' && user.reviewHold
      ? {
        atText: formatDateTime(user.reviewHold.at, timeFormat),
        device: user.reviewHold.device === true,
        phone: user.reviewHold.phone === true,
        sources: (user.reviewHold.sourceUserIds || []).map(viewOf),
      }
      : null,
    devices: devices.map((device) => {
      const mine = device.users.find((entry) => String(entry.userId) === String(userId));
      return {
        platform: device.platform || '',
        kind: device.kind,
        firstSeenText: formatDateTime(mine?.firstSeenAt || device.firstSeenAt, timeFormat),
        lastSeenText: formatDateTime(mine?.lastSeenAt || device.lastSeenAt, timeFormat),
        blocked: blockedHashes.has(device.hash),
        otherAccounts: device.users
          .filter((entry) => String(entry.userId) !== String(userId))
          .map((entry) => viewOf(entry.userId)),
      };
    }),
    blocks: blocks.map((block) => ({
      id: String(block._id),
      kind: block.kind,
      label: blockLabel(block),
      fromThisAccount: String(block.sourceUserId) === String(userId),
      source: String(block.sourceUserId) === String(userId) ? accountView({ _id: userId, ...user }) : viewOf(block.sourceUserId),
      reason: his(block.sourceUserId) ? block.reason || '' : '',
      // He may not lift one made for an account that is not his.
      ...(his(block.sourceUserId) ? {} : { locked: true }),
      byName: block.byName || '',
      atText: formatDateTime(block.createdAt, timeFormat),
    })),
  };
}

function resetForTesting() {
  lastNoted.clear();
}

module.exports = {
  UNDER_REVIEW,
  accountDevicesView,
  alertIfBlockedDevice,
  applyAccountBlocks,
  blockAccount,
  blockLabel,
  findBlocks,
  holdRecord,
  liftAccountBlocks,
  liftBlock,
  matchView,
  noteDevices,
  noteDevicesNow,
  resetForTesting,
};
