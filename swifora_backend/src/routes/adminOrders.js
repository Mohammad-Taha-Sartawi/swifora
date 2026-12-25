const {
  sendInternalServerError,
  sendInternalServerFailure,
} = require('../security/errorResponse');
const { creditPaidCommission } = require('../services/commissionCredit');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const RejectedOrder = require('../models/RejectedOrder');
const User = require('../models/User');
require('../models/Admin'); // who cancelled an order, in its details
const lifecycle = require('../services/orderLifecycle');
const { returnsOfOrder } = require('../services/deliveryReturns');
const orderChat = require('../services/orderChat');
const deliveryPhoto = require('../services/deliveryPhoto');
const { recordActivity } = require('../services/accountActivity');
const { townFilter } = require('../services/samePlace');
const { orderSearchFilter } = require('../services/orderSearch');
const { pageRequest, pageInfo } = require('../services/listPage');
const { announceOrderToDrivers } = require('../services/orderAnnouncement');
const { createUserNotification } = require('../services/mobileNotifications');
const { quotedText } = require('../services/noticeTexts');
const { notificationExpiry } = require('../services/notificationWindow');
const { notifyOffersClosedByResend } = require('../services/resentOrderNotice');
const { notifyOrderCompleted } = require('../services/deliveryCompletion');
const { executeTransaction } = require('../services/transaction');
const { adminCan } = require('../services/adminPermissions');
const { orderForAdmin } = require('../services/moneyVisibility');
const { overdueOrdersFilter } = require('../services/overdueOrders');
const { storeDeliveryEvent } = require('../services/storeHandover');
const { teamResendProblem } = require('../services/storeDirectOrders');
const { priceChangeDropped } = require('../services/orderPriceHistory');
const { markElsewhere } = require('../services/placeScope');

const router = express.Router();
// The order window's team actions, file and notes (routes/adminOrderTeam.js).
router.use(require('./adminOrderTeam').orderRoutes);
// What the team puts right on it (routes/adminOrderFixes.js).
router.use(require('./adminOrderFixes').orderFixRoutes);

// A dashboard cancellation needs a short reason, kept for the team.
const CANCEL_REASON_MIN = 3;
const CANCEL_REASON_MAX = 300;

function adminIdOf(req) {
  return req.session?.admin?.id || null;
}
rejectInvalidObjectIdParams(router, ['id', 'offerId']);

function activeOfferFilter(orderId, now = new Date()) {
  return {
    orderId,
    status: 'pending',
    $or: [
      { expiresAt: { $gt: now } },
      { expiresAt: null },
      { expiresAt: { $exists: false } },
    ],
  };
}

const ORDER_STATUSES = Object.freeze(['pending', 'offered', 'accepted', 'fulfilling', 'completed', 'cancelled', 'expired']);

