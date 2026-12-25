// «السائق بيبعت وثائقه وبيختار مركبته بنفسه» (the owner, 2026-12-25). The
// driver sends his vehicle with its papers (services/vehiclePapers.js) in one
// submission; the team compares and accepts or refuses, and types nothing.
//
// Until it is decided nothing changes in his work. Accepted: the vehicle, the
// papers and the licence's day are in his file in one step, where the team
// used to type them, and the orders follow the vehicle at once. Refused: he
// reads why and sends again.
//
// The submission is on the account (User.papersSent), so every step is one
// change of one record: it is accepted once, whatever two people press, and
// whoever decides names the one he saw (its id): a newer one is never decided
// by that. The pictures are on the disk first (services/looseFiles.js).
const crypto = require('node:crypto');
const User = require('../models/User');
const { recordActivity } = require('./accountActivity');
const { searchConditions } = require('./accountSearch');
const { alertAdmins } = require('./adminAlerts');
const { daysLeft, dayText, licenceFields, settleLicenceNotices } = require('./driverLicence');
const { arabicAreaName } = require('./locationCatalog');
const { dropFiles, noteLoose, saveFiles, settled } = require('./looseFiles');
const { pageInfo } = require('./listPage');
const { refreshHome, settleDue, settleNotices, tell } = require('./papersDue');
const { primaryPhoneOf } = require('./phoneNumbers');
const {
  MAX_PROVIDER_DOCUMENTS, findProviderDocumentById, providerDocumentId, providerDocumentMetadata,
} = require('./providerDocumentStorage');
const { LISTS } = require('./readyTextLists');
const { remainingStops } = require('./remainingStops');
const { VEHICLE_TYPE_LABELS } = require('./vehicleMatch');
const {
  DriverPapersError, ORDER_WORDS, PAPER_FIELDS, asDocument, missingFromFile, pictureView, readSubmission, wayLabel,
} = require('./vehiclePapers');

const REASON_MIN = 3;
const REASON_MAX = 300;
// Its words are fixed on the owner's page, so it is known by them.
const VEHICLE_LICENCE_TOO = LISTS['driver-papers'].items.find((item) => item.fixed).text;
const DRIVER = Object.freeze({ role: 'provider', deleted: { $ne: true } });
/** The submissions that wait, of real drivers: a demo account's is nobody's work. */
const WAITING = Object.freeze({ ...DRIVER, demoKitId: null, 'papersSent.status': 'waiting' });
const EMPTY = Object.freeze({ $ifNull: ['$providerDocuments', []] });

const refuse = (status, code, message) => { throw new DriverPapersError(status, code, message); };
const vehicleLabel = (type) => VEHICLE_TYPE_LABELS[type] || '';

// ---- The driver -------------------------------------------------------------

/** What he sees of the last he sent; null when he never did. */
function submissionView(sent) {
  if (!sent) return null;
  return {
    id: sent.id,
    status: sent.status,
    vehicleType: sent.vehicleType,
    way: sent.way,
    licenceDay: sent.licenceDay || '',
    sentAt: sent.sentAt,
    decidedAt: sent.decidedAt || null,
    reason: sent.reason || '',
    vehicleLicenceToo: sent.vehicleLicenceToo === true,
    pictures: (sent.documents || []).map((document) => pictureView(document, providerDocumentId(document))),
  };
}

/**
 * Driver [id] sends a vehicle with its papers: { fields, files } of the form.
 * It takes the place of one that still waits. Returns nothing; throws a
 * refusal in his words, and then nothing of it was taken.
 */
