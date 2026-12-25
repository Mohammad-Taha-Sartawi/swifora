// The parts of a driver's file added on 2026-12-24, and the two pages that
// gather them for all drivers. Mounted inside routes/adminDrivers.js, behind
// the admin session, CSRF and permission checks (services/adminPermissions.js).
//   GET  /licences                       whose licence ran out or soon will
//   POST /licences/seen                  the licence notices on the screen were read
//   PUT  /:id/licence                    the day a licence runs out
//   GET  /:id/ratings                    what customers said of a driver
//   GET  /:id/cannot-deliver             how much he used «لا أستطيع التوصيل»
//   POST /:id/cannot-deliver/restart     starts that count from zero
//   GET  /changes                        new names waiting, numbers changed
//   POST /changes/seen                   the changed numbers were read
//   GET  /waiting                        the numbers beside the two pages
//   POST /:id/name-requests/:requestId/approve | reject
const express = require('express');
const mongoose = require('mongoose');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const User = require('../models/User');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { driverPhoneChanges, markPhoneChangesSeen } = require('../services/accountChanges');
const { adminCan } = require('../services/adminPermissions');
const {
  dayText, licenceExpired, licenceFields, licenceSoonFilter, expiredLicenceFilter, licenceView, parseLicenceDay, settleLicenceNotices,
} = require('../services/driverLicence');
const { NameRequestError, approveName, rejectName, waitingNames } = require('../services/driverNameRequests');
const { driverRatings } = require('../services/driverRatings');
const { counted } = require('../services/arabicCount');
const { restartReturnCount, returnAllowance } = require('../services/deliveryReturns');
const { driverChangesWaiting, driverLicencesWaiting, driverPapersWaiting, driverReviewsWaiting } = require('../services/driverWaiting');
const { pageRequest } = require('../services/listPage');
const { createUserNotification } = require('../services/mobileNotifications');
const { primaryPhoneOf } = require('../services/phoneNumbers');
const { settleDue } = require('../services/papersDue');
const { remainingStops } = require('../services/remainingStops');

const RATINGS_PAGE = 10;
const LICENCES_SHOWN = 500;
const DRIVER_NOT_FOUND = 'السائق غير موجود';

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const fail = (res, status, message) => res.status(status).json({ success: false, message });
const realDrivers = { role: 'provider', deleted: { $ne: true }, demoKitId: null };

/** The drivers matching [filter], the soonest to run out first. */
async function licenceRows(filter, now) {
  const drivers = await User.find({ ...realDrivers, ...filter })
    .sort({ licenseExpiresOn: 1, _id: 1 }).limit(LICENCES_SHOWN)
    .select('fullName publicId phoneNumbers phone status licenseExpiresOn licenseNoticeOpen').lean();
  return drivers.map((driver) => ({
    id: String(driver._id),
    name: driver.fullName || '',
    publicId: driver.publicId || '',
    phone: primaryPhoneOf(driver),
    status: driver.status,
    isNew: driver.licenseNoticeOpen === true,
    ...licenceView(driver, now),
  }));
}

