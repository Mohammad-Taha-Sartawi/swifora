// A new driver chooses his vehicle and sends its papers with his sign-up (the
// owner, 2026-12-25): by email, Google or Apple. They show with his join
// request; accepting it accepts them, and refusing it deletes them
// (routes/adminDrivers.js).
//
// The same addresses as before (routes/auth.js). An app from before sends JSON
// and signs up as it always did. With papers it is a form: `signup` is that
// same JSON as text, beside `vehicleType`, `way`, `licenceDay` and the pictures
// (services/vehiclePapers.js), all of it or none.
//
// Anybody can sign up, so: the sign-ups' own limit first, then one for those
// with pictures, nothing on the disk before every other check passed, and an
// end to what all the waiting ones may take of it together.
const PendingProvider = require('../models/PendingProvider');
const { createIpActionLimiter } = require('../security/actionRateLimit');
const { daysLeft } = require('./driverLicence');
const { dropFiles, saveFiles, settled } = require('./looseFiles');
const { readPapersForm } = require('./papersForm');
const { noteProblem } = require('./serverProblems');
const { VEHICLE_TYPE_LABELS } = require('./vehicleMatch');
const { DriverPapersError, ORDER_WORDS, asDocument, readSubmission, wayLabel } = require('./vehiclePapers');

const MB = 1024 * 1024;
const DEFAULT_MAX_MB = 1024;
const maxBytes = () => (Number(process.env.SIGNUP_PAPERS_MAX_MB) || DEFAULT_MAX_MB) * MB;

const isForm = (req) => /^multipart\/form-data/i.test(String(req.headers?.['content-type'] || ''));
// A phone network's many phones share an address, so a day's room for them all.
const formLimiter = createIpActionLimiter({ prefix: 'signup-papers', windowMs: 24 * 60 * 60 * 1000, limit: 40 });

const refused = (res, error) => res.status(error.status).json({ error: error.message, message: error.message, code: error.code, ...error.more });

/** The form's `signup`, or null when it is not an object in JSON. */
function wordsOf(body) {
  try {
    const words = JSON.parse(String(body?.signup || ''));
    return words && typeof words === 'object' && !Array.isArray(words) ? words : null;
  } catch (_) {
    return null;
  }
}

/** Reads the form: `req.body` is the JSON as ever, `req.signupPapers` the checked papers. */
function readForm(req, res, next) {
  readPapersForm(req, res, () => {
    try {
      if (req.papersFormProblem) throw req.papersFormProblem;
      const words = wordsOf(req.body);
      if (!words) throw new DriverPapersError(400, 'SIGNUP_UNREADABLE', 'ما قدرنا نقرأ بيانات التسجيل. جرّب كمان مرة.');
      req.signupPapers = readSubmission(req.body, req.files);
      req.body = words;
    } catch (error) {
      if (error instanceof DriverPapersError) return refused(res, error);
      return next(error);
    }
    return next();
  });
}

/** Middleware of the three sign-ups, after their limit: JSON passes as it is. */
const signupForm = [
  (req, res, next) => (isForm(req) ? formLimiter(req, res, next) : next()),
  (req, res, next) => (isForm(req) ? readForm(req, res, next) : next()),
];

/** What the pictures of every sign-up that waits take of the disk. */
async function bytesWaiting() {
  const [row] = await PendingProvider.aggregate([
    { $project: { size: { $sum: '$providerDocuments.size' } } },
    { $group: { _id: null, total: { $sum: '$size' } } },
  ]);
  return row?.total || 0;
}

/**
 * Makes the join request with [create] (its fields from the papers), and puts
 * the pictures on the disk for it. [papers] null: a sign-up without them.
 */
async function createWithPapers(papers, create) {
  if (!papers) return create({});
  const { pictures, vehicleType, way, licenceDay } = papers;
  const size = pictures.reduce((sum, picture) => sum + picture.size, 0);
  if (await bytesWaiting() + size > maxBytes()) {
    noteProblem(new Error('Pictures of waiting driver sign-ups reached their limit on the disk'), { source: 'driver sign-up papers' });
    throw new DriverPapersError(503, 'SIGNUP_PAPERS_FULL', 'وصلتنا طلبات كثير، وما قدرنا نستقبل صورك هلأ. جرّب بعد شوي، أو احكِ مع الدعم.');
  }
  const documents = (await saveFiles(pictures)).map((stored, index) => asDocument(stored, pictures[index]));
  try {
    const request = await create({ papers: { vehicleType, way, licenceDay, sentAt: new Date() }, providerDocuments: documents });
    await settled(documents);
    return request;
  } catch (error) {
    // Surely not written: gone now. Else the round looks (services/looseFiles.js).
    if (error?.code === 11000 || error?.name === 'ValidationError') await dropFiles(documents);
    throw error;
  }
}

/**
 * For the join request in the dashboard. `state`: 'sent', 'none' (his app is
 * from before the step), or 'lost' (it came back after a refusal, which
 * deletes the pictures).
 */
function signupPapersView(pending, now = new Date()) {
  const { papers } = pending;
  if (!papers) return { state: pending.returned?.lostFiles > 0 ? 'lost' : 'none' };
  return {
    state: 'sent',
    vehicleType: papers.vehicleType,
    vehicleLabel: VEHICLE_TYPE_LABELS[papers.vehicleType] || '',
    orders: ORDER_WORDS[papers.vehicleType] || '',
    way: papers.way,
    wayLabel: wayLabel(papers.vehicleType, papers.way),
    licenceDay: papers.licenceDay || '',
    licenceOver: Boolean(papers.licenceDay) && daysLeft(papers.licenceDay, now) < 0,
    sentAt: papers.sentAt,
  };
}

/** What the new account takes of them when its request is accepted. */
function accountFieldsOf({ papers }) {
  if (!papers) return {};
  return { vehicleType: papers.vehicleType, ...(papers.licenceDay ? { licenseExpiresOn: papers.licenceDay, licenseNotAvailable: false } : {}) };
}

module.exports = { accountFieldsOf, createWithPapers, refused, signupForm, signupPapersView };
