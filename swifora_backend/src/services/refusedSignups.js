// «طلبات مرفوضة» (the owner, 2026-12-24): the drivers' and stores' sign-ups
// the team refused, for the 30 days they are kept (models/RejectedSignup.js):
// who, when, by whom and why; and «رجّعه» puts one back among the waiting
// ones, to be looked at again. It is not approved by that, and nobody is told.
//
// What comes back is the application as it was sent. Its pictures and papers
// are deleted when it is refused, as always, so the answer says so when it had
// any. A refusal from before the application was kept can only be read: he
// signs up again.
const mongoose = require('mongoose');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const RejectedSignup = require('../models/RejectedSignup');
const StoreSection = require('../models/StoreSection');
const { identityConflict, identityHold } = require('./accountIdentity');
const { looseNamePattern, phoneCore } = require('./accountSearch');
const { pageInfo } = require('./listPage');
const { canonicalArea } = require('./registrationLocation');
const { executeTransaction } = require('./transaction');

const KEEP_MS = RejectedSignup.REJECTION_KEEP_DAYS * 24 * 60 * 60 * 1000;
const KINDS = Object.freeze({
  provider: { Model: PendingProvider, view: 'registrations.view', goBack: 'registrations.reject' },
  store: { Model: PendingStore, view: 'stores.view', goBack: 'stores.reject' },
});

class RefusedSignupError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

/** The one query of the page: whose refusals ([roles]), and the search. */
function refusedQuery({ roles, search }) {
  const query = { role: { $in: roles }, rejectedAt: { $gt: new Date(Date.now() - KEEP_MS) } };
  const text = String(search || '').trim();
  if (!text) return query;
  const name = { $regex: looseNamePattern(text), $options: 'i' };
  const any = [{ name }, { storeName: name }, { email: { $regex: looseNamePattern(text.toLowerCase()) } }];
  const digits = phoneCore(text);
  if (/^\d{4,}$/.test(digits)) any.push({ phone: { $regex: digits } });
  return { ...query, $or: any };
}

function rowOf(refusal) {
  return {
    id: String(refusal._id),
    role: refusal.role,
    name: refusal.name || '',
    storeName: refusal.storeName || '',
    email: refusal.email,
    phone: refusal.phone || '',
    place: [refusal.area, refusal.governorate].filter(Boolean),
    reason: refusal.reason,
    rejectedAt: refusal.rejectedAt,
    by: refusal.rejectedByName || '',
    keptUntil: new Date(refusal.rejectedAt.getTime() + KEEP_MS),
    // Kept with its application: it can go back.
    canReturn: Boolean(refusal.kept),
    lostFiles: refusal.lostFiles || 0,
  };
}

async function refusedSignupsPage({ roles, search, paging }) {
  const query = refusedQuery({ roles, search });
  const [total, refusals] = await Promise.all([
    RejectedSignup.countDocuments(query),
    RejectedSignup.find(query).sort({ rejectedAt: -1, _id: -1 }).skip(paging.skip).limit(paging.pageSize).lean(),
  ]);
  return { rows: refusals.map(rowOf), ...pageInfo(total, paging) };
}

/** The request as it goes back: today's names of its places, and its section if it is still there. */
async function requestAgain(refusal, admin) {
  const { application } = refusal;
  const request = {
    ...application,
    password: refusal.password,
    area: canonicalArea(application.governorate, application.area),
    returned: { at: new Date(), byName: admin?.fullName || admin?.email || '', reason: refusal.reason, lostFiles: refusal.lostFiles || 0 },
  };
  if (refusal.role === 'store' && request.sectionId && !await StoreSection.exists({ _id: request.sectionId })) {
    request.sectionId = null;
  }
  return request;
}

function returnedMessage(refusal, request) {
  const who = refusal.role === 'store' ? `طلب المتجر (${refusal.storeName})` : `طلب السائق (${refusal.name})`;
  return [
    `رجع ${who} لطلبات الانضمام، وبيستنى قرارك. ما وصله خبر.`,
    refusal.lostFiles ? 'الصور والوثائق اللي كانت معه انمسحت وقت الرفض: اطلبها منه من جديد.' : '',
    refusal.role === 'store' && refusal.application.sectionId && !request.sectionId ? 'القسم اللي كان مختاره انحذف: اختار قسم لما توافق.' : '',
  ].filter(Boolean).join(' ');
}

/**
 * Puts the refused sign-up [id] of [role] back among the waiting ones.
 * Refused when its email or phone has an account or another application now,
 * and when it is gone already (a second press, a new sign-up, 30 days).
 * Returns { message }.
 */
async function returnRefusedSignup({ id, role, admin }) {
  const refusal = mongoose.isValidObjectId(id)
    ? await RejectedSignup.findOne({ _id: id, role }).select('+password +application').lean()
    : null;
  if (!refusal) throw new RefusedSignupError('هذا الطلب مش موجود بالمرفوضين. يمكن رجع أو سجّل صاحبه من جديد. حدّث الصفحة.', 404);
  if (!refusal.application) {
    throw new RefusedSignupError('هذا الطلب انرفض قبل ما نبلّش نحفظ الطلبات المرفوضة، فما في إشي نرجّعه. خلي صاحبه يسجّل من جديد.');
  }
  const identity = { email: refusal.email, phones: [refusal.application.phone] };
  const hold = identityHold();
  try {
    await hold.take(identity);
    const conflict = await identityConflict(identity);
    if (conflict) throw new RefusedSignupError(`ما بنقدر نرجّعه: ${conflict.message}`);
    const request = await requestAgain(refusal, admin);
    await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const taken = await RejectedSignup.deleteOne({ _id: refusal._id, rejectedAt: refusal.rejectedAt }, { session });
        if (taken.deletedCount !== 1) throw new RefusedSignupError('هذا الطلب رجع قبل شوي. حدّث الصفحة.');
        await KINDS[role].Model.create([request], { session });
      },
    });
    return { message: returnedMessage(refusal, request) };
  } finally {
    await hold.release();
  }
}

module.exports = { KINDS, RefusedSignupError, refusedQuery, refusedSignupsPage, returnRefusedSignup };
