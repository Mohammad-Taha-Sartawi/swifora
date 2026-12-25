// «وثائقي» in the driver's app (the owner, 2026-12-24): he sends the pictures
// of his papers himself, and they are at once in his file in the dashboard,
// marked «رفعها السائق». The same papers, storage, checks and purge as those
// the team adds (services/providerDocumentStorage.js, routes/adminDrivers.js).
//
// He sees the state of each kind, and may open what he sent himself; what the
// team added shows only as «وصلت» (the team's words on it are not for him).
// Sending a kind again takes the place of what he sent of it before; the
// team's papers, and a picture the team accepted for customers, stay.
const User = require('../models/User');
const {
  MAX_PROVIDER_DOCUMENTS, PROVIDER_DOCUMENT_KINDS, PROVIDER_DOCUMENT_LABELS,
  deleteProviderDocuments, findProviderDocumentById, inspectStaffProviderDocument, persistProviderDocumentFiles,
  providerDocumentId,
} = require('./providerDocumentStorage');
const { recordActivity } = require('./accountActivity');
const { alertAdmins } = require('./adminAlerts');
const { dayEnd } = require('./displayTime');
const { licenceExpired } = require('./driverLicence');
const { ownerValue } = require('./ownerSettings');

// The owner's choice of required kinds; none until he chooses.
const REQUIRED_KEY = 'requiredDriverPapers';
// «أخرى» is whatever comes: nobody can miss it.
const REQUIRABLE = Object.freeze(PROVIDER_DOCUMENT_KINDS.filter((kind) => kind !== 'other'));
// The driver's own «أخرى» add up, so there is an end to them.
const MAX_OWN_OTHERS = 5;
/** What the states are worked out from, for a select. */
const PAPER_FIELDS = 'licenseExpiresOn licenseNotAvailable papersDue +providerDocuments';

class DriverPapersError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requiredKinds() {
  return (await ownerValue(REQUIRED_KEY))?.kinds || [];
}

/** The required kinds of this driver: who works without a licence owes none. */
function requiredOf(driver, required) {
  return required.filter((kind) => !(kind === 'driver_license' && driver.licenseNotAvailable === true));
}

/** 'arrived', 'missing', or 'expired': a licence that ran out, with no picture sent since. */
function paperState(driver, kind, now = new Date()) {
  const papers = (driver.providerDocuments || []).filter((document) => document.kind === kind);
  if (papers.length === 0) return 'missing';
  if (kind !== 'driver_license' || !licenceExpired(driver, now)) return 'arrived';
  const over = dayEnd(driver.licenseExpiresOn);
  return papers.some((document) => new Date(document.uploadedAt || 0) >= over) ? 'arrived' : 'expired';
}

/** The kinds of [required] this driver still owes. */
function missingPapers(driver, required, now = new Date()) {
  return requiredOf(driver, required).filter((kind) => paperState(driver, kind, now) !== 'arrived');
}

const labelsOf = (kinds) => kinds.map((kind) => PROVIDER_DOCUMENT_LABELS[kind]);
const ownPapers = (driver) => (driver.providerDocuments || []).filter((document) => document.byDriver === true);

/** Notes that the driver's app has the page: it opened it, or says so on its home. */
async function notePapersApp(id, now = new Date()) {
  await User.updateOne({ _id: id, papersAppAt: null }, { $set: { papersAppAt: now } });
}

/** The page of driver [id]. */
async function myPapers(id, now = new Date()) {
  const [driver, required] = await Promise.all([User.findById(id).select(PAPER_FIELDS).lean(), requiredKinds()]);
  await notePapersApp(id, now);
  const owed = requiredOf(driver, required);
  const due = driver.papersDue?.day ? driver.papersDue : null;
  return {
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
      missing: missingPapers(driver, due.kinds.filter((kind) => required.includes(kind)), now),
    },
  };
}

/** One of the papers driver [id] sent himself; no other id reaches one. */
async function myPaper(id, documentId) {
  const driver = await User.findById(id).select('+providerDocuments').lean();
  const document = findProviderDocumentById(ownPapers(driver || {}), documentId);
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

module.exports = {
  DriverPapersError, PAPER_FIELDS, REQUIRABLE, REQUIRED_KEY,
  labelsOf, missingPapers, myPaper, myPapers, notePapersApp, ownPapers, paperState, requiredKinds, requiredOf, sendMyPaper,
};
