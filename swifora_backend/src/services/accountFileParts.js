// Parts of a driver's or a store's file that are read together when it opens
// (GET /admin/{drivers|stores}/:id/parts), and what the team changes in them.
// Mounted by routes/adminDrivers.js and routes/adminStores.js; the dashboard
// draws them in js/account-parts.js.
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const Store = require('../models/Store');
const User = require('../models/User');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { BadgeConditionError, driverBadge, setBadgeTick, storeBadge } = require('./badgeConditions');
const { fakePlacePage, fakePlaceView } = require('./fakePlace');
const { papersView } = require('./papersList');
const { pageRequest } = require('./listPage');
const {
  OutsideError, allowOutside, forbidOutside, outsideDriversPage, outsideView, switchOutsideOff,
} = require('./outsideGovernorate');
const { EMAIL_STATE_FIELDS } = require('./oldAccountsEmail');

const REFUSALS = [BadgeConditionError, OutsideError];

const SEARCH_MAX = 100;
const searchText = (value) => (typeof value === 'string' ? value.trim().slice(0, SEARCH_MAX) : '');

/** A route's work, with the refusals of these services as they are worded. */
const answer = (work) => async (req, res) => {
  try {
    return res.json({ success: true, ...await work(req) });
  } catch (err) {
    if (REFUSALS.some((Refusal) => err instanceof Refusal)) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    return sendInternalServerFailure(res, err);
  }
};

const DRIVER_PART_FIELDS = 'area governorate crossGovernorateOptIn crossGovernorateConsentAt currentGovernorate currentGovernorateAt outsideBan fakePlace papersNewAt papersAppAt papersFormAt vehicleType licenseExpiresOn licenseNotAvailable papersDue +providerDocuments +papersSent';

/** One line in the staff log: «الطلبات برّا محافظته: مسموح ← ممنوع». */
function outsideStory(from, to, reason = '') {
  return {
    changes: [{ field: 'outside', label: 'الطلبات برّا محافظته', from, to }],
    details: reason ? [{ key: 'reason', label: 'السبب', value: reason }] : [],
  };
}

function driverFileParts() {
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);

  // Who takes orders outside his governorate: ?list=forbidden&search=&page=.
  router.get('/outside', answer((req) => outsideDriversPage({
    list: req.query.list === 'forbidden' ? 'forbidden' : 'on',
    search: searchText(req.query.search),
    paging: pageRequest(req.query),
  })));

  // Whose phone sent made-up places: ?search=&page=.
  router.get('/fake-places', answer((req) => fakePlacePage({ search: searchText(req.query.search), paging: pageRequest(req.query) })));

  router.get('/:id/parts', answer(async (req) => {
    const [badge, driver] = await Promise.all([
      driverBadge(req.params.id),
      User.findById(req.params.id).select(DRIVER_PART_FIELDS).lean(),
    ]);
    if (!badge) throw new BadgeConditionError('السائق غير موجود', 404);
    return { badge, outside: outsideView(driver), fake: fakePlaceView(driver), papers: papersView(driver) };
  }));

  // «تابع الصفحة»، «قيّم التطبيق»، «كتب تم»: { done: true|false }.
  router.put('/:id/badge-conditions/:key', answer(async (req) => {
    const { label, done, changed } = await setBadgeTick({
      id: req.params.id, key: req.params.key, done: req.body?.done, admin: req.adminUser,
    });
    req.activityStory = {
      changes: changed ? [{ field: 'badgeTick', label, from: done ? 'لا' : 'نعم', to: done ? 'نعم' : 'لا' }] : [],
      details: [],
    };
    return { message: done ? `انعلّم: ${label}.` : `انشالت العلامة: ${label}.` };
  }));

  // Orders outside his governorate: switched off (he may turn it on again),
  // or forbidden with a reason, and allowed again.
  router.post('/:id/outside/off', answer(async (req) => {
    await switchOutsideOff({ io: req.app.get('io'), id: req.params.id });
    req.activityStory = outsideStory('شغّال', 'مسكّر');
    return { message: 'تسكّر، ووصله خبر. بيقدر يرجّعه من تطبيقه: إذا ما بدك، امنعه.' };
  }));
  router.put('/:id/outside/ban', answer(async (req) => {
    const { reason } = await forbidOutside({ io: req.app.get('io'), id: req.params.id, reason: req.body?.reason, admin: req.adminUser });
    req.activityStory = outsideStory('مسموح', 'ممنوع', reason);
    return { message: 'صار ممنوع يشتغل برّا محافظته، ووصله السبب.' };
  }));
  router.delete('/:id/outside/ban', answer(async (req) => {
    await allowOutside({ io: req.app.get('io'), id: req.params.id });
    req.activityStory = outsideStory('ممنوع', 'مسموح');
    return { message: 'رجع مسموح، ووصله خبر. بيضل مسكّر لحد ما يشغّله هو من تطبيقه.' };
  }));
  return router;
}

function storeFileParts() {
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);

  router.get('/:id/parts', answer(async (req) => {
    const store = await Store.findById(req.params.id).select('userId logo cover location hours').lean();
    const owner = store && await User.findOne({ _id: store.userId, deleted: { $ne: true } })
      .select(`${EMAIL_STATE_FIELDS} accountVerified`).lean();
    if (!owner) throw new BadgeConditionError('المتجر غير موجود', 404);
    return { badge: await storeBadge(store, owner) };
  }));
  return router;
}

module.exports = { driverFileParts, storeFileParts };
