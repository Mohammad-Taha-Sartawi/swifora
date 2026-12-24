// Pictures between a person and the support team, in the support chat and
// with a report. The same limits, checks and private serving as the order
// chat's pictures (services/orderChat.js).
//
//  * The app opens a picture only when it belongs to the signed-in account;
//    the dashboard only through the chat's or the reports' permission.
//  * An app from before pictures shows a line's `text`, so a line with a
//    picture always has one that reads well alone; a newer app and the
//    dashboard show the picture with the line's `caption`.
//  * A picture is removed with its conversation (a year after «تم الحل»),
//    with its report, or with its owner's account.
const mongoose = require('mongoose');
const multer = require('multer');
const ChatMessage = require('../models/ChatMessage');
const Report = require('../models/Report');
const SupportImage = require('../models/SupportImage');
const { MAX_IMAGE_BYTES, imageType } = require('./orderChat');
const { refuseWhenOff } = require('./featureSwitches');

const PICTURE = '📷';
const PICTURE_ONLY = 'صورة';
const UPDATE_TO_SEE = 'وصلتك صورة، حدّث التطبيق لتشوفها';
const TOO_LARGE_MESSAGE = 'الصورة كبيرة: الحد 3 ميغابايت.';
const INVALID_MESSAGE = 'أرسل صورة بصيغة JPG أو PNG.';

const TOO_MANY_MESSAGE = 'أكثر إشي 4 صور.';
const REPORT_PICTURES = 4;

const upload = multer({
  storage: multer.memoryStorage(),
  // The most fields are a report's (whom, what, where from) or a reply's
  // recipients.
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 20 },
}).single('image');

// The pictures of a report the team opens (services/teamReports.js).
const uploadSeveral = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: REPORT_PICTURES, fields: 20 },
}).array('images', REPORT_PICTURES);

function refusePicture(res, status, code, message) {
  // The app reads `error`, the dashboard `message`.
  return res.status(status).json({ success: false, error: message, message, code });
}

/**
 * Express middleware: the request's picture, checked, as `req.picture`
 * ({ buffer, contentType }) or null. A JSON request passes as it was.
 */
function readPicture(req, res, next) {
  upload(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') return refusePicture(res, 413, 'IMAGE_TOO_LARGE', TOO_LARGE_MESSAGE);
    if (error) return refusePicture(res, 400, 'IMAGE_INVALID', 'تعذر قراءة الصورة. حاول مرة أخرى.');
    req.picture = null;
    if (!req.file) return next();
    const contentType = imageType(req.file.buffer);
    if (!contentType) return refusePicture(res, 400, 'IMAGE_INVALID', INVALID_MESSAGE);
    req.picture = { buffer: req.file.buffer, contentType };
    if (req.adminUser) return next();
    // Off for the people of the app, never for the team's answers.
    return refuseWhenOff('pictures')(req, res, next);
  });
}

