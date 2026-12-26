// Which rep an account belongs to (the owner, 2026-12-25). It starts when the
// sign-up that came with his code is approved, or when the owner adds the
// account by hand; both only in his governorate. It ends when the team
// changes the account's governorate (services/governorateChanges.js) or the
// owner takes the account off him, and never starts again by itself.
const mongoose = require('mongoose');
const FieldRep = require('../models/FieldRep');
const RepLink = require('../models/RepLink');
const Store = require('../models/Store');
const User = require('../models/User');
const { dayStart, formatDate, isoDay } = require('./displayTime');
const { afterCharged, chargedUntilOf } = require('./freeMonth');
const { OrderActionError, requiredReason } = require('./orderEvents');
const { wholePlatform } = require('./placeScope');
const { governorateKey } = require('./registrationLocation');
const { monthsOf } = require('./repShares');
const { executeTransaction } = require('./transaction');

const refuse = (status, code, message, extra) => new OrderActionError(status, code, message, extra);
const SIDE_NAMES = Object.freeze({ driver: 'السائق', store: 'المتجر' });

/**
 * What a link of [account] made at [now] starts with, so the rep's months are
 * counted from the end of its free month: its free days still ahead (always a
 * line, also with none: those given later are told from them), and
 * [countedFrom] when that month is over. [chargedUntil]: from chargedUntilOf.
 */
function linkStart(account, now, chargedUntil = null) {
  const freeUntil = account.freeUntil ? new Date(account.freeUntil) : null;
  const ahead = Boolean(freeUntil && freeUntil > now);
  return {
    free: [{ at: now, from: ahead ? afterCharged(freeUntil, now, chargedUntil) : null, until: ahead ? freeUntil : null }],
    countedFrom: ahead ? null : freeUntil,
  };
}

/**
 * linkStart for [accounts] that would be given to the rep [repId] at [now],
 * by the account's id, with { again }: his before, so the same months go on
 * and never start over.
 */
async function linkStarts({ repId, side, accounts, now, session = null }) {
  const [charged, links] = await Promise.all([
    chargedUntilOf(side === 'store' ? 'stores' : 'drivers', accounts, now),
    RepLink.find({ repId, side, accountId: { $in: accounts.map((account) => account._id) } }).sort({ from: 1 }).session(session).lean(),
  ]);
  const before = new Map(links.map((link) => [String(link.accountId), link]));
  return new Map(accounts.map((account) => {
    const id = String(account._id);
    const last = before.get(id);
    return [id, last
      ? { free: last.free, countedFrom: last.countedFrom || last.from, again: true }
      : { ...linkStart(account, now, charged.get(id)), again: false }];
  }));
}

/** Until when an account given to [rep] at [now] with [start] pays him: { day, over }. */
function monthsAhead(rep, start, now) {
  const until = monthsOf({ from: now, ...start }, rep.terms, now.getTime()).until;
  // The last day of them, when they end as a day starts.
  return { day: isoDay(until - 1), over: until <= now.getTime() };
}

/** The rep, held until the transaction ends: whoever else pays him, stops him or gives him an account waits. */
const holdRep = (id, session) => FieldRep.findOneAndUpdate({ _id: id }, { $inc: { moneyVersion: 1 } }, { returnDocument: 'after', session }).lean();

/**
 * Why the account of a sign-up ([place]) would not go to [rep] if it were
 * approved now, or ''.
 */
function linkProblem(rep, place) {
  if (!rep) return 'المندوب مش موجود.';
  if (rep.stoppedAt) return `كود المندوب ${rep.name} موقوف.`;
  if (governorateKey(place) !== rep.governorate) return `المندوب ${rep.name} لمحافظة ${rep.governorate}، والطلب من ${governorateKey(place) || 'محافظة مش معروفة'}.`;
  return '';
}

/**
 * Links the account just made from [pending] to the rep of its code, in the
 * approval's transaction. The rep and the governorate are asked again: he may
 * have been stopped or moved since, and then the account is accepted without
 * him. Returns { name } of the rep, { problem } or null (no code).
 */
