// The one picture of a dashboard message: the ads' checks and folder
// (services/adImageStorage.js). A form without a picture (JSON) passes as it
// is. req.picture is its address; it is deleted again unless the route kept
// it (keepPicture), whatever the route answered.
const {
  adImageUpload,
  finalizeAdImageFiles,
  removeAdImageFiles,
} = require('../services/adImageStorage');

const PROBLEMS = Object.freeze({
  LIMIT_FILE_SIZE: 'الصورة أكبر من 5 ميغابايت.',
  LIMIT_FILE_COUNT: 'صورة وحدة بس للرسالة.',
  LIMIT_UNEXPECTED_FILE: 'صورة وحدة بس للرسالة.',
  UNSUPPORTED_IMAGE: 'الصورة لازم تكون JPG أو PNG أو GIF أو WebP.',
  AD_IMAGE_SHAPE: 'الصورة لازم تكون بالعرض: عرضها بين ضعفي ارتفاعها و2.7 ضعفه، مثل عرض 1200 وارتفاع 540.',
});

function broadcastPicture(req, res, next) {
  adImageUpload(req, res, async (uploadError) => {
    let problem = uploadError;
    if (!problem && req.files?.length > 1) problem = { code: 'LIMIT_FILE_COUNT' };
    if (!problem) {
      try {
        await finalizeAdImageFiles(req.files);
      } catch (error) {
        problem = error;
      }
    }
    if (problem) {
      await removeAdImageFiles(req.files);
      return res.status(400).json({ success: false, message: PROBLEMS[problem.code] || 'ما قدرنا نقرأ الصورة. جرّب صورة ثانية.' });
    }
    req.picture = req.files?.[0]?.publicUrl || '';
    if (req.picture) {
      res.on('close', () => {
        if (!req.pictureKept) removeAdImageFiles(req.files);
      });
    }
    return next();
  });
}

/** The picture of this request, now in use. */
function keepPicture(req) {
  req.pictureKept = true;
}

module.exports = { broadcastPicture, keepPicture };
