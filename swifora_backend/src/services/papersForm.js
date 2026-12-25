// The pictures of a vehicle's papers as a form sends them (services/
// vehiclePapers.js PARTS), for the driver's page and the sign-up: three at the
// most, 5 MB each, so one form fits the 20 MB the web server lets through.
// They are read into memory; nothing is on the disk until all of it is checked.
const multer = require('multer');
const { MAX_PROVIDER_DOCUMENT_SIZE } = require('./providerDocumentStorage');
const { DriverPapersError, PARTS } = require('./vehiclePapers');

const MAX_PICTURES = 3;
const MAX_FIELDS = 6;
// The sign-up's words are one field of it (routes/auth.js).
const MAX_WORDS = 32 * 1024;

const readForm = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROVIDER_DOCUMENT_SIZE, files: MAX_PICTURES, fields: MAX_FIELDS, fieldSize: MAX_WORDS, parts: MAX_PICTURES + MAX_FIELDS },
}).fields(Object.keys(PARTS).map((name) => ({ name, maxCount: 1 })));

function problemOf(error) {
  if (error.code === 'LIMIT_FILE_SIZE') {
    const part = Object.hasOwn(PARTS, error.field) ? error.field : '';
    return new DriverPapersError(413, 'PAPER_TOO_LARGE', `${part ? `«${PARTS[part].label}»: ` : ''}الصورة كبيرة، الحد 5 ميغابايت.`, part ? { part } : {});
  }
  return new DriverPapersError(400, 'PAPERS_UNREADABLE', 'ما قدرنا نقرأ الصور. جرّب كمان مرة.');
}

/** Middleware: `req.body` and `req.files` by part, or `req.papersFormProblem` with what to answer. */
function readPapersForm(req, res, next) {
  readForm(req, res, (error) => {
    if (error) req.papersFormProblem = problemOf(error);
    next();
  });
}

module.exports = { readPapersForm };
