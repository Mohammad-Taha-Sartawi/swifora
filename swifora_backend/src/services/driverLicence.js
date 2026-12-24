// The day a driver's licence runs out (the owner, 2026-12-24), written by the
// team in his file. Only for drivers whose day is written: an empty one never
// stops, warns or marks anybody.
//
// The licence is good through its day (Palestine time). From the next day he
// gets no new orders and makes no offers, and an offer he made before cannot
// be accepted, until the team writes a new day. The orders already with him go
// to their end, and his account stays as it is: this is a reason of its own,
// not a freeze. He and the team are told a month before, a week before, on the
// day, and when it has run out, once each (runLicenceReminders).
//
// Kept as text, "2027-01-31": a calendar day has no hour and no time zone, and
// days written so compare in their own order.
const mongoose = require('mongoose');
const { dayStart, formatDate, isoDay } = require('./displayTime');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_YEARS_AHEAD = 30;
const LICENCE_EXPIRED = 'LICENCE_EXPIRED';

/** Whole days from today (Palestine) to [day]; negative once it has passed. */
function daysLeft(day, now = new Date()) {
  const [end, today] = [day, isoDay(now)].map((value) => Date.parse(`${value}T00:00:00Z`));
  return Math.round((end - today) / DAY_MS);
}

/** "2027-01-31" as people read it: 31/01/2027. */
function dayText(day) {
  return formatDate(dayStart(day));
}

/** What the dashboard sent: { day } ('' clears it) or { error }. */
function parseLicenceDay(value, now = new Date()) {
  if (value === null || value === '') return { day: '' };
  if (typeof value !== 'string' || !dayStart(value)) {
    return { error: 'اكتب تاريخ انتهاء الرخصة صح (اليوم والشهر والسنة).' };
  }
  const left = daysLeft(value, now);
  if (left > MAX_YEARS_AHEAD * 366 || left < -MAX_YEARS_AHEAD * 366) {
    return { error: 'سنة انتهاء الرخصة مش منطقية. راجع التاريخ.' };
  }
  return { day: value };
}

function licenceExpired(driver, now = new Date()) {
  const day = driver?.licenseExpiresOn;
  return Boolean(day) && day < isoDay(now);
}

/** The drivers whose licence has run out (User filter). */
function expiredLicenceFilter(now = new Date()) {
  return { licenseExpiresOn: { $gt: '', $lt: isoDay(now) } };
}

/** Everybody else: a day not written, or not passed yet. */
function licenceValidFilter(now = new Date()) {
  return { licenseExpiresOn: { $not: { $gt: '', $lt: isoDay(now) } } };
}

/** Good today, and running out within [days]. */
function licenceSoonFilter(now = new Date(), days = 30) {
  return { licenseExpiresOn: { $gte: isoDay(now), $lte: isoDay(new Date(now.getTime() + days * DAY_MS)) } };
}

/** What the driver reads when an order or an offer is refused for it. */
function licenceExpiredMessage(day) {
  return `رخصتك خلصت يوم ${dayText(day)}، فوقفت عنك الطلبات والعروض الجديدة. ابعت صورة الرخصة الجديدة للدعم وبترجع تشتغل. الطلب اللي معك كمّله عادي.`;
}

/** For the dashboard: { day, daysLeft, state: 'expired' | 'soon' | 'ok' }, or null when none is written. */
function licenceView(driver, now = new Date()) {
  const day = driver?.licenseExpiresOn;
  if (!day) return null;
  const left = daysLeft(day, now);
  const state = left < 0 ? 'expired' : left <= 30 ? 'soon' : 'ok';
  return { day, daysLeft: left, state };
}

// The latest first: a day written late (3 days left) gets the week's notice
// alone, not the month's too.
const STAGES = Object.freeze([
  { key: 'expired', until: -1, title: 'رخصتك خلصت', body: licenceExpiredMessage },
  { key: 'day', until: 0, title: 'رخصتك بتخلص اليوم', body: () => 'اليوم آخر يوم برخصتك. من بكرا بتوقف عنك الطلبات والعروض الجديدة لحد ما نسجّل الرخصة الجديدة. ابعت صورتها للدعم.' },
  { key: 'week', until: 7, title: 'رخصتك قرّبت تخلص', body: (day) => `رخصتك بتخلص يوم ${dayText(day)}. جدّدها وابعت صورتها للدعم حتى ما توقف عنك الطلبات.` },
  { key: 'month', until: 30, title: 'رخصتك بتخلص خلال شهر', body: (day) => `رخصتك بتخلص يوم ${dayText(day)}. جدّدها وابعت صورتها للدعم قبل هاليوم حتى ما توقف عنك الطلبات.` },
]);
const STAGE_ORDER = ['', ...STAGES.map((stage) => stage.key).reverse()];

