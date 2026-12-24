// What keeps new orders from a driver though his account is active: a licence
// that ran out (services/driverLicence.js), and required papers still missing
// after the owner's day (services/papersDue.js). Neither touches the account
// or the orders already with him: he signs in, finishes them and may send the
// paper from the app. Every path that finds drivers, and every refusal a
// driver gets, reads both here.
const mongoose = require('mongoose');
const {
  LICENCE_EXPIRED, expiredLicenceFilter, licenceExpired, licenceExpiredMessage, licenceValidFilter,
} = require('./driverLicence');

const PAPERS_MISSING = 'PAPERS_MISSING';
const PAPERS_MESSAGE = 'وقفت عنك الطلبات والعروض الجديدة لأنه لسا ناقصك وثائق. ارفعها من حسابك من «وثائقي»، أو ابعتها للدعم، وبترجع تشتغل لحالها. الطلب اللي معك كمّله عادي.';
/** What the functions below read of a driver, for a select. */
const STOP_FIELDS = 'licenseExpiresOn papersDue.frozenAt';

const papersFrozen = (driver) => Boolean(driver?.papersDue?.frozenAt);

/** The drivers neither of the two stops (User filter). */
function notStoppedFilter(now = new Date()) {
  return { ...licenceValidFilter(now), 'papersDue.frozenAt': null };
}

/** { code, message } of what stops [driver], or null. */
function driverStop(driver, now = new Date()) {
  if (licenceExpired(driver, now)) return { code: LICENCE_EXPIRED, message: licenceExpiredMessage(driver.licenseExpiresOn) };
  if (papersFrozen(driver)) return { code: PAPERS_MISSING, message: PAPERS_MESSAGE };
  return null;
}

/**
 * The ids of the drivers one of the two stops: kept out of the live rooms.
 * All of them, wherever they are: an old account's place is written in other
 * ways than its room's name (driverRooms.js), and they are few.
 */
async function stoppedDriverIds(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return [];
  const drivers = await require('../models/User').find({
    role: 'provider',
    $or: [expiredLicenceFilter(now), { 'papersDue.frozenAt': { $gt: new Date(0) } }],
  }).select('_id').lean();
  return drivers.map((driver) => String(driver._id));
}

module.exports = { PAPERS_MESSAGE, PAPERS_MISSING, STOP_FIELDS, driverStop, notStoppedFilter, papersFrozen, stoppedDriverIds };