async function linkApproved({ pending, side, account, user, now = new Date(), session }) {
  if (!pending.repId) return null;
  const rep = await holdRep(pending.repId, session);
  const problem = linkProblem(rep, account);
  if (problem) return { problem };
  await RepLink.create([{
    repId: rep._id,
    side,
    accountId: account._id,
    userId: user._id,
    name: side === 'store' ? account.name : account.fullName,
    publicId: user.publicId || '',
    signedUpAt: pending.createdAt || now,
    from: now,
    by: 'code',
    ...linkStart(account, now),
  }], { session });
  return { name: rep.name };
}

/** What is said to who approved it, after «… بنجاح». */
function approvedNote(linked) {
  if (!linked) return '';
  return linked.problem ? `. ما انربط بمندوب: ${linked.problem}` : ` وصار تابع للمندوب ${linked.name}.`;
}

/** The rep of each waiting sign-up of [requests], by the request's id: { id, name, governorate, problem }. */
async function repsOfRequests(requests) {
  const ids = requests.map((request) => request.repId).filter(Boolean);
  if (ids.length === 0) return new Map();
  // Named to whoever may see the request, wherever the rep is now.
  const reps = await wholePlatform(() => FieldRep.find({ _id: { $in: ids } }).select('name governorate stoppedAt').lean());
  const byId = new Map(reps.map((rep) => [String(rep._id), rep]));
  return new Map(requests.filter((request) => byId.has(String(request.repId))).map((request) => {
    const rep = byId.get(String(request.repId));
    return [String(request._id), { id: String(rep._id), name: rep.name, governorate: rep.governorate, problem: linkProblem(rep, request) }];
  }));
}

/** The open link of an account with its rep's name: { link, rep }, or null. */
async function repOfAccount(side, accountId, session = null) {
  const link = await RepLink.findOne({ side, accountId, open: true }).session(session).lean();
  if (!link) return null;
  return { link, rep: await FieldRep.findById(link.repId).select('name governorate').session(session).lean() };
}

/** The driver or the store an id is of: { account, user }, or null. */
async function accountOf(side, id, session = null) {
  if (side === 'driver') {
    const driver = await User.findOne({ _id: id, role: 'provider', deleted: { $ne: true } })
      .select('fullName publicId governorate area freeUntil commissionPlan createdAt demoKitId').session(session).lean();
    return driver && { account: driver, user: driver, name: driver.fullName };
  }
  const store = await Store.findById(id).select('userId name governorate area freeUntil billing.plan createdAt').session(session).lean();
  const user = store && await User.findOne({ _id: store.userId, role: 'store', deleted: { $ne: true } }).select('publicId demoKitId createdAt').session(session).lean();
  return user ? { account: store, user, name: store.name } : null;
}

/**
 * «زيد حساب للمندوب»: the owner gives him an account that has no rep, from
 * now on. Both are held while the link is written: a change of the account's
 * governorate, or of the rep, comes before it or after it, never across it.
 */
const addAccount = ({ repId, side, accountId, admin = {}, now = new Date() }) => executeTransaction({
  startSession: () => mongoose.startSession(),
  work: (session) => addHolding({ repId, side, accountId, admin, now, session }),
}).catch(async (error) => {
  if (error?.code !== 11000) throw error;
  const other = await repOfAccount(side, accountId);
  throw refuse(409, 'HAS_REP', `${SIDE_NAMES[side]} ${other?.link.name || ''} تابع للمندوب ${other?.rep?.name || 'ثاني'} من قبل.`);
});

