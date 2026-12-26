const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const mongoose = require('mongoose');
const orderRings = require('../services/orderRings');
const { personName, PERSON_NAME_MESSAGE, boundedTrimmedString } = require('../security/requestInput');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const PushToken = require('../models/PushToken');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const {
  createActionLimiter,
  locationUpdateLimiter,
  locationUpdateIpLimiter,
  pushTokenLimiter,
  pushTokenIpLimiter,
} = require('../security/actionRateLimit');
const AccountDeletionRequest = require('../models/AccountDeletionRequest');
const { deletionReasonFrom } = require('../services/deletionReasons');

// Typing the current password to change it or the email: a few tries a
// quarter of an hour, so a phone left open cannot be used to guess it
// (2026-12-18 audit).
const currentPasswordLimiter = createActionLimiter({
  prefix: 'current-password',
  windowMs: 15 * 60 * 1000,
  limit: 5,
});

// Adding or changing a phone number: each answers whether a number has an
// account, so a few an hour (2026-12-23 audit).
const phoneChangeLimiter = createActionLimiter({
  prefix: 'account-phone-change',
  windowMs: 60 * 60 * 1000,
  limit: 10,
});

// Sending and withdrawing a deletion request: a few times an hour is plenty.
const deletionRequestLimiter = createActionLimiter({
  prefix: 'account-deletion-request',
  windowMs: 60 * 60 * 1000,
  limit: 10,
});
const {
  validateLocationUpdate,
} = require('../security/locationValidation');
const { isReservedGuestEmail } = require('../services/contactRequest');
const { inPalestine } = require('../services/storeFields');
const { newAccountEmailProblem } = require('../services/emailCheck');
const { alertAdmins } = require('../services/adminAlerts');
const { recordAccountChanges, snapshotOf } = require('../services/accountChanges');
const { WAITS_MESSAGE, requestName } = require('../services/driverNameRequests');
const { notStoppedFilter } = require('../services/driverStops');
const { recentlySeenFilter } = require('../services/driverPresence');
const {
  normalizeMobileEmail,
  isValidMobileEmail,
} = require('../security/mobileEmail');
const {
  mobileSessionRotationFilter,
  publicMobileUser,
} = require('../services/mobileSession');
const { isEmailVerificationOn, sendVerificationEmail } = require('../services/emailVerification');
const {
  customerProviderVisibilityFilter,
} = require('../services/orderVisibility');
const {
  governorateAt,
  awayDriversSummary,
} = require('../services/crossGovernorate');
const { isFake, noteFakePlace } = require('../services/fakePlace');
const { refuseSwitch } = require('../services/outsideGovernorate');
const { NOT_FORBIDDEN } = require('../services/outsideRule');
const {
  isValidAreaForGovernorate,
  canonicalArea,
  canonicalGovernorate,
  governorateKey,
} = require('../services/registrationLocation');
const { moveDriverRooms } = require('../services/driverRooms');
const { LOCKED, mayPickItself } = require('../services/governorateChanges');
const { parseAppBuild } = require('../services/appUpdates');
const {
  MIN_MOBILE_PASSWORD_LENGTH,
  MAX_MOBILE_PASSWORD_LENGTH,
  isValidMobilePassword,
  PASSWORD_HASH_ROUNDS,
} = require('../security/passwordPolicy');
const {
  normalizePhoneNumber,
  isValidPhoneNumber,
  INVALID_PHONE_MESSAGE,
} = require('../services/phoneNumbers');
const { PHONE_IN_USE, emailHolder, identityHold, phoneInUse } = require('../services/accountIdentity');
const { forgetOtherPhones, pushDeviceOf } = require('../services/pushDevices');
const { phoneRegistered } = require('../services/pushResults');
const { customerDebt, debtBlocksDeletionMessage } = require('../services/insurance');
const { isWorthAsking } = require('../services/wholeShekels');

const router = express.Router();

