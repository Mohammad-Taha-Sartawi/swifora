// The driver's vehicle and the papers it needs (the owner, 2026-12-25): the one
// rule, for the page in his app, the sign-up, the team's review, his file and
// the owner's day.
//
//   عمومي، خصوصي، دراجة نارية   his driving licence alone (both sides and the
//                               day it ends), or his ID (both sides) with the
//                               vehicle's licence. Both ways count the same.
//   دراجة كهربائية              his ID alone (both sides).
//
// What the team put in his file counts as it is: one picture of a kind is
// that paper, and nobody with a vehicle and its papers is asked again. A
// submission that waits for the team counts as sent (services/paperReviews.js).
const { dayEnd } = require('./displayTime');
const { daysLeft, licenceExpired, parseLicenceDay } = require('./driverLicence');
const { CHOSEN_VEHICLE_TYPES } = require('./vehicleMatch');
const { PROVIDER_DOCUMENT_LABELS, inspectStaffProviderDocument } = require('./providerDocumentStorage');

/** What the rule below reads of a driver, for a select. */
const PAPER_FIELDS = 'vehicleType licenseExpiresOn licenseNotAvailable papersDue +providerDocuments +papersSent';

class DriverPapersError extends Error {
  /** [more]: what the answer holds beside the words, such as which picture. */
  constructor(status, code, message, more = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.more = more;
  }
}

// ---- What is asked for ------------------------------------------------------

// Each picture by the name of its field in the form.
const PARTS = Object.freeze({
  licenceFront: { kind: 'driver_license', side: 'front', label: 'رخصة القيادة من قدّام' },
  licenceBack: { kind: 'driver_license', side: 'back', label: 'رخصة القيادة من ورا' },
  identityFront: { kind: 'identity_document', side: 'front', label: 'الهوية من قدّام' },
  identityBack: { kind: 'identity_document', side: 'back', label: 'الهوية من ورا' },
  vehicleLicence: { kind: 'vehicle_license', side: '', label: 'رخصة المركبة' },
});
const SIDE_LABELS = Object.freeze({ front: 'من قدّام', back: 'من ورا' });
const WAY_LABELS = Object.freeze({ licence: 'رخصته الشخصية', identity: 'هويته ورخصة المركبة' });
const ORDER_WORDS = Object.freeze({
  public_car: 'بتوصله كل أنواع الطلبات',
  private_car: 'كل الطلبات بدون توصيل أشخاص، إلا إذا الزبون اختار سيارة خاصة أو الاثنين معاً',
  motorcycle: 'طلبات المنتجات بس',
  ebike: 'طلبات المنتجات بس',
  delivery: 'منتجات وبضائع',
});
const RULE_WORDS = Object.freeze([
  'عمومي أو خصوصي أو دراجة نارية: صورة رخصة القيادة (من قدّام ومن ورا) مع يوم انتهائها، أو صورة الهوية (من قدّام ومن ورا) مع رخصة المركبة.',
  'دراجة كهربائية: صورة الهوية بس (من قدّام ومن ورا).',
  'اللي حطّيتوه أنتم بملف السائق قبل هيك محسوب. واللي بعت وبيستنى المراجعة محسوب إنه بعت.',
]);

const wayLabel = (vehicleType, way) => (vehicleType === 'ebike' ? 'هويته' : WAY_LABELS[way] || '');

/**
 * The pictures of one way: { needed, allowed }. [vehicleLicenceToo]: the team
 * asked for the vehicle's licence beside his own.
 */
function partsOf({ vehicleType, way, vehicleLicenceToo = false }) {
  if (vehicleType === 'ebike') return { needed: ['identityFront', 'identityBack'], allowed: ['identityFront', 'identityBack'] };
  if (way === 'identity') {
    const all = ['identityFront', 'identityBack', 'vehicleLicence'];
    return { needed: all, allowed: all };
  }
  const own = ['licenceFront', 'licenceBack'];
  return { needed: vehicleLicenceToo ? [...own, 'vehicleLicence'] : own, allowed: [...own, 'vehicleLicence'] };
}

