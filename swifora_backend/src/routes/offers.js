const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const mongoose = require('mongoose');
const Offer = require('../models/Offer');
const Order = require('../models/Order');
const Rating = require('../models/Rating');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const lifecycle = require('../services/orderLifecycle');
const { VISIBLE } = require('../services/ratingVisibility');
const storeBatch = require('../services/storeBatch');
const codeRequired = require('../services/codeRequired');
const {
  acceptanceRevokeLimiter,
  acceptanceRevokeIpLimiter,
  offerCreateLimiter,
  offerCreateIpLimiter,
  priceChangeLimiter,
  ownerOrderCreateLimiter,
  orderCreateIpLimiter,
} = require('../security/actionRateLimit');
const { ORDER_OWNER_ROLES } = require('../services/storeRequester');
const { directOrderRefusalFor } = require('../services/storeDirectOrders');
const { consentRefusal } = require('../services/legalConsent');
const {
  boundedTrimmedString,
  boundedFiniteNumber,
} = require('../security/requestInput');
const {
  resolveRegistrationLocation,
} = require('../services/registrationLocation');
const {
  createUserNotification,
} = require('../services/mobileNotifications');
const {
  getCommissionConfig,
  getPlanSettings,
} = require('../services/commissionSettings');
const {
  MAX_OFFER_PRICE,
  offerPricing,
} = require('../services/offerPricing');

const { announceOrderToDrivers } = require('../services/orderAnnouncement');
const { primaryPhoneOf, maskPhone } = require('../services/phoneNumbers');
const User = require('../models/User');
const {
  customerSeesDriverIdentity,
  driverIdentityFor,
} = require('../services/driverIdentity');

const { notificationExpiry } = require('../services/notificationWindow');
const { notifyOffersClosedByResend } = require('../services/resentOrderNotice');
const { storeDeliveryEvent } = require('../services/storeHandover');
const { LICENCE_EXPIRED, licenceExpired, licenceExpiredMessage } = require('../services/driverLicence');
const { changeOfferPrice } = require('../services/orderPriceChange');
const { feeForOrder } = require('../services/insurance');
const { notifyDriverTaken, notifyLeftOut } = require('../services/acceptanceNotices');
const router = express.Router();
rejectInvalidObjectIdParams(router, ['id', 'orderId']);