async function sendSubmission({ io = null, id, fields, files, now = new Date() }) {
  const read = () => User.findOne({ _id: id, ...DRIVER }).select('demoKitId +papersSent').lean();
  let driver = await read();
  if (!driver) refuse(404, 'DRIVER_NOT_FOUND', 'الحساب مش موجود.');
  const asked = (sent) => sent?.vehicleLicenceToo === true && sent.status !== 'accepted';
  const checked = readSubmission(fields, files, { vehicleLicenceToo: asked(driver.papersSent), now });
  const { pictures } = checked;
  const documents = (await saveFiles(pictures)).map((stored, index) => asDocument(stored, pictures[index]));
  let before = null;
  // Decided, or sent again, in the same moment: read once more, so that what
  // the team asked for meanwhile is not lost.
  for (let turn = 0; turn < 3 && driver && !before; turn += 1) {
    if (asked(driver.papersSent) && checked.way === 'licence' && !documents.some((document) => document.kind === 'vehicle_license')) break;
    // Its pictures are let go of by the change below.
    await noteLoose(driver.papersSent?.documents, now);
    const sent = {
      id: crypto.randomUUID(), status: 'waiting', vehicleType: checked.vehicleType, way: checked.way, licenceDay: checked.licenceDay,
      documents, sentAt: now, vehicleLicenceToo: asked(driver.papersSent), decidedAt: null, decidedByName: '', reason: '',
    };
    before = await User.findOneAndUpdate(
      { _id: id, ...DRIVER, 'papersSent.id': driver.papersSent?.id || null, 'papersSent.status': driver.papersSent?.status || null },
      [
        { $set: { papersSent: { $literal: sent }, papersFormAt: { $ifNull: ['$papersFormAt', now] } } },
        // Sent counts as there: the stop for papers ends, the day stays.
        { $set: { papersDue: { $cond: [{ $gt: ['$papersDue.day', ''] }, { $mergeObjects: ['$papersDue', { frozenAt: null }] }, '$$REMOVE'] } } },
      ],
      { returnDocument: 'before', updatePipeline: true },
    ).select('demoKitId papersDue +papersSent').lean();
    if (!before) driver = await read();
  }
  if (!before) {
    await dropFiles(documents);
    if (driver && asked(driver.papersSent)) refuse(409, 'PAPERS_CHANGED', 'الفريق طلب رخصة المركبة كمان. افتح الصفحة من جديد وابعتها مع رخصتك.');
    refuse(409, 'PAPERS_CHANGED', 'ما انبعتت. افتح الصفحة من جديد وجرّب مرة ثانية.');
  }
  await settled(documents);
  await dropFiles(before.papersSent?.documents);
  await recordActivity({ type: 'paper_sent', at: now, by: 'driver', providerId: id, note: `${vehicleLabel(checked.vehicleType)}: ${wayLabel(checked.vehicleType, checked.way)}` });
  // «ناقصك وثائق» is over while the team looks.
  await settleNotices(id);
  if (before.papersDue?.frozenAt) {
    await recordActivity({ type: 'papers_stop_ended', at: now, by: 'system', providerId: id });
    refreshHome(io, id);
  }
  if (!before.demoKitId) alertAdmins('driver-papers-review', [['driver', id]]);
}

// ---- The team ---------------------------------------------------------------

/** The page «مراجعة وثائق السائقين»: who waits, the longest first. */
async function reviewsPage({ search = '', paging }) {
  const conditions = search ? await searchConditions(search) : null;
  const query = { ...WAITING, ...(conditions ? { $and: [conditions.any] } : {}) };
  const [total, drivers] = await Promise.all([
    User.countDocuments(query),
    User.find(query).sort({ 'papersSent.sentAt': 1, _id: 1 }).skip(paging.skip).limit(paging.pageSize)
      .select('fullName publicId phoneNumbers phone area governorate status vehicleType +papersSent').lean(),
  ]);
  const rows = await Promise.all(drivers.map(async (driver) => ({ ...await driverView(driver), submission: askedView(driver.papersSent) })));
  return { rows, ...pageInfo(total, paging) };
}

async function driverView(driver) {
  return {
    id: String(driver._id),
    name: driver.fullName || '',
    publicId: driver.publicId || '',
    phone: primaryPhoneOf(driver),
    governorate: driver.governorate || '',
    area: await arabicAreaName(driver.area || '', { governorate: driver.governorate || '' }),
    frozen: driver.status !== 'active',
    vehicleType: driver.vehicleType || '',
    vehicleLabel: vehicleLabel(driver.vehicleType),
  };
}

