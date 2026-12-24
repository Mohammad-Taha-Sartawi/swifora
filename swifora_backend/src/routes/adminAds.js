const {
  sendInternalServerError,
  sendInternalServerFailure,
} = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const mongoose = require('mongoose');
const Ad = require('../models/Ad');
const Store = require('../models/Store');
const User = require('../models/User');
const AdStat = require('../models/AdStat');
const AdEventUser = require('../models/AdEventUser');
const { adTrackingReport, adDailyReport, adLifetimeStats } = require('../services/adTracking');
const { adStoreId, normalizeAdPayload } = require('../services/adPayload');
const {
  adImageUpload,
  adImageUploadErrorMessage,
  finalizeAdImageFiles,
  removeAdImageFiles,
  deleteAdImageByUrl,
} = require('../services/adImageStorage');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

/** The message when an ad's store link names no store, else null. */
async function missingAdStore(link) {
  const storeId = adStoreId(link);
  if (!storeId) return null;
  return (await Store.exists({ _id: storeId }))
    ? null
    : 'المتجر المختار للإعلان غير موجود.';
}

/** Store id -> name, for the ads that open a store's page. */
async function adStoreNames(ads) {
  const ids = [...new Set(ads.map((ad) => adStoreId(ad.link)).filter(Boolean))];
  if (!ids.length) return new Map();
  const stores = await Store.find({ _id: { $in: ids } }).select('name').lean();
  return new Map(stores.map((store) => [String(store._id), store.name]));
}

const NO_AD_STATS = Object.freeze({ impressions: 0, viewers: 0, taps: 0, tappers: 0 });

function serializeAd(ad, storeNames = new Map(), stats = new Map()) {
  const storeId = adStoreId(ad.link);
  return {
    // Views and taps since it started: «شافوه» / «ضغطوا عليه».
    stats: stats.get(String(ad._id)) || NO_AD_STATS,
    // The store a tap opens: its name, or '' once it is gone.
    storeName: storeId ? storeNames.get(storeId) || '' : '',
    _id: ad._id.toString(),
    title: ad.title || '',
    body: ad.body || '',
    images: Array.isArray(ad.images) ? ad.images : [],
    audience: ad.audience || 'all',
    // Where it shows; none is every governorate.
    governorates: ad.governorates || [],
    isActive: ad.isActive === true,
    startsAt: ad.startsAt || null,
    endsAt: ad.endsAt || null,
    sortOrder: ad.sortOrder || 0,
    link: ad.link || '',
    showCountdown: ad.showCountdown === true,
    createdAt: ad.createdAt || null,
    updatedAt: ad.updatedAt || null,
  };
}

function adImages(files) {
  return (Array.isArray(files) ? files : [])
    .map((file) => file.publicUrl)
    .filter(Boolean);
}

function uploadMiddleware(req, res, next) {
  adImageUpload(req, res, async (error) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: adImageUploadErrorMessage(error),
      });
    }

    try {
      await finalizeAdImageFiles(req.files);
      return next();
    } catch (validationError) {
      return res.status(400).json({
        success: false,
        message: adImageUploadErrorMessage(validationError),
      });
    }
  });
}

async function cleanupRequestFiles(req) {
  await removeAdImageFiles(req.files);
}

function reportDays(value) {
  const days = Number(value);
  return [1, 7, 30, 90].includes(days) ? days : 7;
}

