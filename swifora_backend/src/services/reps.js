// «المندوبين» (the owner, 2026-12-25): the reps themselves, and what their
// page and their private links show. Every figure is worked out by
// services/repShares.js from the money page's own ledger.
const mongoose = require('mongoose');
const DeletedAccount = require('../models/DeletedAccount');
const FieldRep = require('../models/FieldRep');
const RepLink = require('../models/RepLink');
const RepPayment = require('../models/RepPayment');
const Store = require('../models/Store');
const User = require('../models/User');
const { formatTime, isoDay } = require('./displayTime');
const { readAccounts } = require('./moneyLedgerReader');
const { OrderActionError } = require('./orderEvents');
const { NOT_HIS, hisHere, wholePlatform } = require('./placeScope');
const { canonicalGovernorate, PRIMARY_GOVERNORATES } = require('./registrationLocation');
const { makeCode, makeToken, shownCode } = require('./repCodes');
const { STATES, repBooks, termsAt } = require('./repShares');
const { executeTransaction } = require('./transaction');

const NAME_MAX = 60;
const MAX_MONTHS = 60;
const MAX_REPS = 500;
const PAST_MONTHS = 12;

const refuse = (status, code, message, extra) => new OrderActionError(status, code, message, extra);
const shekels = (cents) => (cents === 0 ? 0 : cents / 100);
const REP_CHANGED = 'بيانات المندوب تغيّرت من شاشة ثانية. هاي آخر نسخة، شوفها وجرّب كمان مرة.';

// ---- What is typed -----------------------------------------------------------

function percentInput(value, whose) {
  const percent = typeof value === 'string' && /^\d{1,3}(\.\d{1,2})?$/.test(value.trim()) ? Number(value) : value;
  if (typeof percent !== 'number' || !(percent >= 0 && percent <= 100) || Math.round(percent * 100) / 100 !== percent) {
    throw refuse(400, 'INVALID_PERCENT', `اكتب نسبته من ${whose} رقم من 0 إلى 100.`);
  }
  return percent;
}

function monthsInput(value) {
  const months = typeof value === 'string' && /^\d{1,2}$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) {
    throw refuse(400, 'INVALID_MONTHS', `اكتب كم شهر بياخد من كل حساب، من 1 إلى ${MAX_MONTHS}.`);
  }
  return months;
}

function repInput(input = {}) {
  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
  if (name.length < 2 || name.length > NAME_MAX) throw refuse(400, 'INVALID_NAME', `اكتب اسم المندوب، من حرفين إلى ${NAME_MAX} حرف.`);
  const governorate = canonicalGovernorate(input.governorate);
  if (!PRIMARY_GOVERNORATES.includes(governorate)) throw refuse(400, 'INVALID_GOVERNORATE', 'اختار محافظة المندوب من القائمة.');
  return {
    name,
    governorate,
    driverPercent: percentInput(input.driverPercent, 'السائق'),
    storePercent: percentInput(input.storePercent, 'المتجر'),
    months: monthsInput(input.months),
  };
}

const TERM_LABELS = Object.freeze({
  driverPercent: ['نسبته من السائق', (value) => `${value}%`],
  storePercent: ['نسبته من المتجر', (value) => `${value}%`],
  months: ['كم شهر من كل حساب', String],
});

// ---- Reading -----------------------------------------------------------------

/** The accounts of [links] as services/moneyLedgerReader.js asks for them. */
const accountsOf = (links) => ({
  drivers: links.filter((link) => link.side === 'driver').map((link) => link.accountId),
  stores: links.filter((link) => link.side === 'store').map((link) => link.accountId),
  users: links.map((link) => link.userId),
});

/**
 * The books of [reps] (repShares.js), with their links and all their
 * payments. Read whole: the reps were found in the reader's own places, and
 * an account of theirs may be in another governorate since.
 */
