// «وثائقي» in the driver's app (the owner, 2026-12-24): he sends the pictures
// of his papers himself, and they are at once in his file in the dashboard,
// marked «رفعها السائق». The same papers, storage, checks and purge as those
// the team adds (services/providerDocumentStorage.js, routes/adminDrivers.js).
//
// He sees the state of each kind, and may open what he sent himself; what the
// team added shows only as «وصلت» (the team's words on it are not for him).
// Sending a kind again takes the place of what he sent of it before; the
// team's papers, and a picture the team accepted for customers, stay.
//
// Since 2026-12-25 he sends his vehicle with its papers together, and the team
// accepts them (services/paperReviews.js). A paper alone, as above, is what
// the apps from before send, and works as it did.
const User = require('../models/User');
const {
  MAX_PROVIDER_DOCUMENTS, PROVIDER_DOCUMENT_KINDS, PROVIDER_DOCUMENT_LABELS,
  deleteProviderDocuments, findProviderDocumentById, inspectStaffProviderDocument, persistProviderDocumentFiles,
  providerDocumentId,
} = require('./providerDocumentStorage');
const { recordActivity } = require('./accountActivity');
const { alertAdmins } = require('./adminAlerts');
const { licenceExpired } = require('./driverLicence');
const { submissionView } = require('./paperReviews');
const { VEHICLE_TYPE_LABELS } = require('./vehicleMatch');
const {
  DriverPapersError, PAPER_FIELDS, VEHICLE, choicesFor, missingFromFile, neededKinds, owedBy, owedLabels, paperState, papersState,
} = require('./vehiclePapers');

// The driver's own «أخرى» add up, so there is an end to them.
const MAX_OWN_OTHERS = 5;

const ownPapers = (driver) => (driver.providerDocuments || []).filter((document) => document.byDriver === true);

/**
 * Notes that the driver's app has the page: it opened it, or says so on its
 * home. [form]: the page where he chooses his vehicle too.
 */
async function notePapersApp(id, { form = false, now = new Date() } = {}) {
  await User.updateOne({ _id: id, papersAppAt: null }, { $set: { papersAppAt: now } });
  if (form) await User.updateOne({ _id: id, papersFormAt: null }, { $set: { papersFormAt: now } });
}

/** The page of driver [id]: `papers` and `due` for the old one, and the vehicle with its papers. */
async function myPapers(id, { form = false, now = new Date() } = {}) {
  await notePapersApp(id, { form, now });
  const driver = await User.findById(id).select(PAPER_FIELDS).lean();
  const missing = owedBy(driver, now);
  const due = driver.papersDue?.day ? driver.papersDue : null;
  // Asked of him only once he has a vehicle, or a day.
  const owed = driver.vehicleType || due ? neededKinds(driver, now) : [];
  const state = papersState(driver, now);
  const lastSent = submissionView(driver.papersSent);
  return {
    state,
    vehicle: { type: driver.vehicleType || '', label: VEHICLE_TYPE_LABELS[driver.vehicleType] || '', licenceDay: driver.licenseExpiresOn || '', licenceOver: licenceExpired(driver, now) },
    missing: missingFromFile(driver, now),
    submission: lastSent,
    choices: choicesFor({ vehicleLicenceToo: lastSent?.status !== 'accepted' && lastSent?.vehicleLicenceToo === true }),
    papers: PROVIDER_DOCUMENT_KINDS.map((kind) => ({
      kind,
      label: PROVIDER_DOCUMENT_LABELS[kind],
      required: owed.includes(kind),
      state: paperState(driver, kind, now),
      mine: ownPapers(driver).filter((document) => document.kind === kind)
        .map((document) => ({ id: providerDocumentId(document), contentType: document.contentType, uploadedAt: document.uploadedAt })),
    })),
    due: due && {
      day: due.day,
      frozen: Boolean(due.frozenAt),
      // The old page knows papers only; its words for all of it are in `words`.
      missing: missing.filter((key) => key !== VEHICLE),
      words: owedLabels(missing),
    },
  };
}

/** One of the papers driver [id] sent himself, also one that waits; no other id reaches one. */
async function myPaper(id, documentId) {
  const driver = await User.findById(id).select('+providerDocuments +papersSent').lean();
  const document = findProviderDocumentById([...ownPapers(driver || {}), ...(driver?.papersSent?.documents || [])], documentId);
  if (!document) throw new DriverPapersError(404, 'DOCUMENT_NOT_FOUND', 'الوثيقة مش موجودة.');
  return document;
}

/** Puts what he sent in the file; the one it takes the place of is deleted from the disk. */
async function sendMyPaper({ id, file, ...fields }) {
  // Refuses with .status, .code and Arabic words of its own.
  const inspected = inspectStaffProviderDocument(file, fields);
  const { kind } = inspected;
  const [stored] = await persistProviderDocumentFiles([inspected]);
  const document = {
    ...stored, description: inspected.description, uploadedBy: { id: null, name: '' }, byDriver: true, shown: false,
  };
  const replaced = { $and: [{ $eq: ['$$paper.byDriver', true] }, { $eq: ['$$paper.kind', kind] }, { $ne: ['$$paper.shown', true] }] };
  const all = { $ifNull: ['$providerDocuments', []] };
  const kept = kind === 'other' ? all : { $filter: { input: all, as: 'paper', cond: { $not: [replaced] } } };
  const ownOthers = { $size: { $filter: { input: all, as: 'paper', cond: { $and: [{ $eq: ['$$paper.byDriver', true] }, { $eq: ['$$paper.kind', 'other'] }] } } } };
  let before;
  try {
    before = await User.findOneAndUpdate(
      {
        _id: id,
        role: 'provider',
        deleted: { $ne: true },
        $expr: { $and: [{ $lt: [{ $size: kept }, MAX_PROVIDER_DOCUMENTS] }, ...(kind === 'other' ? [{ $lt: [ownOthers, MAX_OWN_OTHERS] }] : [])] },
      },
      // $literal: words he typed are words, never a field's name.
      [{ $set: { providerDocuments: { $concatArrays: [kept, [{ $literal: document }]] }, papersNewAt: new Date() } }],
      { returnDocument: 'before', updatePipeline: true },
    ).select('demoKitId +providerDocuments').lean();
  } catch (error) {
    await deleteProviderDocuments([stored]).catch(() => {});
    throw error;
  }
  if (!before) {
    await deleteProviderDocuments([stored]).catch(() => {});
    throw new DriverPapersError(409, 'DOCUMENT_LIMIT', 'وصلت لأكثر عدد وثائق. احكِ مع الدعم حتى يمسحوا القديم.');
  }
  if (kind !== 'other') {
    const old = ownPapers(before).filter((paper) => paper.kind === kind && paper.shown !== true);
    await deleteProviderDocuments(old).catch((error) => console.error('Replaced paper not removed:', error.message));
  }
  await recordActivity({ type: 'paper_sent', by: 'driver', providerId: id, note: PROVIDER_DOCUMENT_LABELS[kind] });
  // Quiet, and not for a demo account.
  if (!before.demoKitId) alertAdmins('driver-paper', [['driver', id]]);
}

module.exports = { myPaper, myPapers, notePapersApp, ownPapers, sendMyPaper };
