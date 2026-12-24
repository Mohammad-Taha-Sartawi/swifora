// «رمز الاستلام» is a must (the owner, 2026-12-23), without locking out
// drivers still on an app that has no box for it.
//
//   - A driver known to have an app with the box (User.codeAppAt), or whose
//     phones all do: an order finishes with the customer's code. Without it
//     («الزبون ما معه الرمز», or a request from an old app) the customer
//     confirms from their phone or the team completes it from the dashboard;
//     it never completes by itself (Order.customerMustConfirm).
//   - An old app: finishes as before codes (it completes by itself after 15
//     minutes) until the deadline, GRACE_MS after the server first runs this.
//     Then every delivery started since follows the rule above, and an old
//     app takes no new orders before it is updated. The order already with
//     the driver is always finished: nothing here refuses a finish.
const AppFeature = require('../models/AppFeature');
const PushToken = require('../models/PushToken');
const User = require('../models/User');
const { PLATFORMS } = require('./appUpdates');
const { formatDate } = require('./displayTime');
const { createUserNotification } = require('./mobileNotifications');

const DEADLINE_KEY = 'deliveryCode';
const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_MS = 7 * DAY_MS;
// The first store builds known to have the box: Android 3020 (an order was
// finished with a code from it, 2026-12-22) and iPhone 15.
const FIRST_BUILD = Object.freeze({ android: 3020, ios: 15 });
// A phone not heard from for this long says nothing about today's app.
const TOKEN_FRESH_MS = 14 * DAY_MS;
const NOTICE_EVERY_MS = 60 * 60 * 1000;

/**
 * Starts the grace period on the first run; later runs keep its date, or
 * what the owner chose since (services/codeDeadlineSettings.js).
 */
async function startCodeGrace({ now = new Date() } = {}) {
  await AppFeature.updateOne(
    { key: DEADLINE_KEY },
    { $setOnInsert: { enabled: true, deadline: new Date(now.getTime() + GRACE_MS), updatedAt: now } },
    { upsert: true },
  );
}

/** The day old apps stop, or null when the grace has not started or the owner stopped it. */
async function codeDeadline() {
  const doc = await AppFeature.findOne({ key: DEADLINE_KEY }).select('enabled deadline').lean();
  return doc?.enabled === false ? null : doc?.deadline || null;
}

/** Notes that the driver's app has the box (it sent what only such an app does). */
async function noteCodeApp(driverId, { now = new Date() } = {}) {
  await User.updateOne({ _id: driverId, codeAppAt: null }, { $set: { codeAppAt: now } });
}

/** 'new', 'old' or 'unknown', from the phones the driver used lately. */
function appOfTokens(tokens, now = new Date()) {
  const fresh = tokens.filter((token) => PLATFORMS.includes(token.platform)
    && token.updatedAt && now.getTime() - new Date(token.updatedAt).getTime() <= TOKEN_FRESH_MS);
  if (fresh.length === 0) return 'unknown';
  const old = fresh.filter((token) => !token.appBuild || token.appBuild < FIRST_BUILD[token.platform]);
  if (old.length === fresh.length) return 'old';
  return old.length === 0 ? 'new' : 'unknown';
}

async function driverApp(driverId, now = new Date()) {
  const [driver, tokens] = await Promise.all([
    User.findById(driverId).select('codeAppAt').lean(),
    PushToken.find({ userId: driverId }).select('platform appBuild updatedAt').lean(),
  ]);
  return driver?.codeAppAt ? 'new' : appOfTokens(tokens, now);
}

/**
 * Whether [order], finished without its code, waits for the customer or the
 * team instead of completing by itself. [saidWithoutCode]: the app has the
 * box and the driver pressed «الزبون ما معه الرمز».
 */
async function mustBeConfirmed({ order, providerId, saidWithoutCode, now = new Date() }) {
  if (saidWithoutCode) return true;
  const deadline = await codeDeadline();
  if (deadline && order?.fulfillingAt && new Date(order.fulfillingAt) >= deadline) return true;
  return await driverApp(providerId, now) === 'new';
}

/** Whether the driver has to update the app before taking a new order, from what is known of him already. */
function appTooOld({ codeAppAt = null, tokens = [], deadline = null, now = new Date() }) {
  return Boolean(deadline) && now >= deadline && !codeAppAt && appOfTokens(tokens, now) === 'old';
}

/** The same, reading him. */
async function mustUpdateFirst(driverId, { now = new Date() } = {}) {
  const deadline = await codeDeadline();
  if (!deadline || now < deadline) return false;
  return await driverApp(driverId, now) === 'old';
}

const UPDATE_FIRST_MESSAGE = 'نسختك من التطبيق قديمة وما فيها خانة رمز الاستلام. حدّث التطبيق من المتجر حتى تقدر تقدّم عروض على طلبات جديدة. الطلب اللي معك كمّله عادي.';

let lastNoticeAt = 0;

/** Tells each driver on an old app, once, to update it and until when. */
async function notifyOldDriverApps({ io = null, now = new Date(), force = false } = {}) {
  if (!force && now.getTime() - lastNoticeAt < NOTICE_EVERY_MS) return 0;
  const deadline = await codeDeadline();
  if (!deadline) return 0;
  lastNoticeAt = now.getTime();
  const drivers = await User.find({
    role: 'provider', status: 'active', codeAppAt: null, codeUpdateNoticeAt: null,
  }).select('_id').lean();
  if (drivers.length === 0) return 0;
  const tokens = await PushToken.find({ userId: { $in: drivers.map((driver) => driver._id) } })
    .select('userId platform appBuild updatedAt').lean();
  const byDriver = new Map();
  for (const token of tokens) {
    const key = String(token.userId);
    byDriver.set(key, [...(byDriver.get(key) || []), token]);
  }
  const when = now < deadline
    ? `حدّث التطبيق من المتجر قبل ${formatDate(deadline)}. بعدها ما بتقدر تقدّم عروض على طلبات جديدة حتى تحدّثه.`
    : 'حدّث التطبيق من المتجر حتى تقدر تقدّم عروض على طلبات جديدة.';
  let told = 0;
  for (const driver of drivers) {
    if (appOfTokens(byDriver.get(String(driver._id)) || [], now) !== 'old') continue;
    const claimed = await User.updateOne(
      { _id: driver._id, codeUpdateNoticeAt: null },
      { $set: { codeUpdateNoticeAt: now } },
    );
    if (!claimed.modifiedCount) continue;
    await createUserNotification({
      io,
      userId: driver._id,
      type: 'account_status',
      title: 'حدّث التطبيق: رمز الاستلام صار ضروري',
      body: `صار تسليم الطلب برمز بيعطيك إياه الزبون، ونسختك القديمة ما فيها خانة الرمز. ${when} الطلب اللي معك كمّله عادي.`,
    });
    told += 1;
  }
  return told;
}

module.exports = {
  DEADLINE_KEY,
  FIRST_BUILD,
  GRACE_MS,
  UPDATE_FIRST_MESSAGE,
  appOfTokens,
  appTooOld,
  codeDeadline,
  mustBeConfirmed,
  mustUpdateFirst,
  noteCodeApp,
  notifyOldDriverApps,
  startCodeGrace,
};