function readBooks(reps) {
  return wholePlatform(async () => {
    const ids = reps.map((rep) => rep._id);
    const [links, payments] = await Promise.all([
      RepLink.find({ repId: { $in: ids } }).sort({ from: -1, _id: -1 }).lean(),
      RepPayment.find({ repId: { $in: ids } }).sort({ day: -1, at: -1, _id: -1 }).lean(),
    ]);
    // Deleted, and still able to come back.
    const archives = await DeletedAccount.find({ userId: { $in: links.map((link) => link.userId) } }).select('userId deletedAt').lean();
    const deletedAt = new Map(archives.map((archive) => [String(archive.userId), archive.deletedAt]));
    links.forEach((link) => { link.deletedAt = deletedAt.get(String(link.userId)) || null; });
    const books = repBooks({ reps, links, payments, accounts: await readAccounts(accountsOf(links)) });
    return { books, payments };
  });
}

async function repById(id) {
  const rep = await FieldRep.findById(id).lean();
  if (!rep) throw refuse(404, 'REP_NOT_FOUND', 'هالمندوب مش موجود.');
  return rep;
}

const linkPath = (rep) => `/rep/${rep.linkToken}`;

/** The first day of the month [day] is in. */
const monthStart = (day) => `${day.slice(0, 7)}-01`;

function repView(rep, book, base = '', today = isoDay(new Date())) {
  const terms = termsAt(rep.terms, Infinity);
  return {
    id: String(rep._id),
    name: rep.name,
    governorate: rep.governorate,
    code: shownCode(rep.code),
    link: `${base}${linkPath(rep)}`,
    linkRenewedAt: rep.linkRenewedAt || null,
    driverPercent: terms.driverPercent,
    storePercent: terms.storePercent,
    months: terms.months,
    stoppedAt: rep.stoppedAt || null,
    createdAt: rep.createdAt,
    version: rep.version,
    drivers: book.count('driver'),
    stores: book.count('store'),
    received: shekels(book.received()),
    earned: shekels(book.earned()),
    paid: shekels(book.paid()),
    left: shekels(book.left()),
    // This month until now, and what may be paid of the months before it.
    thisMonth: shekels(book.earned(monthStart(today))),
    due: shekels(book.due(today)),
  };
}

const paymentView = (payment) => ({
  id: String(payment._id),
  amount: payment.amount,
  day: payment.day,
  payVia: payment.payVia || '',
  note: payment.note || '',
  at: payment.at,
  byName: payment.adminName || '',
  undoneAt: payment.undoneAt || null,
  undoneByName: payment.undoneByName || '',
});

/** «المندوبين»: every rep, and the sums of the page's head. */
async function repsList({ base = '' } = {}) {
  const reps = await FieldRep.find({}).sort({ stoppedAt: 1, createdAt: 1 }).limit(MAX_REPS).lean();
  const { books } = await readBooks(reps);
  const rows = reps.map((rep) => repView(rep, books.get(String(rep._id)), base));
  const sum = (field) => Math.round(rows.reduce((total, row) => total + row[field] * 100, 0)) / 100;
  return {
    totals: {
      joined: rows.reduce((total, row) => total + row.drivers.joined + row.stores.joined, 0),
      // What may be paid now to those who are owed, without what others took too early.
      due: Math.round(rows.reduce((total, row) => total + Math.max(row.due, 0) * 100, 0)) / 100,
      thisMonth: sum('thisMonth'),
      paid: sum('paid'),
    },
    reps: rows,
    governorates: PRIMARY_GOVERNORATES,
    maxMonths: MAX_MONTHS,
  };
}

const idsOn = (links, side) => links.filter((link) => link.side === side).map((link) => link.accountId);

/**
 * Whether an account of a rep ({ side, accountId }) is of the governorates of
 * whoever asks: one that moved since it was his is not
 * (services/placeScope.js). Its money is told all the same, as everywhere.
 */
