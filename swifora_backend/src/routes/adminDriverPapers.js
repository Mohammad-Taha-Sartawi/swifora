// «وثائق السائقين» in the dashboard, mounted at /admin/driver-papers behind
// the admin session, CSRF and permission checks (services/adminPermissions.js):
//   GET    /                  the lists (services/papersList.js)
//   GET    /required          what each vehicle takes, in words
//   GET    /due/preview       what a day would do, before it is set
//   POST   /due               { day, seen, driver? } sets or moves it
//   POST   /due/cancel        { driver? } takes it off
//   GET    /reviews           what drivers sent and waits (services/paperReviews.js)
//   GET    /reviews/:id       one driver's, with its pictures' ids
//   GET    /reviews/:id/files/:documentId   one picture; private, never cached
//   POST   /reviews/:id/accept   { submission }
//   POST   /reviews/:id/refuse   { submission, reason }
//   POST   /:id/seen          the papers he sent were looked at
// The day is the owner's alone.
const express = require('express');
const fs = require('fs/promises');
const mongoose = require('mongoose');
const User = require('../models/User');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { adminCan } = require('../services/adminPermissions');
const { dayText } = require('../services/driverLicence');
const { pageRequest } = require('../services/listPage');
const { acceptSubmission, refuseSubmission, reviewOf, reviewPicture, reviewsPage } = require('../services/paperReviews');
const { cancelDue, previewDue, ruleView, setDue } = require('../services/papersDue');
const { LISTS, driverPapersPage } = require('../services/papersList');
const { providerDocumentDownloadName, providerDocumentPath } = require('../services/providerDocumentStorage');
const { VEHICLE_TYPE_LABELS } = require('../services/vehicleMatch');
const { DriverPapersError, wayLabel } = require('../services/vehiclePapers');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);
const SEARCH_MAX = 100;

const guarded = (work) => async (req, res) => {
  try {
    return await work(req, res);
  } catch (err) {
    if (err instanceof DriverPapersError) {
      return res.status(err.status).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    return sendInternalServerFailure(res, err);
  }
};
const answer = (work) => guarded(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ success: true, ...await work(req) });
});
const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** The one driver the request names, or '' for everybody. */
function oneDriver(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string' && mongoose.isValidObjectId(value)) return value;
  throw new DriverPapersError(400, '', 'حدّث الصفحة وجرّب مرة ثانية.');
}

/** «السائق فلان» or «كل السائقين», for the answer and the staff log. */
async function whom(id) {
  if (!id) return 'كل اللي ناقصهم';
  const driver = await User.findOne({ _id: id, role: 'provider' }).select('fullName').lean();
  if (!driver) throw new DriverPapersError(404, '', 'السائق غير موجود');
  return `السائق ${driver.fullName}`;
}

router.get('/', answer((req) => driverPapersPage({
  list: LISTS.includes(req.query.list) ? req.query.list : 'missing',
  search: text(req.query.search).slice(0, SEARCH_MAX),
  paging: pageRequest(req.query),
})));

router.get('/required', answer(ruleView));

// The list of kinds is gone (2026-12-25): the vehicle says which papers. A page
// still open from before is told so.
router.put('/required', (req, res) => res.status(410).json({
  success: false,
  code: 'REQUIRED_BY_VEHICLE',
  message: 'الوثائق المطلوبة صارت حسب نوع المركبة، فما في قائمة تختارها. حدّث الصفحة.',
}));

router.get('/due/preview', answer((req) => previewDue({ id: oneDriver(req.query.driver), day: req.query.day })));

router.post('/due', answer(async (req) => {
  const id = oneDriver(req.body?.driver);
  const who = await whom(id);
  const { day, count } = await setDue({ io: req.app.get('io'), id, day: req.body?.day, seen: req.body?.seen, admin: req.adminUser });
  if (id) req.activityTarget = ['driver', id];
  req.activityStory = {
    changes: [{ field: 'papersDue', label: 'موعد الوثائق', from: '', to: `آخر يوم ${dayText(day)}` }],
    details: [{ key: 'who', label: 'لمين', value: id ? who : `${who} (${count})` }],
  };
  return { message: `انحط الموعد: آخر يوم ${dayText(day)} لـ${id ? who : ` ${count} سائق`}. عم يوصلهم الخبر.` };
}));

