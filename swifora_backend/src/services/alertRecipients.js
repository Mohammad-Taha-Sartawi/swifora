// Who gets a staff alert: the one place it is decided, used by every alert
// the server sends to the dashboards' phones and computers
// (services/adminAlerts.js notifyAdmins). An account hears of [kind] when
//   - its permissions show that section,
//   - it is not outside its hours in the dashboard (staffWorkTime.js),
//   - the owner did not turn that kind off for it, and
//   - it is not in its quiet hours.
// Nothing written: every kind its permissions allow, at any hour, as before.
// The bell list and the numbers in the dashboard are never affected.
const Admin = require('../models/Admin');
const { adminCan } = require('./adminPermissions');
const { permissionsOf } = require('./permissionVersions');
const { isWithinHours } = require('./storeHours');
const { outsideWork } = require('./staffWorkTime');

// The server filling up or a backup that failed, and somebody changing the
// owner's password: these ring in the owner's quiet hours too, unless he
// says otherwise on purpose, and turning one off asks him again.
const CRITICAL_KINDS = Object.freeze(['server-health', 'backup', 'password-reset']);

/** Whether [now] is in the quiet hours { from, to } (Palestine, over midnight allowed). */
function isQuiet(quietHours, now = new Date()) {
  if (!quietHours) return false;
  const { from, to } = quietHours;
  return isWithinHours(Array.from({ length: 7 }, () => [{ from, to }]), now);
}

/** Whether [kind], which needs [permission], rings for [admin] at [now]. */
function hears(admin, kind, permission, now = new Date()) {
  if (!adminCan({ isOwner: admin.isOwner === true, permissions: permissionsOf(admin) }, permission)) return false;
  // «تجربة التنبيه»: pressed by the person who waits for it.
  if (kind === 'test') return true;
  if (outsideWork(admin, now)) return false;
  if ((admin.alertsOff || []).includes(kind)) return false;
  if (!isQuiet(admin.quietHours, now)) return true;
  return admin.isOwner === true && CRITICAL_KINDS.includes(kind) && admin.quietHours.critical !== true;
}

/** The accounts [kind] goes to now; [adminId]: only that one, if it hears it. */
async function recipientsOf(kind, permission, { adminId = null, now = new Date() } = {}) {
  const who = { role: 'admin', status: 'active', deleted: { $ne: true } };
  if (adminId) who._id = adminId;
  const admins = await Admin.find(who)
    .select('_id sessionVersion isOwner permissions permissionsVersion governorates workHours lastWorkDay alertsOff quietHours')
    .lean();
  return admins.filter((admin) => hears(admin, kind, permission, now));
}

module.exports = { CRITICAL_KINDS, hears, isQuiet, recipientsOf };
