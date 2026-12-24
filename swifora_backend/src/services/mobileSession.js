const {
  isMobileRole,
} = require('../middleware/mobileRole');
const { governorateKey } = require('./registrationLocation');
const { primaryPhoneOf } = require('./phoneNumbers');
const { emailStateFields } = require('./oldAccountsEmail');

function isActiveMobileAccount(
  user,
  expectedRole,
) {
  if (!user || !isMobileRole(user.role)) {
    return false;
  }

  if (
    expectedRole
    && user.role !== expectedRole
  ) {
    return false;
  }

  return user.deleted !== true
    && user.status === 'active';
}

/** Why the team forbids him to work outside his governorate; nothing for everyone else. */
function outsideState(user) {
  return user.outsideBan?.at ? { crossGovernorateForbidden: user.outsideBan.reason || '' } : {};
}

function publicMobileUser(user) {
  return {
    id:
      user._id?.toString?.()
      || user.id?.toString?.()
      || '',
    fullName: user.fullName || '',
    email: user.email || '',
    phone: primaryPhoneOf(user),
    role: user.role || '',
    area: user.area || '',
    governorate: governorateKey(user) || user.governorate || '',
    governorateLevel: user.governorateLevel === true,
    publicId: user.publicId || '',
    // The blue "verified account" badge (granted by an admin).
    accountVerified: user.accountVerified === true,
    // The driver receives orders while in other governorates.
    crossGovernorateOptIn: user.crossGovernorateOptIn === true,
    ...outsideState(user),
    // The driver's vehicle (services/vehicleMatch.js): a private car is
    // warned before pricing a people order.
    vehicleType: user.vehicleType || '',
    // The app's tour was finished or skipped (shown once per account).
    appTourSeen: Boolean(user.appTourSeenAt),
    // One of a «حساب عرض» kit's accounts: the app shows the switch bar.
    demo: Boolean(user.demoKitId),
    // Signed up but has not opened the email's link yet: may only browse
    // (services/emailVerification.js); an old account is asked kindly, then
    // the same from the owner's day (services/oldAccountsEmail.js).
    ...emailStateFields(user),
  };
}

function mobileSessionVersion(
  userOrVersion,
) {
  const value =
    userOrVersion
    && typeof userOrVersion === 'object'
      ? userOrVersion.sessionVersion
      : userOrVersion;

  // Existing database documents created before STARS-016
  // do not physically contain this property.
  if (value === undefined) {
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

function tokenMobileSessionVersion(
  value,
) {
  // Existing JWTs issued before STARS-016 carry no claim.
  if (value === undefined) {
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

function mobileSessionVersionMatches(
  user,
  tokenVersion,
) {
  const persisted =
    mobileSessionVersion(user);

  const supplied =
    tokenMobileSessionVersion(
      tokenVersion,
    );

  return persisted !== null
    && supplied !== null
    && persisted === supplied;
}

function mobileSessionRotationFilter(
  user,
) {
  const current =
    mobileSessionVersion(user);

  if (
    current === null
    || current >= Number.MAX_SAFE_INTEGER
  ) {
    return null;
  }

  if (current === 0) {
    return {
      $or: [
        {
          sessionVersion: 0,
        },
        {
          sessionVersion: {
            $exists: false,
          },
        },
      ],
    };
  }

  return {
    sessionVersion: current,
  };
}

module.exports = {
  isActiveMobileAccount,
  outsideState,
  publicMobileUser,
  mobileSessionVersion,
  tokenMobileSessionVersion,
  mobileSessionVersionMatches,
  mobileSessionRotationFilter,
};
