// «وثائقي» in the driver's app (services/driverPapers.js), mounted at
// /api/users/papers behind his session: whose papers they are is always the
// session's account, never something the request says.
//   GET  /                    each kind with its state, and the owner's day
//   POST /                    multipart { kind, description, file }
//   GET  /:documentId/file    one he sent himself; private, never cached
const express = require('express');
const fs = require('fs/promises');
const multer = require('multer');
const { createActionLimiter } = require('../security/actionRateLimit');
const { sendInternalServerError } = require('../security/errorResponse');
const { DriverPapersError, myPaper, myPapers, sendMyPaper } = require('../services/driverPapers');
const { settleDue } = require('../services/papersDue');
const { MAX_PROVIDER_DOCUMENT_SIZE, providerDocumentDownloadName, providerDocumentPath } = require('../services/providerDocumentStorage');

const router = express.Router();

const uploadLimiter = createActionLimiter({ prefix: 'driver-paper', windowMs: 60 * 60 * 1000, limit: 30 });
const readFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROVIDER_DOCUMENT_SIZE, files: 1, fields: 4, fieldSize: 4096, parts: 6 },
}).single('file');

// The app shows `error`.
const refused = (res, status, code, text) => res.status(status).json({ error: text, message: text, code });

function answer(work) {
  return async (req, res) => {
    try {
      return await work(req, res);
    } catch (err) {
      if (err instanceof DriverPapersError || err.status) return refused(res, err.status, err.code, err.message);
      return sendInternalServerError(res, err);
    }
  };
}

router.use((req, res, next) => {
  if (req.userRole === 'provider') return next();
  return refused(res, 403, 'PROVIDER_ONLY', 'الوثائق للسائقين بس.');
});

router.get('/', answer(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await myPapers(req.userId));
}));

router.post('/', uploadLimiter, (req, res) => readFile(req, res, (error) => {
  if (error?.code === 'LIMIT_FILE_SIZE') return refused(res, 413, 'DOCUMENT_TOO_LARGE', 'الملف كبير: الحد 5 ميغابايت.');
  if (error) return refused(res, 400, 'DOCUMENT_UNREADABLE', 'ما قدرنا نقرأ الملف. جرّب كمان مرة.');
  return answer(async () => {
    await sendMyPaper({ id: req.userId, file: req.file, kind: req.body?.kind, description: req.body?.description });
    // The last one he owed ends the owner's day, and the stop it made.
    await settleDue({ io: req.app.get('io'), id: req.userId });
    return res.status(201).json({ success: true, ...await myPapers(req.userId) });
  })(req, res);
}));

router.get('/:documentId/file', answer(async (req, res) => {
  const document = await myPaper(req.userId, req.params.documentId);
  const filePath = providerDocumentPath(document.storageKey);
  const there = await fs.access(filePath).then(() => true, () => false);
  if (!there) throw new DriverPapersError(404, 'DOCUMENT_NOT_FOUND', 'الوثيقة مش موجودة.');
  res.set({
    'Cache-Control': 'private, no-store, max-age=0',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Type': document.contentType,
    'Content-Disposition': `inline; filename="${providerDocumentDownloadName(document.kind, document.contentType)}"`,
  });
  return res.sendFile(filePath);
}));

module.exports = router;