/** «شو كتب السائق». */
function askedView(sent) {
  return {
    id: sent.id,
    status: sent.status,
    vehicleType: sent.vehicleType,
    vehicleLabel: vehicleLabel(sent.vehicleType),
    orders: ORDER_WORDS[sent.vehicleType] || '',
    way: sent.way,
    wayLabel: wayLabel(sent.vehicleType, sent.way),
    licenceDay: sent.licenceDay || '',
    sentAt: sent.sentAt,
    decidedAt: sent.decidedAt || null,
    decidedBy: sent.decidedByName || '',
    reason: sent.reason || '',
  };
}

async function findSent(id, fields = '') {
  const driver = await User.findOne({ _id: id, ...DRIVER })
    .select(`fullName publicId phoneNumbers phone area governorate status commissionBilling.frozenAt demoKitId ${PAPER_FIELDS} ${fields}`).lean();
  if (!driver) refuse(404, 'DRIVER_NOT_FOUND', 'السائق غير موجود، أو انحذف حسابه.');
  if (!driver.papersSent) refuse(404, 'NOTHING_SENT', 'هالسائق ما بعت وثائق من تطبيقه.');
  return driver;
}

/** One submission with its pictures, beside what his file holds now. A decided one has none. */
async function reviewOf(id) {
  const driver = await findSent(id);
  return {
    driver: { ...await driverView(driver), licenceDay: driver.licenseExpiresOn || '' },
    submission: {
      ...askedView(driver.papersSent),
      licenceOver: driver.papersSent.licenceDay ? daysLeft(driver.papersSent.licenceDay) < 0 : false,
      vehicleLicenceToo: driver.papersSent.vehicleLicenceToo === true,
      pictures: driver.papersSent.documents.map((document) => pictureView(document, providerDocumentId(document))),
    },
    // Already in his file, opened from «وثائق السائق».
    inFile: (driver.providerDocuments || []).map(providerDocumentMetadata),
    waiting: await User.countDocuments(WAITING),
  };
}

/** The picture [documentId] of what driver [id] has waiting. */
async function reviewPicture(id, documentId) {
  const driver = await findSent(id);
  const document = findProviderDocumentById(driver.papersSent.documents, documentId);
  if (!document) refuse(404, 'DOCUMENT_NOT_FOUND', 'الصورة مش موجودة: السائق بعت غيرها، أو انقرر فيها. حدّث الصفحة.');
  return document;
}

/** Why [submission] of driver [id] cannot be decided any more. */
async function whyNot(id, submission) {
  const { papersSent: sent } = await findSent(id);
  if (sent.id !== submission) {
    refuse(409, 'SUBMISSION_REPLACED', 'السائق بعت وثائق جديدة بدل اللي قدامك. حدّث الصفحة وشوف الجديدة.');
  }
  if (sent.status === 'waiting') refuse(409, 'PAPERS_CHANGED', 'تغيّر ملف السائق للتو. حدّث الصفحة وجرّب مرة ثانية.');
  const by = sent.decidedByName ? ` (${sent.decidedByName})` : '';
  return refuse(409, 'ALREADY_DECIDED', sent.status === 'accepted'
    ? `زميلك قبلها قبلك${by}. ما في إشي تعمله.`
    : `زميلك رفضها قبلك${by}: ${sent.reason}`);
}

const decided = (status, admin, now, more = {}) => ({
  status, decidedAt: now, decidedByName: String(admin?.fullName || admin?.email || '').slice(0, 120), documents: [], ...more,
});

/** Reads what the window showed: [submission] must still be the one that waits. */
async function toDecide(id, submission) {
  if (typeof submission !== 'string' || !submission) refuse(400, 'SUBMISSION_REQUIRED', 'حدّث الصفحة وجرّب مرة ثانية.');
  const driver = await findSent(id);
  if (driver.papersSent.id !== submission || driver.papersSent.status !== 'waiting') await whyNot(id, submission);
  return driver;
}

/**
 * Accepts it: his vehicle, papers and licence day, all in one change. What he
 * had sent himself of the same papers goes; the team's own stay. Returns
 * { name, before, after } for the staff log.
 */
