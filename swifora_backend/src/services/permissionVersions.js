// Wide permissions split into two (2026-12-24): one tick opened two things
// of very different weight, such as giving a deleted account back and
// wiping it for good. A staff account keeps the version its ticks were
// written under. Ticks from before a split are read with both halves, so
// whoever could do something yesterday can do it today; the stored list is
// not touched until the owner saves the account again, and then holds
// exactly what is ticked.
const { PERMISSION_LABELS, normalizePermissions } = require('./adminPermissions');

const PERMISSIONS_VERSION = 2;

// version -> { a permission as it was: what it stands for since }.
const SPLITS = Object.freeze({
  2: Object.freeze({
    'deletedAccounts.manage': ['deletedAccounts.restore', 'deletedAccounts.purge'],
    'orders.view': ['orders.view', 'orders.chat'],
    'stores.view': ['stores.view', 'stores.chat'],
    'stores.status': ['stores.status', 'stores.close'],
    'chat.resolve': ['chat.resolve', 'chat.resolveAll'],
    'deletionRequests.approve': ['deletionRequests.approve', 'deletionRequests.decline'],
    'broadcast.drivers': ['broadcast.drivers', 'broadcast.oneDriver'],
    'broadcast.users': ['broadcast.users', 'broadcast.oneUser'],
    'broadcast.stores': ['broadcast.stores', 'broadcast.oneStore'],
    'commissions.settings': ['commissions.settings', 'settings.company'],
    'settings.maintenance': ['settings.maintenance', 'settings.pause'],
    'settings.emailConfirmation': ['settings.emailConfirmation', 'settings.emailLink'],
  }),
});

// Names that are gone, as older requests and log lines still hold them.
const OLD_LABELS = Object.freeze({
  'deletedAccounts.manage': 'استرجاع حساب محذوف أو حذفه نهائياً',
});

/** [list], written under [version] (none: before the first split), in today's permissions. */
function expandPermissions(list, version) {
  let keys = Array.isArray(list) ? list.map(String) : [];
  for (let next = (Number(version) || 1) + 1; next <= PERMISSIONS_VERSION; next += 1) {
    keys = keys.flatMap((key) => (Object.hasOwn(SPLITS[next], key) ? SPLITS[next][key] : [key]));
  }
  return normalizePermissions(keys);
}

/** What a dashboard account ([admin], from the database) may do today. */
function permissionsOf(admin) {
  return expandPermissions(admin?.permissions, admin?.permissionsVersion);
}

function permissionLabel(key) {
  return PERMISSION_LABELS.get(key) || OLD_LABELS[key] || '';
}

module.exports = {
  PERMISSIONS_VERSION, SPLITS, expandPermissions, permissionLabel, permissionsOf,
};