async function accountsHere(links) {
  const [drivers, stores] = await Promise.all([hisHere('account', idsOn(links, 'driver')), hisHere('store', idsOn(links, 'store'))]);
  return ({ side, accountId }) => (side === 'store' ? stores : drivers)(String(accountId));
}

/** What is told instead of an account of another governorate. */
const ELSEWHERE = Object.freeze({ accountId: '', name: NOT_HIS.account, publicId: '' });

/**
 * Names today of the accounts of [links], and whether whoever asks may open
 * them; those deleted for good keep none.
 */
async function namesOf(links) {
  const here = await accountsHere(links);
  const ids = (side) => idsOn(links, side);
  return wholePlatform(async () => {
    const [drivers, stores, owners] = await Promise.all([
      User.find({ _id: { $in: ids('driver') } }).select('fullName publicId deleted').lean(),
      Store.find({ _id: { $in: ids('store') } }).select('name').lean(),
      User.find({ _id: { $in: links.filter((link) => link.side === 'store').map((link) => link.userId) } }).select('publicId').lean(),
    ]);
    const publicIds = new Map(owners.map((user) => [String(user._id), user.publicId || '']));
    const live = new Map([
      ...drivers.filter((user) => user.deleted !== true).map((user) => [String(user._id), { name: user.fullName, publicId: user.publicId || '' }]),
      ...stores.map((store) => [String(store._id), { name: store.name }]),
    ]);
    return (link) => {
      const now = live.get(String(link.accountId));
      const his = here(link);
      // Deleted for good it is nowhere any more, and was here until then.
      if (!his && link.ended?.why !== 'deleted') return { ...ELSEWHERE, deleted: !now, canOpen: false, elsewhere: true };
      return {
        accountId: String(link.accountId),
        name: now?.name || link.name,
        publicId: now ? now.publicId ?? publicIds.get(String(link.userId)) ?? link.publicId : link.publicId,
        deleted: !now,
        canOpen: Boolean(now) && his,
      };
    };
  });
}

/** One account of a rep over a period, as his page and his invoice show it. */
function linkRow(shares, named, { fromDay = '', toDay, at }) {
  const { link } = shares;
  const { elsewhere = false, ...who } = named(link);
  const { received, share, percents } = shares.between(fromDay, toDay);
  const state = shares.state(at);
  const today = shares.percentNow(at);
  return {
    linkId: String(link._id),
    side: link.side,
    ...who,
    signedUpDay: isoDay(link.signedUpAt || link.from),
    since: link.from,
    by: link.by,
    byName: link.byName || '',
    received: shekels(received),
    share: shekels(share),
    // The percentages what was received is counted by; with nothing received, today's.
    percents: percents.length > 0
      ? percents.map((row) => ({ percent: row.percent, received: shekels(row.received), share: shekels(row.share) }))
      : [{ percent: today, received: 0, share: 0 }],
    state,
    stateText: STATES[state],
    ...(state === 'left' ? {
      leftDay: isoDay(link.until),
      leftWhy: link.ended?.why || '',
      ...(elsewhere ? { leftTo: '', leftReason: '', leftByName: '' }
        : { leftTo: link.ended?.to || '', leftReason: link.ended?.reason || '', leftByName: link.ended?.byName || '' }),
    } : {}),
    ...(state === 'deleted' ? { deletedDay: isoDay(shares.deletedAt) } : {}),
    monthsFrom: new Date(shares.months.start),
    monthsUntil: new Date(shares.monthsEnd(at)),
  };
}

/** «مين جاب»: a rep with every account and payment of his. */
async function repDetails(id, { base = '', now = new Date() } = {}) {
  const rep = await repById(id);
  const { books, payments } = await readBooks([rep]);
  const book = books.get(String(rep._id));
  const links = book.links.map((shares) => shares.link);
  const named = await namesOf(links);
  const toDay = isoDay(now);
  return {
    rep: repView(rep, book, base, toDay),
    terms: rep.terms.toReversed().map(({ at, driverPercent, storePercent, months, byName }) => ({ at, driverPercent, storePercent, months, byName })),
    accounts: book.links.map((shares) => linkRow(shares, named, { toDay, at: now.getTime() })),
    payments: payments.map(paymentView),
  };
}