// A store signs in to the app too, and needs a few of these: its phone's
// notifications (new orders, chat messages), changing its password (also
// the one the dashboard set, which it must change at sign-in) and asking
// for its account to be deleted (Google Play requires it for every
// account), and remembering that it finished or skipped the app's tour
// (else a store sees the tour again on every new phone). The rest is for
// customers and drivers only.
const STORE_ROUTES = new Set([
  'POST /push-token',
  'DELETE /push-token',
  'POST /order-rings/seen',
  'PUT /password',
  'PUT /app-tour',
  'GET /deletion-request',
  'POST /deletion-request',
  'DELETE /deletion-request',
]);
const customersAndDrivers = requireRole('customer', 'provider');
const withStores = requireRole('customer', 'provider', 'store');

router.use(auth, (req, res, next) => (
  STORE_ROUTES.has(`${req.method} ${req.path}`)
    ? withStores(req, res, next)
    : customersAndDrivers(req, res, next)
));

router.post('/push-token', pushTokenLimiter, pushTokenIpLimiter, async (req, res) => {
  try {
    const token =
      typeof req.body?.token === 'string'
        ? req.body.token.trim()
        : '';
    const platform =
      typeof req.body?.platform === 'string'
        ? req.body.platform.trim().toLowerCase()
        : 'unknown';

    if (!token || token.length > 4096) {
      return res.status(400).json({
        error: 'Valid push token is required',
        code: 'PUSH_TOKEN_REQUIRED',
      });
    }
    // The app's build number; older apps do not send it.
    const appBuild = parseAppBuild(req.body?.appBuild);

    const before = await PushToken.findOneAndUpdate(
      { token },
      {
        $set: {
          userId: req.userId,
          platform: ['android', 'ios', 'web'].includes(platform)
            ? platform
            : 'unknown',
          appBuild,
          soundSet: req.body?.soundSet === 2 ? 2 : 1,
          legalWindow: req.body?.legalWindow === true,
          ringRepeat: req.body?.ringRepeat === true,
          device: pushDeviceOf(req),
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true, returnDocument: 'before' },
    );
    await phoneRegistered(req.authUser, token, before);

    res.json({ success: true });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver or store opened its new orders (or silenced them): they stop
// ringing again (services/orderRings.js). [kind] 'order' / 'store_order'
// and [orderId] narrow it; without them every ring of this account stops.
router.post('/order-rings/seen', async (req, res) => {
  try {
    const kind = ['order', 'store_order'].includes(req.body?.kind) ? req.body.kind : null;
    const orderId = typeof req.body?.orderId === 'string' && mongoose.isValidObjectId(req.body.orderId)
      ? req.body.orderId
      : null;
    const stopped = await orderRings.markSeen(req.userId, { kind, refId: orderId });
    res.json({ success: true, stopped });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.delete('/push-token', async (req, res) => {
  try {
    const token =
      typeof req.body?.token === 'string'
        ? req.body.token.trim()
        : typeof req.query?.token === 'string'
          ? req.query.token.trim()
          : '';

    if (token) {
      await PushToken.deleteOne({ token, userId: req.userId });
    } else {
      await PushToken.deleteMany({ userId: req.userId });
    }

    res.json({ success: true });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/available-providers', requireRole('customer'), async (req, res) => {
  try {
    const now = new Date();
    const area = canonicalArea(req.authUser.governorate, req.authUser.area || req.query.area);
    const filter = {
      role: 'provider',
      status: 'active',
      deleted: { $ne: true },
      isAvailable: { $ne: false },
      // Used the app in the last 24 hours: not a driver who left it.
      ...recentlySeenFilter(now),
      ...notStoppedFilter(now),
      $and: [
        {
          $or: [
            { blockedUntil: null },
            { blockedUntil: { $exists: false } },
            { blockedUntil: { $lte: now } },
          ],
        },
        {
          $or: [
            { offerCooldownUntil: null },
            { offerCooldownUntil: { $exists: false } },
            { offerCooldownUntil: { $lte: now } },
          ],
        },
      ],
    };

    const visibility = customerProviderVisibilityFilter({
      area,
      governorate: req.authUser.governorate,
      governorateLevel: req.authUser.governorateLevel === true,
      demoKitId: req.authUser.demoKitId || null,
    });
    if (visibility) {
      filter.$or = visibility.$or;
    }

    const count = await User.countDocuments(filter);
    res.json({ count, area });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/location', locationUpdateLimiter, locationUpdateIpLimiter, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    // A place outside Palestine is a wrong reading (a computer's browser
    // guessing from the internet, a VPN): never kept, the last good one
    // stays (the owner, 2026-12-20: the map showed a driver in Bangladesh).
    const sent = [req.body?.latitude, req.body?.longitude]
      .map((value) => (typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN));
    const rejectMocked = process.env.NODE_ENV === 'production'
      && process.env.ALLOW_MOCK_LOCATION !== 'true';
    if (sent.every(Number.isFinite) && !inPalestine(req.body?.latitude, req.body?.longitude)) {
      if (rejectMocked && isFake(req.body)) await noteFakePlace(user);
      return res.status(400).json({
        error: 'Location update rejected',
        code: 'OUTSIDE_SERVICE_AREA',
      });
    }

    const validation = validateLocationUpdate({
      latitude: req.body?.latitude,
      longitude: req.body?.longitude,
      previousLatitude: user.lastLatitude,
      previousLongitude: user.lastLongitude,
      previousUpdatedAt: user.lastLocationUpdate,
      isMocked: req.body?.isMocked,
      accuracy: req.body?.accuracy,
      rejectMocked,
    });

    if (!validation.ok) {
      if (validation.code === 'MOCK_LOCATION') await noteFakePlace(user);
      return res.status(400).json({
        error: 'Location update rejected',
        code: validation.code,
      });
    }

    // The area chosen at registration is authoritative for order matching.
    // GPS-detected governorate is only a fallback for legacy accounts that
    // never selected one, so a location sync must never overwrite it.
    const registeredArea =
      typeof user.area === 'string' ? user.area.trim() : '';
    const area = req.body?.area;

    user.lastLatitude = validation.latitude;
    user.lastLongitude = validation.longitude;
    user.lastLocationUpdate = new Date();
    user.lastLocationMocked = validation.mocked === true;
    // Which governorate the driver is in now (orders from other
    // governorates, the customers' "drivers elsewhere" card).
    if (user.role === 'provider') {
      user.currentGovernorate = await governorateAt(validation.latitude, validation.longitude);
      user.currentGovernorateAt = user.lastLocationUpdate;
    }
    let areaSet = false;
    if (!registeredArea && typeof area === 'string') {
      const normalizedArea = canonicalArea(user.governorate, area.slice(0, 100));
      if (normalizedArea) {
        user.area = normalizedArea;
        areaSet = true;
      }
    }
    await user.save();
    if (areaSet) await moveDriverRooms(req.app.get('io'), user);

    res.json({ message: 'Location updated', area: user.area });
  } catch (err) {
    console.error('Update location error:', err.message);
    sendInternalServerError(res, err);
  }
});

// «وثائقي»: the driver's own papers.
router.use('/papers', require('./driverPapers'));

// A driver turns "receive orders while in other governorates" on or off.
// Turning it on needs the driver's consent to the GPS use (battery).
router.put('/cross-governorate', async (req, res) => {
  try {
    const enabled = req.body?.enabled === true;
    if (enabled && req.body?.batteryConsent !== true) {
      return res.status(400).json({
        error: 'Consent to the GPS use is required',
        code: 'CONSENT_REQUIRED',
      });
    }
    const user = req.authUser;
    if (user.role !== 'provider') {
      return res.status(403).json({
        error: 'Only drivers can change this setting',
        code: 'PROVIDER_ONLY',
      });
    }

    // Off: stop counting the driver elsewhere at once. On: not while the team
    // forbids it (services/outsideRule.js), also when it does so this moment.
    const saved = await User.findOneAndUpdate(
      { _id: req.userId, ...(enabled ? NOT_FORBIDDEN : {}) },
      {
        $set: enabled
          ? { crossGovernorateOptIn: true, crossGovernorateConsentAt: new Date() }
          : { crossGovernorateOptIn: false, currentGovernorate: '', currentGovernorateAt: null },
      },
      { returnDocument: 'after' },
    ).select('crossGovernorateOptIn').lean();
    if (!saved) {
      const text = await refuseSwitch({ io: req.app.get('io'), id: req.userId });
      return res.status(403).json({ error: text, message: text, code: 'OUTSIDE_FORBIDDEN', enabled: false });
    }

    res.json({ success: true, enabled: saved.crossGovernorateOptIn === true });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The app's tour of its buttons was finished or skipped (seen: true), or
// asked again from «دليل الاستخدام» (seen: false). Any signed-in account.
router.put('/app-tour', async (req, res) => {
  try {
    const seen = req.body?.seen !== false;
    await User.updateOne({ _id: req.userId }, { $set: { appTourSeenAt: seen ? new Date() : null } });
    res.json({ success: true, seen });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The customer's home: drivers registered in the customer's governorate and
// how many of them are in other governorates right now.
router.get('/away-drivers', requireRole('customer'), async (req, res) => {
  try {
    res.json(await awayDriversSummary(governorateKey(req.authUser || {})));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/governorate-level', async (req, res) => {
  try {
    // The app always sends true or false; anything else (no body at all)
    // used to switch the setting off without a word.
    if (typeof req.body?.enabled !== 'boolean') {
      return res.status(400).json({
        error: 'قيمة الإعداد غير صالحة.',
        code: 'INVALID_SETTING',
      });
    }
    const enabled = req.body.enabled;
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    // Only drivers choose their order scope (own village vs. governorate).
    if (user.role !== 'provider') {
      return res.status(403).json({
        error: 'Only drivers can change the order scope',
        code: 'PROVIDER_ONLY',
      });
    }

    // Its governorate is written only while it has none: the team may be
    // moving him at this moment.
    const derivedGovernorate = governorateKey(user);
    if (!user.governorate && derivedGovernorate) {
      await User.updateOne({ _id: user._id, governorate: { $in: ['', null] } }, { $set: { governorate: derivedGovernorate } });
    }
    const saved = await User.findByIdAndUpdate(user._id, { $set: { governorateLevel: enabled } }, { returnDocument: 'after' });
    if (!saved) return res.status(404).json({ error: 'User not found' });
    await moveDriverRooms(req.app.get('io'), saved);

    res.json({
      success: true,
      enabled: saved.governorateLevel === true,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/area', async (req, res) => {
  try {
    const requestedGovernorate =
      typeof req.body.governorate === 'string'
        ? req.body.governorate.trim()
        : '';
    const requestedArea = canonicalArea(requestedGovernorate, req.body.area);

    if (
      !requestedGovernorate
      || !requestedArea
      || !isValidAreaForGovernorate(requestedGovernorate, requestedArea)
    ) {
      return res.status(400).json({
        error: 'المحافظة أو القرية/المدينة غير صالحة.',
        code: 'INVALID_AREA',
      });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    // A driver stays in his governorate, whatever his app shows: the team
    // changes it. His village there is his own to pick. (A store has no part
    // in this route.)
    if (!mayPickItself(user, requestedGovernorate)) return res.status(409).json(LOCKED);

    // Still where he was as this was asked: the team may have moved him to
    // another governorate a moment ago.
    const saved = await User.findOneAndUpdate(
      { _id: user._id, governorate: user.governorate || { $in: ['', null] }, area: user.area || { $in: ['', null] } },
      { $set: { governorate: canonicalGovernorate(requestedGovernorate) || requestedGovernorate, area: requestedArea } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!saved) {
      return res.status(409).json({ error: 'تغيّرت بيانات حسابك هلأ. جرّب كمان مرة.', code: 'ACCOUNT_CHANGED' });
    }
    await moveDriverRooms(req.app.get('io'), saved);

    res.json({
      success: true,
      user: publicMobileUser(saved),
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Self-service password change.
// This requires both an authenticated mobile session and
// knowledge of the account's current credential.
router.put('/password', currentPasswordLimiter, async (req, res) => {
  try {
    const currentPassword =
      typeof req.body.currentPassword === 'string'
        ? req.body.currentPassword
        : '';

    const newPassword =
      typeof req.body.newPassword === 'string'
        ? req.body.newPassword
        : '';

    const confirmPassword =
      typeof req.body.confirmPassword === 'string'
        ? req.body.confirmPassword
        : '';

    if (
      !currentPassword
      || !newPassword
      || !confirmPassword
    ) {
      return res.status(400).json({
        error:
          'Current password, new password, and confirmation are required',
        code: 'PASSWORD_FIELDS_REQUIRED',
      });
    }

    const user =
      await User.findById(
        req.userId,
      ).select('+password');

    if (!user) {
      return res.status(404).json({
        error: 'User not found',
      });
    }

    const currentMatches =
      await bcrypt.compare(
        currentPassword,
        user.password,
      );

    if (!currentMatches) {
      return res.status(400).json({
        error: 'Current password is incorrect',
        code: 'CURRENT_PASSWORD_INVALID',
      });
    }

    if (!isValidMobilePassword(newPassword)) {
      return res.status(400).json({
        error:
          `New password must be between ${MIN_MOBILE_PASSWORD_LENGTH} and ${MAX_MOBILE_PASSWORD_LENGTH} characters and must not be an obvious placeholder`,
        code: 'PASSWORD_POLICY',
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        error:
          'New password and confirmation do not match',
        code: 'PASSWORD_CONFIRMATION_MISMATCH',
      });
    }

    const hashedPassword =
      await bcrypt.hash(
        newPassword,
        PASSWORD_HASH_ROUNDS,
      );

    const rotationFilter =
      mobileSessionRotationFilter(user);

    if (!rotationFilter) {
      throw new Error(
        'Invalid mobile session version',
      );
    }

    const rotation =
      await User.updateOne(
        {
          _id: user._id,
          role: user.role,
          ...rotationFilter,
        },
        {
          $set: {
            password: hashedPassword,
            mustChangePassword: false,
          },
          $inc: {
            sessionVersion: 1,
          },
        },
        {
          runValidators: true,
        },
      );

    if (rotation.matchedCount !== 1) {
      throw new Error(
        'Concurrent credential rotation',
      );
    }
    await forgetOtherPhones(user._id, { exceptDevice: pushDeviceOf(req) });

    const io = req.app.get('io');

    if (io) {
      io.in(
        `user:${user._id}`,
      ).disconnectSockets(true);
    }

    return res.json({
      message: 'Password updated',
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});


// Self-service recovery email change.
// The email is a login identifier and future recovery destination,
// so changing it requires knowledge of the current credential.
router.put('/email', currentPasswordLimiter, async (req, res) => {
  const hold = identityHold();
  try {
    const currentPassword =
      typeof req.body.currentPassword === 'string'
        ? req.body.currentPassword
        : '';

    const newEmail =
      normalizeMobileEmail(
        req.body.newEmail,
      );

    const confirmEmail =
      normalizeMobileEmail(
        req.body.confirmEmail,
      );

    if (
      !currentPassword
      || !newEmail
      || !confirmEmail
    ) {
      return res.status(400).json({
        error:
          'Current password, new email, and confirmation are required',
        code: 'EMAIL_FIELDS_REQUIRED',
      });
    }

    if (
      !isValidMobileEmail(newEmail)
      || isReservedGuestEmail(newEmail)
    ) {
      return res.status(400).json({
        error: 'Invalid email address',
        code: 'EMAIL_INVALID',
      });
    }

    if (newEmail !== confirmEmail) {
      return res.status(400).json({
        error:
          'New email and confirmation do not match',
        code: 'EMAIL_CONFIRMATION_MISMATCH',
      });
    }

    // A complete address on a domain that really receives mail.
    const newEmailProblem = await newAccountEmailProblem(newEmail);
    if (newEmailProblem) return res.status(400).json(newEmailProblem);

    const user =
      await User.findById(
        req.userId,
      ).select('+password');

    if (!user) {
      return res.status(404).json({
        error: 'User not found',
      });
    }

    const currentMatches =
      await bcrypt.compare(
        currentPassword,
        user.password,
      );

    if (!currentMatches) {
      return res.status(400).json({
        error: 'Current password is incorrect',
        code: 'CURRENT_PASSWORD_INVALID',
      });
    }

    const currentEmail =
      normalizeMobileEmail(
        user.email,
      );

    if (newEmail === currentEmail) {
      return res.json({
        message: 'Email unchanged',
        email: user.email,
        verified: user.verified === true,
      });
    }

    // One email, one account (services/accountIdentity.js).
    await hold.take({ email: newEmail });
    if (await emailHolder(newEmail, { exceptUserId: user._id })) {
      return res.status(409).json({
        error: 'Email is already in use',
        code: 'EMAIL_IN_USE',
      });
    }

    const rotationFilter =
      mobileSessionRotationFilter(user);

    if (!rotationFilter) {
      throw new Error(
        'Invalid mobile session version',
      );
    }

    const rotation =
      await User.updateOne(
        {
          _id: user._id,
          role: user.role,
          ...rotationFilter,
        },
        {
          $set: {
            email: newEmail,
            verified: false,
          },
          $inc: {
            sessionVersion: 1,
          },
        },
        {
          runValidators: true,
        },
      );

    if (rotation.matchedCount !== 1) {
      throw new Error(
        'Concurrent recovery identity rotation',
      );
    }
    await hold.release();
    await forgetOtherPhones(user._id, { exceptDevice: pushDeviceOf(req) });

    const io = req.app.get('io');

    if (io) {
      io.in(
        `user:${user._id}`,
      ).disconnectSockets(true);
    }

    // An account that must confirm its email confirms the new one
    // (services/emailVerification.js).
    const emailVerification =
      user.emailVerificationRequired === true && isEmailVerificationOn()
        ? await sendVerificationEmail({
          email: newEmail,
          name: user.fullName,
          req,
        })
        : null;

    return res.json({
      message:
        'Email updated. Sign in again with the new email.',
      email: newEmail,
      verified: false,
      emailVerification,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({
        error: 'Email is already in use',
        code: 'EMAIL_IN_USE',
      });
    }

    return sendInternalServerError(res, err);
  } finally {
    await hold.release();
  }
});

// Profile update intentionally excludes credential changes.
router.put('/profile', async (req, res) => {
  try {
    if (
      Object.prototype.hasOwnProperty.call(
        req.body,
        'password',
      )
    ) {
      return res.status(400).json({
        error:
          'Use the dedicated password endpoint to change credentials',
        code: 'PASSWORD_ENDPOINT_REQUIRED',
      });
    }

    if (
      Object.prototype.hasOwnProperty.call(
        req.body,
        'email',
      )
    ) {
      return res.status(400).json({
        error:
          'Use the dedicated email endpoint to change the recovery identity',
        code: 'EMAIL_ENDPOINT_REQUIRED',
      });
    }

    const {
      fullName,
    } = req.body;

    const update = {};

    if (fullName !== undefined) {
      const name = personName(fullName);
      if (!name) {
        return res.status(400).json({ error: PERSON_NAME_MESSAGE, code: 'INVALID_NAME' });
      }
      update.fullName = name;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({
        error: 'No fields to update',
      });
    }

    // A driver's new name waits for the team (services/driverNameRequests.js).
    // Still a success, as the app expects; then it is sent the account as it
    // is, so an app from before this shows the name customers see.
    if (req.userRole === 'provider' && !req.authUser.demoKitId) {
      const driver = await User.findById(req.userId);
      if (!driver) return res.status(404).json({ error: 'User not found' });
      const io = req.app.get('io');
      if (await requestName({ io, driver, name: update.fullName })) {
        if (io) {
          io.to(`user:${driver._id}`).emit('provider_profile_updated', {
            user: publicMobileUser(driver),
            licenseNotAvailable: driver.licenseNotAvailable === true,
            isAvailable: driver.isAvailable !== false,
            status: driver.status,
          });
        }
        return res.json({ message: WAITS_MESSAGE, code: 'NAME_WAITS_APPROVAL', fullName: driver.fullName });
      }
      return res.json({ message: 'Profile updated' });
    }

    const before =
      await User.findByIdAndUpdate(
        req.userId,
        update,
        {
          returnDocument: 'before',
        },
      ).lean();

    if (!before) {
      return res.status(404).json({
        error: 'User not found',
      });
    }
    await recordAccountChanges({ user: { ...before, ...update }, before: snapshotOf(before) });

    return res.json({
      message: 'Profile updated',
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// Frequent items
router.get('/frequent-items', async (req, res) => {
  try {
    const user = await User.findById(req.userId, 'frequentItems');
    res.json({ items: user?.frequentItems || [] });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// A saved item is short text, and an account keeps a bounded list of them.
const MAX_FREQUENT_ITEM_LENGTH = 100;
const MAX_FREQUENT_ITEMS = 50;

router.post('/frequent-items', async (req, res) => {
  try {
    const item = boundedTrimmedString(req.body?.item, MAX_FREQUENT_ITEM_LENGTH);
    if (!item) {
      return res.status(400).json({
        error: `اكتب العنصر كنص لا يزيد عن ${MAX_FREQUENT_ITEM_LENGTH} حرف.`,
        code: 'INVALID_ITEM',
      });
    }
    const user = await User.findById(req.userId);
    if (!user.frequentItems.includes(item)) {
      if (user.frequentItems.length >= MAX_FREQUENT_ITEMS) {
        return res.status(400).json({
          error: `لا يمكن حفظ أكثر من ${MAX_FREQUENT_ITEMS} عنصراً.`,
          code: 'TOO_MANY_ITEMS',
        });
      }
      user.frequentItems.push(item);
      await user.save();
    }
    res.json({ items: user.frequentItems });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.delete('/frequent-items', async (req, res) => {
  try {
    const item = typeof req.body?.item === 'string' ? req.body.item.trim() : '';
    const user = await User.findById(req.userId);
    user.frequentItems = user.frequentItems.filter(i => i !== item);
    await user.save();
    res.json({ items: user.frequentItems });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Phone numbers management
router.get('/phones', async (req, res) => {
  try {
    const user = await User.findById(req.userId, 'phoneNumbers');
    res.json({ phones: user.phoneNumbers || [] });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.post('/phones', phoneChangeLimiter, async (req, res) => {
  const hold = identityHold();
  try {
    const number = normalizePhoneNumber(req.body?.number);
    if (!number) return res.status(400).json({ error: 'Phone required' });
    if (!isValidPhoneNumber(number)) {
      return res.status(400).json({ error: INVALID_PHONE_MESSAGE, code: 'INVALID_PHONE' });
    }
    const user = await User.findById(req.userId);
    // One number, one account (services/accountIdentity.js).
    await hold.take({ phones: [number] });
    if (await phoneInUse(number, { exceptUserId: user._id })) {
      return res.status(409).json(PHONE_IN_USE);
    }
    if (!user.phoneNumbers.some(p => p.number === number)) {
      const before = snapshotOf(user);
      user.phoneNumbers.push({ number, primary: false });
      await user.save();
      await recordAccountChanges({ user, before });
    }
    res.json({ phones: user.phoneNumbers });
  } catch (err) {
    sendInternalServerError(res, err);
  } finally {
    await hold.release();
  }
});

// Changes one of the account's numbers in place; a primary number stays
// primary, so the driver or customer can switch to a new number directly.
router.put('/phones', phoneChangeLimiter, async (req, res) => {
  const hold = identityHold();
  try {
    const number = typeof req.body?.number === 'string' ? req.body.number : '';
    const newNumber = normalizePhoneNumber(req.body?.newNumber);
    if (!number) return res.status(400).json({ error: 'Phone required' });
    if (!isValidPhoneNumber(newNumber)) {
      return res.status(400).json({ error: INVALID_PHONE_MESSAGE, code: 'INVALID_PHONE' });
    }
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });
    const entry = user.phoneNumbers.find(p => p.number === number);
    if (!entry) {
      return res.status(404).json({ error: 'الرقم غير موجود في حسابك.', code: 'PHONE_NOT_FOUND' });
    }
    if (number !== newNumber && user.phoneNumbers.some(p => p.number === newNumber)) {
      return res.status(409).json({ error: 'هذا الرقم مضاف إلى حسابك بالفعل.', code: 'PHONE_EXISTS' });
    }
    await hold.take({ phones: [newNumber] });
    if (number !== newNumber && await phoneInUse(newNumber, { exceptUserId: user._id })) {
      return res.status(409).json(PHONE_IN_USE);
    }
    const before = snapshotOf(user);
    entry.number = newNumber;
    user.markModified('phoneNumbers');
    await user.save();
    await recordAccountChanges({ user, before });
    res.json({ phones: user.phoneNumbers });
  } catch (err) {
    sendInternalServerError(res, err);
  } finally {
    await hold.release();
  }
});

router.delete('/phones', async (req, res) => {
  try {
    const { number } = req.body;
    const user = await User.findById(req.userId);
    const phone = user.phoneNumbers.find(p => p.number === number);
    if (phone?.primary) return res.status(400).json({ error: 'Cannot remove primary phone. Set another as primary first.' });
    // An account always keeps a number, whatever is marked primary.
    if (phone && user.phoneNumbers.length <= 1) {
      return res.status(400).json({ error: 'لازم يضل رقم واحد على الأقل على حسابك.', code: 'LAST_PHONE' });
    }
    const before = snapshotOf(user);
    user.phoneNumbers = user.phoneNumbers.filter(p => p.number !== number);
    await user.save();
    await recordAccountChanges({ user, before });
    res.json({ phones: user.phoneNumbers });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.put('/phones/primary', async (req, res) => {
  try {
    const { number } = req.body;
    if (!number) return res.status(400).json({ error: 'Phone required' });
    const user = await User.findById(req.userId);
    // Of the account's own numbers only, or it would be left with no primary.
    if (!user.phoneNumbers.some((entry) => entry.number === number)) {
      return res.status(404).json({ error: 'الرقم غير موجود في حسابك.', code: 'PHONE_NOT_FOUND' });
    }
    const before = snapshotOf(user);
    for (let i = 0; i < user.phoneNumbers.length; i++) {
      user.phoneNumbers[i].primary = user.phoneNumbers[i].number === number;
    }
    user.markModified('phoneNumbers');
    await user.save();
    await recordAccountChanges({ user, before });
    res.json({ phones: user.phoneNumbers });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// ---- Account deletion request (reviewed in the dashboard) ----

const deletionRequestView = (request) => (request
  ? { id: request._id.toString(), status: request.status, requestedAt: request.requestedAt }
  : null);

// How long the app's deletion page still shows a declined request's reason.
const DECLINE_SHOWN_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The open request of this account, or null; with no open one, the last
 * request the team declined in the past 30 days and why.
 */
router.get('/deletion-request', async (req, res) => {
  try {
    const request = await AccountDeletionRequest.findOne({ userId: req.userId, status: 'pending' }).lean();
    const declined = request ? null : await AccountDeletionRequest.findOne({
      userId: req.userId,
      status: 'declined',
      declinedAt: { $gt: new Date(Date.now() - DECLINE_SHOWN_MS) },
    }).sort({ declinedAt: -1 }).select('declinedAt declineReason').lean();
    res.json({
      request: deletionRequestView(request),
      declined: declined ? { reason: declined.declineReason || '', at: declined.declinedAt } : null,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

/** Asks the admins to delete this account (once; sending again is harmless). */
router.post('/deletion-request', deletionRequestLimiter, async (req, res) => {
  try {
    const user = req.authUser || await User.findById(req.userId).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });
    const existing = await AccountDeletionRequest.findOne({ userId: user._id, status: 'pending' }).lean();
    if (existing) return res.json({ request: deletionRequestView(existing) });
    // An insurance debt is paid (or forgiven by the team) first.
    const debt = user.role === 'customer' ? await customerDebt(user._id) : 0;
    if (isWorthAsking(debt)) {
      return res.status(409).json({ error: debtBlocksDeletionMessage(debt), code: 'INSURANCE_DEBT', amount: debt });
    }
    const { reason, reasonText, error } = deletionReasonFrom(user.role, req.body);
    if (error) return res.status(400).json({ error, code: 'INVALID_DELETION_REASON' });

    let request;
    try {
      request = await AccountDeletionRequest.create({
        userId: user._id,
        role: user.role,
        fullName: user.fullName || '',
        email: user.email || '',
        publicId: user.publicId || '',
        reason,
        reasonText,
      });
      alertAdmins('deletion-request', [['account', user._id]]);
    } catch (err) {
      // Two taps at once: the other one created it.
      if (err?.code !== 11000) throw err;
      request = await AccountDeletionRequest.findOne({ userId: user._id, status: 'pending' }).lean();
    }
    res.status(201).json({ request: deletionRequestView(request) });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

/** Withdraws the open request; the dashboard then shows it as cancelled. */
router.delete('/deletion-request', deletionRequestLimiter, async (req, res) => {
  try {
    const request = await AccountDeletionRequest.findOneAndUpdate(
      { userId: req.userId, status: 'pending' },
      { $set: { status: 'cancelled', cancelledAt: new Date() } },
      { returnDocument: 'after' },
    ).lean();
    if (!request) {
      return res.status(404).json({ error: 'لا يوجد طلب حذف قيد المراجعة.', code: 'NO_DELETION_REQUEST' });
    }
    res.json({ request: null });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

module.exports = router;
