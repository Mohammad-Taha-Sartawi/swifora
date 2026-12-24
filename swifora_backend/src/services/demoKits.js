// «حساب عرض» (the owner, 2026-12-18): three accounts for someone showing
// the app, closed on themselves (models/DemoKit.js).
//
// One username, <login>@demo.swifora.com, and one password. Signing in
// with it and a role (customer, provider, store) opens that account of the
// kit, so the apps already in the stores work too; the app's bar switches
// between the three (POST /api/auth/demo-switch).
//
// Closed: an account's [demoKitId] is matched everywhere orders, drivers
// and stores meet (services/orderVisibility.js, orderAnnouncement.js,
// routes/stores.js, routes/storeOrders.js…): a kit's orders reach only its
// driver, its store is seen only by its customer, and a real account sees
// none of it. Stopped by the team, or by itself at [expiresAt].
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const DemoKit = require('../models/DemoKit');
const User = require('../models/User');
const Store = require('../models/Store');
const StoreSection = require('../models/StoreSection');
const { storeText, storeLocationFromText, STORE_NAME_MAX } = require('./storeFields');
const { canonicalArea, isValidAreaForGovernorate } = require('./registrationLocation');
const { executeTransaction } = require('./transaction');
const { generatePublicId } = require('../utils/publicId');
const { normalizePhoneNumber, isValidPhoneNumber } = require('./phoneNumbers');
const {
  PASSWORD_HASH_ROUNDS,
  isValidMobilePassword,
  MIN_MOBILE_PASSWORD_LENGTH,
} = require('../security/passwordPolicy');

const DEMO_DOMAIN = 'demo.swifora.com';
const DEMO_ROLES = Object.freeze(['customer', 'provider', 'store']);
const LOGIN_PATTERN = /^[a-z0-9][a-z0-9._-]{1,30}$/;
const MAX_DAYS = 90;

