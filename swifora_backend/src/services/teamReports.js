// A report the team opens itself, for a complaint that came by phone or
// WhatsApp (the owner, 2026-12-24): about whom, from whom (an account, or a
// name when he has none), the order, what it is and pictures. It is a report
// like the others from there on. The one it is about is told nothing, as
// with every report; the one who complained gets what every reporter gets,
// when he has an account.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Report = require('../models/Report');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { findAccounts, looseNamePattern } = require('./accountSearch');
const { wordsOf } = require('./readyTexts');
const { runInPlaces } = require('./placeScope');
const { withPictures } = require('./supportImages');

const ROLES = Object.freeze({ driver: 'provider', user: 'customer', store: 'store' });
const CAME_BY = Object.freeze({ phone: 'مكالمة', whatsapp: 'واتساب', other: 'طريقة ثانية' });
const NAME_MAX = 60;
const CONTENT_MAX = 2000;
const PEOPLE_SHOWN = 8;
// Made by the page once for each form: pressed twice, one report.
const KEY = /^\d{13}-[a-z0-9]{6}$/;
const ORDER_NUMBER = /^#?([0-9a-f]{6,24})$/i;

// Accounts of today that are not a demo's.
const REAL = Object.freeze({ deleted: { $ne: true }, demoKitId: null });

const line = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const refuse = (error, status = 400) => ({ error, status });

const personView = (user, storeName) => ({
  id: String(user._id),
  name: storeName || user.fullName || '',
  role: user.role,
  publicId: user.publicId || '',
  place: [user.governorate, user.area].filter(Boolean).join(' - '),
});

async function storeNames(users) {
  const ids = users.filter((user) => user.role === 'store').map((user) => user._id);
  const stores = ids.length ? await Store.find({ userId: { $in: ids } }).select('userId name').lean() : [];
  return new Map(stores.map((store) => [String(store.userId), store.name]));
}

/** Accounts to choose from, by name, ID, phone or a store's name. [type]: driver, user, store, or none for all. */
async function peopleToChoose(type, q) {
  const text = line(q);
  if (text.length < 2) return [];
  const role = ROLES[type];
  const scope = { ...REAL, role: role || { $in: Object.values(ROLES) } };
  const { accounts } = await findAccounts(User, scope, text, { limit: PEOPLE_SHOWN });
  if (accounts.length < PEOPLE_SHOWN && (!role || role === 'store')) {
    const byStore = await Store.find({ name: { $regex: looseNamePattern(text.slice(0, NAME_MAX)), $options: 'i' } })
      .limit(PEOPLE_SHOWN).distinct('userId');
    const known = accounts.map((user) => user._id);
    accounts.push(...await User.find({ ...scope, _id: { $in: byStore, $nin: known } }).limit(PEOPLE_SHOWN - accounts.length).lean());
  }
  const names = await storeNames(accounts);
  return accounts.map((user) => personView(user, names.get(String(user._id))));
}

/** The account [id] of [role] (or of any), or null. */
function accountOf(id, role) {
  if (typeof id !== 'string' || !mongoose.isValidObjectId(id)) return null;
  return User.findOne({ _id: id, ...REAL, role: role || { $in: Object.values(ROLES) } }).select('fullName publicId role').lean();
}

