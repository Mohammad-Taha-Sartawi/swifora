// «وثائق السائقين» in the dashboard, mounted at /admin/driver-papers behind
// the admin session, CSRF and permission checks (services/adminPermissions.js):
//   GET    /                  the lists (services/papersList.js)
//   GET    /required          which kinds are required; PUT saves them
//   GET    /due/preview       what a day would do, before it is set
//   POST   /due               { day, seen, driver? } sets or moves it
//   POST   /due/cancel        { driver? } takes it off
//   POST   /:id/seen          the papers he sent were looked at
// The day and the required kinds are the owner's alone.
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { dayText } = require('../services/driverLicence');
const { DriverPapersError, labelsOf } = require('../services/driverPapers');
const { pageRequest } = require('../services/listPage');
const { cancelDue, previewDue, requiredView, saveRequired, setDue } = require('../services/papersDue');
const { LISTS, driverPapersPage } = require('../services/papersList');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);
const SEARCH_MAX = 100;

const answer = (work) => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...await work(req) });
  } catch (err) {
    if (err instanceof DriverPapersError) return res.status(err.status).json({ success: false, message: err.message });
    return sendInternalServerFailure(res, err);
  }
};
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

router.get('/required', answer(requiredView));

router.put('/required', answer(async (req) => {
  const { before, next } = await saveRequired({ io: req.app.get('io'), kinds: req.body?.kinds, version: req.body?.version, admin: req.adminUser });
  const words = (kinds) => labelsOf(kinds).join('، ') || 'ولا وحدة';
  req.activityStory = { changes: [{ field: 'required', label: 'الوثائق المطلوبة', from: words(before), to: words(next) }], details: [] };
  return { ...await requiredView(), message: next.length ? `المطلوب من كل سائق: ${words(next)}. ما حدا بيوقف إلا إذا حطّيت موعد.` : 'ولا وثيقة مطلوبة هلأ.' };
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

router.post('/:id/seen', answer(async (req) => {
  await User.updateOne({ _id: req.params.id, role: 'provider' }, { $unset: { papersNewAt: 1 } });
  return { message: 'تمام، انشال من «رفعوا جديد». الوثائق بتضل بملفه.' };
}));

module.exports = router;