router.get('/', async (req, res) => {
  try {
    // A repeated query key arrives as an array: use the first value only.
    const single = (value, max = 100) =>
      String(Array.isArray(value) ? value[0] ?? '' : value ?? '').trim().slice(0, max);
    const status = single(req.query.status, 40);
    const type = single(req.query.type, 40);
    const area = single(req.query.area);
    const q = single(req.query.q);
    const filter = {};

    // "طوّلت": taken by a driver and waiting too long (services/overdueOrders.js).
    if (status === 'overdue') {
      Object.assign(filter, await overdueOrdersFilter());
    } else if (status && status !== 'all') {
      filter.status = status;
    }

    if (type && type !== 'all') {
      filter.type = type;
    }

    // One town by any of its names («نابلس» and «Nablus»).
    const inTown = townFilter({ area });
    if (inTown) Object.assign(filter, inTown);

    // Full or short order number, the customer's or driver's ID, a phone
    // number or text in the description (services/orderSearch.js).
    const search = await orderSearchFilter(q);
    // Beside «طوّلت», whose own condition may be a choice ($or) too.
    if (search) filter.$and = [...(filter.$and || []), search];

    // How many in each status for the same search, type and area: the chips
    // above the list (the owner, 2026-12-18), «طوّلت» among them.
    const base = {};
    if (type && type !== 'all') base.type = type;
    if (inTown) Object.assign(base, inTown);
    if (search) Object.assign(base, search);
    const overdue = await overdueOrdersFilter();
    const countsPromise = Promise.all([
      ...ORDER_STATUSES.map((value) => Order.countDocuments({ ...base, status: value })),
      Order.countDocuments({ $and: [base, overdue] }),
    ]).then((numbers) => Object.fromEntries([...ORDER_STATUSES, 'overdue'].map((key, index) => [key, numbers[index]])));

    const paging = pageRequest(req.query);
    const [orders, total, counts] = await Promise.all([
      Order.find(filter)
        .populate('customerId', 'fullName publicId accountVerified')
        .populate('providerId', 'fullName publicId accountVerified')
        .sort({ createdAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      Order.countDocuments(filter),
      countsPromise,
    ]);

    // Names of accounts that are not his to open are no links.
    await markElsewhere(orders.flatMap((order) => [order.customerId, order.providerId]));
    res.json({ orders: orders.map((order) => orderForAdmin(req.adminUser, order)), counts, ...pageInfo(total, paging) });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'الطلب غير موجود' });
    }

    const order = await Order.findById(req.params.id)
      .select('+cancelReason +cancelledByAdminId +completeReason +completedByAdminId')
      .populate('customerId', 'fullName publicId accountVerified phoneNumbers area')
      .populate('providerId', 'fullName publicId accountVerified phoneNumbers area')
      .populate('cancelledByAdminId', 'fullName')
      .populate('completedByAdminId', 'fullName')
      .lean();

    if (!order) {
      return res.status(404).json({ error: 'الطلب غير موجود' });
    }

    const [offers, rejections] = await Promise.all([
      Offer.find({ orderId: order._id })
        .populate('providerId', 'fullName publicId accountVerified phoneNumbers')
        .sort({ createdAt: -1 })
        .lean(),
      RejectedOrder.find({ orderId: order._id })
        .populate('providerId', 'fullName publicId accountVerified')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    // Times a driver said they could not deliver it, with the customer's answer.
    const deliveryReturns = await returnsOfOrder(order._id);
    // The customer's chat with the order's drivers (kept a year), for whoever
    // may read it; anyone else is told there is one to ask for.
    const mayRead = adminCan(req.adminUser, 'orders.chat');
    const chat = mayRead ? await orderChat.chatOfOrder(order._id) : [];
    await markElsewhere([order.customerId, order.providerId, ...[...deliveryReturns, ...chat].map((row) => row.providerId)]);
    res.json({
      order: orderForAdmin(req.adminUser, order), offers, rejections, deliveryReturns, chat, chatHidden: !mayRead,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// A picture from the order's chat, shown in the order's details.
// (Failures go to the app's error handler, which answers without details.)
router.get('/:id/chat-images/:imageId', (req, res, next) => {
  orderChat.adminImage(req.params.id, req.params.imageId)
    .then((image) => {
      if (!image) return res.status(404).json({ error: 'الصورة غير موجودة' });
      return orderChat.sendImage(res, image);
    })
    .catch(next);
});

// «صورة التسليم» (the owner, 2026-12-18), shown in the order's details.
router.get('/:id/delivery-photo', (req, res, next) => {
  deliveryPhoto.adminPhoto(req.params.id)
    .then((photo) => {
      if (!photo) return res.status(404).json({ error: 'الصورة غير موجودة' });
      return deliveryPhoto.sendImage(res, photo);
    })
    .catch(next);
});

router.post('/:id/cancel', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }

    const order = await Order.findById(req.params.id)
      .select('status providerId customerId description price platformCommission acceptedAt commissionBookedAt completedAt createdAt')
      .lean();

    if (!order) {
      return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }

    if (['completed', 'cancelled'].includes(order.status)) {
      return res.status(400).json({
        success: false,
        message: 'لا يمكن إلغاء هذا الطلب في حالته الحالية',
      });
    }

    const reason = typeof req.body?.reason === 'string'
      ? req.body.reason.replace(/\s+/g, ' ').trim()
      : '';
    if (reason.length < CANCEL_REASON_MIN || reason.length > CANCEL_REASON_MAX) {
      return res.status(400).json({
        success: false,
        code: 'CANCEL_REASON_REQUIRED',
        message: `اكتب سبب الإلغاء (من ${CANCEL_REASON_MIN} إلى ${CANCEL_REASON_MAX} حرفاً).`,
      });
    }
    // The team may show the reason to the customer and the driver
    // (the owner, 2026-12-10); otherwise it stays with the team.
    const showReason = req.body?.showReason === true;

    // Cancel only the order as it was just read: if a driver finished it,
    // or the customer accepted an offer meanwhile, nothing is changed and
    // nobody is told anything.
    const at = new Date();
    const adminId = adminIdOf(req);
    const openOffers = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const cancelled = await Order.updateOne(
          {
            _id: order._id,
            status: order.status,
            providerId: order.providerId || null,
          },
          {
            $set: {
              status: 'cancelled',
              offerSuspendedUntil: null,
              offerWindowExpiredAt: null,
              cancelledAt: at,
              cancelledBy: 'admin',
              cancelledByAdminId: mongoose.isValidObjectId(adminId) ? adminId : null,
              cancelReason: reason,
            },
          },
          { session },
        );
        if (cancelled.modifiedCount !== 1) return null;
        await creditPaidCommission(order, { session });
        const offers = await Offer.find({ orderId: order._id, status: 'pending' })
          .select('_id providerId price')
          .session(session)
          .lean();
        await Offer.updateMany(
          { orderId: order._id, status: 'pending' },
          { $set: { status: 'rejected' } },
          { session },
        );
        return offers;
      },
    });
    if (!openOffers) {
      return res.status(409).json({
        success: false,
        code: 'ORDER_CHANGED',
        message: 'تغيّرت حالة الطلب للتو ولم يُلغَ. حدّث الصفحة وتأكد من حالته قبل المحاولة مرة ثانية.',
      });
    }
    await priceChangeDropped({ kind: 'order', subject: order._id, askedBy: order.providerId });

    await recordActivity([
      {
        type: 'order_cancelled',
        at,
        by: 'admin',
        adminId,
        orderId: order._id,
        customerId: order.customerId,
        providerId: order.providerId,
        amount: order.providerId ? order.price : null,
        commission: order.providerId ? order.platformCommission : null,
        meta: { cancelReason: reason, reasonShown: showReason },
      },
      ...openOffers.map((offer) => ({
        type: 'offer_cancelled',
        at,
        by: 'admin',
        adminId,
        reason: 'order_cancelled',
        orderId: order._id,
        offerId: offer._id,
        customerId: order.customerId,
        providerId: offer.providerId,
        amount: offer.price,
      })),
    ]);

    // The driver is free again unless another order of theirs still holds
    // them (audit 2026-12-10: this used to free them outright).
    if (order.providerId) {
      await User.updateOne(
        { _id: order.providerId },
        { $set: { blockedUntil: await lifecycle.providerHoldUntil(order.providerId) } },
      );
    }

    // Tell the customer, the assigned driver and the drivers whose offers
    // were open (in the app and by push); open screens update at once.
    const io = req.app.get('io');
    if (io) {
      io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: order._id, status: 'cancelled' });
      if (order.providerId) {
        io.to(`user:${order.providerId}`).emit('order_status_changed', { orderId: order._id, status: 'cancelled' });
        io.to(`user:${order.providerId}`).emit('earnings_changed', {});
      }
    }
    await storeDeliveryEvent(io, order._id, 'admin_cancelled');
    const parts = { وصف_الطلب: quotedText(order.description), السبب_بجملة: showReason ? `السبب: ${reason}.` : '' };
    const notices = [
      createUserNotification({
        io,
        userId: order.customerId,
        orderId: order._id,
        type: 'order_cancelled',
        notice: 'cancelled_by_team_customer',
        parts,
      }),
    ];
    if (order.providerId) {
      notices.push(createUserNotification({
        io,
        userId: order.providerId,
        orderId: order._id,
        type: 'order_cancelled',
        notice: 'cancelled_by_team_driver',
        parts,
      }));
    }
    const offered = new Set(openOffers.map((offer) => String(offer.providerId)));
    if (order.providerId) offered.delete(String(order.providerId));
    for (const providerId of offered) {
      if (io) io.to(`user:${providerId}`).emit('earnings_changed', {});
      notices.push(createUserNotification({
        io,
        userId: providerId,
        orderId: order._id,
        type: 'order_cancelled',
        notice: 'offered_order_cancelled_by_team',
        parts,
      }));
    }
    await Promise.allSettled(notices);

    res.json({ success: true, message: 'تم إلغاء الطلب' });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.post('/:id/resend', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }

    const order = await Order.findById(req.params.id)
      .select('customerId byStore')
      .lean();

    if (!order) {
      return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }
    const blocked = await teamResendProblem(order);
    if (blocked) return res.status(409).json({ success: false, code: 'STORE_DIRECT_ORDERS_BLOCKED', message: blocked });

    const { order: resent, closedOffers } = await lifecycle.resetOrderWithOffers({
      orderId: order._id,
      customerId: order.customerId,
      by: 'admin',
      adminId: adminIdOf(req),
    });

    const io = req.app.get('io');
    await notifyOffersClosedByResend({ io, order: resent, closedOffers, byStaff: true });
    // Same as a new order: live in open apps, push to closed ones.
    announceOrderToDrivers(io, resent).catch(() => {});

    res.json({ success: true, message: 'تم إعادة إرسال الطلب للسائقين' });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) {
      return res.status(409).json({
        success: false,
        message: err.message,
      });
    }

    sendInternalServerFailure(res, err);
  }
});