/** Express middleware: the request's pictures (up to 4), checked, as `req.pictures`. */
function readPictures(req, res, next) {
  uploadSeveral(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') return refusePicture(res, 413, 'IMAGE_TOO_LARGE', TOO_LARGE_MESSAGE);
    if (['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(error?.code)) return refusePicture(res, 400, 'TOO_MANY_IMAGES', TOO_MANY_MESSAGE);
    if (error) return refusePicture(res, 400, 'INVALID_IMAGE', INVALID_MESSAGE);
    req.pictures = (req.files || []).map((file) => ({ buffer: file.buffer, contentType: imageType(file.buffer) }));
    if (req.pictures.some((picture) => !picture.contentType)) return refusePicture(res, 400, 'INVALID_IMAGE', INVALID_MESSAGE);
    return next();
  });
}

/** Keeps [picture]; its id. */
async function savePicture(picture, { userId = null, reportId = null, uploadedBy, expiresAt = null }) {
  const saved = await SupportImage.create({
    userId,
    reportId,
    uploadedBy,
    contentType: picture.contentType,
    data: picture.buffer,
    size: picture.buffer.length,
    expiresAt,
  });
  return saved._id;
}

/** Runs [write] with the kept picture's id; a line that fails leaves none. */
async function withPicture(picture, owner, write) {
  if (!picture) return write(null);
  const imageId = await savePicture(picture, owner);
  try {
    return await write(imageId);
  } catch (error) {
    await SupportImage.deleteOne({ _id: imageId }).catch(() => {});
    throw error;
  }
}

/** The same with several: [write] gets their ids. */
async function withPictures(pictures, owner, write) {
  const ids = [];
  try {
    for (const picture of pictures) ids.push(await savePicture(picture, owner));
    return await write(ids);
  } catch (error) {
    if (ids.length) await SupportImage.deleteMany({ _id: { $in: ids } }).catch(() => {});
    throw error;
  }
}

/** A line in one row of text (lists, alerts, the incident's timeline). */
function previewOf(line) {
  return line?.imageId ? `${PICTURE} ${line.caption || PICTURE_ONLY}` : String(line?.text || '');
}

/** The same, inside a MongoDB aggregation on support lines. */
const PREVIEW_EXPRESSION = Object.freeze({
  $cond: [
    { $ifNull: ['$imageId', false] },
    { $concat: [`${PICTURE} `, { $ifNull: ['$caption', PICTURE_ONLY] }] },
    '$text',
  ],
});

/**
 * What a line with a picture stores beside `imageId`: the [caption] as
 * written, and `text` for an app that cannot show the picture.
 */
function pictureFields(imageId, caption, uploadedBy) {
  if (!imageId) return { text: caption };
  const fallback = uploadedBy === 'admin'
    ? [caption, UPDATE_TO_SEE].filter(Boolean).join('\n')
    : previewOf({ imageId, caption });
  return { text: fallback, imageId, ...(caption ? { caption } : {}) };
}

/** What the live events and the app add for a line with a picture. */
function pictureView(line) {
  return line.imageId ? { imageId: line.imageId, ...(line.caption ? { caption: line.caption } : {}) } : {};
}

async function findPicture(imageId, filter) {
  if (!mongoose.isValidObjectId(imageId)) return null;
  return SupportImage.findOne({ _id: imageId, ...filter }).select('+data contentType').lean();
}

/** A picture for its owner's app, or null. */
const pictureForUser = (imageId, userId) => findPicture(imageId, { userId });
/** A support conversation's picture for the dashboard, or null. */
const chatPicture = (imageId) => findPicture(imageId, { reportId: null });
/** A report's picture for the dashboard, or null. */
const reportPicture = (imageId) => findPicture(imageId, { reportId: { $ne: null } });

/** «تم الحل»: the solved conversation's pictures go with its lines. */
async function keepChatPicturesUntil(userId, resolvedAt, expiresAt) {
  const ids = await ChatMessage.distinct('imageId', { userId, resolvedAt, imageId: { $ne: null } });
  if (ids.length) await SupportImage.updateMany({ _id: { $in: ids } }, { $set: { expiresAt } });
}

/** A report closed (kept until [expiresAt]) or reopened (null). */
async function keepReportPicturesUntil(reportId, expiresAt) {
  await SupportImage.updateMany({ reportId }, { $set: { expiresAt } });
}

async function deleteReportPictures(reportIds) {
  if (reportIds.length) await SupportImage.deleteMany({ reportId: { $in: reportIds } });
}

/**
 * An account deleted for good: its pictures, and those of the reports about
 * it (which go too, services/deletedAccounts.js). Called while those reports
 * are still there.
 */
async function forgetPicturesOf(userId) {
  await deleteReportPictures(await Report.distinct('_id', { reportedUserId: userId }));
  await SupportImage.deleteMany({ userId });
}

module.exports = {
  PREVIEW_EXPRESSION,
  chatPicture,
  deleteReportPictures,
  forgetPicturesOf,
  keepChatPicturesUntil,
  keepReportPicturesUntil,
  pictureFields,
  pictureForUser,
  pictureView,
  previewOf,
  readPicture,
  readPictures,
  reportPicture,
  withPicture,
  withPictures,
};
