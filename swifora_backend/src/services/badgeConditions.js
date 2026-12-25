// What a driver or a store needs for the blue badge (the owner, 2026-12-24),
// as a ✓ / ✗ list in the file beside the badge's button. It only informs: the
// badge is given and taken by a person (services/accountVerification.js), also
// with something missing, and who has it keeps it.
//
// What the platform knows is worked out each time. What it cannot know (he
// followed the page, rated the app, wrote «تم») is a tick by a staff member,
// kept on the account with who and when. A message «تم» in his support chat is
// shown beside its tick as a help: it may be about anything, so it ticks
// nothing by itself.
const ChatMessage = require('../models/ChatMessage');
const StoreItem = require('../models/StoreItem');
const User = require('../models/User');
const { emailStateOf } = require('./oldAccountsEmail');
const { missingFromFile, neededKinds } = require('./vehiclePapers');

// Ticked by hand: key -> its words.
const HAND_CONDITIONS = Object.freeze({
  page: 'تابع صفحة Facebook وشارك منشور',
  rated: 'قيّم التطبيق',
  said: 'كتب «تم» للدعم',
});
const ITEMS_NEEDED = 5;
const SAID_IT = /^\s*تم[\s.!،✅👍]*$/u;

class BadgeConditionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const known = (key, label, ok, note = '') => ({ key, label, ok: Boolean(ok), hand: false, note });

function handConditions(user, saidAt) {
  return Object.entries(HAND_CONDITIONS).map(([key, label]) => {
    const tick = user.badgeTicks?.[key];
    return {
      key, label, ok: Boolean(tick?.at), hand: true, note: '',
      at: tick?.at || null,
      by: tick?.byName || '',
      ...(key === 'said' ? { saidAt } : {}),
    };
  });
}

/** The answer for a file: the list, and the names of what is missing. */
function conditionsView(conditions, account) {
  return {
    given: account.accountVerified === true,
    conditions,
    missing: conditions.filter((condition) => !condition.ok).map((condition) => condition.label),
  };
}

const emailCondition = (user) => known('email', 'الإيميل مؤكَّد', emailStateOf(user) === 'confirmed');

const DRIVER_FIELDS = 'role email verified emailVerificationRequired googleId appleId accountVerified vehicleType licenseNotAvailable badgeTicks +providerDocuments';

/** The badge's list of driver [id]; null when there is no such driver. */
async function driverBadge(id) {
  const [driver, said] = await Promise.all([
    User.findOne({ _id: id, role: 'provider', deleted: { $ne: true } }).select(DRIVER_FIELDS).lean(),
    ChatMessage.findOne({ userId: id, sender: 'user', text: SAID_IT }).sort({ createdAt: -1 }).select('createdAt').lean(),
  ]);
  if (!driver) return null;
  // His licence, or what his vehicle takes in its place
  // (services/vehiclePapers.js), whether it has run out or not.
  const licence = (driver.providerDocuments || []).some((document) => document.kind === 'driver_license')
    || (!neededKinds(driver).includes('driver_license') && missingFromFile({ ...driver, vehicleType: driver.vehicleType || 'private_car' }).length === 0);
  return conditionsView([
    emailCondition(driver),
    known('licence', 'رخصة القيادة بوثائقه (أو الهوية مع رخصة المركبة)', licence, !licence && driver.licenseNotAvailable ? 'مسجّل بدون رخصة' : ''),
    known('vehicle', 'نوع المركبة معبّى', driver.vehicleType),
    ...handConditions(driver, said?.createdAt || null),
  ], driver);
}

const hasHours = (hours) => Array.isArray(hours) && hours.some((day) => Array.isArray(day) && day.length > 0);

/** The badge's list of [store], whose account is [owner] (both as read). */
async function storeBadge(store, owner) {
  // What a customer sees: items not hidden, with a picture the team approved.
  const items = await StoreItem.countDocuments({
    storeId: store._id,
    status: { $in: ['available', 'sold_out'] },
    adminHidden: { $ne: true },
    $or: [{ 'image.url': { $gt: '' } }, { 'moreImages.url': { $gt: '' } }],
  });
  const pictures = [store.logo?.url ? '' : 'الشعار', store.cover?.url ? '' : 'الغلاف'].filter(Boolean);
  const placed = Number.isFinite(store.location?.lat) && Number.isFinite(store.location?.lng);
  return conditionsView([
    emailCondition(owner),
    known('pictures', 'صورة الشعار وصورة الغلاف (مقبولين)', pictures.length === 0, pictures.length ? `ناقص: ${pictures.join(' و')}` : ''),
    known('location', 'مكانه على الخريطة', placed),
    known('hours', 'ساعات الدوام', hasHours(store.hours)),
    known('items', `${ITEMS_NEEDED} أصناف أو أكثر بصور مقبولة`, items >= ITEMS_NEEDED, `عنده ${items}`),
  ], owner);
}

/**
 * Ticks a hand condition of driver [id], or takes the tick off. A second
 * press changes nothing (the first staff member's name stays). Returns
 * { label, done, changed }.
 */
async function setBadgeTick({ id, key, done, admin }) {
  const label = Object.hasOwn(HAND_CONDITIONS, key) ? HAND_CONDITIONS[key] : '';
  if (!label) throw new BadgeConditionError('هذا الشرط بينحسب لحاله، ما بينعلّم باليد.');
  if (typeof done !== 'boolean') throw new BadgeConditionError('حدّد: تعليم أو شيل العلامة.');
  const field = `badgeTicks.${key}`;
  const driver = { _id: id, role: 'provider', deleted: { $ne: true } };
  const update = done
    ? { $set: { [field]: { at: new Date(), byId: admin?.id || null, byName: admin?.fullName || admin?.email || '' } } }
    : { $unset: { [field]: 1 } };
  const result = await User.updateOne({ ...driver, [`${field}.at`]: { $exists: !done } }, update);
  if (result.matchedCount === 0 && !await User.exists(driver)) throw new BadgeConditionError('السائق غير موجود', 404);
  return { label, done, changed: result.matchedCount === 1 };
}

module.exports = {
  BadgeConditionError, HAND_CONDITIONS, ITEMS_NEEDED, SAID_IT, driverBadge, setBadgeTick, storeBadge,
};
