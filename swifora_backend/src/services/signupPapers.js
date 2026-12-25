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
// end to what all the waiting ones may take of it together. When that is
// reached the request still comes, without its pictures: he sends them from
// his own page once it is accepted, so false sign-ups close the door to nobody.
const PendingProvider = require('../models/PendingProvider');
const { createIpActionLimiter } = require('../security/actionRateLimit');
const { daysLeft, dayText } = require('./driverLicence');
const { dropFiles, saveFiles, settled } = require('./looseFiles');
const { readPapersForm } = require('./papersForm');
const { noteProblem } = require('./serverProblems');
const { VEHICLE_TYPE_LABELS } = require('./vehicleMatch');
const { DriverPapersError, ORDER_WORDS, asDocument, readSubmission, wayLabel } = require('./vehiclePapers');

const MB = 1024 * 1024;
const DEFAULT_MAX_MB = 1024;
const maxBytes = () => (Number(process.env.SIGNUP_PAPERS_MAX_MB) || DEFAULT_MAX_MB) * MB;
// Any address can be written in a sign-up: those whose email nobody proved yet
// share this part, and the rest stays for the others.
const UNPROVEN_SHARE = 0.5;
const NOT_KEPT = 'بس صور وثائقك ما انحفظت لأنه وصلتنا طلبات كثير. بعد ما نقبل طلبك، ابعتها من «وثائقي» بحسابك.';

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

/** Whether there is room for [size] more beside the pictures of every sign-up that waits. */
async function hasRoom(size, emailProven) {
  const [row] = await PendingProvider.aggregate([
    { $project: { size: { $sum: '$providerDocuments.size' }, emailVerified: 1 } },
    { $group: { _id: null, all: { $sum: '$size' }, unproven: { $sum: { $cond: [{ $eq: ['$emailVerified', true] }, 0, '$size'] } } } },
  ]);
  const { all = 0, unproven = 0 } = row || {};
  return all + size <= maxBytes() && (emailProven || unproven + size <= maxBytes() * UNPROVEN_SHARE);
}

/**
 * Makes the join request with [create] (its fields from the papers), and puts
 * the pictures on the disk for it. [papers] null: a sign-up without them.
 * [emailProven]: Google or Apple vouch for his email.
 */
async function createWithPapers(papers, create, { emailProven = false } = {}) {
  if (!papers) return create({});
  const { pictures, vehicleType, way, licenceDay } = papers;
  const size = pictures.reduce((sum, picture) => sum + picture.size, 0);
  if (!await hasRoom(size, emailProven)) {
    noteProblem(new Error('Pictures of waiting driver sign-ups reached their limit on the disk'), { source: 'driver sign-up papers' });
    // Nor his vehicle: nobody could compare it with anything.
    return create({ papersNotKept: true });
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

/** What the answer to a sign-up says of its papers; [message] is its usual one. */
function papersAnswer(papers, request, message) {
  if (!papers) return { message };
  return request.papersNotKept ? { message: `${message} ${NOT_KEPT}`, papersReceived: false } : { message, papersReceived: true };
}

const licenceOver = ({ papers }, now = new Date()) => Boolean(papers?.licenceDay) && daysLeft(papers.licenceDay, now) < 0;

/**
 * Why [pending] cannot be accepted by its papers, or null: a licence that
 * ended while it waited would stop him from his first minute.
 */
function approvalProblem(pending, now = new Date()) {
  if (!licenceOver(pending, now)) return null;
  return {
    code: 'LICENCE_OVER',
    message: `رخصته خلصت يوم ${dayText(pending.papers.licenceDay)}، ولو انقبل بتوقف عنه الطلبات من أول دقيقة. ارفض الطلب بسبب «الرخصة ناقصة أو منتهية»، وبيسجّل من جديد بالجديدة.`,
  };
}

/**
 * For the join request in the dashboard. `state`: 'sent', 'none' (his app is
 * from before the step), 'full' (they came when there was no room for them),
 * or 'lost' (it came back after a refusal, which deletes the pictures).
 */
function signupPapersView(pending, now = new Date()) {
  const { papers } = pending;
  if (!papers && pending.papersNotKept) return { state: 'full' };
  if (!papers) return { state: pending.returned?.lostFiles > 0 ? 'lost' : 'none' };
  return {
    state: 'sent',
    vehicleType: papers.vehicleType,
    vehicleLabel: VEHICLE_TYPE_LABELS[papers.vehicleType] || '',
    orders: ORDER_WORDS[papers.vehicleType] || '',
    way: papers.way,
    wayLabel: wayLabel(papers.vehicleType, papers.way),
    licenceDay: papers.licenceDay || '',
    licenceOver: licenceOver(pending, now),
    sentAt: papers.sentAt,
  };
}

/** What the new account takes of them when its request is accepted. */
function accountFieldsOf({ papers }) {
  if (!papers) return {};
  return { vehicleType: papers.vehicleType, ...(papers.licenceDay ? { licenseExpiresOn: papers.licenceDay, licenseNotAvailable: false } : {}) };
}

module.exports = { accountFieldsOf, approvalProblem, createWithPapers, papersAnswer, signupForm, signupPapersView };
