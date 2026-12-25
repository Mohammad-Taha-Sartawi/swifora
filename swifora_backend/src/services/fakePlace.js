// A driver's phone that sends a made-up place (a "mock location" app): the
// server refuses the place (routes/users.js) and keeps only how many times,
// the first and the last (User.fakePlace), never where (the owner,
// 2026-12-24). Nobody is frozen for it: his file and a list show it, and the
// team gets one quiet alert per driver per day.
//
// A phone may send its place many times in one minute, so refusals less than
// a minute after the last counted one are the same time, not more.
const User = require('../models/User');
const { alertAdmins } = require('./adminAlerts');
const { searchConditions } = require('./accountSearch');
const { isoDay } = require('./displayTime');
const { pageInfo } = require('./listPage');
const { primaryPhoneOf } = require('./phoneNumbers');
const { governorateKey } = require('./registrationLocation');

const SAME_TIME_MS = 60 * 1000;

/** Whether a refused place was a made-up one. */
const isFake = (body) => body?.isMocked === true || body?.isMocked === 'true';

/** Counts a refused made-up place of [driver]; a demo account's is left out. */
async function noteFakePlace(driver, now = new Date()) {
  if (driver.role !== 'provider' || driver.demoKitId) return;
  const counted = await User.updateOne(
    {
      _id: driver._id,
      $or: [{ 'fakePlace.last': null }, { 'fakePlace.last': { $lte: new Date(now.getTime() - SAME_TIME_MS) } }],
    },
    [{
      $set: {
        fakePlace: {
          count: { $add: [{ $ifNull: ['$fakePlace.count', 0] }, 1] },
          first: { $ifNull: ['$fakePlace.first', now] },
          last: now,
        },
      },
    }],
    { updatePipeline: true },
  );
  if (counted.modifiedCount !== 1) return;
  const today = isoDay(now);
  const alerted = await User.updateOne(
    { _id: driver._id, 'fakePlace.alertDay': { $ne: today } },
    { $set: { 'fakePlace.alertDay': today } },
  );
  if (alerted.modifiedCount === 1) alertAdmins('fake-place', [['driver', driver._id]]);
}

/** For his file; null when it never happened. */
function fakePlaceView(driver) {
  const { count = 0, first = null, last = null } = driver.fakePlace || {};
  return count > 0 ? { count, first, last } : null;
}

async function fakePlaceQuery(search) {
  const query = { 'fakePlace.last': { $exists: true }, role: 'provider', deleted: { $ne: true }, demoKitId: null };
  const conditions = search ? await searchConditions(search) : null;
  if (conditions) query.$and = [conditions.any];
  return query;
}

/** One page of the drivers it happened to, the newest first. */
async function fakePlacePage({ search = '', paging }) {
  const query = await fakePlaceQuery(search);
  const [total, drivers] = await Promise.all([
    User.countDocuments(query),
    User.find(query).sort({ 'fakePlace.last': -1, _id: 1 }).skip(paging.skip).limit(paging.pageSize)
      .select('fullName name publicId phoneNumbers phone area governorate fakePlace').lean(),
  ]);
  return {
    rows: drivers.map((driver) => ({
      id: String(driver._id),
      name: driver.fullName || driver.name || '',
      publicId: driver.publicId || '',
      phone: primaryPhoneOf(driver),
      governorate: governorateKey(driver),
      ...fakePlaceView(driver),
    })),
    ...pageInfo(total, paging),
  };
}

module.exports = { SAME_TIME_MS, fakePlacePage, fakePlaceView, isFake, noteFakePlace };
