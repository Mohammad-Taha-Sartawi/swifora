// The team's work inside the order window: its file, the driver's place,
// taking a driver off or giving one, changing the order's details and
// sending it to the whole governorate. For delivery orders on
// /admin/orders, and what a store's order shares with them on
// /admin/stores/orders (its permissions: services/adminPermissions.js).
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const lifecycle = require('../services/orderLifecycle');
const { accountNotesRoutes } = require('../services/accountNotes');
const { OrderActionError, REASON_MAX, actorOf, requiredReason } = require('../services/orderEvents');
const { assignDriver, driversForOrder, removeDriver } = require('../services/orderDrivers');
const { editOrder } = require('../services/orderEdit');
const { widenOrder } = require('../services/orderWiden');
const { orderFile, orderLocation } = require('../services/orderFile');

function sendFailure(res, err) {
  if (err instanceof OrderActionError) {
    return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...err.extra });
  }
  if (lifecycle.isTransactionUnavailable(err)) {
    return res.status(503).json({ success: false, message: 'في خلل بالطلبات هلأ. جرّب كمان شوي.' });
  }
  return sendInternalServerFailure(res, err);
}

/** A route whose refusals are answered with their own message. */
const answer = (work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    sendFailure(res, err);
  }
};

const idText = (value) => (typeof value === 'string' ? value : '');

/** The file and the edit, the same for both kinds. */
function sharedRoutes(kind) {
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);
  // Team notes on this order (services/accountNotes.js).
  router.use(accountNotesRoutes(kind));

  router.get('/:id/file', answer(async (req, res) => {
    const file = await orderFile({ kind, id: req.params.id, adminUser: req.adminUser });
    if (!file) return res.status(404).json({ success: false, message: 'الطلب مش موجود' });
    return res.json({ success: true, file });
  }));

  router.put('/:id/details', answer(async (req, res) => {
    const changes = await editOrder({
      io: req.app.get('io'), kind, id: req.params.id, input: req.body || {}, actor: actorOf(req),
    });
    res.json({ success: true, message: 'تعدّل الطلب، وانبعت خبر للي عليه.', changed: changes.length });
  }));
  return router;
}

const orderRoutes = sharedRoutes('order');

orderRoutes.get('/:id/location', answer(async (req, res) => {
  const location = await orderLocation(req.params.id);
  if (!location) {
    return res.status(409).json({ success: false, code: 'NO_DRIVER_ON_WAY', message: 'ما في سائق شغّال على هالطلب هلأ.' });
  }
  return res.json({ success: true, location });
}));

orderRoutes.get('/:id/drivers', answer(async (req, res) => {
  const q = idText(req.query.q).slice(0, 100);
  res.json({ success: true, ...await driversForOrder({ orderId: req.params.id, q, adminUser: req.adminUser }) });
}));

orderRoutes.post('/:id/driver/remove', answer(async (req, res) => {
  await removeDriver({
    io: req.app.get('io'),
    orderId: req.params.id,
    expectedDriverId: idText(req.body?.currentDriverId),
    reason: requiredReason(req.body?.reason, 'ليش بدك تشيل السائق'),
    showReason: req.body?.showReason === true,
    actor: actorOf(req),
  });
  res.json({ success: true, message: 'انشال السائق، ورجع الطلب للسائقين.' });
}));

orderRoutes.post('/:id/driver/assign', answer(async (req, res) => {
  const currentDriverId = idText(req.body?.currentDriverId);
  const { driverName, replaced } = await assignDriver({
    io: req.app.get('io'),
    orderId: req.params.id,
    driverId: idText(req.body?.driverId),
    price: req.body?.price,
    estimatedTime: req.body?.estimatedTime,
    expectedDriverId: currentDriverId,
    // In place of another driver: why, as when only taking him off.
    reason: currentDriverId
      ? requiredReason(req.body?.reason, 'ليش بدك تبدّل السائق')
      : idText(req.body?.reason).trim().slice(0, REASON_MAX),
    force: req.body?.force === true,
    actor: actorOf(req),
    adminUser: req.adminUser,
  });
  res.json({ success: true, message: replaced ? `تبدّل السائق، والطلب صار مع ${driverName}.` : `الطلب صار مع السائق ${driverName}.` });
}));

orderRoutes.post('/:id/widen', answer(async (req, res) => {
  const reached = await widenOrder({ io: req.app.get('io'), orderId: req.params.id, actor: actorOf(req) });
  res.json({
    success: true,
    reached,
    message: reached > 0
      ? `انبعت الطلب لكل سائقين المحافظة. وصل هلأ لسائقين جداد عددهم ${reached}.`
      : 'صار الطلب مفتوح لكل سائقين المحافظة، بس ما في سائق جديد متاح هلأ. أي سائق بيفتح التطبيق بيشوفه.',
  });
}));

module.exports = { answer, orderRoutes, storeOrderRoutes: sharedRoutes('storeOrder') };
