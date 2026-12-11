// 'store': a store's account (the stores feature, docs/stores/requirements.md).
const MOBILE_ROLES = Object.freeze(['customer', 'provider', 'store']);

const isMobileRole = (role) => MOBILE_ROLES.includes(role);

module.exports = { MOBILE_ROLES, isMobileRole };