/** His months before the one of [today] that brought him something, newest first: [{ month, earned }]. */
function pastMonths(book, today) {
  const months = [];
  let [year, month] = today.split('-').map(Number);
  for (let i = 0; i < PAST_MONTHS; i += 1) {
    month -= 1;
    if (month === 0) { month = 12; year -= 1; }
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const earned = book.earned(`${key}-01`, `${key}-31`);
    if (earned !== 0) months.push({ month: key, earned: shekels(earned) });
  }
  return months;
}

/**
 * The rep's own page (his private link): his share of this month until now
 * and what each month before brought (the owner, 2026-12-26: not what is left
 * for him nor what he took). No account's name, number or phone, and no id of
 * anything.
 */
async function privatePage(token, now = new Date()) {
  const rep = await FieldRep.findOne({ linkToken: token }).lean();
  if (!rep) return null;
  const { books } = await readBooks([rep]);
  const book = books.get(String(rep._id));
  const today = isoDay(now);
  const view = repView(rep, book, '', today);
  const ofMonth = (side) => shekels(book.earned(monthStart(today), undefined, side));
  return {
    name: view.name,
    governorate: view.governorate,
    // A stopped code is not one to hand out.
    active: !rep.stoppedAt,
    code: rep.stoppedAt ? '' : view.code,
    drivers: view.drivers.joined,
    stores: view.stores.joined,
    month: today.slice(0, 7),
    thisMonth: view.thisMonth,
    fromDrivers: ofMonth('driver'),
    fromStores: ofMonth('store'),
    pastMonths: pastMonths(book, today),
    at: formatTime(now),
    driverPercent: view.driverPercent,
    storePercent: view.storePercent,
    months: view.months,
  };
}

/** What all the reps have left now, from accounts already played («حساب المصاري»). */
async function repsStanding(accounts) {
  const reps = await FieldRep.find({}).select('name terms').lean();
  if (reps.length === 0) return null;
  const [links, payments] = await Promise.all([RepLink.find({}).lean(), RepPayment.find({ undoneAt: null }).lean()]);
  const books = [...repBooks({ reps, links, payments, accounts }).values()];
  return {
    count: reps.length,
    left: shekels(books.reduce((sum, book) => sum + Math.max(book.left(), 0), 0)),
    paid: shekels(books.reduce((sum, book) => sum + book.paid(), 0)),
  };
}

// ---- Changing ----------------------------------------------------------------

/** Saves [update] on the rep at the version the screen had. */
async function saveRep(id, version, update, session = null) {
  if (!Number.isInteger(version)) throw refuse(400, 'VERSION_REQUIRED', 'حدّث الصفحة وجرّب كمان مرة.');
  const saved = await FieldRep.findOneAndUpdate(
    { _id: id, version },
    { ...update, $inc: { version: 1 } },
    { returnDocument: 'after', runValidators: true, session },
  ).lean();
  if (saved) return saved;
  await repById(id);
  throw refuse(409, 'REP_CHANGED', REP_CHANGED);
}

const termsLine = ({ driverPercent, storePercent, months }, at, admin) => ({
  at, driverPercent, storePercent, months, byName: admin.adminName || '',
});

async function addRep({ input = {}, admin = {}, now = new Date() }) {
  const typed = repInput(input);
  // The same press twice, or the same man again by mistake.
  if (input.sameName !== true && await FieldRep.exists({ name: typed.name, governorate: typed.governorate })) {
    throw refuse(409, 'REP_EXISTS', `في مندوب اسمه ${typed.name} بمحافظة ${typed.governorate} من قبل. إذا هاد واحد ثاني، أكّد الإضافة.`);
  }
  const rep = await FieldRep.create({
    name: typed.name,
    governorate: typed.governorate,
    code: makeCode(),
    linkToken: makeToken(),
    terms: [termsLine(typed, now, admin)],
    createdAt: now,
    createdByName: admin.adminName || '',
  });
  return { id: String(rep._id), message: `انضاف المندوب ${rep.name} لمحافظة ${rep.governorate}، وكوده جاهز للنسخ.` };
}