class DemoKitError extends Error {
  /** [field]: the form's box that is wrong (the dashboard marks it). */
  constructor(message, status = 400, field = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

function emailParts(email) {
  const value = String(email || '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0) return null;
  return { local: value.slice(0, at), domain: value.slice(at + 1) };
}

/** True for any address of the demo domain (no real account may use it). */
function isDemoEmail(email) {
  return emailParts(email)?.domain === DEMO_DOMAIN;
}

/** The kit's account to sign in to: <login>+<role>@demo.swifora.com. */
function demoAccountEmail(email, role) {
  const parts = emailParts(email);
  if (!parts || parts.domain !== DEMO_DOMAIN || !DEMO_ROLES.includes(role)) return email;
  if (parts.local.includes('+')) return email;
  return `${parts.local}+${role}@${DEMO_DOMAIN}`;
}

/** The kit an account or order belongs to, or null for a real one. */
function kitIdOf(value) {
  return value?.demoKitId || null;
}

function sameKit(a, b) {
  return String(kitIdOf(a) || '') === String(kitIdOf(b) || '');
}

function daysFrom(value) {
  const days = Math.round(Number(value));
  if (!Number.isFinite(days) || days < 1 || days > MAX_DAYS) {
    throw new DemoKitError(`المدة من يوم إلى ${MAX_DAYS} يوماً.`, 400, 'days');
  }
  return days;
}

function isRunning(kit, now = new Date()) {
  return Boolean(kit) && kit.status === 'active' && kit.expiresAt > now;
}

function accountIds(kit) {
  return [kit.customerId, kit.providerId, kit.storeUserId];
}

async function createKit(body = {}, { admin = {}, now = new Date() } = {}) {
  const name = String(body.name || '').trim().slice(0, 61);
  if (name.length < 2 || name.length > 60) throw new DemoKitError('اكتب اسم صاحب العرض (من حرفين إلى 60).', 400, 'name');
  const login = String(body.login || '').trim().toLowerCase();
  if (!LOGIN_PATTERN.test(login)) {
    throw new DemoKitError('اسم المستخدم: حروف إنجليزية صغيرة أو أرقام (من 2 إلى 31)، بدون مسافات.', 400, 'login');
  }
  const password = typeof body.password === 'string' ? body.password : '';
  if (!isValidMobilePassword(password)) {
    throw new DemoKitError(`كلمة السر ${MIN_MOBILE_PASSWORD_LENGTH} حرفاً على الأقل.`, 400, 'password');
  }
  const storeName = storeText(body.storeName, STORE_NAME_MAX);
  if (!storeName || storeName.length < 2) throw new DemoKitError('اكتب اسم متجر العرض.', 400, 'storeName');
  const governorate = String(body.governorate || '').trim();
  const area = canonicalArea(governorate, body.area);
  if (!isValidAreaForGovernorate(governorate, area)) throw new DemoKitError('اختر المحافظة والقرية أو المدينة.', 400, governorate ? 'area' : 'governorate');
  const location = storeLocationFromText(body.location);
  if (!location) {
    throw new DemoKitError(/^https?:\/\/\S+$/i.test(String(body.location || '').trim())
      ? 'هالرابط ما فيه الموقع (الرابط القصير من الجوال ما بيحمله). افتحه بالمتصفح، استنّى الخريطة تفتح، وانسخ الرابط من شريط العنوان فوق، أو الصق الإحداثيات مثل: 31.90, 35.20.'
      : 'موقع المتجر غير مفهوم. الصق رابط المكان من خرائط Google، أو الإحداثيات مثل: 31.90, 35.20.', 400, 'location');
  }
  const phone = normalizePhoneNumber(body.phone);
  if (!isValidPhoneNumber(phone)) throw new DemoKitError('رقم الجوال غير صحيح. مثل: 0599123456', 400, 'phone');
  const days = daysFrom(body.days ?? 3);
  const section = mongoose.isValidObjectId(body.sectionId)
    ? await StoreSection.findOne({ _id: body.sectionId, active: true }).select('_id').lean()
    : await StoreSection.findOne({ active: true }).sort({ sortOrder: 1 }).select('_id').lean();
  if (!section) throw new DemoKitError('ما في قسم متاجر شغّال.', 400, 'sectionId');
  if (await DemoKit.exists({ login })) throw new DemoKitError('اسم المستخدم مستعمل بحساب عرض ثاني.', 409, 'login');
  const emails = DEMO_ROLES.map((role) => demoAccountEmail(`${login}@${DEMO_DOMAIN}`, role));
  if (await User.exists({ email: { $in: emails } })) throw new DemoKitError('اسم المستخدم مستعمل.', 409, 'login');

  const hashed = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
  // Nothing to pay: a demo store is never billed, frozen or closed for it.
  const billing = { plan: 'none', enabled: false };
  const kitId = new mongoose.Types.ObjectId();
  const publicIds = [];
  for (let i = 0; i < 3; i += 1) publicIds.push(await generatePublicId());
  const label = { customer: 'زبون', provider: 'سائق', store: 'متجر' };

  return executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const accounts = {};
      for (const [index, role] of DEMO_ROLES.entries()) {
        const [user] = await User.create([{
          fullName: `${name} (عرض ${label[role]})`,
          email: emails[index],
          phoneNumbers: [{ number: phone, primary: true }],
          password: hashed,
          role,
          area,
          governorate,
          governorateLevel: false,
          publicId: publicIds[index],
          status: 'active',
          verified: true,
          emailVerificationRequired: false,
          demoKitId: kitId,
        }], { session });
        accounts[role] = user;
      }
      const [store] = await Store.create([{
        userId: accounts.store._id,
        name: storeName,
        sectionId: section._id,
        description: 'متجر للعرض',
        phone,
        governorate,
        area,
        location,
        billing,
        open: true,
      }], { session });
      const [kit] = await DemoKit.create([{
        _id: kitId,
        name,
        login,
        status: 'active',
        expiresAt: new Date(now.getTime() + days * 24 * 60 * 60 * 1000),
        customerId: accounts.customer._id,
        providerId: accounts.provider._id,
        storeUserId: accounts.store._id,
        storeId: store._id,
        governorate,
        area,
        createdBy: { id: String(admin.id || ''), name: String(admin.name || '') },
        createdAt: now,
      }], { session });
      return kit;
    },
  });
}

/** Ends every session of the kit's accounts at once and closes them. */
async function closeAccounts(kit, io) {
  await User.updateMany(
    { _id: { $in: accountIds(kit) }, demoKitId: kit._id },
    { $set: { status: 'inactive' }, $inc: { sessionVersion: 1 } },
  );
  if (io) {
    for (const id of accountIds(kit)) io.in(`user:${id}`).disconnectSockets(true);
  }
}

async function findKit(id) {
  const kit = mongoose.isValidObjectId(id) ? await DemoKit.findById(id) : null;
  if (!kit) throw new DemoKitError('حساب العرض مش موجود.', 404);
  return kit;
}

