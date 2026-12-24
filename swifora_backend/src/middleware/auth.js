const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { noteDriverSeen } = require('../services/driverPresence');
const { requestDevice } = require('../services/deviceIdentity');
const { inactiveAccountMessage, inactiveAccountState } = require('../services/accountFreeze');
const { settleTimedFreeze } = require('../services/timedFreeze');
const { noteDevicesNow } = require('../services/accountBans');
const {
  loadSecurityConfig,
} = require('../config');
const {
  isMobileRole,
} = require('./mobileRole');
const {
  isActiveMobileAccount,
  mobileSessionVersionMatches,
} = require('../services/mobileSession');
const {
  NOT_VERIFIED,
  emailVerificationPending,
  isAllowedWhileUnverified,
} = require('../services/emailVerification');
const {
  oldAccountMustConfirm,
  refreshOldAccountsEmail,
} = require('../services/oldAccountsEmail');

const JWT_SECRET =
  loadSecurityConfig().jwtSecret;

function rejectInvalidSession(
  res,
  code = 'SESSION_INVALID',
) {
  return res.status(401).json({
    error: 'Invalid session',
    code,
  });
}

function createAuthMiddleware({
  UserModel = User,
  jwtSecret = JWT_SECRET,
} = {}) {
  return async (req, res, next) => {
    const header =
      req.header('Authorization') || '';

    const match =
      /^Bearer\s+(.+)$/i.exec(header);

    const token =
      match?.[1]?.trim();

    if (!token) {
      return res.status(401).json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED',
      });
    }

    let decoded;

    try {
      decoded =
        jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    } catch (err) {
      return rejectInvalidSession(
        res,
        err?.name === 'TokenExpiredError'
          ? 'TOKEN_EXPIRED'
          : 'SESSION_INVALID',
      );
    }

    if (
      !decoded?.id
      || !mongoose.isValidObjectId(
        decoded.id,
      )
      || !isMobileRole(decoded.role)
    ) {
      return rejectInvalidSession(res);
    }

    let user;

    try {
      user = await UserModel.findById(
        decoded.id,
        'fullName email phoneNumbers role area governorate governorateLevel publicId status deleted sessionVersion mustChangePassword blockedUntil offerCooldownUntil accountVerified crossGovernorateOptIn lastSeenAt verified emailVerificationRequired googleId appleId demoKitId vehicleType freezeReason frozenUntil reviewHold licenseExpiresOn partialStops outsideBan papersDue.frozenAt',
      );
      // Frozen for some days that are over: open again from this request.
      user = await settleTimedFreeze(user, { UserModel });
    } catch (err) {
      return next(err);
    }

    if (
      !user
      || user.role !== decoded.role
    ) {
      return rejectInvalidSession(res);
    }

    // Before the session's version: freezing an account ends its sessions
    // too, and the app must say why (as sign-in does), not «sign in again».
    if (
      !isActiveMobileAccount(
        user,
        decoded.role,
      )
    ) {
      return res.status(403).json({
        error: inactiveAccountMessage(user),
        code: 'ACCOUNT_INACTIVE',
        state: inactiveAccountState(user),
      });
    }

      if (
        !mobileSessionVersionMatches(
          user,
          decoded.sessionVersion,
        )
      ) {
        return rejectInvalidSession(res);
      }

    if (user.mustChangePassword === true) {
      const baseUrl = req.baseUrl || '';
      const path = req.path || '';
      const isPasswordChange =
        req.method === 'PUT'
        && baseUrl.endsWith('/users')
        && path === '/password';
      const isSessionCheck =
        req.method === 'GET'
        && baseUrl.endsWith('/auth')
        && path === '/me';

      if (!isPasswordChange && !isSessionCheck) {
        return res.status(403).json({
          error: 'Password change required',
          code: 'PASSWORD_CHANGE_REQUIRED',
        });
      }
    }

    // A new account whose email is not confirmed yet only browses
    // (services/emailVerification.js), and so does an old one once the
    // owner's day has come (services/oldAccountsEmail.js).
    refreshOldAccountsEmail();
    if (
      (emailVerificationPending(user) || oldAccountMustConfirm(user))
      && !isAllowedWhileUnverified(req)
    ) {
      return res.status(403).json(NOT_VERIFIED);
    }

    req.userId =
      user._id.toString();

    req.userRole = user.role;
    req.authUser = user;
    // A driver using the app is around (counts as available for 24 hours).
    noteDriverSeen(user, { UserModel });
    // The phone in use, for blocking it if the account is frozen
    // (services/accountBans.js): every few hours at most, never waited on.
    noteDevicesNow(user, requestDevice(req));

    return next();
  };
}

const auth = createAuthMiddleware();

module.exports = auth;
module.exports.createAuthMiddleware =
  createAuthMiddleware;