// Tracking tab: views and taps reported by the mobile apps.
router.get('/stats', async (req, res) => {
  try {
    return res.json({
      success: true,
      ...(await adTrackingReport({ days: reportDays(req.query.days) })),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/stats/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'الإعلان غير موجود.' });
    }
    const days = await adDailyReport({
      adId: req.params.id,
      days: reportDays(req.query.days),
    });
    return res.json({ success: true, days });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The stores an ad can open (the «فتح صفحة متجر» picker), by name.
router.get('/stores', async (req, res) => {
  try {
    // Not a «حساب عرض» store: customers cannot open it.
    const demoOwners = await User.distinct('_id', { role: 'store', demoKitId: { $ne: null } });
    const stores = await Store.find({ userId: { $nin: demoOwners } })
      .select('name area governorate')
      .sort({ name: 1 })
      .lean();
    return res.json({
      success: true,
      stores: stores.map((store) => ({
        _id: String(store._id),
        name: store.name || '',
        area: store.area || '',
        governorate: store.governorate || '',
      })),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/', async (req, res) => {
  try {
    const ads = await Ad.find({})
      .sort({ sortOrder: 1, createdAt: -1 })
      .lean();
    const [storeNames, stats] = await Promise.all([
      adStoreNames(ads),
      adLifetimeStats(ads.map((ad) => ad._id)),
    ]);

    return res.json(ads.map((ad) => serializeAd(ad, storeNames, stats)));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/', uploadMiddleware, async (req, res) => {
  const newImages = adImages(req.files);

  try {
    const normalized = normalizeAdPayload(req.body, {
      imageCount: newImages.length,
    });

    if (!normalized.ok) {
      await cleanupRequestFiles(req);
      return res.status(400).json({
        success: false,
        message: normalized.message,
      });
    }

    const storeMissing = await missingAdStore(normalized.value.link);
    if (storeMissing) {
      await cleanupRequestFiles(req);
      return res.status(400).json({ success: false, message: storeMissing });
    }

    const ad = await Ad.create({
      ...normalized.value,
      images: newImages,
      createdBy: req.session.admin.id,
    });

    return res.status(201).json({
      success: true,
      message: 'تم إنشاء الإعلان.',
      ad: serializeAd(ad),
    });
  } catch (err) {
    await cleanupRequestFiles(req);
    return sendInternalServerFailure(res, err);
  }
});

router.put('/:id', uploadMiddleware, async (req, res) => {
  const newImages = adImages(req.files);

  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      await cleanupRequestFiles(req);
      return res.status(404).json({
        success: false,
        message: 'الإعلان غير موجود.',
      });
    }

    const existing = await Ad.findById(req.params.id).lean();

    if (!existing) {
      await cleanupRequestFiles(req);
      return res.status(404).json({
        success: false,
        message: 'الإعلان غير موجود.',
      });
    }

    const existingImages = Array.isArray(existing.images)
      ? existing.images
      : [];
    const images = newImages.length > 0
      ? newImages
      : existingImages;

    const normalized = normalizeAdPayload(req.body, {
      imageCount: images.length,
    });

    if (!normalized.ok) {
      await cleanupRequestFiles(req);
      return res.status(400).json({
        success: false,
        message: normalized.message,
      });
    }

    const storeMissing = await missingAdStore(normalized.value.link);
    if (storeMissing) {
      await cleanupRequestFiles(req);
      return res.status(400).json({ success: false, message: storeMissing });
    }

    const ad = await Ad.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          ...normalized.value,
          images,
        },
      },
      { returnDocument: 'after', runValidators: true },
    ).lean();

    if (!ad) {
      await cleanupRequestFiles(req);
      return res.status(404).json({
        success: false,
        message: 'الإعلان غير موجود.',
      });
    }

    if (newImages.length > 0) {
      await Promise.all(
        existingImages
          .filter((image) => !newImages.includes(image))
          .map(deleteAdImageByUrl),
      );
    }

    return res.json({
      success: true,
      message: 'تم تحديث الإعلان.',
      ad: serializeAd(ad),
    });
  } catch (err) {
    await cleanupRequestFiles(req);
    return sendInternalServerFailure(res, err);
  }
});

// Quick show/hide of the banner countdown from the ads list.
router.put('/:id/countdown', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'الإعلان غير موجود.' });
    }
    const showCountdown = req.body?.showCountdown;
    if (typeof showCountdown !== 'boolean') {
      return res.status(400).json({ success: false, message: 'قيمة العدّاد غير صالحة.' });
    }
    const ad = await Ad.findByIdAndUpdate(
      req.params.id,
      { $set: { showCountdown } },
      { returnDocument: 'after' },
    ).lean();
    if (!ad) {
      return res.status(404).json({ success: false, message: 'الإعلان غير موجود.' });
    }
    return res.json({
      success: true,
      message: showCountdown ? 'سيظهر العدّاد التنازلي على الإعلان.' : 'تم إخفاء العدّاد التنازلي.',
      ad: serializeAd(ad),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/:id/status', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({
        success: false,
        message: 'الإعلان غير موجود.',
      });
    }

    const isActive = req.body?.isActive;
    if (typeof isActive !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'حالة الإعلان غير صالحة.',
      });
    }

    const ad = await Ad.findByIdAndUpdate(
      req.params.id,
      { $set: { isActive } },
      { returnDocument: 'after' },
    ).lean();

    if (!ad) {
      return res.status(404).json({
        success: false,
        message: 'الإعلان غير موجود.',
      });
    }

    return res.json({
      success: true,
      message: isActive ? 'تم تفعيل الإعلان.' : 'تم إيقاف الإعلان.',
      ad: serializeAd(ad),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({
        success: false,
        message: 'الإعلان غير موجود.',
      });
    }

    const deleted = await Ad.findByIdAndDelete(
      req.params.id,
    ).lean();

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'الإعلان غير موجود.',
      });
    }

    await Promise.all([
      ...(deleted.images || []).map(deleteAdImageByUrl),
      AdStat.deleteMany({ adId: deleted._id }),
      AdEventUser.deleteMany({ adId: deleted._id }),
    ]);

    return res.json({
      success: true,
      message: 'تم حذف الإعلان.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
