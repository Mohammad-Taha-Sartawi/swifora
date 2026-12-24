// «المجمّدين والمحظورين» (the owner, 2026-12-24): everybody the platform stops
// from something, in one list: frozen by the team (open, or for some days),
// frozen for unpaid dues, a blocked number or phone, one thing stopped
// (services/partialStops.js) and a licence that ran out. One row per stop, so
// a store frozen both ways shows twice, each with its own why and since when.
//
// Each source reads only what it stops, through its own small index
// (models/User.js, Store.js, AccountBan.js), a few fields each. The newest
// first is across all of them, so they are put in order here; then only the
// rows of the page get their names. Demo accounts and deleted ones are left
// out, but a block a deleted account left behind still holds, so it shows.
//
// [seesMoney]: without it, «ما دفع» is never said: the row says only that the
// service is stopped, under a kind of its own; and a reason the team wrote
// about money says only that.
const AccountActivity = require('../models/AccountActivity');
const AccountBan = require('../models/AccountBan');
const Admin = require('../models/Admin');
const Store = require('../models/Store');
const User = require('../models/User');
const { blockLabel } = require('./accountBans');
const { looseNamePattern, phoneCore, searchConditions } = require('./accountSearch');
const { dayEnd } = require('./displayTime');
const { dayText, expiredLicenceFilter } = require('./driverLicence');
const { pageInfo } = require('./listPage');
const { reasonForStaff } = require('./moneyVisibility');
const { STOPS, STOP_KEYS, activeStop } = require('./partialStops');
const { primaryPhoneOf } = require('./phoneNumbers');

const ROLES = Object.freeze({ provider: 'drivers.view', customer: 'users.view', store: 'stores.view' });
// What the page filters by. 'held' is 'dues' for who may not see money.
const KINDS = Object.freeze(['open', 'timed', 'dues', 'held', 'blocked', 'partial', 'licence', 'papers']);
const REAL = Object.freeze({ deleted: { $ne: true }, demoKitId: null });
const FROZEN = Object.freeze({ $gt: 'active', $lt: 'pending' });
const EVER = new Date(0);
const AUTOMATIC = 'تلقائي';
const STATUS_CHANGED = 'account_status_changed';

const row = (userId, role, kind, since, fields) => ({ userId: String(userId), role, kind, since: since || null, ...fields });

/** The last time each account's state changed, from its statement: id -> { at, by, adminId }. */
async function lastStatusChanges(ids) {
  if (ids.length === 0) return new Map();
  const of = (field) => AccountActivity.aggregate([
    { $match: { [field]: { $in: ids }, type: STATUS_CHANGED } },
    { $sort: { at: -1 } },
    { $group: { _id: `$${field}`, at: { $first: '$at' }, by: { $first: '$by' }, adminId: { $first: '$adminId' } } },
  ]);
  const found = (await Promise.all([of('customerId'), of('providerId')])).flat();
  return new Map(found.map((change) => [String(change._id), change]));
}

/** Frozen by the team, or by itself for store orders left at the door. */
async function frozenRows(roles, now) {
  const users = await User.find({ status: FROZEN, role: { $in: roles }, ...REAL })
    .select('role freezeReason frozenByStaffAt frozenUntil frozenByName').lean();
  // Over already: the round of services/timedFreeze.js opens it in a moment.
  const frozen = users.filter((user) => !user.frozenUntil || user.frozenUntil > now);
  // Without a name (a freeze from before it was kept, or one the platform
  // made itself), the statement knows when and who.
  const story = await lastStatusChanges(frozen.filter((user) => !user.frozenByName).map((user) => user._id));
  return frozen.map((user) => {
    const change = story.get(String(user._id));
    return row(user._id, user.role, user.frozenUntil ? 'timed' : 'open', user.frozenByStaffAt || change?.at, {
      until: user.frozenUntil || null,
      why: user.freezeReason || '',
      by: user.frozenByName || (change?.by === 'system' ? AUTOMATIC : ''),
      adminId: user.frozenByName ? null : change?.adminId || null,
    });
  });
}