router.post('/:id/end-suspension', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    }

    const ended = await Order.findOneAndUpdate(
      {
        _id: req.params.id,
        status: 'pending',
        offerSuspendedUntil: { $ne: null },
      },
      { $set: { status: 'expired' } },
      { returnDocument: 'after' },
    ).select('_id customerId').lean();

    if (ended) {
      await recordActivity({
        type: 'order_expired',
        by: 'admin',
        adminId: adminIdOf(req),
        orderId: ended._id,
        customerId: ended.customerId,
      });
      // A store's delivery: it is told, and owes no commission for it (as
      // when the suspension ends by itself).
      await storeDeliveryEvent(req.app.get('io'), ended, 'expired');
    }

    if (!ended) {
      return res.status(400).json({
        success: false,
        message: 'لا يوجد تعليق نشط لهذا الطلب',
      });
    }

    res.json({
      success: true,
      message: 'تم إنهاء التعليق ونقل الطلب إلى التقارير',
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// The team completes an order the customer did not confirm (the driver has
// it, started or not). A reason is required and kept for the team only.
router.post('/:id/complete', async (req, res) => {
  try {
    const reason = typeof req.body?.reason === 'string'
      ? req.body.reason.replace(/\s+/g, ' ').trim()
      : '';
    if (reason.length < CANCEL_REASON_MIN || reason.length > CANCEL_REASON_MAX) {
      return res.status(400).json({
        success: false,
        code: 'COMPLETE_REASON_REQUIRED',
        message: `اكتب سبب إكمال الطلب (من ${CANCEL_REASON_MIN} إلى ${CANCEL_REASON_MAX} حرفاً).`,
      });
    }

    const order = await lifecycle.adminCompleteOrder({
      orderId: req.params.id,
      adminId: adminIdOf(req),
      reason,
    });
    await notifyOrderCompleted({ io: req.app.get('io'), order, by: 'admin' });

    res.json({ success: true, message: 'تم إكمال الطلب' });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) {
      return res.status(409).json({
        success: false,
        code: 'ORDER_CHANGED',
        message: 'لا يمكن إكمال الطلب: هو غير مسند لسائق أو انتهى بالفعل. حدّث الصفحة.',
      });
    }
    if (lifecycle.isTransactionUnavailable(err)) {
      return res.status(503).json({ success: false, message: 'خدمة الطلبات غير متاحة مؤقتاً' });
    }
    sendInternalServerFailure(res, err);
  }
});

router.post('/:id/offers/:offerId/reject', async (req, res) => {
  try {
    if (
      !mongoose.isValidObjectId(req.params.id)
      || !mongoose.isValidObjectId(req.params.offerId)
    ) {
      return res.status(404).json({ success: false, message: 'العرض غير موجود' });
    }

    const offer = await Offer.findOneAndUpdate(
      {
        _id: req.params.offerId,
        orderId: req.params.id,
        status: 'pending',
      },
      { $set: { status: 'rejected' } },
      { returnDocument: 'after' },
    );

    if (!offer) {
      return res.status(404).json({
        success: false,
        message: 'العرض غير موجود أو لم يعد قابلاً للرفض',
      });
    }

    const offerOrder = await Order.findById(offer.orderId).select('customerId').lean();
    await recordActivity({
      type: 'offer_rejected_by_admin',
      by: 'admin',
      adminId: adminIdOf(req),
      orderId: offer.orderId,
      offerId: offer._id,
      customerId: offerOrder?.customerId,
      providerId: offer.providerId,
      amount: offer.price,
    });

    const remainingOffer = await Offer.exists(
      activeOfferFilter(offer.orderId),
    );

    if (!remainingOffer) {
      await Order.updateOne(
        { _id: offer.orderId, status: 'offered' },
        // A fresh 30 minutes for offers (orderLifecycle.endUnansweredOrders).
        { $set: { status: 'pending', offersWaitFrom: new Date() } },
      );
    }

    // Audit 2026-12-10: the refusal was silent. The driver is told (the
    // offer leaves their lists) and the customer's offers list updates;
    // byAdmin lets the apps say it was the team, not another driver.
    const io = req.app.get('io');
    const orderId = String(offer.orderId);
    if (io) {
      io.to(`user:${offer.providerId}`).emit('offer_not_selected', { orderId, price: offer.price, byAdmin: true });
      if (offerOrder?.customerId) {
        io.to(`user:${offerOrder.customerId}`).emit('offer_withdrawn', {
          orderId,
          offerId: String(offer._id),
          orderStatus: remainingOffer ? 'offered' : 'pending',
          byAdmin: true,
        });
      }
    }
    await createUserNotification({
      io,
      userId: offer.providerId,
      orderId: offer.orderId,
      type: 'offer_not_selected',
      notice: 'offer_refused_by_team',
      parts: { السعر: Number(offer.price).toFixed(2) },
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.json({ success: true, message: 'تم رفض عرض السعر، ووصل إشعار للسائق.' });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