router.post('/', auth, requireRole('provider'), offerCreateLimiter, offerCreateIpLimiter, async (req, res) => {
  try {
    // The owner asked for a new acceptance of the terms: no new work before it.
    const notAccepted = await consentRefusal(req);
    if (notAccepted) return res.status(notAccepted.status).json(notAccepted.body);

    const orderId = boundedTrimmedString(req.body?.orderId, 50);
    const rawPrice = boundedFiniteNumber(req.body?.price, {
      min: 0.01,
      max: MAX_OFFER_PRICE,
    });
    const estimatedTime = req.body?.estimatedTime === undefined
      ? 0
      : boundedFiniteNumber(req.body?.estimatedTime, {
          min: 0,
          max: 1440,
        });

    if (!orderId || !mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({
        error: 'الطلب غير موجود.',
        code: 'INVALID_OFFER_INPUT',
      });
    }

    const { minPrice } = await offerPricing();
    if (rawPrice === null) {
      return res.status(400).json({
        error: `أدخل سعراً صحيحاً بالأرقام بين ${minPrice} و ${MAX_OFFER_PRICE} ₪.`,
        code: 'INVALID_OFFER_INPUT',
      });
    }

    // Its own message: the driver must know it is the time, not the price.
    if (estimatedTime === null) {
      return res.status(400).json({
        error: 'أدخل وقت توصيل صحيحاً بالدقائق بين 1 و 1440 دقيقة.',
        code: 'INVALID_ESTIMATED_TIME',
      });
    }

    if (rawPrice < minPrice) {
      return res.status(400).json({
        error: `أقل سعر مسموح لعرض التوصيل هو ${minPrice} ₪.`,
        code: 'OFFER_PRICE_TOO_LOW',
        minPrice,
      });
    }
    const price = rawPrice;

    // The apps that take several orders of a store have the box for the
    // customer's code; an older one is updated first, once the grace is over
    // (services/codeRequired.js).
    if (req.body?.multiOrder === true) {
      await codeRequired.noteCodeApp(req.userId);
    } else if (await codeRequired.mustUpdateFirst(req.userId)) {
      return res.status(409).json({ error: codeRequired.UPDATE_FIRST_MESSAGE, code: 'APP_UPDATE_REQUIRED' });
    }

    const result = await lifecycle.submitOffer({
      orderId,
      providerId: req.userId,
      price,
      estimatedTime: Math.round(estimatedTime),
      // An app that takes up to 3 orders of one store (services/storeBatch.js).
      multiOrder: req.body?.multiOrder === true,
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${result.customerId}`).emit('new_offer', {
        orderId,
        offerId: result.offer._id,
        price,
        // On top of the driver's price for the customer (services/insurance.js).
        insuranceFee: (await feeForOrder(await Order.findById(orderId).select('customerId storeOrderId').lean())).fee,
        estimatedTime: Math.round(estimatedTime),
        providerName: result.providerName,
        providerPhone: result.providerPhone,
      });
    }

    await createUserNotification({
      io,
      userId: result.customerId,
      orderId,
      type: 'new_offer',
      title: 'عرض سعر جديد',
      body: `قدم ${result.providerName} عرض سعر بقيمة ${Number(price).toFixed(2)} ₪.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.status(201).json(result.offer);
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) return res.status(409).json(lifecycle.conflictResponse(err));
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    console.error('Create offer error:', err.message);
    sendInternalServerError(res, err);
  }
});

// The driver writes a new price on their offer still waiting for the
// customer (the owner, 2026-12-08): it replaces the old one, the offer gets
// its full time again and the customer's offers reload.
router.put('/:id/price', auth, requireRole('provider'), priceChangeLimiter, async (req, res) => {
  try {
    const { minPrice } = await offerPricing();
    const price = boundedFiniteNumber(req.body?.price, { min: minPrice, max: MAX_OFFER_PRICE });
    if (price === null) {
      return res.status(400).json({
        error: `أدخل سعراً صحيحاً بالأرقام بين ${minPrice} و ${MAX_OFFER_PRICE} ₪.`,
        code: 'INVALID_OFFER_INPUT',
        minPrice,
      });
    }
    // A new price is a new offer to the customer.
    if (licenceExpired(req.authUser)) {
      return res.status(409).json({
        error: licenceExpiredMessage(req.authUser.licenseExpiresOn),
        code: LICENCE_EXPIRED,
      });
    }
    const result = await changeOfferPrice({
      io: req.app.get('io'),
      providerId: req.userId,
      offerId: req.params.id,
      price: Math.round(price * 100) / 100,
    });
    if (result?.samePrice) {
      return res.status(400).json({ error: 'هذا هو سعر عرضك الحالي. اكتب السعر الجديد.', code: 'SAME_PRICE' });
    }
    if (!result) {
      return res.status(409).json({
        error: 'لم يعد العرض بانتظار الزبون (قُبل أو انتهى أو سُحب).',
        code: 'OFFER_NOT_AVAILABLE',
      });
    }
    return res.json(result);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// Resend rejected order to other providers
router.post('/:orderId/resend', auth, requireRole(...ORDER_OWNER_ROLES), ownerOrderCreateLimiter, orderCreateIpLimiter, async (req, res) => {
  try {
    // A store the team stopped from ordering drivers itself: sending its
    // order again asks for a driver anew. The order stays as it is, with the
    // offers it has.
    const blocked = req.authUser?.role === 'store' ? await directOrderRefusalFor(req.userId) : null;
    if (blocked) return res.status(blocked.status).json(blocked.body);
    const { order, closedOffers } = await lifecycle.resetOrderWithOffers({
      orderId: req.params.orderId,
      customerId: req.userId,
    });

    if (order) {
      const io = req.app.get('io');
      await notifyOffersClosedByResend({ io, order, closedOffers });
      announceOrderToDrivers(io, order).catch(() => {});
    }

    res.json({ success: true, message: 'تم إعادة إرسال الطلب لمزودي الخدمة الآخرين' });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) return res.status(409).json(lifecycle.conflictResponse(err));
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    sendInternalServerError(res, err);
  }
});

// The customer takes back an accepted offer before the driver started the
// delivery: the order is open for offers again, the commission and the
// driver's earning for it are dropped, and the driver is told at once.
router.post('/:orderId/revoke-acceptance', auth, requireRole(...ORDER_OWNER_ROLES), acceptanceRevokeIpLimiter, acceptanceRevokeLimiter, async (req, res) => {
  try {
    const result = await lifecycle.revokeAcceptance({ orderId: req.params.orderId, customerId: req.userId });
    const io = req.app.get('io');
    const driverId = result.providerId;
    if (io && driverId) {
      io.to(`user:${driverId}`).emit('acceptance_revoked', { orderId: result.orderId });
      io.to(`user:${driverId}`).emit('order_status_changed', { orderId: result.orderId, status: 'pending' });
      io.to(`user:${driverId}`).emit('earnings_changed', {});
    }
    storeDeliveryEvent(io, result.orderId, 'driver_changed');
    if (driverId) {
      await createUserNotification({
        io,
        userId: driverId,
        orderId: result.orderId,
        type: 'acceptance_revoked',
        title: 'ألغى الزبون قبول عرض السعر',
        body: `ألغى الزبون قبول عرض سعرك (${Number(result.price).toFixed(2)} ₪) لهذا الطلب قبل بدء التوصيل، فلم يعد الطلب مسنداً إليك. عاد الطلب مفتوحاً ويمكنك تقديم عرض جديد عليه.`,
        expireAt: notificationExpiry(),
      }).catch(() => {});
    }
    announceOrderToDrivers(io, result.order).catch(() => {});

    res.json({ success: true, message: 'تم إلغاء قبول عرض السعر. طلبك مفتوح الآن لعروض جديدة.' });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) {
      const body = lifecycle.conflictResponse(err);
      if (err.code === 'DELIVERY_STARTED') {
        body.message = 'لا يمكن إلغاء قبول العرض: بدأ السائق التوصيل.';
      }
      return res.status(409).json(body);
    }
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    sendInternalServerError(res, err);
  }
});

// The customer cancels, any time before the driver starts the delivery:
// while offers come in, or after accepting one. The reason is one of
// CUSTOMER_CANCEL_REASONS (older apps send none). Drivers it concerns are
// told; nobody is sent the order again.
router.post('/:orderId/cancel', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    if (reason && !Object.hasOwn(lifecycle.CUSTOMER_CANCEL_REASONS, reason)) {
      return res.status(400).json({ error: 'Invalid cancellation reason', code: 'CANCEL_REASON_INVALID' });
    }
    // An order from a store: the store made it for this customer once they
    // agreed to its price, so the customer cannot cancel it (the owner,
    // 2026-12-12); only the team can.
    const fromStore = await Order.exists({ _id: req.params.orderId, customerId: req.userId, storeOrderId: { $ne: null } });
    if (fromStore) {
      return res.status(409).json({
        error: lifecycle.STORE_ORDER_NOT_CANCELLABLE_MESSAGE,
        code: 'STORE_ORDER_NOT_CANCELLABLE',
      });
    }
    const { order, assignedProviderId, closedOffers } = await lifecycle.cancelOrder({
      orderId: req.params.orderId,
      customerId: req.userId,
      reason,
    });

    const io = req.app.get('io');
    const what = order.description ? ` «${String(order.description).slice(0, 80)}»` : '';
    const notices = [];
    if (assignedProviderId) {
      // The driver whose offer was accepted: free again, nothing to deliver.
      if (io) {
        io.to(`user:${assignedProviderId}`).emit('order_status_changed', { orderId: order._id, status: 'cancelled' });
        io.to(`user:${assignedProviderId}`).emit('earnings_changed', {});
      }
      notices.push(createUserNotification({
        io,
        userId: assignedProviderId,
        orderId: order._id,
        type: 'order_cancelled',
        title: 'ألغى الزبون الطلب',
        body: `ألغى الزبون الطلب${what} قبل بدء التوصيل. لا حاجة لتوصيله، ويمكنك استقبال طلبات جديدة.`,
        expireAt: notificationExpiry(),
      }));
    }
    // Drivers whose price offers were still open on it.
    for (const providerId of new Set(closedOffers.map((offer) => String(offer.providerId)))) {
      if (io) io.to(`user:${providerId}`).emit('earnings_changed', {});
      notices.push(createUserNotification({
        io,
        userId: providerId,
        orderId: order._id,
        type: 'order_cancelled',
        title: 'أُلغي طلب قدّمت عليه عرضاً',
        body: `ألغى الزبون الطلب${what}، فأُغلق عرض سعرك عليه.`,
        expireAt: notificationExpiry(),
      }));
    }
    await Promise.allSettled(notices);

    res.json({ success: true, message: 'تم إلغاء الطلب' });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) {
      const body = lifecycle.conflictResponse(err);
      if (err.code === 'DELIVERY_STARTED') {
        body.message = 'لا يمكن إلغاء الطلب: بدأ السائق التوصيل. تواصل مع الدعم إذا احتجت المساعدة.';
      }
      if (err.code === 'STORE_ORDER_NOT_CANCELLABLE') {
        body.message = lifecycle.STORE_ORDER_NOT_CANCELLABLE_MESSAGE;
        body.error = body.message;
      }
      return res.status(409).json(body);
    }
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    sendInternalServerError(res, err);
  }
});

