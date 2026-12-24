// The filters above the drivers, customers and stores lists (the owner,
// 2026-12-24): by place, by state and by what each kind of account has. They
// add to each other, to the search and to the pages. A value the lists do not
// know is refused, so a wrong link never shows a wrong list as if it were the
// answer.
const mongoose = require('mongoose');
const User = require('../models/User');
const { searchConditions } = require('./accountSearch');
const { reportPeriod } = require('./commissionReport');
const { expiredLicenceFilter, licenceSoonFilter } = require('./driverLicence');
const { unreachedDriverIds } = require('./driverReach');
const {
  canonicalArea, canonicalGovernorate, governorateAliases, isValidAreaForGovernorate, legacyAreasForGovernorate,
} = require('./registrationLocation');
const { VEHICLE_TYPES } = require('./vehicleMatch');

const WRONG_VALUE = 'في فلتر مش مزبوط. اضغط «شيل الفلترة» وجرّب مرة ثانية.';

class ListFilterError extends Error {}

/** The text of a query parameter, '' when it is not there; a repeated one is refused. */
function textOf(query, name) {
  const value = query[name];
  if (value === undefined) return '';
  if (typeof value !== 'string') throw new ListFilterError(WRONG_VALUE);
  return value.trim();
}

/** The condition of the chosen value, or null when none is chosen. */
function chosen(query, name, choices) {
  const value = textOf(query, name);
  if (!value) return null;
  if (!Object.hasOwn(choices, value)) throw new ListFilterError(WRONG_VALUE);
  return choices[value]();
}

/**
 * Accounts of a governorate, or of one village or city in it. Older accounts
 * wrote only one place, so they count where the lists show them
 * (resolveRegistrationLocation).
 */
function placeCondition(query) {
  const sent = textOf(query, 'governorate');
  const area = textOf(query, 'area');
  if (!sent && !area) return null;
  const governorate = canonicalGovernorate(sent);
  if (!governorate) throw new ListFilterError(WRONG_VALUE);
  const names = governorateAliases(governorate);
  const inGovernorate = {
    $or: [
      { governorate: { $in: names } },
      { governorate: { $in: ['', null] }, area: { $in: [...names, ...legacyAreasForGovernorate(governorate)] } },
    ],
  };
  if (!area) return inGovernorate;
  const place = canonicalArea(governorate, area);
  if (!isValidAreaForGovernorate(governorate, place)) throw new ListFilterError(WRONG_VALUE);
  // The governorate's own city is stored by two names («نابلس» and «Nablus»),
  // one place here as in the group messages and the stops.
  const stored = canonicalGovernorate(place) === governorate ? { $in: names } : place;
  return { $and: [inGovernorate, { area: stored }] };
}

const ACCOUNT_STATES = Object.freeze({
  active: () => ({ status: 'active' }),
  frozen: () => ({ status: { $in: ['blocked', 'inactive'] } }),
  waiting: () => ({ status: 'pending' }),
});
const VERIFIED = Object.freeze({
  yes: () => ({ accountVerified: true }),
  no: () => ({ accountVerified: { $ne: true } }),
});

/** An account's search inside its list: name, ID, email or phone. */
async function searchCondition(query) {
  const text = textOf(query, 'q').slice(0, 100);
  if (!text) return null;
  const conditions = await searchConditions(text);
  return conditions ? conditions.any : null;
}

/** The conditions of GET /admin/drivers on top of [base]. */
async function driverListConditions(query, base, now = new Date()) {
  const conditions = [
    await searchCondition(query),
    placeCondition(query),
    chosen(query, 'account', ACCOUNT_STATES),
    chosen(query, 'verified', VERIFIED),
    chosen(query, 'licence', {
      soon: () => licenceSoonFilter(now),
      expired: () => expiredLicenceFilter(now),
      unwritten: () => ({ licenseExpiresOn: { $in: ['', null] } }),
    }),
    chosen(query, 'vehicle', {
      ...Object.fromEntries(VEHICLE_TYPES.map((type) => [type, () => ({ vehicleType: type })])),
      unset: () => ({ vehicleType: { $in: ['', null] } }),
    }),
  ].filter(Boolean);
  // Last, on what the others left: its rules are read driver by driver.
  const unreached = chosen(query, 'unreached', { yes: () => true });
  if (unreached) {
    conditions.push({ _id: { $in: await unreachedDriverIds({ $and: [base, ...conditions] }, now) } });
  }
  return conditions;
}

/** The conditions of GET /admin/users. */
async function customerListConditions(query, now = new Date()) {
  return [
    await searchCondition(query),
    placeCondition(query),
    chosen(query, 'account', ACCOUNT_STATES),
    chosen(query, 'verified', VERIFIED),
    chosen(query, 'joined', { month: () => ({ createdAt: { $gte: reportPeriod('month', now).from } }) }),
  ].filter(Boolean);
}

/** The conditions of GET /admin/stores (Store); its state is its owner's account. */
async function storeListConditions(query) {
  const section = textOf(query, 'section');
  if (section && !mongoose.isValidObjectId(section)) throw new ListFilterError(WRONG_VALUE);
  const state = chosen(query, 'account', ACCOUNT_STATES);
  return [
    placeCondition(query),
    section && { sectionId: new mongoose.Types.ObjectId(section) },
    state && { userId: { $in: await User.distinct('_id', { role: 'store', deleted: { $ne: true }, ...state }) } },
  ].filter(Boolean);
}

module.exports = {
  ListFilterError, WRONG_VALUE, customerListConditions, driverListConditions, storeListConditions,
};
