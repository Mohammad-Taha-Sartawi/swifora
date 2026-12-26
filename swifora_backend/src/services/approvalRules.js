// «شو بده موافقتك» (the owner, 2026-12-24): which actions of the staff need
// the owner's yes each time. It starts with the sensitive kinds of
// services/staffRequests.js. The owner adds any other action a staff member
// can do, or takes one off, and may exempt one trusted staff member from
// chosen ones. A few stay his yes always.
//
// Two ways to ask:
//   a kind of services/staffRequests.js -> asked first; once approved, the
//     staff member does that exact action once;
//   any other action -> the press itself is kept, and the owner's yes runs it
//     (services/permissionRequests.js, services/staffRequestRunner.js).
const StaffRequest = require('../models/StaffRequest');
const { PERMISSION_GROUPS, PERMISSION_LABELS, ROUTE_RULES } = require('./adminPermissions');
const { ownerValue } = require('./ownerSettings');
const { KINDS } = require('./staffRequests');

const KEY = 'staff.approvalRules';
const NEEDS_YES_MESSAGE = 'هالإجراء بده موافقة المدير كل مرة.';

// Money that leaves the platform or a debt that goes away by hand, and the
// email that opens an account: never without the owner.
const LOCKED = Object.freeze({
  commissionReset: 'بيمحي مستحقات على سائق',
  driverDueAdjust: 'بيغيّر دين سائق بالإيد',
  storeAdjust: 'بيغيّر دين متجر بالإيد',
  insuranceCompensate: 'مصاري بتطلع من المنصة',
  insuranceRefund: 'مصاري بترجع لزبون',
  customerRefund: 'مصاري بترجع لزبون',
  driversFreeMonthAll: 'بيوقف عمولة كل السائقين أو بيرجّعها',
  storesFreeMonthAll: 'بيوقف عمولة كل المتاجر أو بيرجّعها',
  customerEmail: 'الإيميل بيفتح الحساب',
  driverEmail: 'الإيميل بيفتح الحساب',
  storeEmail: 'الإيميل بيفتح الحساب',
});

// What the owner's yes could not do for the staff member: a link only the
// one who presses sees, a chat only its holder hands over, and a form that
// is closed.
const NOT_CARRIED = new Set([
  'POST /admin/email-confirmation/message-link/:id',
  'POST /api/chat/admin/lock/:userId/release',
  'POST /admin/drivers/pending/:id',
]);

const ruleId = (rule) => `${rule.method} ${rule.path}`;

function permissionsOfRule({ permission }) {
  if (typeof permission !== 'function') return [permission];
  return [...new Set(['drivers', 'users', 'stores'].map((target) => permission({ target })))];
}

const changing = ROUTE_RULES.filter((rule) => rule.method !== 'GET' && !rule.quiet);

/** Every action a staff member can do: { key, kind, action, permissions, byDefault, locked, rules }. */
const ACTIONS = (() => {
  const byKey = new Map();
  Object.entries(KINDS).forEach(([kind, { label, permission }]) => byKey.set(kind, {
    key: kind, kind, action: label, permissions: [permission], byDefault: true, locked: LOCKED[kind] || '', rules: [],
  }));
  const bySense = new Map();
  for (const rule of changing) {
    const permissions = permissionsOfRule(rule);
    if (!permissions.every((permission) => PERMISSION_LABELS.has(permission)) || NOT_CARRIED.has(ruleId(rule))) continue;
    // Two addresses of the same action (a support reply) are one line, and so
    // is another way to do it (approvalWith: a message sent at a time).
    const sense = `${permissions}|${rule.action}`;
    const action = byKey.get(rule.approval || rule.approvalWith) || bySense.get(sense);
    if (action) {
      action.rules.push(ruleId(rule));
      continue;
    }
    const added = {
      key: ruleId(rule), kind: '', action: rule.approvalName || rule.action, permissions, byDefault: false, locked: '', rules: [ruleId(rule)],
    };
    byKey.set(added.key, added);
    bySense.set(sense, added);
  }
  return byKey;
})();

const BY_RULE = new Map([...ACTIONS.values()].flatMap((action) => action.rules.map((id) => [id, action])));

/** What only the owner does, whatever a staff member is given. */
const OWNER_ONLY = Object.freeze([...new Set(changing.filter((rule) => rule.permission === 'owner').map((rule) => rule.action))]);

/** The keys that need the owner's yes, from what he saved ({ added, removed }). */
function keysOn(saved) {
  const removed = new Set(saved?.removed || []);
  const added = new Set(saved?.added || []);
  return new Set([...ACTIONS.values()]
    .filter((action) => action.locked || (action.byDefault ? !removed.has(action.key) : added.has(action.key)))
    .map((action) => action.key));
}

/** Whether this account needs the owner's yes for [key], by the list as it is now. */
async function onList(admin, key) {
  if (admin.isOwner || !ACTIONS.has(key)) return false;
  const locked = Boolean(ACTIONS.get(key).locked);
  if (!locked && (admin.approvalExempt || []).includes(key)) return false;
  return keysOn(await ownerValue(KEY)).has(key);
}

/** A request that still waits, or was approved and not used yet. */
const live = (now) => ({ $or: [{ status: { $in: ['pending', 'using'] } }, { status: 'approved', approvedUntil: { $gt: now } }] });

/**
 * Whether [kind] needs the owner's yes. One taken off the list while this
 * staff member already asked for it on the same record keeps its rule until
 * that request ends. [matchOf]: reads the record's id, when it is needed.
 */
async function kindNeedsYes(admin, kind, matchOf, now = new Date()) {
  if (await onList(admin, kind)) return true;
  const asked = { adminId: admin.id, kind, ...live(now) };
  if (!await StaffRequest.exists(asked)) return false;
  const match = await matchOf().catch(() => null);
  if (!match) return false;
  return Boolean(await StaffRequest.exists({ ...asked, ...(match.targetId ? { 'target.id': match.targetId } : {}) }));
}

/** The same for an action the owner added: [method] and [path] as pressed. */
async function actionNeedsYes(admin, matched, { method, path }) {
  const action = matched && BY_RULE.get(ruleId(matched.rule));
  if (!action || action.kind || admin.isOwner) return false;
  if (await onList(admin, action.key)) return true;
  return Boolean(await StaffRequest.exists({
    adminId: admin.id, kind: 'action', byRule: true, status: { $in: ['pending', 'using'] }, 'call.method': method, 'call.path': path,
  }));
}

/** The kinds this staff member may do now without asking first. */
async function freeKinds(admin) {
  if (admin.isOwner) return [];
  const free = [];
  for (const { kind } of ACTIONS.values()) {
    // eslint-disable-next-line no-await-in-loop
    if (kind && !await onList(admin, kind)) free.push(kind);
  }
  return free;
}

/** The actions by group, as the permissions are listed: [{ key, label, actions }]. */
function actionGroups() {
  return PERMISSION_GROUPS.map(({ key, label, permissions }) => {
    const own = new Set(permissions.map((permission) => permission.key));
    return { key, label, actions: [...ACTIONS.values()].filter((action) => own.has(action.permissions[0])) };
  }).filter((group) => group.actions.length);
}

module.exports = {
  ACTIONS, KEY, LOCKED, NEEDS_YES_MESSAGE, OWNER_ONLY, actionGroups, actionNeedsYes, freeKinds, keysOn, kindNeedsYes, onList,
};
