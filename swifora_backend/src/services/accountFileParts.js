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
const { EMAIL_STATE_FIELDS } = require('./oldAccountsEmail');

const REFUSALS = [BadgeConditionError];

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

function driverFileParts() {
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);

  router.get('/:id/parts', answer(async (req) => {
    const badge = await driverBadge(req.params.id);
    if (!badge) throw new BadgeConditionError('السائق غير موجود', 404);
    return { badge };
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
