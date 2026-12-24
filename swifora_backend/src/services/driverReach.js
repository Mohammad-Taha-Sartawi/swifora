// Which drivers get new orders, and why one does not (the owner, 2026-12-24).
//
// The filters here are the ones the real sending uses (orderAnnouncement.js,
// orderWiden.js, orderDrivers.js, orderLifecycle.js), and stopReasons says the
// same rules in words, for «مش عم توصله طلبات» in the dashboard. A rule added
// to one belongs in the other; integration/driver-reach.integration.js holds
// them together.
const PushToken = require('../models/PushToken');
const User = require('../models/User');
const { appTooOld, codeDeadline } = require('./codeRequired');
const { formatDateTime } = require('./displayTime');
const { dayText, licenceExpired } = require('./driverLicence');
const { STOP_FIELDS, driverStop, notStoppedFilter, papersFrozen } = require('./driverStops');
const { SEEN_WINDOW_MS, recentlySeenFilter } = require('./driverPresence');
const { placeStops, stopFor } = require('./placeStops');
const { heldOutside } = require('./outsideRule');
const { governorateKey, isValidAreaForGovernorate } = require('./registrationLocation');
const { isWithinHours, publicHours } = require('./storeHours');

/** Active, switched on, not frozen for unpaid commission, licence still good, no paper long overdue. */
function takesOrdersFilter(now = new Date()) {
  return {
    role: 'provider',
    status: 'active',
    deleted: { $ne: true },
    isAvailable: { $ne: false },
    'commissionBilling.frozenAt': null,
    ...notStoppedFilter(now),
  };
}

/** The same for one driver already read. */
function driverTakesOrders(driver, now = new Date()) {
  return Boolean(driver)
    && driver.status === 'active'
    && driver.deleted !== true
    && driver.isAvailable !== false
    && !driver.commissionBilling?.frozenAt
    && !driverStop(driver, now);
}

/** Whether an offer [driver] sent on [order] can still be accepted by the customer. */
function offerStands(driver, order) {
  return driverTakesOrders(driver) && !heldOutside(driver, order);
}

/** What the two above read of a driver (populate or select). */
const TAKES_ORDERS_FIELDS = `status deleted isAvailable commissionBilling.frozenAt governorate area outsideBan.at ${STOP_FIELDS}`;

/** Not held by an order already with them. */
function notBusyFilter(now = new Date()) {
  return { $or: [{ blockedUntil: null }, { blockedUntil: { $lte: now } }] };
}

/**
 * The drivers a new order is sent to: they take orders, used the app in the
 * last 24 hours and have no order with them. [also]: more conditions (which
 * place, which vehicle).
 */
function reachableDriversFilter(now = new Date(), also = []) {
  return {
    ...takesOrdersFilter(now),
    ...recentlySeenFilter(now),
    $and: [notBusyFilter(now), ...also.filter(Boolean)],
  };
}

// What stopReasons reads of a driver.
const REACH_FIELDS = `${TAKES_ORDERS_FIELDS} frozenUntil lastSeenAt blockedUntil workHours governorateLevel demoKitId codeAppAt`;

/** "3 أيام", "ساعتين"… since [date]. */
function agoText(date, now) {
  const hours = Math.max(1, Math.floor((now - new Date(date)) / (60 * 60 * 1000)));
  if (hours < 48) return `${hours} ساعة`;
  const days = Math.floor(hours / 24);
  if (days === 2) return 'يومين';
  return days <= 10 ? `${days} أيام` : `${days} يوم`;
}