/** Frozen for what they owe the platform. */
async function duesRows(roles, seesMoney) {
  const [drivers, stores] = await Promise.all([
    roles.includes('provider')
      ? User.find({ 'commissionBilling.frozenAt': { $gt: EVER }, role: 'provider', ...REAL }).select('commissionBilling.frozenAt').lean()
      : [],
    roles.includes('store')
      ? Store.find({ 'billing.frozenAt': { $gt: EVER } }).select('userId billing.frozenAt').lean()
      : [],
  ]);
  const owners = new Set((stores.length
    ? await User.find({ _id: { $in: stores.map((store) => store.userId) }, ...REAL }).select('_id').lean()
    : []).map((user) => String(user._id)));
  const [kind, why] = seesMoney ? ['dues', 'ما دفع المستحق عليه للمنصة'] : ['held', 'خدمته موقوفة: اسأل المدير'];
  const by = AUTOMATIC;
  return [
    ...drivers.map((user) => row(user._id, 'provider', kind, user.commissionBilling.frozenAt, { why, by })),
    ...stores.filter((store) => owners.has(String(store.userId)))
      .map((store) => row(store.userId, 'store', kind, store.billing.frozenAt, { why, by })),
  ];
}

/** One thing alone: the chat, the ratings, or orders outside his governorate. */
async function partialRows(roles, now) {
  const perThing = await Promise.all(STOP_KEYS.map(async (what) => {
    const users = await User.find({ [`partialStops.${what}.at`]: { $exists: true }, role: { $in: roles }, ...REAL })
      .select('role partialStops').lean();
    return users.filter((user) => activeStop(user, what, now)).map((user) => {
      const stop = user.partialStops[what];
      return row(user._id, user.role, 'partial', stop.at, {
        what: STOPS[what].name, until: stop.until || null, why: stop.reason, by: stop.byName,
      });
    });
  }));
  // Orders outside his governorate, forbidden to a driver (services/outsideGovernorate.js).
  const outside = roles.includes('provider')
    ? await User.find({ 'outsideBan.at': { $exists: true }, role: 'provider', ...REAL }).select('outsideBan').lean()
    : [];
  return [...perThing.flat(), ...outside.map(({ _id, outsideBan: ban }) => row(_id, 'provider', 'partial', ban.at, {
    what: 'الطلبات برّا محافظته', until: null, why: ban.reason, by: ban.byName,
  }))];
}

/** Drivers whose licence ran out: since the day after its last. */
async function licenceRows(roles, now) {
  if (!roles.includes('provider')) return [];
  const users = await User.find({ ...expiredLicenceFilter(now), role: 'provider', ...REAL }).select('licenseExpiresOn').lean();
  return users.map((user) => row(user._id, 'provider', 'licence', dayEnd(user.licenseExpiresOn), {
    why: `رخصته خلصت يوم ${dayText(user.licenseExpiresOn)}`, by: AUTOMATIC,
  }));
}

/** Drivers whose day for missing papers is over (services/papersDue.js). */
async function papersRows(roles) {
  if (!roles.includes('provider')) return [];
  const users = await User.find({ 'papersDue.frozenAt': { $gt: EVER }, role: 'provider', ...REAL }).select('papersDue').lean();
  return users.map(({ _id, papersDue: due }) => row(_id, 'provider', 'papers', due.frozenAt, {
    why: `ناقصه وثائق، وكان آخر يوم ${dayText(due.day)}`, by: due.byName || AUTOMATIC,
  }));
}

/** The blocked numbers and phones, together for the account they came from. */
async function blockedRows(roles) {
  const blocks = await AccountBan.find({ active: true, kind: { $in: AccountBan.KINDS }, sourceRole: { $in: roles } })
    .select('kind key platform sourceUserId sourceRole reason byName createdAt').sort({ createdAt: -1 }).lean();
  const bySource = new Map();
  for (const block of blocks) {
    const id = String(block.sourceUserId);
    if (!bySource.has(id)) bySource.set(id, []);
    bySource.get(id).push(block);
  }
  const demo = new Set((bySource.size
    ? await User.find({ _id: { $in: [...bySource.keys()] }, demoKitId: { $ne: null } }).select('_id').lean()
    : []).map((user) => String(user._id)));
  return [...bySource].filter(([id]) => !demo.has(id)).map(([id, list]) => row(id, list[0].sourceRole, 'blocked', list[0].createdAt, {
    why: list[0].reason,
    by: list[0].byName,
    blocks: list.map((block) => ({ kind: block.kind, label: blockLabel(block) })),
  }));
}

