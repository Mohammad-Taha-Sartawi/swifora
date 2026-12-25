// What the dashboard's page knows of whoever opened it (views/admin/index.ejs):
// the page hides the rest, and the server refuses it anyway
// (middleware/requireAdminPermission.js).
const { ROUTE_RULES } = require('./adminPermissions');
const { VIEW_PERMISSIONS } = require('./permissionRequests');
const { onlyForAll } = require('./routePlaces');
const { limitOf } = require('./staffPlaces');

// What is for the whole platform only (its settings, the ads…): no staff
// member of some governorates has it, and asking the owner does not give it.
const WHOLE_PLATFORM_PERMISSIONS = Object.freeze([...new Set(ROUTE_RULES.map((rule) => rule.permission))]
  .filter((permission) => typeof permission === 'string' && permission !== 'owner' && onlyForAll(permission, ROUTE_RULES)));

function dashboardAccount(admin) {
  const limit = limitOf(admin);
  const his = (permission) => limit === null || !WHOLE_PLATFORM_PERMISSIONS.includes(permission);
  return {
    // Whose support conversation it is (js/support-lock.js).
    id: admin?.id ? String(admin.id) : '',
    fullName: admin?.fullName || '',
    isOwner: admin?.isOwner === true,
    // [] is «كل المحافظات».
    governorates: limit || [],
    permissions: (admin?.permissions || []).filter(his),
    // What a staff member may ask the owner to see (permissionRequests.js).
    viewPermissions: VIEW_PERMISSIONS.filter(his),
    notForHim: limit === null ? [] : WHOLE_PLATFORM_PERMISSIONS,
    mustChangePassword: admin?.mustChangePassword === true,
    mustSetupTwoFactor: admin?.mustSetupTwoFactor === true,
  };
}

module.exports = { WHOLE_PLATFORM_PERMISSIONS, dashboardAccount };