async function acceptSubmission({ io = null, id, submission, admin = null, now = new Date() }) {
  const { papersSent: sent } = await toDecide(id, submission);
  if (sent.way === 'licence' && daysLeft(sent.licenceDay, now) < 0) {
    refuse(409, 'LICENCE_OVER', `رخصته خلصت يوم ${dayText(sent.licenceDay)}. ارفضها بسبب «الرخصة منتهية» وبيبعت الجديدة.`);
  }
  const kinds = [...new Set(sent.documents.map((document) => document.kind))];
  const replaced = { $and: [{ $eq: ['$$paper.byDriver', true] }, { $ne: ['$$paper.shown', true] }, { $in: ['$$paper.kind', kinds] }] };
  const kept = { $filter: { input: EMPTY, as: 'paper', cond: { $not: [replaced] } } };
  // His other way has no licence of his to run out: the day of an old one
  // must not stop him.
  const licence = { ...licenceFields(sent.licenceDay || ''), ...(sent.way === 'licence' ? { licenseNotAvailable: false } : {}) };
  // His old ones are let go of by the change below.
  const own = (driver) => (driver.providerDocuments || []).filter((paper) => paper.byDriver === true && paper.shown !== true && kinds.includes(paper.kind));
  await noteLoose(own(await User.findById(id).select('+providerDocuments').lean() || {}), now);
  const before = await User.findOneAndUpdate(
    {
      _id: id,
      ...DRIVER,
      'papersSent.id': submission,
      'papersSent.status': 'waiting',
      $expr: { $lte: [{ $size: kept }, MAX_PROVIDER_DOCUMENTS - sent.documents.length] },
    },
    [
      {
        $set: {
          vehicleType: '$papersSent.vehicleType',
          ...licence,
          providerDocuments: { $concatArrays: [kept, '$papersSent.documents'] },
          papersSent: { $mergeObjects: ['$papersSent', { $literal: decided('accepted', admin, now, { vehicleLicenceToo: false }) }] },
        },
      },
      { $unset: 'papersDue' },
    ],
    { returnDocument: 'before', updatePipeline: true },
  ).select(`fullName status commissionBilling.frozenAt ${PAPER_FIELDS}`).lean();
  if (!before) {
    const file = await User.findOne({ _id: id, 'papersSent.id': submission, 'papersSent.status': 'waiting' }).select('+providerDocuments').lean();
    if (file && file.providerDocuments.length - own(file).length > MAX_PROVIDER_DOCUMENTS - sent.documents.length) {
      refuse(409, 'DOCUMENT_LIMIT', `بملفه وثائق كثير (الحد ${MAX_PROVIDER_DOCUMENTS}). احذف القديم من «وثائق السائق» وارجع اقبل.`);
    }
    await whyNot(id, submission);
  }
  await settled(sent.documents);
  await dropFiles(own(before));
  if (before.licenseExpiresOn && before.licenseExpiresOn !== sent.licenceDay) {
    await settleLicenceNotices(id).catch((error) => console.error('Old licence notices not settled:', error.message));
  }
  const words = `${vehicleLabel(sent.vehicleType)}: ${wayLabel(sent.vehicleType, sent.way)}`;
  await recordActivity([
    { type: 'papers_accepted', at: now, by: 'admin', adminId: admin?.id, providerId: id, note: words },
    before.papersDue?.frozenAt ? { type: 'papers_stop_ended', at: now, by: 'system', providerId: id } : null,
  ]);
  // The orders of his vehicle, at once.
  refreshHome(io, id);
  const left = remainingStops({ status: before.status, duesFrozenAt: before.commissionBilling?.frozenAt }, now);
  await tell(io, id, 'papers_accepted', { تكملة: left.length ? left.join(' ') : 'الطلبات بتوصلك حسب مركبتك.' });
  return { name: before.fullName, before: { vehicleType: before.vehicleType || '', licenceDay: before.licenseExpiresOn || '' }, after: sent };
}

/** The reason as it is kept, or a refusal. */
function reasonFrom(value) {
  const reason = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    refuse(400, 'REASON_REQUIRED', `اختار سبب أو اكتبه (من ${REASON_MIN} إلى ${REASON_MAX} حرف): بيوصل للسائق.`);
  }
  return reason;
}

