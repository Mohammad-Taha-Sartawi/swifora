// Pictures of the stores feature: section pictures from the dashboard
// (and the logos stores sent before 2026-12-08, deleted with their store).
// One JPEG, PNG or WebP of at most 3 MB, checked by its first bytes (not by
// the name or the type the sender claims), saved under uploads/stores/ with
// a new random name.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

// STORE_IMAGES_DIR: another folder, for the tests only.
const STORE_IMAGE_DIR = process.env.STORE_IMAGES_DIR || path.join(__dirname, '..', '..', 'uploads', 'stores');
const STORE_IMAGE_URL_PREFIX = '/uploads/stores/';
const MAX_STORE_IMAGE_BYTES = 3 * 1024 * 1024;

const TYPES = [
  { extension: '.jpg', matches: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    extension: '.png',
    matches: (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    extension: '.webp',
    matches: (b) => b.length >= 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
];

const STORE_IMAGE_MESSAGE = 'الصورة يجب أن تكون JPG أو PNG أو WebP، وحجمها 3 ميغابايت أو أقل.';

/**
 * Express middleware: reads one picture from the multipart field [field]
 * into memory (req.file), with the text fields in req.body. A too large
 * file or a second file answers 400 with [STORE_IMAGE_MESSAGE].
 */
function storeImageUpload(field) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_STORE_IMAGE_BYTES, files: 1, fields: 20, fieldSize: 10 * 1024, parts: 25 },
  }).single(field);
  return (req, res, next) => upload(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ success: false, error: STORE_IMAGE_MESSAGE, message: STORE_IMAGE_MESSAGE, code: 'INVALID_STORE_IMAGE' });
    }
    return next(error);
  });
}

/** Saves an uploaded picture; its public URL, or null if it is not a picture. */
async function saveStoreImage(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) return null;
  const type = TYPES.find((candidate) => candidate.matches(file.buffer));
  if (!type) return null;
  await fs.promises.mkdir(STORE_IMAGE_DIR, { recursive: true });
  const name = `${crypto.randomUUID()}${type.extension}`;
  await fs.promises.writeFile(path.join(STORE_IMAGE_DIR, name), file.buffer, { flag: 'wx', mode: 0o644 });
  return `${STORE_IMAGE_URL_PREFIX}${name}`;
}

/** Deletes a picture saved by saveStoreImage; anything else is left alone. */
async function deleteStoreImage(url) {
  const value = String(url || '');
  if (!value.startsWith(STORE_IMAGE_URL_PREFIX)) return;
  const name = value.slice(STORE_IMAGE_URL_PREFIX.length);
  if (!/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(name)) return;
  await fs.promises.unlink(path.join(STORE_IMAGE_DIR, name)).catch(() => {});
}

module.exports = {
  STORE_IMAGE_MESSAGE,
  deleteStoreImage,
  saveStoreImage,
  storeImageUpload,
};