async function addHolding({ repId, side, accountId, admin, now, session }) {
  if (!Object.hasOwn(SIDE_NAMES, side)) throw refuse(400, 'INVALID_SIDE', 'اختار سائق أو متجر.');
  const rep = await holdRep(repId, session);
  if (!rep) throw refuse(404, 'REP_NOT_FOUND', 'هالمندوب مش موجود.');
  if (rep.stoppedAt) throw refuse(409, 'REP_STOPPED', `المندوب ${rep.name} موقوف. شغّله أول، وبعدها زيد له حسابات.`);
  const found = await accountOf(side, accountId, session);
  if (!found) throw refuse(404, 'ACCOUNT_NOT_FOUND', `${SIDE_NAMES[side]} مش موجود.`);
  const { account, user, name } = found;
  if (user.demoKitId) throw refuse(409, 'DEMO_ACCOUNT', 'هاد حساب عرض، ما بينحسب لمندوب.');
  if (governorateKey(account) !== rep.governorate) {
    throw refuse(409, 'OTHER_GOVERNORATE', `${SIDE_NAMES[side]} ${name} من محافظة ${governorateKey(account) || 'مش معروفة'}، والمندوب ${rep.name} لمحافظة ${rep.governorate} بس.`);
  }
  await (side === 'store' ? Store : User).updateOne({ _id: account._id }, { $inc: { repGivenCount: 1 } }, { session });
  const start = (await linkStarts({ repId, side, accounts: [account], now, session })).get(String(account._id));
  const { free, countedFrom, again } = start;
  const [link] = await RepLink.create([{
    repId: rep._id,
    side,
    accountId: account._id,
    userId: user._id,
    name,
    publicId: user.publicId || '',
    signedUpAt: account.createdAt || user.createdAt || null,
    from: now,
    by: 'team',
    byName: admin.adminName || '',
    free,
    countedFrom,
  }], { session });
  const { day, over } = monthsAhead(rep, start, now);
  const until = formatDate(dayStart(day));
  return {
    linkId: String(link._id),
    rep,
    name,
    userId: user._id,
    monthsUntil: day,
    monthsOver: over,
    message: [
      `صار ${SIDE_NAMES[side]} ${name} تابع للمندوب ${rep.name}، من هلأ.`,
      ...(again ? ['كان تابع إله من قبل، فبتكمّل نفس شهوره وما بتبلّش من جديد.'] : []),
      over ? `انتبه: شهوره عليه خلصت يوم ${until}، يعني ما بينحسب له إشي منه.` : `بياخد منه لحد ${until}.`,
    ].join(' '),
  };
}

/** Ends the open link [filter] at [now]; the link, or null when there was none. */
async function endLink(filter, { why, to = '', reason = '', byName = '', now = new Date(), session = null }) {
  return RepLink.findOneAndUpdate(
    { ...filter, open: true },
    { $set: { open: false, until: now, ended: { why, to, reason, byName } } },
    { returnDocument: 'after', session },
  ).lean();
}

/** The owner takes an account off a rep (added by mistake): what he earned from it stays. */
async function removeAccount({ repId, linkId, reason, admin = {}, now = new Date() }) {
  const why = requiredReason(reason, 'السبب');
  const link = await endLink({ _id: linkId, repId }, { why: 'removed', reason: why, byName: admin.adminName || '', now });
  if (!link) throw refuse(409, 'LINK_ENDED', 'هالحساب مش تابع لهالمندوب هلأ. حدّث الصفحة.');
  return { link, message: `بطّل ${SIDE_NAMES[link.side]} ${link.name} تابع للمندوب، من هلأ. اللي انحسب له قبل بيضل إله.` };
}

/**
 * Keeps new free days with the links of these accounts, as they are saved:
 * [changes] { accountId, freeUntil, freeFrom } (services/freeMonth.js). With
 * the ended ones too: given to the same rep again, the account goes on in the
 * same months.
 */
async function keepFreeDays(side, changes, { now = new Date(), session = null } = {}) {
  const links = await RepLink.find({ side, accountId: { $in: changes.map((change) => change.accountId) } })
    .select('accountId').session(session).lean();
  if (links.length === 0) return;
  const byAccount = new Map(changes.map((change) => [String(change.accountId), change]));
  await RepLink.bulkWrite(links.map((link) => {
    const { freeUntil, freeFrom } = byAccount.get(String(link.accountId));
    return { updateOne: { filter: { _id: link._id }, update: { $push: { free: { at: now, from: freeFrom || null, until: freeUntil } } } } };
  }), { session });
}

module.exports = {
  SIDE_NAMES, accountOf, addAccount, approvedNote, endLink, holdRep, keepFreeDays, linkApproved, linkProblem, linkStarts, monthsAhead, removeAccount, repOfAccount, repsOfRequests,
};