/** A change of a percentage or of the months counts from now on: a new line of his terms. */
async function editRep({ id, input = {}, admin = {}, now = new Date() }) {
  const before = await repById(id);
  const typed = repInput(input);
  const was = termsAt(before.terms, Infinity);
  const moved = typed.governorate !== before.governorate;
  const changes = [];
  if (typed.name !== before.name) changes.push({ field: 'name', label: 'الاسم', from: before.name, to: typed.name });
  if (moved) changes.push({ field: 'governorate', label: 'المحافظة', from: before.governorate, to: typed.governorate });
  const newTerms = Object.entries(TERM_LABELS).filter(([field]) => typed[field] !== was[field]);
  newTerms.forEach(([field, [label, show]]) => changes.push({ field, label, from: show(was[field]), to: show(typed[field]) }));
  if (changes.length === 0) return { changes, name: before.name, message: 'ما تغيّر إشي.' };
  await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      await saveRep(id, input.version, {
        $set: { name: typed.name, governorate: typed.governorate },
        ...(newTerms.length > 0 ? { $push: { terms: termsLine(typed, now, admin) } } : {}),
      }, session);
      if (!moved || input.confirmGovernorate === true) return;
      // Counted with the rep held: an account given to him at this moment
      // (services/repLinks.js) is in it, or is refused after it.
      const linked = await RepLink.countDocuments({ repId: before._id, open: true }).session(session);
      if (linked > 0) {
        throw refuse(409, 'REP_HAS_ACCOUNTS', `المندوب ${before.name} إله ${linked === 1 ? 'حساب واحد' : `${linked} حسابات`} بمحافظة ${before.governorate}. إذا غيّرت محافظته بيضلوا إله، وكوده بيصير لمحافظة ${typed.governorate} بس.`, { linked });
      }
    },
  });
  return {
    changes,
    name: typed.name,
    message: `تعدّل المندوب ${typed.name}: ${changes.map(({ label, from, to }) => `${label} من «${from}» إلى «${to}»`).join('، ')}.${newTerms.length > 0 ? ' النسب والشهور الجديدة بتنحسب من هلأ وطالع، واللي قبل بيضل زي ما هو.' : ''}`,
  };
}

async function setStopped({ id, version, stopped, admin = {}, now = new Date() }) {
  const before = await repById(id);
  if (Boolean(before.stoppedAt) === stopped) throw refuse(409, 'REP_CHANGED', REP_CHANGED);
  await saveRep(id, version, { $set: { stoppedAt: stopped ? now : null, stoppedByName: stopped ? admin.adminName || '' : '' } });
  return {
    name: before.name,
    message: stopped
      ? `وقف المندوب ${before.name}: كوده ما عاد يقبل تسجيل جديد، وحساباته ورصيده بيضلوا زي ما هم.`
      : `رجع المندوب ${before.name} يشتغل، وكوده بيقبل تسجيل.`,
  };
}

/** A new private link; the old one stops at once. */
async function renewLink({ id, version, base = '', now = new Date() }) {
  const rep = await saveRep(id, version, { $set: { linkToken: makeToken(), linkRenewedAt: now } });
  return { link: `${base}${linkPath(rep)}`, name: rep.name, message: `صار للمندوب ${rep.name} رابط جديد. الرابط القديم وقف.` };
}

module.exports = {
  ELSEWHERE, accountsHere, addRep, editRep, linkRow, namesOf, paymentView, privatePage, readBooks, refuse, renewLink, repById, repDetails, repsList, repsStanding, setStopped, shekels,
};
