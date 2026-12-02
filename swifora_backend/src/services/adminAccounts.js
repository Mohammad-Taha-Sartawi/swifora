function adminSessionVersion(value) {
  if (value === undefined || value === null) {
    return 0;
  }

  if (
    !Number.isSafeInteger(value)
    || value < 0
  ) {
    return null;
  }

  return value;
}

function isActiveAdminAccount(admin) {
  return Boolean(
    admin
    && admin.role === 'admin'
    && admin.status === 'active'
    && admin.deleted !== true,
  );
}

function adminSessionVersionMatches(
  admin,
  sessionVersion,
) {
  const persisted = adminSessionVersion(
    admin?.sessionVersion,
  );
  const supplied = adminSessionVersion(
    sessionVersion,
  );

  return persisted !== null
    && supplied !== null
    && persisted === supplied;
}

/**
 * Whether every dashboard account must use two-factor sign-in. On in
 * production; ADMIN_REQUIRE_2FA=on|off overrides it (tests, emergencies).
 */
function adminTwoFactorRequired(env = process.env) {
  const value = String(env.ADMIN_REQUIRE_2FA || '').trim().toLowerCase();
  if (['on', 'true', '1', 'yes'].includes(value)) return true;
  if (['off', 'false', '0', 'no'].includes(value)) return false;
  return env.NODE_ENV === 'production';
}

/** An account that still has to turn on two-factor sign-in. */
function mustSetupTwoFactor(admin, env = process.env) {
  return adminTwoFactorRequired(env) && admin?.adminTotpEnabled !== true;
}

module.exports = {
  adminTwoFactorRequired,
  mustSetupTwoFactor,
  adminSessionVersion,
  isActiveAdminAccount,
  adminSessionVersionMatches,
};