router.get('/order/:orderId', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    const order = await Order.findOne({
      _id: req.params.orderId,
      customerId: req.userId,
    }).select('_id area governorate customerId providerId status completedAt storeOrderId').lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });

    await lifecycle.expireStaleOffers({ orderId: order._id });
    await lifecycle.finalizeExpiredOrders({ orderId: order._id });

    const allOffers = await Offer.find({ orderId: req.params.orderId })
      .populate('providerId', 'fullName phone phoneNumbers area governorate publicId accountVerified status deleted isAvailable commissionBilling.frozenAt licenseExpiresOn')
      .populate('orderId', 'description area type')
      .sort({ createdAt: -1 })
      .lean();
    // An open offer of a driver who switched off or was frozen since is
    // not shown (it cannot be accepted); it shows again if they come back.
    const offers = allOffers
      .filter((offer) => offer.status !== 'pending' || lifecycle.driverTakesOrders(offer.providerId))
      .map((offer) => {
        if (!offer.providerId) return offer;
        const {
          status: _status, deleted: _deleted, isAvailable: _isAvailable, commissionBilling: _billing, licenseExpiresOn: _licence,
          phoneNumbers: _phoneNumbers, ...provider
        } = offer.providerId;
        // The driver's main number: in full once the customer accepted this
        // offer, otherwise with its last digits hidden.
        const phone = primaryPhoneOf(offer.providerId);
        provider.phone = offer.status === 'accepted' ? phone : maskPhone(phone);
        return { ...offer, providerId: provider };
      });

    // The accepted driver's plate and whether a photo can be shown
    // (services/driverIdentity.js): to this customer, once accepted.
    const acceptedOffer = offers.find((offer) => offer.status === 'accepted'
      && offer.providerId?._id
      && String(offer.providerId._id) === String(order.providerId));
    if (acceptedOffer && customerSeesDriverIdentity(order, req.userId)) {
      const driver = await User.findOne({ _id: order.providerId, role: 'provider' })
        .select('vehiclePlate +providerDocuments')
        .lean();
      const identity = driverIdentityFor(order, req.userId, driver);
      acceptedOffer.providerId = {
        ...acceptedOffer.providerId,
        vehiclePlate: identity.vehiclePlate || '',
        hasPhoto: identity.hasPhoto === true,
      };
    }

    const providerIds = offers
      .map((offer) => offer.providerId?._id)
      .filter(Boolean);

    const ratingRows = providerIds.length > 0
      ? await Rating.aggregate([
          {
            $match: {
              providerId: { $in: providerIds },
              ...VISIBLE,
            },
          },
          {
            $group: {
              _id: '$providerId',
              count: { $sum: 1 },
              stars: { $sum: '$rating' },
              positiveCount: {
                $sum: {
                  $cond: [
                    { $gte: ['$rating', 4] },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ])
      : [];

    const ratingByProvider = new Map(
      ratingRows.map((row) => [
        row._id.toString(),
        row,
      ]),
    );

    // A store order: how many other orders of the same store each offering
    // driver already carries (up to 3 in all, services/storeBatch.js), so
    // the customer knows before accepting.
    const sameStoreCounts = order.storeOrderId
      ? await storeBatch.activeCountsAtStore(
        offers.filter((offer) => offer.status === 'pending').map((offer) => offer.providerId?._id),
        await storeBatch.storeIdOfStoreOrder(order.storeOrderId),
      )
      : new Map();

    const orderArea = (order.area || '').trim();
    // The insurance the customer pays on top of each price, if accepted now.
    const { fee: insuranceFee } = await feeForOrder(order);
    res.json(offers.map((offer) => {
      const provider = offer.providerId || {};
      const providerArea = (provider.area || '').trim();
      const providerLocation = resolveRegistrationLocation(provider);
      const rating = ratingByProvider.get(
        provider._id?.toString() || '',
      ) || {};
      const ratingCount = rating.count || 0;
      const ratingStars = rating.stars || 0;

      return {
        ...offer,
        insuranceFee,
        sameStoreOrders: offer.status === 'pending' ? sameStoreCounts.get(String(provider._id || '')) || 0 : 0,
        outsideArea: Boolean(
          orderArea
          && providerArea
          && orderArea !== providerArea,
        ),
        providerArea,
        providerCity: providerLocation.city,
        providerGovernorate: providerLocation.governorate,
        providerRating: {
          average: ratingCount > 0
            ? Math.round((ratingStars / ratingCount) * 10) / 10
            : 0,
          count: ratingCount,
          positiveCount: rating.positiveCount || 0,
          stars: ratingStars,
        },
      };
    }));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.post('/:id/accept', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    // The price the app showed (newer apps send it).
    let seenPrice = null;
    if (req.body?.price !== undefined && req.body?.price !== null) {
      seenPrice = Number(req.body.price);
      if (!Number.isFinite(seenPrice)) return res.status(400).json({ error: 'Invalid price' });
    }
    // The insurance the app showed with it (newer apps send it).
    let seenInsuranceFee = null;
    if (req.body?.insuranceFee !== undefined && req.body?.insuranceFee !== null) {
      seenInsuranceFee = Number(req.body.insuranceFee);
      if (!Number.isFinite(seenInsuranceFee)) return res.status(400).json({ error: 'Invalid insurance' });
    }
    const commissionConfig = await getCommissionConfig();
    const { vatPercent } = await getPlanSettings();
    const accepted = await Offer.findById(req.params.id).select('orderId').populate('orderId', 'customerId storeOrderId').lean();
    const insurance = await feeForOrder(accepted?.orderId);
    const result = await lifecycle.acceptOffer({
      offerId: req.params.id,
      customerId: req.userId,
      commissionConfig,
      vatPercent,
      seenPrice,
      insuranceFee: insurance.fee,
      insuranceExempt: insurance.exempt,
      seenInsuranceFee,
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${result.providerId}`).emit('offer_accepted', {
        orderId: result.orderId,
        price: result.price,
      });
    }
    // A store order: the store sees its driver at once, and is told.
    storeDeliveryEvent(io, result.orderId, 'driver_accepted');

    await createUserNotification({
      io,
      userId: result.providerId,
      orderId: result.orderId,
      type: 'offer_accepted',
      title: 'تم قبول عرضك',
      body: 'قبل الزبون عرض السعر الخاص بك. يمكنك بدء تنفيذ الطلب.',
      expireAt: notificationExpiry(),
    }).catch(() => {});

    await notifyLeftOut(io, result);

    res.json({ message: 'Offer accepted' });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) {
      if (err.code === 'PROVIDER_TAKEN' && err.offerJustCancelled) {
        try {
          const order = await Order.findById(err.orderId)
            .select('customerId')
            .lean();
          if (order?.customerId) {
            await notifyDriverTaken(
              req.app.get('io'),
              order.customerId,
              err.orderId,
              err.offerId,
              err.providerId,
            );
          }
        } catch (_) {}
      }
      return res.status(409).json(lifecycle.conflictResponse(err));
    }
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    console.error('Accept offer error:', err.message);
    sendInternalServerError(res, err);
  }
});

module.exports = router;