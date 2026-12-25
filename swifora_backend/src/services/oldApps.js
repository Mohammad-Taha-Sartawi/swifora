// «مين لسا على نسخة قديمة» in the dashboard: each account against the newest
// app build of its phone. An account with several phones is judged by the one
// it used last. What a phone runs is what it said with its notification
// address (models/PushToken.js): an app from before the number was sent has
// none, so it is old; an account with no phone on record is unknown.
const AppUpdateNotice = require('../models/AppUpdateNotice');
const PushToken = require('../models/PushToken');
const Store = require('../models/Store');
const User = require('../models/User');
const { PLATFORMS } = require('./appUpdates');
const { pageInfo } = require('./listPage');
const { readWhole } = require('./placeScope');

const ROLES = Object.freeze(['customer', 'provider', 'store']);

/** The newest build of each platform: announced in an update notice, or already on a phone. */
async function newestBuilds() {
  const builds = {};
  for (const platform of PLATFORMS) {
    const [notice, phone] = await Promise.all([
      AppUpdateNotice.findOne({ platform, withdrawnAt: null }).sort({ versionCode: -1 }).select('versionCode').lean(),
      // On anybody's phone: the build only.
      readWhole(['PushToken'], () => PushToken.findOne({ platform, appBuild: { $ne: null } }).sort({ appBuild: -1 }).select('appBuild').lean()),
    ]);
    builds[platform] = Math.max(notice?.versionCode || 0, phone?.appBuild || 0) || null;
  }
  return builds;
}

/** 'old', 'new' or 'unknown' for the phone used last ([token] may be missing). */
function appState(token, builds) {
  if (!token || !PLATFORMS.includes(token.platform) || !builds[token.platform]) return 'unknown';
  return token.appBuild && token.appBuild >= builds[token.platform] ? 'new' : 'old';
}

/** The phone each account used last: user id -> token. A browser is no phone. */
async function lastPhones() {
  const rows = await PushToken.aggregate([
    { $match: { platform: { $in: PLATFORMS } } },
    { $sort: { updatedAt: -1, _id: -1 } },
    { $group: { _id: '$userId', platform: { $first: '$platform' }, appBuild: { $first: '$appBuild' }, updatedAt: { $first: '$updatedAt' } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row]));
}

/**
 * { counts, rows, ...paging }: how many accounts of each role are up to
 * date, old or unknown, and one page of the old ones of [roles] (the last
 * seen first). Demo accounts, frozen and deleted ones are left out.
 */
async function oldAppsPage({ builds, roles, paging }) {
  const [accounts, phones] = await Promise.all([
    User.find({ role: { $in: ROLES }, status: 'active', deleted: { $ne: true }, demoKitId: null }).select('role').lean(),
    lastPhones(),
  ]);
  const counts = Object.fromEntries(ROLES.map((role) => [role, { new: 0, old: 0, unknown: 0 }]));
  const old = [];
  for (const account of accounts) {
    const phone = phones.get(String(account._id));
    const state = appState(phone, builds);
    counts[account.role][state] += 1;
    if (state === 'old' && roles.includes(account.role)) old.push({ id: account._id, phone });
  }
  old.sort((a, b) => new Date(b.phone.updatedAt || 0) - new Date(a.phone.updatedAt || 0) || String(a.id).localeCompare(String(b.id)));
  const page = old.slice(paging.skip, paging.skip + paging.pageSize);
  return { counts, rows: await namedRows(page), ...pageInfo(old.length, paging) };
}

async function namedRows(page) {
  const ids = page.map((row) => row.id);
  const [users, stores] = await Promise.all([
    User.find({ _id: { $in: ids } }).select('fullName name publicId role').lean(),
    Store.find({ userId: { $in: ids } }).select('userId name').lean(),
  ]);
  const byId = new Map(users.map((user) => [String(user._id), user]));
  const storeOf = new Map(stores.map((store) => [String(store.userId), store]));
  return page.filter((row) => byId.has(String(row.id))).map(({ id, phone }) => {
    const user = byId.get(String(id));
    const store = storeOf.get(String(id));
    return {
      id: String(id),
      // What its file opens by: a store's file is kept by the store's own id.
      fileId: String(store?._id || id),
      role: user.role,
      name: store?.name || user.fullName || user.name || '',
      publicId: user.publicId || '',
      platform: phone.platform,
      build: phone.appBuild || null,
      lastSeen: phone.updatedAt || null,
    };
  });
}

module.exports = { ROLES, appState, newestBuilds, oldAppsPage };
