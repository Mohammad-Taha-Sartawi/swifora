// Dashboard: tell customers, drivers and stores that a new version of the app is in
// the store (models/AppUpdateNotice.js). Sent by hand once the version is
// live in Google Play, never automatically: a notice for a version the
// store does not offer yet would send users to an update that is not there.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const AppUpdateNotice = require('../models/AppUpdateNotice');
const PushToken = require('../models/PushToken');
const User = require('../models/User');
const { sendPushToTokens } = require('../services/pushNotifications');
const { MAX_APP_BUILD, PLATFORMS, parseAppBuild, storeUrlFor } = require('../services/appUpdates');

const { pageRequest, pageInfo } = require('../services/listPage');
const { adminCan } = require('../services/adminPermissions');
const { placesHere } = require('../services/placeScope');
const { ROLES, newestBuilds, oldAppsPage } = require('../services/oldApps');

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
    // The phones of the whole platform: not for a staff member of some governorates.
    recipientCount: placesHere() ? null : notice.recipientCount || 0,
    sentAt: notice.sentAt,
    sentBy: notice.sentBy || '',
    withdrawnAt: notice.withdrawnAt || null,
    withdrawnBy: notice.withdrawnBy || '',
  };
}

/** Devices on [platform] whose app is older than [versionCode], of active accounts. */
async function devicesBelow(platform, versionCode) {
  const rows = await PushToken.find({
    platform,
    $or: [{ appBuild: null }, { appBuild: { $lt: versionCode } }],
  }).select('token userId soundSet').lean();
  if (rows.length === 0) return [];
  const active = await User.find({
    _id: { $in: [...new Set(rows.map((row) => String(row.userId)))] },
    role: { $in: ROLES },
    deleted: { $ne: true },
    status: 'active',
  }).select('_id').lean();
  const activeIds = new Set(active.map((user) => String(user._id)));
  return rows.filter((row) => activeIds.has(String(row.userId)));
}

// GET /admin/app-update -> the notices sent (newest first), and the newest
// version a device has reported, to help pick the version code.
router.get('/', async (req, res) => {
  try {
    const paging = pageRequest(req.query);
    const newestOn = (platform) => PushToken.findOne({ platform, appBuild: { $ne: null } })
      .sort({ appBuild: -1 })
      .select('appBuild')
      .lean();
    const [notices, total, newestDevice, newestIos] = await Promise.all([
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
      newestDeviceBuild: newestDevice?.appBuild || null,
      newestIosBuild: newestIos?.appBuild || null,
      iosReady: Boolean(storeUrlFor('ios')),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// Whose names the account may see in the list below; the numbers are for all.
const ROLE_PERMISSIONS = Object.freeze({ customer: 'users.view', provider: 'drivers.view', store: 'stores.view' });

// GET /admin/app-update/old-apps?role=&page=&android=&ios= -> how many
// accounts are up to date, old or unknown, and the old ones. [android] and
// [ios] compare with another build than the newest known (a phone of the
// team may already run one that is not in the store yet).
router.get('/old-apps', async (req, res) => {
  try {
    const newest = await newestBuilds();
    const builds = { ...newest };
    for (const platform of PLATFORMS) {
      if (req.query[platform] === undefined || req.query[platform] === '') continue;
      builds[platform] = parseAppBuild(req.query[platform]);
      if (builds[platform] === null) {
        return res.status(400).json({ success: false, message: 'رقم النسخة لازم يكون رقم، مثل 3202.' });
      }
    }
    const role = String(req.query.role || '');
    if (role && !ROLES.includes(role)) return res.status(400).json({ success: false, message: 'اختر: زبائن أو سائقين أو متاجر.' });
    const namesOf = ROLES.filter((item) => adminCan(req.adminUser, ROLE_PERMISSIONS[item]));
    const result = await oldAppsPage({
      builds,
      roles: (role ? [role] : ROLES).filter((item) => namesOf.includes(item)),
      paging: pageRequest(req.query),
    });
    res.set('Cache-Control', 'no-store');
    return res.json({ newest, builds, namesOf, ...result });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// POST /admin/app-update { versionCode, title, body, mandatory }
router.post('/', async (req, res) => {
  try {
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
    const platform = req.body?.platform === undefined ? 'android' : String(req.body.platform);
    if (!PLATFORMS.includes(platform)) {
      return res.status(400).json({ success: false, message: 'اختر المنصة: أندرويد أو آيفون' });
    }
    if (!storeUrlFor(platform)) {
      return res.status(400).json({ success: false, message: 'رابط التطبيق على App Store موقوف على السيرفر (IOS_APP_STORE_URL).' });
    }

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

    const devices = await devicesBelow(platform, versionCode);
    const notice = await AppUpdateNotice.create({
      platform,
      versionCode,
      mandatory,
      title,
      body,
      recipientCount: devices.length,
      sentBy: staffName(req),
    });

    // Phones with the app closed or in the background get it in the tray;
    // an open app shows its update message at once.
    sendPushToTokens(devices, {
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
      message: `تم إرسال إشعار التحديث إلى ${devices.length} جهاز`,
      count: devices.length,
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