async function stopKit(id, { io = null, reason = 'team', now = new Date() } = {}) {
  const kit = await findKit(id);
  kit.status = 'stopped';
  kit.stoppedAt = now;
  kit.stopReason = reason;
  await kit.save();
  await closeAccounts(kit, io);
  return kit;
}

async function startKit(id, { days, now = new Date() } = {}) {
  const kit = await findKit(id);
  const length = daysFrom(days ?? 3);
  kit.status = 'active';
  kit.stoppedAt = null;
  kit.stopReason = '';
  kit.expiresAt = new Date(now.getTime() + length * 24 * 60 * 60 * 1000);
  await kit.save();
  await User.updateMany({ _id: { $in: accountIds(kit) }, demoKitId: kit._id }, { $set: { status: 'active' } });
  return kit;
}

async function extendKit(id, { days, now = new Date() } = {}) {
  const kit = await findKit(id);
  if (!isRunning(kit, now)) throw new DemoKitError('حساب العرض موقوف: شغّله بدل ما تمدّده.');
  kit.expiresAt = new Date(kit.expiresAt.getTime() + daysFrom(days) * 24 * 60 * 60 * 1000);
  await kit.save();
  return kit;
}

/** A new password; every device signed in with the old one is signed out. */
async function setKitPassword(id, password, { io = null } = {}) {
  const kit = await findKit(id);
  if (!isValidMobilePassword(typeof password === 'string' ? password : '')) {
    throw new DemoKitError(`كلمة السر ${MIN_MOBILE_PASSWORD_LENGTH} حرفاً على الأقل.`);
  }
  const hashed = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
  await User.updateMany(
    { _id: { $in: accountIds(kit) }, demoKitId: kit._id },
    { $set: { password: hashed }, $inc: { sessionVersion: 1 } },
  );
  if (io) {
    for (const accountId of accountIds(kit)) io.in(`user:${accountId}`).disconnectSockets(true);
  }
  return kit;
}

/** Kits whose time is up stop by themselves (from the order sweep). */
async function expireKits(io = null, now = new Date()) {
  const due = await DemoKit.find({ status: 'active', expiresAt: { $lte: now } }).select('_id').lean();
  for (const kit of due) {
    await stopKit(kit._id, { io, reason: 'expired', now });
  }
  return due.length;
}

/** The kit's account of [role] for [user], while the kit runs. */
async function switchTarget(user, role, now = new Date()) {
  if (!user?.demoKitId) throw new DemoKitError('هاد مش حساب عرض.', 403);
  if (!DEMO_ROLES.includes(role)) throw new DemoKitError('اختر زبون أو سائق أو متجر.');
  const kit = await DemoKit.findById(user.demoKitId).lean();
  if (!isRunning(kit, now)) throw new DemoKitError('حساب العرض موقوف.', 403);
  const targetId = { customer: kit.customerId, provider: kit.providerId, store: kit.storeUserId }[role];
  const target = await User.findOne({ _id: targetId, demoKitId: kit._id, role, status: 'active', deleted: { $ne: true } });
  if (!target) throw new DemoKitError('حساب العرض موقوف.', 403);
  return target;
}

/** What the dashboard lists. */
async function listKits(now = new Date()) {
  const kits = await DemoKit.find({}).sort({ createdAt: -1 }).limit(200).lean();
  const stores = await Store.find({ _id: { $in: kits.map((kit) => kit.storeId) } }).select('name').lean();
  const storeNames = new Map(stores.map((store) => [String(store._id), store.name]));
  return kits.map((kit) => ({
    id: String(kit._id),
    name: kit.name,
    username: `${kit.login}@${DEMO_DOMAIN}`,
    running: isRunning(kit, now),
    status: kit.status,
    expiresAt: kit.expiresAt,
    stoppedAt: kit.stoppedAt,
    stopReason: kit.stopReason,
    storeName: storeNames.get(String(kit.storeId)) || '',
    storeId: String(kit.storeId),
    governorate: kit.governorate,
    area: kit.area,
    accounts: { customer: String(kit.customerId), provider: String(kit.providerId), store: String(kit.storeUserId) },
    createdBy: kit.createdBy?.name || '',
    createdAt: kit.createdAt,
  }));
}

module.exports = {
  DEMO_DOMAIN,
  DEMO_ROLES,
  DemoKitError,
  isDemoEmail,
  demoAccountEmail,
  kitIdOf,
  sameKit,
  isRunning,
  createKit,
  stopKit,
  startKit,
  extendKit,
  setKitPassword,
  expireKits,
  switchTarget,
  listKits,
};