/** The notice due with [left] days to go, or null when it is still far. */
function stageFor(left) {
  return STAGES.find((stage) => left <= stage.until) || null;
}

/** The fields a new day sets: its notices start over and the bell's is closed. */
function licenceFields(day) {
  return { licenseExpiresOn: day, licenseNoticeStage: '', licenseNoticeOpen: false };
}

/** What he was told before is over: read, and none stays on top of his list saying his licence ran out. */
async function settleLicenceNotices(userId) {
  await require('../models/Notification').updateMany(
    { userId, type: 'account_status', title: { $in: STAGES.map((stage) => stage.title) } },
    { $set: { pinned: false, read: true } },
  );
}

/**
 * Tells every driver whose licence reached a new stage, and the team's bell.
 * Each stage is claimed on the account first, so it is told once whatever
 * runs at the same time. Returns how many drivers were told.
 */
async function runLicenceReminders({ io = null, now = new Date() } = {}) {
  const User = require('../models/User');
  const { createUserNotification } = require('./mobileNotifications');
  const { alertAdmins } = require('./adminAlerts');
  const drivers = await User.find({
    role: 'provider',
    deleted: { $ne: true },
    // A «حساب عرض» driver has no licence to renew.
    demoKitId: null,
    licenseNoticeStage: { $ne: 'expired' },
    licenseExpiresOn: { $gt: '', $lte: isoDay(new Date(now.getTime() + 30 * DAY_MS)) },
  }).select('_id licenseExpiresOn licenseNoticeStage').limit(500).lean();
  let told = 0;
  for (const driver of drivers) {
    const stage = stageFor(daysLeft(driver.licenseExpiresOn, now));
    const before = driver.licenseNoticeStage || '';
    if (!stage || STAGE_ORDER.indexOf(stage.key) <= STAGE_ORDER.indexOf(before)) continue;
    const claimed = await User.updateOne(
      {
        _id: driver._id,
        licenseExpiresOn: driver.licenseExpiresOn,
        licenseNoticeStage: before ? before : { $in: ['', null] },
      },
      { $set: { licenseNoticeStage: stage.key, licenseNoticeOpen: true } },
    );
    if (claimed.modifiedCount !== 1) continue;
    // Only the latest stays on top of his list; and when it ran out his open
    // app reads its (now empty) orders again.
    await settleLicenceNotices(driver._id)
      .catch((error) => console.error('Old licence notices not settled:', error.message));
    if (stage.key === 'expired' && io) io.to(`user:${driver._id}`).emit('provider_profile_updated', {});
    await createUserNotification({
      io,
      userId: driver._id,
      type: 'account_status',
      title: stage.title,
      body: stage.body(driver.licenseExpiresOn),
      pinned: true,
    }).catch((error) => console.error('Licence notice failed:', error.message));
    told += 1;
  }
  if (told > 0) alertAdmins('driver-licence');
  return told;
}

/**
 * The ids of the drivers whose licence ran out: kept out of the live rooms.
 * All of them, wherever they are: an old account's place is written in other
 * ways than its room's name (driverRooms.js), and they are few.
 */
async function expiredDriverIds(now = new Date()) {
  if (mongoose.connection.readyState !== 1) return [];
  const drivers = await require('../models/User')
    .find({ role: 'provider', ...expiredLicenceFilter(now) }).select('_id').lean();
  return drivers.map((driver) => String(driver._id));
}

module.exports = {
  LICENCE_EXPIRED,
  daysLeft,
  dayText,
  expiredDriverIds,
  expiredLicenceFilter,
  licenceExpired,
  licenceExpiredMessage,
  licenceFields,
  licenceSoonFilter,
  licenceValidFilter,
  licenceView,
  parseLicenceDay,
  runLicenceReminders,
  settleLicenceNotices,
  stageFor,
};