/** The order with the [number] the dashboard shows, that [person] is part of; of the governorates of [limit]. */
async function orderOf(person, number, limit) {
  const match = ORDER_NUMBER.exec(line(number));
  if (!match) return refuse('رقم الطلب مش مزبوط. اكتبه زي ما بيظهر بلوحة التحكم.');
  const endsWith = { $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${match[1].toLowerCase()}$` } } };
  const find = () => Promise.all([
    Order.find({ $or: [{ customerId: person._id }, { providerId: person._id }], ...endsWith }).limit(2).select('storeOrderId').lean(),
    StoreOrder.find({ $or: [{ customerId: person._id }, { storeUserId: person._id }], ...endsWith }).limit(2).select('orderId').lean(),
  ]);
  const [orders, storeOrders] = limit ? await runInPlaces(limit, {}, find) : await find();
  if (orders.length + storeOrders.length === 0) return refuse('ما لقينا طلب بهالرقم للحساب اللي الشكوى عليه.');
  if (orders.length + storeOrders.length > 1) return refuse('في أكثر من طلب بينتهي بهالرقم. اكتب الرقم كامل.');
  const [order] = orders;
  if (order) return { orderId: order._id, storeOrderId: order.storeOrderId || null };
  return { orderId: storeOrders[0].orderId || null, storeOrderId: storeOrders[0]._id };
}

/** What the form asked for, checked: the report's fields, or { error, status }. [limit]: the governorates of who opens it, null for all. */
async function readForm(body, limit = null) {
  const type = line(body?.type);
  if (!ROLES[type]) return refuse('اختار على مين الشكوى.');
  if (!KEY.test(line(body?.key))) return refuse('حدّث الصفحة وجرّب كمان مرة.');
  const content = typeof body?.content === 'string' ? body.content.trim() : '';
  if (!content) return refuse('اكتب شو صار.');
  if (content.length > CONTENT_MAX) return refuse(`النص أطول من ${CONTENT_MAX} حرف.`);
  // What it is about, from the owner's list; the words are kept with the report.
  if (!(await wordsOf('report-kinds')).includes(body?.category)) return refuse('اختار نوع الشكوى.');
  if (!Object.hasOwn(CAME_BY, body?.cameBy)) return refuse('اختر كيف وصلت الشكوى.');

  const about = await accountOf(body.aboutId, ROLES[type]);
  if (!about) return refuse('اختار الحساب اللي الشكوى عليه من القائمة.');
  const name = line(body.fromName);
  const from = body.fromId ? await accountOf(body.fromId) : null;
  if (body.fromId && !from) return refuse('الحساب اللي اشتكى مش موجود. اختره من القائمة، أو اكتب اسمه بس.');
  if (!from && !name) return refuse('اختر مين اشتكى، أو اكتب اسمه.');
  if (!from && name.length > NAME_MAX) return refuse(`الاسم أطول من ${NAME_MAX} حرف.`);
  if (from && String(from._id) === String(about._id)) return refuse('اللي اشتكى واللي الشكوى عليه نفس الحساب.');
  const order = line(body.order) ? await orderOf(about, body.order, limit) : {};
  if (order.error) return order;

  return {
    reportId: `RPT-${line(body.key)}`,
    reportType: type,
    reporterId: from?._id,
    reporter: from ? from.fullName || from.publicId : name,
    reportedPublicId: about.publicId || String(about._id),
    reportedUserId: about._id,
    category: body.category,
    content,
    cameBy: body.cameBy,
    orderId: order.orderId || null,
    storeOrderId: order.storeOrderId || null,
  };
}

/**
 * Opens it, in the name of [admin]. [pictures] stay with the team: the one
 * who complained does not get them back in his app. { report, existing }.
 */
async function openTeamReport(fields, pictures, admin) {
  const _id = new mongoose.Types.ObjectId();
  try {
    const report = await withPictures(pictures, { reportId: _id, uploadedBy: 'admin' }, ([imageId = null, ...moreImageIds]) => Report.create({
      ...fields,
      _id,
      madeByTeam: true,
      openedById: admin.id,
      openedByName: admin.fullName || '',
      imageId,
      moreImageIds,
    }));
    return { report, existing: false };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const report = await Report.findOne({ reportId: fields.reportId, openedById: admin.id });
    if (!report) throw error;
    return { report, existing: true };
  }
}

const TEAM_FIELDS = ['madeByTeam', 'openedById', 'openedByName', 'cameBy', 'moreImageIds', 'holderId', 'holderName', 'holderSince'];

/** A report as its reporter's app gets it: nothing of who on the team opened it or has it. */
function forReporter(report) {
  const shown = Object.fromEntries(Object.entries(report).filter(([field]) => !TEAM_FIELDS.includes(field)));
  if (report.madeByTeam) shown.imageId = null;
  return shown;
}

module.exports = { CAME_BY, forReporter, openTeamReport, peopleToChoose, readForm };
