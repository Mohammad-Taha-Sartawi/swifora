// Which rep an account belongs to (the owner, 2026-12-25). It starts when the
// sign-up that came with his code is approved, or when the owner adds the
// account by hand; both only in his governorate. It ends when the team
// changes the account's governorate (services/governorateChanges.js) or the
// owner takes the account off him, and never starts again by itself.
const FieldRep = require('../models/FieldRep');
const RepLink = require('../models/RepLink');
const Store = require('../models/Store');
const User = require('../models/User');
const { wholePlatform } = require('./placeScope');
const { governorateKey } = require('./registrationLocation');
const { OrderActionError, requiredReason } = require('./orderEvents');

const refuse = (status, code, message, extra) => new OrderActionError(status, code, message, extra);
const SIDE_NAMES = Object.freeze({ driver: 'السائق', store: 'المتجر' });

/** What the link of [account], linked at [now], starts with of its free days. */
const freeAtStart = (account, now) => (account.freeUntil && new Date(account.freeUntil) > now
  ? [{ at: now, from: null, until: account.freeUntil }] : []);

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
  const rep = await FieldRep.findById(pending.repId).session(session).lean();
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
    free: freeAtStart(account, now),
  }], { session });
  return { name: rep.name };
}

/** What is said to who approved it. */
function approvedNote(linked) {
  if (!linked) return '';
  return linked.problem ? ` ما انربط بمندوب: ${linked.problem}` : ` وصار تابع للمندوب ${linked.name}.`;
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
async function accountOf(side, id) {
  if (side === 'driver') {
    const driver = await User.findOne({ _id: id, role: 'provider', deleted: { $ne: true } })
      .select('fullName publicId governorate area freeUntil createdAt demoKitId').lean();
    return driver && { account: driver, user: driver, name: driver.fullName };
  }
  const store = await Store.findById(id).select('userId name governorate area freeUntil createdAt').lean();
  const user = store && await User.findOne({ _id: store.userId, role: 'store', deleted: { $ne: true } }).select('publicId demoKitId createdAt').lean();
  return user ? { account: store, user, name: store.name } : null;
}

/** «زيد حساب للمندوب»: the owner gives him an account that has no rep, from now on. */
async function addAccount({ repId, side, accountId, admin = {}, now = new Date() }) {
  if (!Object.hasOwn(SIDE_NAMES, side)) throw refuse(400, 'INVALID_SIDE', 'اختار سائق أو متجر.');
  const rep = await FieldRep.findById(repId).lean();
  if (!rep) throw refuse(404, 'REP_NOT_FOUND', 'هالمندوب مش موجود.');
  if (rep.stoppedAt) throw refuse(409, 'REP_STOPPED', `المندوب ${rep.name} موقوف. شغّله أول، وبعدها زيد له حسابات.`);
  const found = await accountOf(side, accountId);
  if (!found) throw refuse(404, 'ACCOUNT_NOT_FOUND', `${SIDE_NAMES[side]} مش موجود.`);
  const { account, user, name } = found;
  if (user.demoKitId) throw refuse(409, 'DEMO_ACCOUNT', 'هاد حساب عرض، ما بينحسب لمندوب.');
  if (governorateKey(account) !== rep.governorate) {
    throw refuse(409, 'OTHER_GOVERNORATE', `${SIDE_NAMES[side]} ${name} من محافظة ${governorateKey(account) || 'مش معروفة'}، والمندوب ${rep.name} لمحافظة ${rep.governorate} بس.`);
  }
  try {
    const link = await RepLink.create({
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
      free: freeAtStart(account, now),
    });
    return { linkId: String(link._id), rep, name, message: `صار ${SIDE_NAMES[side]} ${name} تابع للمندوب ${rep.name}، من هلأ.` };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const other = await repOfAccount(side, account._id);
    throw refuse(409, 'HAS_REP', `${SIDE_NAMES[side]} ${name} تابع للمندوب ${other?.rep?.name || 'ثاني'} من قبل.`);
  }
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
 * Keeps new free days with the open links of these accounts, as they are
 * saved: [changes] { accountId, freeUntil, freeFrom } (services/freeMonth.js).
 */
async function keepFreeDays(side, changes, { now = new Date(), session = null } = {}) {
  const links = await RepLink.find({ side, open: true, accountId: { $in: changes.map((change) => change.accountId) } })
    .select('accountId').session(session).lean();
  if (links.length === 0) return;
  const byAccount = new Map(changes.map((change) => [String(change.accountId), change]));
  await RepLink.bulkWrite(links.map((link) => {
    const { freeUntil, freeFrom } = byAccount.get(String(link.accountId));
    return { updateOne: { filter: { _id: link._id }, update: { $push: { free: { at: now, from: freeFrom || null, until: freeUntil } } } } };
  }), { session });
}

module.exports = {
  SIDE_NAMES, accountOf, addAccount, approvedNote, endLink, keepFreeDays, linkApproved, linkProblem, removeAccount, repOfAccount, repsOfRequests,
};
