// Drivers who take orders outside their governorate, for the team (the owner,
// 2026-12-24): who has it on, switching it off for one, and forbidding it for
// one with a reason he sees. How such orders find their drivers:
// services/crossGovernorate.js; what forbidding keeps from him:
// services/outsideRule.js.
//
// Switched off, he may switch it on again. Forbidden, his switch is off and
// refuses (routes/users.js) until the team allows it; then it stays off for
// him to switch on, since that needs his consent to the GPS use.
const User = require('../models/User');
const { FRESH_LOCATION_MS } = require('./crossGovernorate');
const { searchConditions } = require('./accountSearch');
const { pageInfo } = require('./listPage');
const { governorateKey } = require('./registrationLocation');
const { arabicAreaName } = require('./locationCatalog');
const { createUserNotification } = require('./mobileNotifications');
const { publicMobileUser } = require('./mobileSession');
const { primaryPhoneOf } = require('./phoneNumbers');
const { forbiddenText, isForbidden } = require('./outsideRule');

const REASON_MIN = 3;
const REASON_MAX = 300;
const LISTS = Object.freeze(['on', 'forbidden']);
const TELL_AGAIN_MS = 10 * 60 * 1000;
const FORBIDDEN_TITLE = 'الطلبات برّا محافظتك ممنوعة عنك';

class OutsideError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** For his file. */
function outsideView(driver, now = new Date()) {
  const fresh = driver.currentGovernorateAt && now - new Date(driver.currentGovernorateAt) <= FRESH_LOCATION_MS;
  return {
    on: driver.crossGovernorateOptIn === true,
    since: driver.crossGovernorateOptIn === true ? driver.crossGovernorateConsentAt || null : null,
    home: governorateKey(driver),
    // Where he is now, while his phone says so; never where he was.
    now: fresh ? driver.currentGovernorate || '' : '',
    forbidden: isForbidden(driver)
      ? { at: driver.outsideBan.at, reason: driver.outsideBan.reason || '', by: driver.outsideBan.byName || '' }
      : null,
  };
}

const driverOf = (id) => ({ _id: id, role: 'provider', deleted: { $ne: true } });

/** Changes the driver while [filter] holds; [moved]: said when it no longer does. */
async function change(id, filter, update, moved) {
  const driver = await User.findOneAndUpdate({ ...driverOf(id), ...filter }, update, { returnDocument: 'after' });
  if (driver) return driver;
  if (await User.exists(driverOf(id))) throw new OutsideError(409, moved);
  throw new OutsideError(404, 'السائق غير موجود');
}

/** His open app shows the switch as it is now, and a notice says why. */
async function tell(io, driver, title, body) {
  if (io) {
    io.to(`user:${driver._id}`).emit('provider_profile_updated', {
      user: publicMobileUser(driver), isAvailable: driver.isAvailable !== false, status: driver.status,
    });
  }
  await createUserNotification({ io, userId: driver._id, type: 'account_status', title, body })
    .catch((error) => console.error('Outside notice failed:', error.message));
}

const OFF = Object.freeze({ crossGovernorateOptIn: false, currentGovernorate: '', currentGovernorateAt: null });

async function switchOutsideOff({ io = null, id }) {
  const driver = await change(id, { crossGovernorateOptIn: true }, { $set: OFF }, 'مسكّر أصلاً. حدّث الملف.');
  await tell(io, driver, 'تسكّر استقبال الطلبات برّا محافظتك', 'سكّره فريق سويفورا. طلبات منطقتك بتضل توصلك عادي، وبتقدر ترجّعه من التطبيق متى ما بدك.');
  return driver;
}

async function forbidOutside({ io = null, id, reason: typed, admin = null }) {
  const reason = typeof typed === 'string' ? typed.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new OutsideError(400, `اكتب السبب من ${REASON_MIN} إلى ${REASON_MAX} حرف: بيوصل للسائق.`);
  }
  const outsideBan = {
    at: new Date(), reason, byId: admin?.id || null, byName: String(admin?.fullName || admin?.email || '').slice(0, 120),
  };
  const driver = await change(id, { 'outsideBan.at': null }, { $set: { ...OFF, outsideBan } }, 'ممنوع أصلاً. حدّث الملف.');
  await tell(io, driver, FORBIDDEN_TITLE, `${forbiddenText(driver)} طلبات منطقتك بتضل توصلك عادي.`);
  return { driver, reason };
}

/**
 * He pressed his switch while it is forbidden. An app from before this only
 * says it did not save, so a notice says why: at most one in ten minutes.
 * Returns the words.
 */
async function refuseSwitch({ io = null, id, now = new Date() }) {
  const claimed = await User.findOneAndUpdate(
    { _id: id, 'outsideBan.at': { $exists: true }, $or: [{ 'outsideBan.toldAt': null }, { 'outsideBan.toldAt': { $lte: new Date(now.getTime() - TELL_AGAIN_MS) } }] },
    { $set: { 'outsideBan.toldAt': now } },
    { returnDocument: 'after' },
  );
  if (claimed) {
    await tell(io, claimed, FORBIDDEN_TITLE, forbiddenText(claimed));
    return forbiddenText(claimed);
  }
  const driver = await User.findById(id).select('outsideBan').lean();
  // Allowed again this very moment: he presses once more.
  return isForbidden(driver) ? forbiddenText(driver) : 'ما انحفظ. جرّب كمان مرة.';
}

async function allowOutside({ io = null, id }) {
  const driver = await change(id, { 'outsideBan.at': { $exists: true } }, { $unset: { outsideBan: 1 } }, 'مسموح أصلاً. حدّث الملف.');
  await tell(io, driver, 'رجع مسموح تشتغل برّا محافظتك', 'إذا بدك طلبات برّا محافظتك، شغّلها من التطبيق.');
  return driver;
}

/** Which drivers a list is about: who has it on, or who may not. */
async function outsideQuery({ list, search }) {
  const query = {
    role: 'provider',
    deleted: { $ne: true },
    demoKitId: null,
    ...(list === 'forbidden' ? { 'outsideBan.at': { $exists: true } } : { crossGovernorateOptIn: true }),
  };
  const conditions = search ? await searchConditions(search) : null;
  if (conditions) query.$and = [conditions.any];
  return query;
}

/** One page of the list [list]: { rows, counts, ...paging }. */
async function outsideDriversPage({ list = 'on', search = '', paging }) {
  const [on, forbidden] = await Promise.all(LISTS.map(async (each) => User.countDocuments(await outsideQuery({ list: each, search }))));
  const drivers = await User.find(await outsideQuery({ list, search }))
    .sort({ [list === 'forbidden' ? 'outsideBan.at' : 'crossGovernorateConsentAt']: -1, _id: 1 })
    .skip(paging.skip).limit(paging.pageSize)
    .select('fullName name publicId phoneNumbers phone area governorate crossGovernorateOptIn crossGovernorateConsentAt currentGovernorate currentGovernorateAt outsideBan')
    .lean();
  const counts = { on, forbidden };
  return {
    rows: await Promise.all(drivers.map(async (driver) => ({
      id: String(driver._id),
      name: driver.fullName || driver.name || '',
      publicId: driver.publicId || '',
      phone: primaryPhoneOf(driver),
      area: await arabicAreaName(driver.area, { governorate: governorateKey(driver) }),
      ...outsideView(driver),
    }))),
    counts,
    ...pageInfo(counts[list], paging),
  };
}

module.exports = {
  LISTS, OutsideError, allowOutside, forbidOutside, outsideDriversPage, outsideView, refuseSwitch, switchOutsideOff,
};
