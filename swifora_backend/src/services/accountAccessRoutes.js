// A person's way into his account, in the dashboard's file of a driver, a
// customer or a store (a store's file is its owner's account):
//   GET  /:id/access        his app, how he signs in, whether notifications
//                           reach him, what is stopped for him, his last
//                           sign-out by the team (services/accountAccess.js)
//   POST /:id/sign-out      { seen, force }: out of every phone
//   PUT  /:id/stops/chat    { stopped, reason, days, seen }: one thing stopped
//   PUT  /:id/stops/rating  or given back (services/accountStops.js)
// Mounted on the drivers', the customers' and the stores' dashboard routes;
// who may call them is in services/adminPermissions.js.
const express = require('express');
const Store = require('../models/Store');
const User = require('../models/User');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerError, sendInternalServerFailure } = require('../security/errorResponse');
const { SignOutError, accountAccessView, signOutEverywhere } = require('./accountAccess');
const { AccountStopError, giveBackThing, seenMoment, stopLabel, stopThing } = require('./accountStops');
const { formatDateTime } = require('./displayTime');
const { canSeeMoney } = require('./moneyVisibility');
const { STOPS, STOP_KEYS } = require('./partialStops');

const KINDS = Object.freeze({
  driver: { role: 'provider', noun: 'السائق', missing: 'السائق غير موجود' },
  user: { role: 'customer', noun: 'الزبون', missing: 'الزبون غير موجود' },
  store: { role: 'store', noun: 'متجر', missing: 'المتجر غير موجود' },
});

/** The account a file is about, { userId, name }, or null. */
async function fileAccount(kind, id) {
  const store = kind === 'store' ? await Store.findById(id).select('userId name').lean() : null;
  if (kind === 'store' && !store) return null;
  const user = await User.findOne({ _id: store ? store.userId : id, role: KINDS[kind].role, deleted: { $ne: true } })
    .select('fullName name').lean();
  return user ? { userId: user._id, name: store?.name || user.fullName || user.name || '' } : null;
}

function accountAccessRoutes(kind) {
  if (!KINDS[kind]) throw new Error(`unknown account kind: ${kind}`);
  const { role, noun, missing } = KINDS[kind];
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);

  /** The route's work for the account of the file; its refusals as they are worded. */
  const change = (work) => async (req, res) => {
    try {
      const account = await fileAccount(kind, req.params.id);
      if (!account) return res.status(404).json({ success: false, message: missing });
      return res.json({ success: true, ...await work(req, account) });
    } catch (err) {
      if (err instanceof AccountStopError || err instanceof SignOutError) {
        return res.status(err.status).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) });
      }
      return sendInternalServerFailure(res, err);
    }
  };

  router.get('/:id/access', async (req, res) => {
    try {
      const account = await fileAccount(kind, req.params.id);
      const view = account && await accountAccessView(account.userId, { seesMoney: canSeeMoney(req.adminUser) });
      if (!view) return res.status(404).json({ success: false, message: missing });
      return res.json({ success: true, ...view });
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  });

  router.post('/:id/sign-out', change(async (req, { userId, name }) => {
    const seen = seenMoment(req.body?.seen);
    const { at } = await signOutEverywhere({
      io: req.app.get('io'), userId, role, seen, force: req.body?.force === true, admin: req.adminUser,
    });
    // The log says it once, not the account's own bookkeeping.
    req.activityStory = { changes: [], details: [] };
    return { at, message: `طلع ${noun} ${name} من كل أجهزته. بيرجع يفوت بحسابه عادي متى ما بدّه.` };
  }));

  for (const what of STOP_KEYS) {
    router.put(`/:id/stops/${what}`, change(async (req, { userId, name }) => {
      const { stopped, reason, days, seen } = req.body || {};
      if (typeof stopped !== 'boolean') throw new AccountStopError(400, 'حدّد: وقف أو إرجاع.');
      const common = { io: req.app.get('io'), userId, role, what, seen };
      const { name: label, nowStopped, nowBack } = STOPS[what];
      if (!stopped) {
        const { before } = await giveBackThing(common);
        req.activityStory = {
          changes: [{ field: `stop.${what}`, label, from: stopLabel(before), to: 'مسموح' }],
          details: [],
        };
        return { message: `${nowBack}: ${noun} ${name}.` };
      }
      const done = await stopThing({ ...common, reason, days, admin: req.adminUser });
      req.activityStory = {
        changes: [{ field: `stop.${what}`, label, from: stopLabel(done.before), to: stopLabel({ at: true, until: done.until }) }],
        details: [{ key: 'reason', label: 'السبب', value: done.reason }],
      };
      const end = done.until ? ` لحد ${formatDateTime(done.until)}` : ' لحد ما نرجّعه';
      return {
        until: done.until,
        message: `${nowStopped}${end}: ${noun} ${name}. السبب: ${done.reason.replace(/\.+$/, '')}.`,
      };
    }));
  }

  return router;
}

module.exports = { accountAccessRoutes };