/**
 * Refuses it: he is told [reason] and sends again; the pictures are deleted.
 * After the owner's day he owes again from this moment, so the new orders stop
 * with it, also when the day was set while he waited: this is how he hears of
 * it. One whose file is whole anyway is asked for nothing: only the change he
 * wanted is refused. Returns { name, sent, reason, owes, stopped }.
 */
async function refuseSubmission({ io = null, id, submission, reason: given, admin = null, now = new Date() }) {
  const reason = reasonFrom(given);
  const driver = await toDecide(id, submission);
  const sent = driver.papersSent;
  const due = driver.papersDue;
  const owes = missingFromFile(driver, now).length > 0;
  const hasDay = owes && Boolean(due?.day);
  const stops = hasDay && daysLeft(due.day, now) < 0;
  const vehicleLicenceToo = sent.vehicleLicenceToo === true || (sent.way === 'licence' && reason.includes(VEHICLE_LICENCE_TOO));
  // Of the submission, as it leaves the account.
  await noteLoose(sent.documents, now);
  const done = await User.updateOne(
    // The owner's day as it was read: moved meanwhile, it is read again.
    { _id: id, ...DRIVER, 'papersSent.id': submission, 'papersSent.status': 'waiting', 'papersDue.setAt': due?.setAt || null },
    {
      $set: {
        ...Object.fromEntries(Object.entries(decided('refused', admin, now, { reason, vehicleLicenceToo })).map(([key, value]) => [`papersSent.${key}`, value])),
        ...(hasDay && !due.toldAt ? { 'papersDue.toldAt': now } : {}),
        ...(stops ? { 'papersDue.frozenAt': now } : {}),
      },
    },
  );
  // Accepted or replaced meanwhile: whose they are now, the round finds out.
  if (done.modifiedCount !== 1) await whyNot(id, submission);
  await dropFiles(sent.documents);
  await recordActivity([
    { type: 'papers_refused', at: now, by: 'admin', adminId: admin?.id, providerId: id, note: reason },
    stops ? { type: 'papers_stopped', at: now, by: 'system', providerId: id, note: 'انرفضت الوثائق بعد موعدها' } : null,
  ]);
  if (stops) refreshHome(io, id);
  const why = reason.replace(/[.،\s]+$/, '');
  if (owes) {
    const day = hasDay ? `آخر يوم ${dayText(due.day)}، وبعده بتوقف عنك الطلبات الجديدة لحد ما تبعت.` : '';
    await tell(io, id, 'papers_refused', {
      السبب: why,
      تكملة: stops ? 'خلص الموعد، فوقفت عنك الطلبات الجديدة لحد ما تبعت من جديد. الطلب اللي معك كمّله عادي.' : day,
    }, { pinned: true });
  } else {
    const left = remainingStops({ ...driver, duesFrozenAt: driver.commissionBilling?.frozenAt }, now);
    await tell(io, id, 'papers_change_refused', { السبب: why, تكملة: left.length ? left.join(' ') : 'والطلبات بتضل توصلك مثل قبل.' });
  }
  // A paper the team put in his file meanwhile.
  await settleDue({ io, id, now });
  return { name: driver.fullName, sent, reason, owes, stopped: stops };
}

/** For the home page, the menu's number and the bell: { count, items }. */
async function reviewsWaiting(shown) {
  const [count, drivers] = await Promise.all([
    User.countDocuments(WAITING),
    User.find(WAITING).sort({ 'papersSent.sentAt': 1 }).limit(shown).select('fullName +papersSent').lean(),
  ]);
  return {
    count,
    items: drivers.map(({ _id, fullName, papersSent: sent }) => ({
      id: String(_id), driverId: String(_id), title: fullName || '',
      detail: `${vehicleLabel(sent.vehicleType)}: بعت ${wayLabel(sent.vehicleType, sent.way)}`, at: sent.sentAt,
    })),
  };
}

module.exports = {
  VEHICLE_LICENCE_TOO, acceptSubmission, askedView, refuseSubmission, reviewOf, reviewPicture, reviewsPage, reviewsWaiting,
  sendSubmission, submissionView,
};