function accountReasons(driver, now) {
  const reasons = [];
  const add = (code, text) => reasons.push({ code, text });
  if (driver.status === 'pending') add('NOT_ACTIVE', 'حسابه لسا ما انقبل');
  else if (driver.deleted === true || driver.status !== 'active') {
    add('NOT_ACTIVE', driver.frozenUntil ? `حسابه مجمّد لحد ${formatDateTime(driver.frozenUntil)}` : 'حسابه مجمّد');
  }
  if (driver.commissionBilling?.frozenAt) add('FROZEN', 'خدمته مجمّدة لأنه ما دفع المستحق عليه');
  if (licenceExpired(driver, now)) add('LICENCE_EXPIRED', `رخصته خلصت يوم ${dayText(driver.licenseExpiresOn)}`);
  if (papersFrozen(driver)) add('PAPERS_MISSING', 'ناقصه وثائق مطلوبة وخلص موعدها');
  if (driver.isAvailable === false) {
    const hours = driver.workHours?.auto === true ? publicHours(driver.workHours.hours) : null;
    if (hours && !isWithinHours(driver.workHours.hours, now)) add('OUT_OF_HOURS', 'برّا ساعات دوامه');
    else add('UNAVAILABLE', 'مسكّر استقبال الطلبات');
  }
  if (!driver.lastSeenAt) add('NOT_SEEN', 'ما فتح التطبيق ولا مرة');
  else if (now - new Date(driver.lastSeenAt) > SEEN_WINDOW_MS) add('NOT_SEEN', `ما فتح التطبيق من ${agoText(driver.lastSeenAt, now)}`);
  if (driver.blockedUntil && new Date(driver.blockedUntil) > now) add('BUSY', 'معه طلب هلأ');
  return reasons;
}

/** What is wrong with where he works. A «حساب عرض» driver works by his kit, not by place. */
function placeReasons(driver, stops) {
  if (driver.demoKitId) return [];
  const governorate = governorateKey(driver);
  const everywhere = Boolean(governorate) && driver.governorateLevel === true;
  const stop = stopFor(stops, driver);
  if (stop && (!stop.area || !everywhere)) {
    return [{ code: 'PLACE_STOPPED', text: stop.area ? 'الطلبات موقوفة بقريته أو مدينته' : 'الطلبات موقوفة بمحافظته' }];
  }
  if (everywhere) return [];
  if (!driver.area) return [{ code: 'NO_AREA', text: 'ما في قرية أو مدينة بملفه' }];
  return isValidAreaForGovernorate(governorate, driver.area)
    ? []
    : [{ code: 'WRONG_AREA', text: 'القرية أو المدينة اللي بملفه مش من القائمة' }];
}

/**
 * Why [driver] gets no orders now, in the team's words ({ code, text } each);
 * empty when he does. The last two let him see orders but not hear of them, or
 * not price them.
 */
function stopReasons(driver, { now = new Date(), tokens = [], deadline = null, stops = [] } = {}) {
  const reasons = [...accountReasons(driver, now), ...placeReasons(driver, stops)];
  if (tokens.length === 0) {
    reasons.push({ code: 'NO_PUSH', text: 'تلفونه ما بيستقبل إشعارات: ما بيعرف بالطلب إلا والتطبيق مفتوح' });
  }
  if (appTooOld({ codeAppAt: driver.codeAppAt, tokens, deadline, now })) {
    reasons.push({ code: 'OLD_APP', text: 'تطبيقه قديم: بيشوف الطلبات وما بيقدر يقدّم عرض لحد ما يحدّثه' });
  }
  return reasons;
}

/** stopReasons of every one of [drivers], by id: one query for their phones. */
async function reasonsOf(drivers, now = new Date()) {
  if (drivers.length === 0) return new Map();
  const [tokens, deadline, stops] = await Promise.all([
    PushToken.find({ userId: { $in: drivers.map((driver) => driver._id) } }).select('userId platform appBuild updatedAt').lean(),
    codeDeadline(),
    placeStops(),
  ]);
  const byDriver = new Map();
  for (const token of tokens) {
    const id = String(token.userId);
    byDriver.set(id, [...(byDriver.get(id) || []), token]);
  }
  return new Map(drivers.map((driver) => [
    String(driver._id),
    stopReasons(driver, { now, tokens: byDriver.get(String(driver._id)) || [], deadline, stops }),
  ]));
}

/** The ids of [filter]'s drivers who get no orders now: the list's filter, by the same words as its mark. */
async function unreachedDriverIds(filter, now = new Date()) {
  const drivers = await User.find(filter).select(REACH_FIELDS).lean();
  const reasons = await reasonsOf(drivers, now);
  return drivers.filter((driver) => reasons.get(String(driver._id)).length > 0).map((driver) => driver._id);
}

module.exports = {
  REACH_FIELDS,
  TAKES_ORDERS_FIELDS,
  driverTakesOrders,
  notBusyFilter,
  offerStands,
  reachableDriversFilter,
  reasonsOf,
  stopReasons,
  takesOrdersFilter,
  unreachedDriverIds,
};
