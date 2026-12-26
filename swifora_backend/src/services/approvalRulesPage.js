// The owner's page «شو بده موافقتك» (services/approvalRules.js): what it
// shows, and what he saves.
const Admin = require('../models/Admin');
const { adminCan } = require('./adminPermissions');
const { clearWords } = require('./clearWords');
const {
  ACTIONS, KEY, OWNER_ONLY, actionGroups, keysOn,
} = require('./approvalRules');
const { readFresh, saveOwnerValue } = require('./ownerSettings');
const { permissionLabel, permissionsOf } = require('./permissionVersions');

class ApprovalRulesError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const CHANGED = 'القائمة تغيّرت من شاشة ثانية. حدّث الصفحة وجرّب.';
const nameOf = (key) => ACTIONS.get(key).action;
const STAFF = Object.freeze({ role: 'admin', isOwner: { $ne: true }, deleted: { $ne: true } });

/** The exemptions of [staff] that count: a locked or removed one does not. */
const exemptionsOf = (staff, on) => (staff.approvalExempt || []).filter((key) => on.has(key) && !ACTIONS.get(key).locked);

async function rulesPage() {
  const [doc, staff] = await Promise.all([
    readFresh(KEY),
    Admin.find(STAFF).select('fullName permissions permissionsVersion approvalExempt').sort({ fullName: 1 }).lean(),
  ]);
  const on = keysOn(doc?.value);
  return {
    version: doc?.version || 0,
    usual: ![...ACTIONS.values()].some((action) => on.has(action.key) !== action.byDefault)
      && staff.every((one) => !exemptionsOf(one, on).length),
    groups: actionGroups().map(({ key, label, actions }) => ({
      key,
      label,
      actions: actions.map((action) => ({
        key: action.key,
        action: clearWords(action.action),
        // Who can do it: said beside the action, since without the owner's
        // yes everybody who has the permission does it alone.
        permission: action.permissions.map(permissionLabel).join(' / '),
        on: on.has(action.key),
        byDefault: action.byDefault,
        locked: action.locked,
      })),
    })),
    ownerOnly: OWNER_ONLY.map(clearWords),
    staff: staff.map((one) => {
      const account = { isOwner: false, permissions: permissionsOf(one) };
      return {
        id: String(one._id),
        name: one.fullName || '',
        exempt: exemptionsOf(one, on),
        // Only what his permissions let him do can be left to him.
        may: [...on].filter((key) => !ACTIONS.get(key).locked
          && ACTIONS.get(key).permissions.some((permission) => adminCan(account, permission))),
      };
    }),
  };
}

function wantedKeys(sent) {
  if (!Array.isArray(sent) || sent.some((key) => !ACTIONS.has(key))) {
    throw new ApprovalRulesError(400, 'في إجراء مش معروف، أو ما بيتنفّذ بموافقة. حدّث الصفحة وجرّب.');
  }
  return new Set(sent);
}

const said = (key, on) => ({
  field: key, label: clearWords(nameOf(key)), from: on ? 'بدون موافقة' : 'بموافقة المدير كل مرة', to: on ? 'بموافقة المدير كل مرة' : 'بدون موافقة',
});

/** Saves the ticks [on] over the list of [version]; whoever was exempt from one that left it starts again. */
async function saveRules(adminId, { on: sent, version }) {
  const wanted = wantedKeys(sent);
  const doc = await readFresh(KEY);
  if (Number(version) !== (doc?.version || 0)) throw new ApprovalRulesError(409, CHANGED, 'SETTING_CHANGED');
  const actions = [...ACTIONS.values()].filter((action) => !action.locked);
  const next = {
    added: actions.filter((action) => !action.byDefault && wanted.has(action.key)).map((action) => action.key),
    removed: actions.filter((action) => action.byDefault && !wanted.has(action.key)).map((action) => action.key),
  };
  const before = keysOn(doc?.value);
  const after = keysOn(next);
  const changes = actions.filter(({ key }) => before.has(key) !== after.has(key)).map(({ key }) => said(key, after.has(key)));
  if (!changes.length) return { changes, message: 'ما تغيّر إشي.' };
  if (!await saveOwnerValue(KEY, next, { version: doc?.version || 0, adminId })) throw new ApprovalRulesError(409, CHANGED, 'SETTING_CHANGED');
  const left = actions.filter(({ key }) => !after.has(key)).map(({ key }) => key);
  await Admin.updateMany({ approvalExempt: { $in: left } }, { $pull: { approvalExempt: { $in: left } } });
  return { changes, message: `شو بده موافقتك: ${changes.map(({ label, to }) => `${label}: ${to}`).join('، ')}.` };
}

/** Back to how it came: the first list, and nobody exempt. */
async function resetRules(adminId, { version }) {
  const saved = await saveRules(adminId, { on: [...ACTIONS.values()].filter((action) => action.byDefault).map((action) => action.key), version });
  const exempt = await Admin.updateMany({ 'approvalExempt.0': { $exists: true } }, { $set: { approvalExempt: [] } });
  if (!saved.changes.length && !exempt.modifiedCount) return saved;
  return { changes: saved.changes, message: 'رجعت القائمة للعادي، وما في موظف مستثنى.' };
}

/** What this staff member does without asking, [exempt], over what the page showed ([seen]). */
async function saveExemptions(staffId, { exempt: sent, seen }) {
  const wanted = wantedKeys(sent);
  const on = keysOn((await readFresh(KEY))?.value);
  const staff = await Admin.findOne({ ...STAFF, _id: staffId }).select('fullName approvalExempt').lean();
  if (!staff) throw new ApprovalRulesError(404, 'الموظف غير موجود.');
  const refused = [...wanted].find((key) => ACTIONS.get(key).locked);
  if (refused) throw new ApprovalRulesError(400, `«${nameOf(refused)}» دايماً بموافقتك، وما بينستثنى منه حدا.`);
  if ([...wanted].some((key) => !on.has(key))) throw new ApprovalRulesError(409, CHANGED, 'SETTING_CHANGED');
  const before = exemptionsOf(staff, on);
  if (!Array.isArray(seen) || [...seen].sort().join() !== [...before].sort().join()) throw new ApprovalRulesError(409, CHANGED, 'SETTING_CHANGED');
  const next = [...wanted];
  const changes = [...on].filter((key) => before.includes(key) !== wanted.has(key)).map((key) => said(key, !wanted.has(key)));
  if (!changes.length) return { changes, message: 'ما تغيّر إشي.' };
  const saved = await Admin.updateOne(
    { ...STAFF, _id: staff._id, ...(staff.approvalExempt?.length ? { approvalExempt: staff.approvalExempt } : { 'approvalExempt.0': { $exists: false } }) },
    { $set: { approvalExempt: next } },
  );
  if (!saved.matchedCount) throw new ApprovalRulesError(409, CHANGED, 'SETTING_CHANGED');
  return { changes, message: `${staff.fullName}: ${changes.map(({ label, to }) => `${label}: ${to}`).join('، ')}.` };
}

module.exports = {
  ApprovalRulesError, resetRules, rulesPage, saveExemptions, saveRules,
};
