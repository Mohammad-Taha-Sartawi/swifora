// Dashboard: tell customers and drivers that a new version of the app is in
// the store (models/AppUpdateNotice.js), for Android (Google Play) or iPhone
// (App Store) separately: the two stores publish at different times and the
// build numbers of the two apps are counted apart. Sent by hand once the
// version is live in that store, never automatically: a notice for a
// version the store does not offer yet would send users to an update that
// is not there.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const AppUpdateNotice = require('../models/AppUpdateNotice');
const PushToken = require('../models/PushToken');
const User = require('../models/User');
const { sendPushToTokens } = require('../services/pushNotifications');
const {
  MAX_APP_BUILD,
  PLATFORMS,
  parseAppBuild,
  storeUrlFor,
} = require('../services/appUpdates');
const { pageRequest, pageInfo } = require('../services/listPage');

const router = express.Router();

const TITLE_MAX = 150;
const BODY_MAX = 1000;

function staffName(req) {
  return String(req.adminUser?.fullName || req.session?.admin?.username || '').slice(0, 120);
}

function noticeJson(notice) {
  return {
    _id: notice._id.toString(),
    platform: notice.platform || 'android',
    versionCode: notice.versionCode,
    mandatory: notice.mandatory === true,
    title: notice.title,
    body: notice.body,
    recipientCount: notice.recipientCount || 0,
    sentAt: notice.sentAt,
    sentBy: notice.sentBy || '',
    withdrawnAt: notice.withdrawnAt || null,
    withdrawnBy: notice.withdrawnBy || '',
  };
}

/** Devices on [platform] whose app is older than [versionCode], of active accounts. */
async function tokensBelow(platform, versionCode) {
  const rows = await PushToken.find({
    platform,
    $or: [{ appBuild: null }, { appBuild: { $lt: versionCode } }],
  }).select('token userId').lean();
  if (rows.length === 0) return [];
  const active = await User.find({
    _id: { $in: [...new Set(rows.map((row) => String(row.userId)))] },
    role: { $in: ['customer', 'provider'] },
    deleted: { $ne: true },
    status: 'active',
  }).select('_id').lean();
  const activeIds = new Set(active.map((user) => String(user._id)));
  return rows.filter((row) => activeIds.has(String(row.userId))).map((row) => row.token);
}

// GET /admin/app-update -> the notices sent (newest first), and the newest
// version a device has reported on each platform, to help pick the version
// code; also whether the iPhone app's store page is set.
router.get('/', async (req, res) => {
  try {
    const paging = pageRequest(req.query);
    const newestOn = (platform) => PushToken.findOne({ platform, appBuild: { $ne: null } })
      .sort({ appBuild: -1 })
      .select('appBuild')
      .lean();
    const [notices, total, newestAndroid, newestIos] = await Promise.all([
      AppUpdateNotice.find({})
        .sort({ sentAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      AppUpdateNotice.countDocuments({}),
      newestOn('android'),
      newestOn('ios'),
    ]);
    res.json({
      notices: notices.map(noticeJson),
      newestDeviceBuild: newestAndroid?.appBuild || null,
      newestDeviceBuilds: {
        android: newestAndroid?.appBuild || null,
        ios: newestIos?.appBuild || null,
      },
      iosStoreReady: storeUrlFor('ios') !== null,
      ...pageInfo(total, paging),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// POST /admin/app-update { platform, versionCode, title, body, mandatory }
// (platform: 'android', the default, or 'ios').
router.post('/', async (req, res) => {
  try {
    const platform = req.body?.platform === undefined ? 'android' : req.body.platform;
    if (!PLATFORMS.includes(platform)) {
      return res.status(400).json({ success: false, message: 'المنصة يجب أن تكون Android أو iPhone' });
    }
    if (!storeUrlFor(platform)) {
      return res.status(400).json({
        success: false,
        message: 'رابط التطبيق في App Store غير مضبوط على الخادم بعد (IOS_APP_STORE_ID)، فلا يمكن إرسال إشعار تحديث لـ iPhone',
      });
    }
    const versionCode = parseAppBuild(req.body?.versionCode);
    if (versionCode === null) {
      return res.status(400).json({
        success: false,
        message: `رقم النسخة يجب أن يكون رقماً صحيحاً بين 1 و ${MAX_APP_BUILD}`,
      });
    }
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!title || !body) {
      return res.status(400).json({ success: false, message: 'الرجاء إدخال عنوان ونص للإشعار' });
    }
    if (title.length > TITLE_MAX || body.length > BODY_MAX) {
      return res.status(400).json({ success: false, message: 'عنوان الإشعار أو نصه أطول من الحد المسموح' });
    }
    const mandatory = req.body?.mandatory === true;

    // A notice for an older version than one already announced would offer
    // a version the store has replaced.
    const newest = await AppUpdateNotice.findOne({ platform, withdrawnAt: null })
      .sort({ versionCode: -1 })
      .select('versionCode')
      .lean();
    if (newest && versionCode < newest.versionCode) {
      return res.status(400).json({
        success: false,
        message: `أُرسل من قبل إشعار للنسخة ${newest.versionCode}، فلا يمكن الإعلان عن نسخة أقدم منها`,
      });
    }

    const tokens = await tokensBelow(platform, versionCode);
    const notice = await AppUpdateNotice.create({
      platform,
      versionCode,
      mandatory,
      title,
      body,
      recipientCount: tokens.length,
      sentBy: staffName(req),
    });

    // Phones with the app closed or in the background get it in the tray;
    // an open app shows its update message at once.
    sendPushToTokens(tokens, {
      title,
      body,
      data: {
        type: 'app_update',
        versionCode,
        mandatory: mandatory ? '1' : '0',
      },
    }).catch(() => {});

    res.json({
      success: true,
      message: `تم إرسال إشعار التحديث إلى ${tokens.length} جهاز`,
      count: tokens.length,
      notice: noticeJson(notice.toObject()),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// POST /admin/app-update/:id/withdraw: the notice no longer counts (sent by
// mistake, or the version was pulled). Apps stop asking for that version.
router.post('/:id/withdraw', async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(String(req.params.id))) {
      return res.status(400).json({ success: false, message: 'إشعار غير صالح' });
    }
    const notice = await AppUpdateNotice.findOneAndUpdate(
      { _id: req.params.id, withdrawnAt: null },
      { $set: { withdrawnAt: new Date(), withdrawnBy: staffName(req) } },
      { returnDocument: 'after' },
    ).lean();
    if (!notice) {
      return res.status(404).json({ success: false, message: 'الإشعار غير موجود أو أُلغي من قبل' });
    }
    res.json({ success: true, message: 'تم إلغاء إشعار التحديث', notice: noticeJson(notice) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