/** What he may choose, for the app: each vehicle with its ways and their pictures. */
function choicesFor({ vehicleLicenceToo = false } = {}) {
  return CHOSEN_VEHICLE_TYPES.map((vehicleType) => ({
    vehicleType,
    ways: (vehicleType === 'ebike' ? ['identity'] : ['licence', 'identity']).map((way) => ({
      way,
      parts: partsOf({ vehicleType, way, vehicleLicenceToo }).needed,
      licenceDay: way === 'licence',
    })),
  }));
}

const refuse = (status, code, message, more) => { throw new DriverPapersError(status, code, message, more); };
const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** A picture as the disk takes it: a photo by its own bytes, never a PDF here. */
function inspectPicture(part, file) {
  const { kind, side, label } = PARTS[part];
  try {
    const inspected = inspectStaffProviderDocument(file, { kind });
    if (inspected.contentType === 'application/pdf') {
      refuse(415, 'PAPER_NOT_PICTURE', `«${label}»: لازم تكون صورة، مش ملف.`, { part });
    }
    return { ...inspected, ...(side ? { side } : {}), description: SIDE_LABELS[side] || '' };
  } catch (error) {
    if (error instanceof DriverPapersError) throw error;
    if (error.status === 413) refuse(413, 'PAPER_TOO_LARGE', `«${label}»: الصورة كبيرة، الحد 5 ميغابايت.`, { part });
    if (error.status) refuse(415, 'PAPER_NOT_PICTURE', `«${label}»: هاي مش صورة. صوّرها من جديد (JPG أو PNG).`, { part });
    throw error;
  }
}

/**
 * One submission checked whole: { vehicleType, way, licenceDay, pictures }, or
 * it throws and nothing of it is taken. [files]: multer's, by field.
 */
function readSubmission(fields, files, { vehicleLicenceToo = false, now = new Date() } = {}) {
  const vehicleType = text(fields?.vehicleType);
  if (!CHOSEN_VEHICLE_TYPES.includes(vehicleType)) refuse(400, 'VEHICLE_TYPE_REQUIRED', 'اختار نوع مركبتك.');
  const way = vehicleType === 'ebike' ? 'identity' : text(fields?.way);
  if (!Object.hasOwn(WAY_LABELS, way)) refuse(400, 'PAPERS_WAY_REQUIRED', 'اختار شو بدك تبعت: رخصتك، أو هويتك ورخصة المركبة.');
  const { needed, allowed } = partsOf({ vehicleType, way, vehicleLicenceToo });
  const sent = Object.keys(PARTS).filter((part) => files?.[part]?.[0]);
  const missing = needed.find((part) => !sent.includes(part));
  if (missing) refuse(400, 'PAPER_MISSING', `ناقص صورة: ${PARTS[missing].label}.`, { part: missing });
  const extra = sent.find((part) => !allowed.includes(part));
  if (extra) refuse(400, 'PAPER_NOT_NEEDED', `«${PARTS[extra].label}» مش مطلوبة لهالمركبة. رجّع الصفحة وابعت من جديد.`, { part: extra });
  let licenceDay = '';
  if (way === 'licence') {
    const { day, error } = parseLicenceDay(text(fields?.licenceDay), now);
    if (error || !day) refuse(400, 'LICENCE_DAY_REQUIRED', 'اكتب يوم انتهاء الرخصة زي ما هو مكتوب عليها.');
    if (daysLeft(day, now) < 0) refuse(400, 'LICENCE_OVER', 'رخصتك خلصت. ابعت الجديدة، أو ابعت هويتك ورخصة المركبة.');
    licenceDay = day;
  }
  return { vehicleType, way, licenceDay, pictures: sent.map((part) => inspectPicture(part, files[part][0])) };
}

/** A saved picture as his file keeps it: his own, and not for customers. */
const asDocument = (stored, inspected) => ({
  ...stored, description: inspected.description, uploadedBy: { id: null, name: '' }, byDriver: true, shown: false,
});