router.get('/licences', async (req, res) => {
  try {
    const now = new Date();
    const [expired, soon, unwritten] = await Promise.all([
      licenceRows(expiredLicenceFilter(now), now),
      licenceRows(licenceSoonFilter(now), now),
      User.countDocuments({ ...realDrivers, licenseExpiresOn: { $in: ['', null] } }),
    ]);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, expired, soon, unwritten });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// { drivers }: those on the screen, so one told after it was read still rings.
router.post('/licences/seen', async (req, res) => {
  try {
    const drivers = req.body?.drivers;
    if (!Array.isArray(drivers) || drivers.length > 2 * LICENCES_SHOWN
      || !drivers.every((id) => typeof id === 'string' && mongoose.isValidObjectId(id))) {
      return fail(res, 400, 'حدّث الصفحة وجرّب مرة ثانية.');
    }
    await User.updateMany(
      { _id: { $in: drivers }, role: 'provider', licenseNoticeOpen: true },
      { $set: { licenseNoticeOpen: false } },
    );
    return res.json({ success: true, message: 'تمام، انشالوا من التنبيهات. القائمة بتضل مثل ما هي.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// { day: "2027-01-31" ('' clears it), seen: the day on the screen }.
router.put('/:id/licence', async (req, res) => {
  try {
    const now = new Date();
    const { day, error } = parseLicenceDay(req.body?.day, now);
    if (error) return fail(res, 400, error);
    const seen = req.body?.seen ?? '';
    if (typeof seen !== 'string') return fail(res, 400, 'حدّث الصفحة وجرّب مرة ثانية.');
    const before = await User.findOneAndUpdate(
      {
        _id: req.params.id,
        role: 'provider',
        deleted: { $ne: true },
        licenseExpiresOn: seen || { $in: ['', null] },
      },
      { $set: licenceFields(day) },
      { returnDocument: 'before', runValidators: true },
    ).select('fullName licenseExpiresOn status commissionBilling.frozenAt papersDue.frozenAt').lean();
    if (!before) {
      const exists = await User.exists({ _id: req.params.id, role: 'provider', deleted: { $ne: true } });
      return exists
        ? fail(res, 409, 'تغيّر تاريخ الرخصة قبل شوي. حدّث الصفحة.')
        : fail(res, 404, DRIVER_NOT_FOUND);
    }
    const wasStopped = licenceExpired(before, now);
    const stopped = licenceExpired({ licenseExpiresOn: day }, now);
    const io = req.app.get('io');
    // Another day: what he was told of the one before is over.
    if (before.licenseExpiresOn && before.licenseExpiresOn !== day) {
      await settleLicenceNotices(before._id)
        .catch((error) => console.error('Old licence notices not settled:', error.message));
    }
    // His home reads the open orders again.
    if (wasStopped !== stopped && io) io.to(`user:${before._id}`).emit('provider_profile_updated', {});
    if (wasStopped && !stopped) {
      const what = day ? 'سجّل فريق سويفورا رخصتك الجديدة' : 'شال فريق سويفورا تاريخ الرخصة من ملفك';
      const left = remainingStops({ status: before.status, duesFrozenAt: before.commissionBilling?.frozenAt, papersDue: before.papersDue }, now);
      await createUserNotification({
        io,
        userId: before._id,
        type: 'account_status',
        notice: left.length > 0 ? 'licence_renewed_stopped' : 'licence_renewed',
        parts: { شو_صار: what, شو_ضل: left.join(' ') },
      }).catch(() => {});
    }
    // The licence may be the paper he still owed (services/papersDue.js).
    await settleDue({ io, id: before._id, now });
    let message = `انحفظ: رخصة ${before.fullName} لحد ${dayText(day)}.`;
    if (!day) message = `انشال تاريخ رخصة ${before.fullName}: ما بينحسب عليه إشي.`;
    else if (stopped) message = `انحفظ: رخصة ${before.fullName} خلصت يوم ${dayText(day)}، فوقفت عنه الطلبات الجديدة لحد ما تكتبوا تاريخ جديد.`;
    return res.json({ success: true, message, licence: licenceView({ licenseExpiresOn: day }, now) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/:id/ratings', async (req, res) => {
  try {
    if (!await User.exists({ _id: req.params.id, role: 'provider', deleted: { $ne: true } })) {
      return fail(res, 404, DRIVER_NOT_FOUND);
    }
    const ratings = await driverRatings(req.params.id, pageRequest(req.query, { defaultSize: RATINGS_PAGE }), {
      withCustomers: adminCan(req.adminUser, 'users.view'),
    });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...ratings });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/:id/cannot-deliver', async (req, res) => {
  try {
    if (!await User.exists({ _id: req.params.id, role: 'provider', deleted: { $ne: true } })) {
      return fail(res, 404, DRIVER_NOT_FOUND);
    }
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...await returnAllowance(req.params.id) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// { reason }: why his count starts again, for the staff log. From now on;
// nothing is deleted.
router.post('/:id/cannot-deliver/restart', async (req, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.replace(/\s+/g, ' ').trim() : '';
    if (reason.length < 3 || reason.length > 300) return fail(res, 400, 'اكتب ليش بدك تصفّر العدّاد (3 أحرف على الأقل).');
    const driver = await User.findOne({ _id: req.params.id, role: 'provider', deleted: { $ne: true } }).select('fullName').lean();
    if (!driver) return fail(res, 404, DRIVER_NOT_FOUND);
    const used = await restartReturnCount(driver._id);
    if (used === null) return fail(res, 409, 'العدّاد أصلاً صفر.');
    const io = req.app.get('io');
    // His orders screen reads again whether the button is there.
    if (io) io.to(`user:${driver._id}`).emit('provider_profile_updated', {});
    return res.json({
      success: true,
      message: `تصفّر عدّاد «لا أستطيع التوصيل» للسائق ${driver.fullName || ''} (كان مستعمل ${counted(used, 'time')}). السبب: ${reason}`,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/changes', async (req, res) => {
  try {
    const readAt = new Date();
    const [names, phones] = await Promise.all([waitingNames(), driverPhoneChanges(readAt)]);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, names, phones, readAt });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/waiting', async (req, res) => {
  try {
    // What waits to be accepted is counted for who may accept it.
    const mayReview = adminCan(req.adminUser, 'drivers.documentsManage');
    const [changes, licences, seen, reviews] = await Promise.all([
      driverChangesWaiting(), driverLicencesWaiting(), driverPapersWaiting(), mayReview ? driverReviewsWaiting() : { count: 0 },
    ]);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, changes: changes.count, licences: licences.count, papers: seen + reviews.count, reviews: reviews.count });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// { seen }: when the list on the screen was read, so a change that came
// after it still rings.
router.post('/changes/seen', async (req, res) => {
  try {
    const seen = typeof req.body?.seen === 'string' ? new Date(req.body.seen) : null;
    if (!seen || Number.isNaN(seen.getTime())) return fail(res, 400, 'حدّث الصفحة وجرّب مرة ثانية.');
    await markPhoneChangesSeen(seen);
    return res.json({ success: true, message: 'تمام، انشالوا من التنبيهات. القائمة بتضل مثل ما هي.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

function nameAnswer(answer, words) {
  return async (req, res) => {
    try {
      const { name } = await answer({
        io: req.app.get('io'),
        driverId: req.params.id,
        requestId: req.params.requestId,
        reason: req.body?.reason,
        admin: req.adminUser,
      });
      return res.json({ success: true, message: words(name) });
    } catch (err) {
      if (err instanceof NameRequestError) return fail(res, err.status, err.message);
      return sendInternalServerFailure(res, err);
    }
  };
}

router.post('/:id/name-requests/:requestId/approve', nameAnswer(approveName, (name) => `صار اسمه «${name}» عند الزبائن، ووصله إشعار.`));
router.post('/:id/name-requests/:requestId/reject', nameAnswer(rejectName, () => 'انرفض الاسم الجديد، ووصله السبب.'));

module.exports = router;