/** The accounts of [rows] that [search] finds, by name, ID, number, store name or a blocked number. */
async function matching(rows, search) {
  const conditions = await searchConditions(search);
  if (!conditions) return rows;
  const ids = [...new Set(rows.map((item) => item.userId))];
  const [users, stores] = await Promise.all([
    User.find({ $and: [{ _id: { $in: ids } }, conditions.any] }).select('_id').lean(),
    conditions.byId ? [] : Store.find({ userId: { $in: ids }, name: { $regex: looseNamePattern(search.trim()), $options: 'i' } }).select('userId').lean(),
  ]);
  const found = new Set([...users.map((user) => String(user._id)), ...stores.map((store) => String(store.userId))]);
  // An ID finds its account alone, as everywhere (accountSearch.js).
  const digits = conditions.byId ? '' : phoneCore(search);
  const number = /^\d{4,}$/.test(digits);
  return rows.filter((item) => found.has(item.userId)
    || (number && item.blocks?.some((block) => block.kind === 'phone' && block.label.includes(digits))));
}

const newestFirst = (a, b) => (b.since ? new Date(b.since).getTime() : 0) - (a.since ? new Date(a.since).getTime() : 0)
  || a.userId.localeCompare(b.userId)
  || a.kind.localeCompare(b.kind);

/** The page's rows with their names, IDs and what their files open by. */
async function named(rows) {
  const ids = [...new Set(rows.map((item) => item.userId))];
  const adminIds = [...new Set(rows.filter((item) => !item.by && item.adminId).map((item) => String(item.adminId)))];
  const [users, stores, admins] = await Promise.all([
    User.find({ _id: { $in: ids }, deleted: { $ne: true } }).select('fullName name publicId phoneNumbers phone').lean(),
    Store.find({ userId: { $in: ids } }).select('userId name').lean(),
    adminIds.length ? Admin.find({ _id: { $in: adminIds } }).select('fullName email').lean() : [],
  ]);
  const byId = new Map(users.map((user) => [String(user._id), user]));
  const storeOf = new Map(stores.map((store) => [String(store.userId), store]));
  const adminOf = new Map(admins.map((admin) => [String(admin._id), admin.fullName || admin.email || '']));
  return rows.map(({ userId, adminId, ...item }) => {
    const user = byId.get(userId);
    const store = storeOf.get(userId);
    return {
      ...item,
      by: item.by || adminOf.get(String(adminId)) || '',
      name: user ? store?.name || user.fullName || user.name || '' : '',
      publicId: user?.publicId || '',
      phone: user ? primaryPhoneOf(user) : '',
      // '' when its account is gone: nothing to open.
      fileId: !user || (item.role === 'store' && !store) ? '' : String(store?._id || userId),
    };
  });
}

/**
 * One page: { rows, counts, ...paging }. [roles]: the kinds of accounts this
 * staff member may see (and asked for); [kind]: one of KINDS or '' for all;
 * counts: how many rows of each kind [roles] and [search] leave.
 */
async function stoppedAccountsPage({ roles, kind = '', search = '', seesMoney = false, paging, now = new Date() }) {
  const all = (await Promise.all([
    frozenRows(roles, now),
    duesRows(roles, seesMoney),
    partialRows(roles, now),
    licenceRows(roles, now),
    papersRows(roles),
    blockedRows(roles),
  ])).flat();
  const found = search ? await matching(all, search) : all;
  const counts = { all: found.length };
  for (const item of found) counts[item.kind] = (counts[item.kind] || 0) + 1;
  const wanted = (kind ? found.filter((item) => item.kind === kind) : found).sort(newestFirst);
  return {
    rows: (await named(wanted.slice(paging.skip, paging.skip + paging.pageSize)))
      .map((item) => ({ ...item, why: reasonForStaff(item.why, seesMoney) })),
    counts,
    ...pageInfo(wanted.length, paging),
  };
}

module.exports = { KINDS, ROLES, stoppedAccountsPage };