router.post('/due/cancel', answer(async (req) => {
  const id = oneDriver(req.body?.driver);
  const who = await whom(id);
  const { count } = await cancelDue({ io: req.app.get('io'), id });
  if (id) req.activityTarget = ['driver', id];
  req.activityStory = {
    changes: [{ field: 'papersDue', label: 'موعد الوثائق', from: 'إله موعد', to: 'بدون موعد' }],
    details: [{ key: 'who', label: 'لمين', value: id ? who : `كل السائقين (${count})` }],
  };
  return { message: `انلغى الموعد عن ${id ? who : `${count} سائق`}، واللي كان موقوف بسببه رجع.` };
}));

// Seeing them is asked for by the rule of the route; who decides must see
// them too, or he would accept what he did not look at.
function mustSeeThem(req) {
  if (!adminCan(req.adminUser, 'drivers.documents')) {
    throw new DriverPapersError(403, 'DOCUMENTS_NEEDED', 'لازم تكون عندك صلاحية تشوف وثائق السائقين حتى تقبلها أو ترفضها.');
  }
}

router.get('/reviews', answer((req) => reviewsPage({ search: text(req.query.search).slice(0, SEARCH_MAX), paging: pageRequest(req.query) })));

router.get('/reviews/:id', answer((req) => reviewOf(req.params.id)));

router.get('/reviews/:id/files/:documentId', guarded(async (req, res) => {
  const document = await reviewPicture(req.params.id, req.params.documentId);
  const filePath = providerDocumentPath(document.storageKey);
  if (!await fs.access(filePath).then(() => true, () => false)) throw new DriverPapersError(404, 'DOCUMENT_NOT_FOUND', 'الصورة مش موجودة. حدّث الصفحة.');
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

const vehicleWord = (type) => VEHICLE_TYPE_LABELS[type] || 'مش محدد';

router.post('/reviews/:id/accept', answer(async (req) => {
  mustSeeThem(req);
  const { name, before, after } = await acceptSubmission({ io: req.app.get('io'), id: req.params.id, submission: req.body?.submission, admin: req.adminUser });
  const day = (value) => (value ? dayText(value) : 'مش مكتوب');
  req.activityStory = {
    changes: [
      { field: 'vehicleType', label: 'نوع المركبة', from: vehicleWord(before.vehicleType), to: vehicleWord(after.vehicleType) },
      ...(before.licenceDay === after.licenceDay ? [] : [{ field: 'licenseExpiresOn', label: 'تاريخ انتهاء الرخصة', from: day(before.licenceDay), to: day(after.licenceDay) }]),
    ],
    details: [{ key: 'papers', label: 'الوثائق', value: wayLabel(after.vehicleType, after.way) }],
  };
  return { message: `انقبلت وثائق ${name}، وتعبّى ملفه لحاله. وصله الخبر.` };
}));

router.post('/reviews/:id/refuse', answer(async (req) => {
  mustSeeThem(req);
  const { name, sent, reason, owes, stopped } = await refuseSubmission({
    io: req.app.get('io'), id: req.params.id, submission: req.body?.submission, reason: req.body?.reason, admin: req.adminUser,
  });
  req.activityStory = {
    changes: [],
    details: [
      { key: 'papers', label: 'اللي بعته', value: `${vehicleWord(sent.vehicleType)}: ${wayLabel(sent.vehicleType, sent.way)}` },
      { key: 'reason', label: 'السبب', value: reason },
    ],
  };
  // His file is whole without it: nothing is asked of him.
  if (!owes) return { stopped, message: `انرفض التغيير، ووصل السبب لـ${name}. وملفه ضلّ زي ما كان.` };
  return { stopped, message: `انرفضت، ووصل السبب لـ${name} حتى يبعت من جديد.${stopped ? ' موعده خالص، فوقفت عنه الطلبات الجديدة لحد ما يبعت.' : ''}` };
}));

router.post('/:id/seen', answer(async (req) => {
  await User.updateOne({ _id: req.params.id, role: 'provider' }, { $unset: { papersNewAt: 1 } });
  return { message: 'تمام، انشال من «رفعوا جديد». الوثائق بتضل بملفه.' };
}));

module.exports = router;