/** A picture for the review windows. */
function pictureView(document, id) {
  const part = Object.keys(PARTS).find((key) => PARTS[key].kind === document.kind && PARTS[key].side === (document.side || ''));
  return {
    id,
    part: part || '',
    kind: document.kind,
    side: document.side || '',
    label: part ? PARTS[part].label : PROVIDER_DOCUMENT_LABELS[document.kind],
    contentType: document.contentType,
  };
}

// ---- What a driver still owes -----------------------------------------------

const VEHICLE = 'vehicle_type';
const LABELS = Object.freeze({ [VEHICLE]: 'نوع المركبة', ...PROVIDER_DOCUMENT_LABELS });
/** What may be missing, in the order it is told. */
const OWED = Object.freeze([VEHICLE, 'driver_license', 'identity_document', 'vehicle_license']);

const isWaiting = (driver) => driver?.papersSent?.status === 'waiting';

/** 'arrived', 'missing', or 'expired': a licence that ran out, with no picture sent since. */
function paperState(driver, kind, now = new Date()) {
  const papers = (driver.providerDocuments || []).filter((document) => document.kind === kind);
  if (papers.length === 0) return 'missing';
  if (kind !== 'driver_license' || !licenceExpired(driver, now)) return 'arrived';
  const over = dayEnd(driver.licenseExpiresOn);
  return papers.some((document) => new Date(document.uploadedAt || 0) >= over) ? 'arrived' : 'expired';
}

/**
 * The papers his vehicle takes from him: of the two ways, the one he is
 * already on (his licence, also one that ran out, unless he works without one
 * or gave the other's).
 */
function neededKinds(driver, now = new Date()) {
  if (driver.vehicleType === 'ebike') return ['identity_document'];
  const has = (kind) => paperState(driver, kind, now) === 'arrived';
  if (has('driver_license')) return ['driver_license'];
  const other = ['identity_document', 'vehicle_license'];
  if (driver.licenseNotAvailable === true || other.every(has)) return other;
  // The vehicle's licence may be there only because the team asked for it beside his own.
  if (paperState(driver, 'driver_license', now) === 'expired') return ['driver_license'];
  return other.some(has) ? other : ['driver_license'];
}

/** What of his vehicle and its papers is not in his file: keys of OWED. */
function missingFromFile(driver, now = new Date()) {
  const papers = neededKinds(driver, now).filter((kind) => paperState(driver, kind, now) !== 'arrived');
  return OWED.filter((key) => (key === VEHICLE ? !driver.vehicleType : papers.includes(key)));
}

/** What he is asked for now: nothing while what he sent waits for the team. */
function owedBy(driver, now = new Date()) {
  return isWaiting(driver) ? [] : missingFromFile(driver, now);
}

/** Their words. A licence alone that is missing: the other way is said too. */
function owedLabels(keys) {
  const licenceOnly = keys.includes('driver_license') && !keys.includes('identity_document') && !keys.includes('vehicle_license');
  return keys.map((key) => (key === 'driver_license' && licenceOnly ? 'رخصة القيادة (أو الهوية مع رخصة المركبة)' : LABELS[key] || key));
}

/** Where he stands: 'waiting', 'refused' (and he still owes), 'missing' or 'complete'. */
function papersState(driver, now = new Date()) {
  if (isWaiting(driver)) return 'waiting';
  if (missingFromFile(driver, now).length === 0) return 'complete';
  return driver.papersSent?.status === 'refused' ? 'refused' : 'missing';
}

/** Whether his app can send what he owes: the new page, or the old one when only papers are missing. */
function canSendIt(driver, owed) {
  return Boolean(driver.papersFormAt) || (Boolean(driver.papersAppAt) && !owed.includes(VEHICLE));
}

module.exports = {
  DriverPapersError, ORDER_WORDS, OWED, PAPER_FIELDS, PARTS, RULE_WORDS, VEHICLE,
  asDocument, canSendIt, choicesFor, isWaiting, missingFromFile, neededKinds, owedBy, owedLabels, paperState, papersState,
  partsOf, pictureView, readSubmission, wayLabel,
};
