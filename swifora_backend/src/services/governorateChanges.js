// The governorate of a driver or a store (the owner, 2026-12-25): they cannot
// change it themselves (routes/users.js PUT /area), the team does, with a
// reason. An account that has a rep leaves him at that moment, and coming
// back does not bring him back (services/repLinks.js); so whoever saves is
// told first. Everything is kept in models/GovernorateChange.js.
const mongoose = require('mongoose');
const FieldRep = require('../models/FieldRep');
const GovernorateChange = require('../models/GovernorateChange');
const Store = require('../models/Store');
const User = require('../models/User');
const { OrderActionError, requiredReason } = require('./orderEvents');
const { canonicalArea, canonicalGovernorate, governorateKey, isValidAreaForGovernorate } = require('./registrationLocation');
const { SIDE_NAMES, accountOf, endLink, repOfAccount } = require('./repLinks');
const { executeTransaction } = require('./transaction');

const refuse = (status, code, message, extra) => new OrderActionError(status, code, message, extra);
const yes = (value) => value === true || value === 'true';

const LOCKED = Object.freeze({
  error: 'ما بتقدر تغيّر محافظتك لحالك. احكي مع الدعم وهم بيغيّروها إلك.',
  code: 'GOVERNORATE_LOCKED',
});

/** Whether [user] may set [governorate] himself: a driver only the one he has, or his first one. (A store sets none.) */
function mayPickItself(user, governorate) {
  if (user.role === 'customer') return true;
  const now = governorateKey(user);
  return now === '' || now === canonicalGovernorate(governorate);
}

/**
 * What saving [next] ({ governorate, area }) on [account] means: null when its
 * governorate stays (or it gets its first one), and otherwise the change to
 * hand to saveChange. Refused without the team's reason
 * ([body].governorateReason), and until it was said that the account leaves
 * its rep ([body].leaveRep).
 */
async function plannedChange({ side, account, userId, next, body = {} }) {
  const from = governorateKey(account);
  const to = canonicalGovernorate(next.governorate) || next.governorate;
  if (from === '' || from === to) return null;
  const what = 'سبب تغيير المحافظة';
  const typed = body.governorateReason;
  if (typed === undefined || typed === null || String(typed).trim() === '') {
    throw refuse(400, 'GOVERNORATE_REASON_REQUIRED', `اكتب ${what} من ${from} إلى ${to}.`);
  }
  const reason = requiredReason(typed, what);
  const his = await repOfAccount(side, account._id);
  if (his && !yes(body.leaveRep)) {
    throw refuse(409, 'LEAVES_REP', `${SIDE_NAMES[side]} تابع للمندوب ${his.rep.name}. إذا غيّرت محافظته بيبطّل تابع إله، وما بيرجع له لحاله.`, {
      rep: { id: String(his.rep._id), name: his.rep.name, governorate: his.rep.governorate },
    });
  }
  return {
    side,
    accountId: account._id,
    userId,
    from,
    fromArea: account.area || '',
    to,
    toArea: next.area,
    reason,
    warned: Boolean(his),
  };
}

/** Writes a planned change and ends the rep's link, in the transaction that saves the account. */
async function saveChange(plan, { admin = {}, now = new Date(), session }) {
  const { warned, ...change } = plan;
  const byName = admin.adminName || '';
  const link = await endLink({ side: plan.side, accountId: plan.accountId }, {
    why: 'governorate', to: plan.to, reason: plan.reason, byName, now, session,
  });
  const rep = link && await FieldRep.findById(link.repId).select('name').session(session).lean();
  // Given to a rep after this was opened: say so first.
  if (link && !warned) throw refuse(409, 'LEAVES_REP', `${SIDE_NAMES[plan.side]} صار تابع للمندوب ${rep.name}. إذا غيّرت محافظته بيبطّل تابع إله.`, { rep: { id: String(rep._id), name: rep.name } });
  await GovernorateChange.create([{
    ...change, at: now, adminId: admin.adminId || null, adminName: byName, repId: link?.repId || null, repName: rep?.name || '',
  }], { session });
  return { ...change, repName: rep?.name || '' };
}

/** The rep it left, for the staff log beside the change itself. */
const leftRepDetails = (change) => (change?.repName ? [{ key: 'leftRep', label: 'المندوب اللي بطّل تابع إله', value: change.repName }] : []);

const changedText = ({ side, from, to, repName }, name) => `تغيّرت محافظة ${SIDE_NAMES[side]} ${name} من ${from} إلى ${to}.${repName ? ` وانتهت تبعيته للمندوب ${repName}.` : ''}`;

/** «غيّر المحافظة» on an account's file: the governorate and the village only. */
async function changeGovernorate({ side, id, body = {}, admin = {}, now = new Date() }) {
  const found = await accountOf(side, id);
  if (!found) throw refuse(404, 'ACCOUNT_NOT_FOUND', `${SIDE_NAMES[side]} مش موجود.`);
  const governorate = canonicalGovernorate(typeof body.governorate === 'string' ? body.governorate.trim() : '');
  const area = canonicalArea(governorate, body.area);
  if (!governorate || !area || !isValidAreaForGovernorate(governorate, area)) throw refuse(400, 'INVALID_AREA', 'اختار المحافظة والقرية أو المدينة.');
  if (governorateKey(found.account) === governorate) throw refuse(409, 'SAME_GOVERNORATE', `${SIDE_NAMES[side]} ${found.name} بمحافظة ${governorate} من قبل.`);
  const plan = await plannedChange({ side, account: found.account, userId: found.user._id, next: { governorate, area }, body });
  const saved = await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const place = { $set: { governorate, area } };
      // Still where it was as this was opened.
      const as = { governorate: found.account.governorate || { $in: ['', null] }, area: found.account.area || { $in: ['', null] } };
      const Model = side === 'store' ? Store : User;
      const { matchedCount } = await Model.updateOne({ _id: found.account._id, ...as }, place, { session });
      if (matchedCount !== 1) throw refuse(409, 'ACCOUNT_CHANGED', 'تغيّرت بيانات الحساب هلأ. حدّث الصفحة وجرّب كمان مرة.');
      // A store's owner is where his store is.
      if (side === 'store') await User.updateOne({ _id: found.user._id }, place, { session });
      return plan && saveChange(plan, { admin, now, session });
    },
  });
  return {
    change: saved,
    userId: found.user._id,
    message: saved ? changedText(saved, found.name) : `صارت محافظة ${SIDE_NAMES[side]} ${found.name} ${governorate}.`,
  };
}

/** What the window shows: where the account is, its rep, and every change before. */
async function governorateView(side, id) {
  const found = await accountOf(side, id);
  if (!found) throw refuse(404, 'ACCOUNT_NOT_FOUND', `${SIDE_NAMES[side]} مش موجود.`);
  const [his, changes] = await Promise.all([
    repOfAccount(side, id),
    GovernorateChange.find({ accountId: id }).sort({ at: -1 }).limit(100).lean(),
  ]);
  return {
    name: found.name,
    governorate: governorateKey(found.account),
    area: found.account.area || '',
    rep: his ? { id: String(his.rep._id), name: his.rep.name, governorate: his.rep.governorate, since: his.link.from } : null,
    changes: changes.map((change) => ({
      id: String(change._id),
      at: change.at,
      from: change.from,
      fromArea: change.fromArea,
      to: change.to,
      toArea: change.toArea,
      reason: change.reason,
      byName: change.adminName,
      repName: change.repName,
    })),
  };
}

module.exports = {
  LOCKED, changeGovernorate, changedText, governorateView, leftRepDetails, mayPickItself, plannedChange, saveChange,
};
