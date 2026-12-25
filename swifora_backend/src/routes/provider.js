const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const InsuranceCase = require('../models/InsuranceCase');
const Offer = require('../models/Offer');
const RejectedOrder = require('../models/RejectedOrder');
const User = require('../models/User');
const Rating = require('../models/Rating');
const CustomerRating = require('../models/CustomerRating');
const { attachCustomerRatings } = require('../services/customerRatings');
const { VISIBLE } = require('../services/ratingVisibility');
const { attachStoreContacts } = require('../services/storeContacts');
const { attachStoreRequesters } = require('../services/storeRequester');
const auth = require('../middleware/auth');
const { canonicalArea } = require('../services/registrationLocation');
const { inDriversWords } = require('../services/samePlace');
const requireRole = require('../middleware/requireRole');
const lifecycle = require('../services/orderLifecycle');
const storeBatch = require('../services/storeBatch');
const { notifyOrdersWithoutDrivers } = require('../services/unansweredOrders');
const deliveryReturns = require('../services/deliveryReturns');
const { recordActivity } = require('../services/accountActivity');
const DriverInvoice = require('../models/DriverInvoice');
const { invoiceView, invoiceListItem, invoiceDetails } = require('../services/driverInvoices');
const { splitCommission } = require('../services/commissionLedger');
const { driverDues } = require('../services/driverDues');
const { reportPeriod, bookedInPeriodFilter } = require('../services/commissionReport');
const earningsHistory = require('../services/driverEarningsHistory');
const {
  providerVisibilityFilter,
  canProviderSeeOrder,
} = require('../services/orderVisibility');

const {
  billingState,
  isCommissionFrozen,
  confirmPaymentCode,
  changeDriverPlan,
  driverPlanState,
  PLAN_FIELDS,
} = require('../services/commissionBilling');
const { paymentCodeIpLimiter } = require('../security/actionRateLimit');
const { normalizeHours, publicHours } = require('../services/storeHours');
const { applyDriverHours } = require('../services/workHours');
const { attachPriceChanges } = require('../services/orderPriceChange');
const { returnStateOf } = require('../services/storeReturns');
const { notePapersApp } = require('../services/driverPapers');
const { licenceExpired } = require('../services/driverLicence');
const { STOP_FIELDS, driverStop, papersFrozen } = require('../services/driverStops');
const { PAPER_FIELDS, papersState } = require('../services/vehiclePapers');
const router = express.Router();
rejectInvalidObjectIdParams(router, ['orderId']);
router.use(auth, requireRole('provider'));

router.put('/availability', async (req, res) => {
  try {
    const available = req.body?.available;

    if (typeof available !== 'boolean') {
      return res.status(400).json({
        error: 'available must be a boolean',
      });
    }

    // Frozen for unpaid commission: cannot become available until the
    // payment is confirmed.
    if (available) {
      const current = await User.findById(req.userId)
        .select(`commissionBilling.frozenAt ${STOP_FIELDS}`)
        .lean();
      if (isCommissionFrozen(current)) {
        return res.status(403).json({
          error: 'تم تجميد الخدمة لعدم دفع عمولة المنصة المستحقة. أكّد الدفع من شاشة «ادفع الآن».',
          code: 'COMMISSION_FROZEN',
        });
      }
      const stop = driverStop(current);
      if (stop) {
        return res.status(403).json({ error: stop.message, code: stop.code });
      }
    }

    const provider = await User.findOneAndUpdate(
      {
        _id: req.userId,
        role: 'provider',
        deleted: { $ne: true },
      },
      { $set: { isAvailable: available } },
      { returnDocument: 'after' },
    ).select('isAvailable').lean();

    if (!provider) {
      return res.status(404).json({
        error: 'Provider not found',
      });
    }

    return res.json({
      success: true,
      isAvailable: provider.isAvailable !== false,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver's working hours (مواعيد دوامي) and whether they switch the
// availability on and off by themselves (services/workHours.js).
function workHoursView(driver) {
  return {
    hours: publicHours(driver.workHours?.hours),
    auto: driver.workHours?.auto === true && publicHours(driver.workHours?.hours) !== null,
    isAvailable: driver.isAvailable !== false,
  };
}

const WORK_HOURS_FIELDS = 'workHours isAvailable status deleted blockedUntil commissionBilling.frozenAt';

router.get('/work-hours', async (req, res) => {
  try {
    const driver = await User.findOne({ _id: req.userId, role: 'provider', deleted: { $ne: true } })
      .select(WORK_HOURS_FIELDS).lean();
    if (!driver) return res.status(404).json({ error: 'Provider not found' });
    return res.json(workHoursView(driver));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// { hours (7 days, Saturday first; null clears them), auto }. Saved with
// auto on, the hours apply at once: on inside a range, off outside it.
router.put('/work-hours', async (req, res) => {
  try {
    const checked = normalizeHours(req.body?.hours);
    if (checked.error) return res.status(400).json({ error: checked.error, code: checked.code });
    const auto = req.body?.auto;
    if (typeof auto !== 'boolean') {
      return res.status(400).json({ error: 'قيمة غير صحيحة', code: 'INVALID_VALUE' });
    }
    if (auto && checked.hours === null) {
      return res.status(400).json({ error: 'حدّد مواعيد دوامك أولاً.', code: 'HOURS_REQUIRED' });
    }
    const driver = await User.findOneAndUpdate(
      { _id: req.userId, role: 'provider', deleted: { $ne: true } },
      { $set: { 'workHours.hours': checked.hours, 'workHours.auto': auto, 'workHours.lastAuto': null } },
      { returnDocument: 'after' },
    ).select(WORK_HOURS_FIELDS).lean();
    if (!driver) return res.status(404).json({ error: 'Provider not found' });
    if (auto) await applyDriverHours(driver);
    const now = await User.findById(req.userId).select(WORK_HOURS_FIELDS).lean();
    return res.json(workHoursView(now));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The driver confirms a commission payment with the 8-digit code the
// sales team gave them (generated for this driver from the dashboard).
router.post('/commission/confirm-code', paymentCodeIpLimiter, async (req, res) => {
  try {
    const result = await confirmPaymentCode({
      driverId: req.userId,
      code: req.body?.code,
      io: req.app.get('io'),
    });
    if (!result.ok) {
      const { ok, status, ...body } = result;
      return res.status(status).json(body);
    }
    const { ok, status, ...body } = result;
    return res.json({ success: true, ...body });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver's commission plan (per order with VAT, or the monthly
// subscription), what is owed and both plans' values.
router.get('/commission-plan', async (req, res) => {
  try {
    const driver = await User.findById(req.userId).select(PLAN_FIELDS).lean();
    if (!driver) return res.status(404).json({ error: 'Driver not found' });
    return res.json(await driverPlanState(driver));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver changes the plan: refused with COMMISSION_DUE (and the
// amount) while anything is owed.
router.put('/commission-plan', async (req, res) => {
  try {
    const result = await changeDriverPlan(req.userId, req.body?.plan);
    if (!result.ok) {
      const { ok, status, ...body } = result;
      return res.status(status).json(body);
    }
    return res.json({ success: true, ...result.state });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver's own sales invoices (one per commission payment), newest first.
router.get('/invoices', async (req, res) => {
  try {
    const invoices = await DriverInvoice.find({ driverId: req.userId })
      .sort({ issuedAt: -1 })
      .limit(100)
      .lean();
    res.json({ invoices: invoices.map(invoiceListItem) });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/invoices/:invoiceId', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.invoiceId)) {
      return res.status(404).json({ error: 'Invoice not found' });
    }
    const invoice = await DriverInvoice.findOne({
      _id: req.params.invoiceId,
      driverId: req.userId,
    }).lean();
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    // The driver sees each customer by ID only, never by name.
    res.json({ invoice: invoiceView(await invoiceDetails(invoice)) });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

async function excludedOrderIds(providerId) {
  const now = new Date();
  const [offeredIds, rejectedIds] = await Promise.all([
    Offer.find({
      providerId,
      $or: [
        // An offer that lost to an acceptance the customer later took back,
        // or was closed when the order was resent, does not hide the order.
        { status: { $ne: 'pending' }, rejectionReason: { $nin: lifecycle.REOFFERABLE_REJECTIONS } },
        { status: 'pending', expiresAt: { $gt: now } },
      ],
    }).distinct('orderId'),
    // An offer that ran out does not hide the order: the driver may offer again.
    RejectedOrder.find({ providerId, ...lifecycle.BLOCKING_REJECTION }).distinct('orderId'),
  ]);

  return [...offeredIds, ...rejectedIds];
}

function maskedOrder(order) {
  // Not for drivers who did not take it: who else it was sent to, and the
  // customer's debt collected with it.
  const { targetProviderIds, debtCharge, ...shown } = order;
  return {
    ...shown,
    phone: order.phone ? order.phone.slice(0, -3) + '***' : '',
  };
}

router.get('/stats', async (req, res) => {
  const t0 = Date.now();
  try {
    const now = new Date();
    // Today and this month in Palestine time, counted by when the customer
    // accepted the offer (when earnings and commission are booked), exactly
    // like the dashboard's figures.
    const today = reportPeriod('today', now);
    const thisMonth = reportPeriod('month', now);

    const match = { providerId: req.userId, status: { $in: ['accepted', 'fulfilling', 'completed'] } };

    const t1 = Date.now();
    const [dailyOrders, monthlyOrders, allCommissionOrders, user, ratingSummary] = await Promise.all([
      Order.find({ ...match, ...bookedInPeriodFilter(today) }).lean(),
      Order.find({ ...match, ...bookedInPeriodFilter(thisMonth) }).lean(),
      Order.find(match)
        .select('platformCommission commissionVat commissionVatPercent acceptedAt commissionBookedAt completedAt createdAt')
        .lean(),
      User.findById(req.userId),
      Rating.aggregate([
        { $match: { providerId: new mongoose.Types.ObjectId(req.userId), ...VISIBLE } },
        {
          $group: {
            _id: null,
            average: { $avg: '$rating' },
            count: { $sum: 1 },
            stars: { $sum: '$rating' },
          },
        },
      ]),
    ]);
    const t2 = Date.now();

    // The app says it has «وثائقي» (?papersPage=1), and since 2026-12-25 the one
    // that sends his vehicle too (=2), so the owner knows who can send it
    // himself before he sets a day.
    const form = req.query.papersPage === '2';
    if ((form || req.query.papersPage === '1') && user.role === 'provider' && !(form ? user.papersFormAt : user.papersAppAt)) {
      await notePapersApp(user._id, { form, now });
    }
    const papersNow = form
      ? papersState(await User.findById(user._id).select(PAPER_FIELDS).lean(), now)
      : '';

    // Registered area is authoritative; GPS-detected area is a fallback only
    const qArea = user.area || req.query.area || '';
    const blocked = Boolean(user.blockedUntil && user.blockedUntil > now);
    const areaFilter = {
      status: { $in: ['pending', 'offered'] },
      offerSuspendedUntil: null,
    };
    const visibility = providerVisibilityFilter({
      _id: user._id,
      area: canonicalArea(user.governorate, qArea),
      governorate: user.governorate,
      governorateLevel: user.governorateLevel === true,
      demoKitId: user.demoKitId || null,
      vehicleType: user.vehicleType,
      outsideBan: user.outsideBan,
    });
    if (visibility) {
      areaFilter.$or = visibility.$or;
    }
    // Exclude orders this provider already offered on or rejected
    const [offeredIds, rejectedIds, rejectedReportCount, lostOfferOrderIds] = await Promise.all([
      Offer.find({
        providerId: req.userId,
        $or: [
          // Closed when the order was resent: the driver may offer again.
          { status: { $ne: 'pending' }, rejectionReason: { $ne: 'order_reset' } },
          { status: 'pending', expiresAt: { $gt: now } },
        ],
      }).distinct('orderId'),
      RejectedOrder.find({ providerId: req.userId, ...lifecycle.BLOCKING_REJECTION }).distinct('orderId'),
      // Count only rejections whose order still exists, so deleting orders
      // removes them from the provider's report counter too.
      RejectedOrder.aggregate([
        {
          $match: {
            providerId: new mongoose.Types.ObjectId(req.userId),
            createdAt: { $lte: now },
            reason: { $ne: 'released_by_team' },
          },
        },
        {
          $lookup: {
            from: 'orders',
            localField: 'orderId',
            foreignField: '_id',
            as: 'order',
          },
        },
        { $match: { 'order.0': { $exists: true } } },
        { $count: 'count' },
      ]).then((rows) => rows[0]?.count || 0),
      Offer.find({
        providerId: req.userId,
        status: 'rejected',
        rejectionReason: 'another_driver_selected',
      }).distinct('orderId'),
    ]);
    const excludedIds = [...offeredIds, ...rejectedIds];
    if (excludedIds.length > 0) areaFilter._id = { $nin: excludedIds };
    // Busy: their orders of one store under way, if any (services/storeBatch.js).
    const batch = blocked ? await storeBatch.storeBatchOf(user._id) : null;
    // Busy: none, unless that batch leaves room for more of its store's
    // orders and the app knows it (?multiOrder=1).
    let pendingOrdersCount = 0;
    if (!blocked) {
      pendingOrdersCount = await Order.countDocuments(areaFilter);
    } else if (req.query.multiOrder === '1') {
      const batchOrderIds = await storeBatch.openOrdersFor(batch);
      if (batchOrderIds.length > 0) {
        pendingOrdersCount = await Order.countDocuments({
          ...areaFilter,
          _id: storeBatch.narrowToOrders(areaFilter._id, batchOrderIds),
        });
      }
    }
    // None until the new licence or the missing paper is there (services/driverStops.js).
    if (driverStop(user, now)) pendingOrdersCount = 0;
    const t3 = Date.now();

    const totalSuccessful = monthlyOrders.filter(o => o.status === 'completed').length;
    const dailyOrderCount = dailyOrders.length;
    const activeOrdersCount = await Order.countDocuments({ providerId: req.userId, status: { $in: ['accepted', 'fulfilling'] } });
    const deliveredOrdersCount = await Order.countDocuments({ providerId: req.userId, status: 'completed' });
    const notSelectedReportCount = lostOfferOrderIds.length > 0
      ? await Order.countDocuments({ _id: { $in: lostOfferOrderIds } })
      : 0;
    const ordersReportCount =
      rejectedReportCount + deliveredOrdersCount + notSelectedReportCount;
    const offerCooldownUntil =
      user.offerCooldownUntil && user.offerCooldownUntil > now
        ? user.offerCooldownUntil
        : null;
    const offeredOrdersCount = offeredIds.length > 0
      ? await Order.countDocuments({ _id: { $in: offeredIds }, status: { $in: ['pending', 'offered'] } })
      : 0;

    const dbTime = t2 - t1;
    const countTime = t3 - t2;
    const totalTime = Date.now() - t0;
    if (totalTime > 1000) {
      console.warn(`[SLOW] /stats took ${totalTime}ms (queries: ${dbTime}ms, count: ${countTime}ms)`);
    }

    const { unpaid: dailyCommissionDue } = splitCommission(
      dailyOrders,
      user,
      { includeAdjustment: false },
    );
    const { unpaid: monthlyCommissionDue } = splitCommission(
      monthlyOrders,
      user,
      { includeAdjustment: false },
    );
    const { unpaid: totalCommissionDue } = splitCommission(
      allCommissionOrders,
      user,
    );

    // That figure line by line; the page works without it.
    const dues = await driverDues(user, allCommissionOrders, now).catch((err) => {
      console.error('Driver dues error:', err.message);
      return null;
    });

    res.json({
      dailyEarnings: dailyOrders.reduce((s, o) => s + (o.providerEarning || 0), 0),
      monthlyEarnings: monthlyOrders.reduce((s, o) => s + (o.providerEarning || 0), 0),
      totalSuccessful,
      dailyOrderCount,
      dailyCommission: dailyCommissionDue,
      monthlyCommission: monthlyCommissionDue,
      totalCommissionDue,
      dues,
      pendingOrdersCount,
      offeredOrdersCount,
      ordersReportCount,
      activeOrdersCount,
      averageRating: Math.round((ratingSummary[0]?.average || 0) * 10) / 10,
      ratingCount: ratingSummary[0]?.count || 0,
      ratingStars: ratingSummary[0]?.stars || 0,
      blockedUntil: blocked ? user.blockedUntil : null,
      // Orders of one store under way: { open, storeName, count, max }, or null.
      storeBatch: storeBatch.batchView(batch),
      offerCooldownUntil,
      isAvailable: user.isAvailable !== false,
      // Periodic collection: notice, grace deadline and freeze.
      commissionBilling: billingState(user, now),
      // The owner's day for papers he still misses, only when there is one
      // (services/papersDue.js).
      ...(user.papersDue?.day ? { papersDue: { day: user.papersDue.day, frozen: papersFrozen(user) } } : {}),
      // Where his vehicle and its papers stand (services/vehiclePapers.js), for
      // the app that has their page.
      ...(papersNow ? { papersState: papersNow } : {}),
      // The day his licence ran out: new orders are stopped for it, whatever
      // the state above is (services/driverLicence.js).
      ...(form && licenceExpired(user, now) ? { licenceOver: user.licenseExpiresOn } : {}),
    });
  } catch (err) {
    console.error('Stats error:', err.message);
    sendInternalServerError(res, err);
  }
});

// Earnings history (سجل الأرباح): the last 12 months, or with ?month=YYYY-MM
// that month's days. Counted like /stats, so this month equals its figures.
router.get('/earnings-history', async (req, res) => {
  try {
    const now = new Date();
    if (req.query.month === undefined) {
      const history = await earningsHistory.monthsHistory(req.userId, now);
      if (!history) return res.status(404).json({ error: 'Driver not found' });
      return res.json(history);
    }
    const month = earningsHistory.historyMonth(req.query.month, now);
    if (!month) {
      return res.status(400).json({
        error: 'month must be one of the last 12 months (YYYY-MM)',
        code: 'INVALID_MONTH',
      });
    }
    const days = await earningsHistory.monthDays(req.userId, month, now);
    if (!days) return res.status(404).json({ error: 'Driver not found' });
    return res.json(days);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/pending-orders', async (req, res) => {
  try {
    const user = await User.findById(req.userId);

    // Busy with orders: none, unless they are all of one store, none
    // picked up and fewer than 3, and the app knows it (?multiOrder=1):
    // then that store's open orders only (services/storeBatch.js).
    let batchOrderIds = null;
    if (user.blockedUntil && user.blockedUntil > new Date()) {
      const batch = req.query.multiOrder === '1' ? await storeBatch.storeBatchOf(user._id) : null;
      batchOrderIds = await storeBatch.openOrdersFor(batch);
      if (batchOrderIds.length === 0) return res.json([]);
    }

    if (user.isAvailable === false || isCommissionFrozen(user) || driverStop(user)) {
      return res.json([]);
    }

    // Registered area is authoritative; GPS-detected area is a fallback only
    const qArea = user.area || req.query.area || '';
    const areaFilter = {
      status: { $in: ['pending', 'offered'] },
      offerSuspendedUntil: null,
    };
    const visibility = providerVisibilityFilter({
      _id: user._id,
      area: canonicalArea(user.governorate, qArea),
      governorate: user.governorate,
      governorateLevel: user.governorateLevel === true,
      demoKitId: user.demoKitId || null,
      vehicleType: user.vehicleType,
      outsideBan: user.outsideBan,
    });
    if (visibility) {
      areaFilter.$or = visibility.$or;
    }
    // Exclude orders where this provider already submitted an offer or rejected
    const excludedIds = await excludedOrderIds(req.userId);
    if (excludedIds.length > 0) areaFilter._id = { $nin: excludedIds };
    if (batchOrderIds) {
      areaFilter._id = storeBatch.narrowToOrders(areaFilter._id, batchOrderIds);
    }
    const orders = await Order.find(areaFilter).sort({ createdAt: -1 })
      .populate('customerId', 'fullName publicId accountVerified')
      .lean();

    // Drivers see how other drivers rated the customer before offering.
    await attachCustomerRatings(orders);
    // A store order: the store's number, to call it at pickup.
    await attachStoreContacts(orders);
    // A store ordering for itself: its photo and stars.
    await attachStoreRequesters(orders);
    res.json(orders.map((order) => maskedOrder(inDriversWords(user, order))));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/offered-orders', async (req, res) => {
  try {
    // Find orders where this provider has submitted an offer but order is not yet accepted
    const offers = await Offer.find({
      providerId: req.userId,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    }).lean();
    const offeredIds = offers.map(o => o.orderId);
    const orders = await Order.find({
      _id: { $in: offeredIds },
      status: { $in: ['pending', 'offered'] },
    }).populate('customerId', 'fullName publicId accountVerified').sort({ createdAt: -1 }).lean();
    await attachCustomerRatings(orders);
    await attachStoreContacts(orders);
    await attachStoreRequesters(orders);

    const offerMap = {};
    offers.forEach(o => { offerMap[o.orderId.toString()] = { id: o._id, price: o.price, estimatedTime: o.estimatedTime || 0 }; });

    const masked = orders.map(o => ({
      ...maskedOrder(inDriversWords(req.authUser, o)),
      // The driver may change its price while it waits (PUT /api/offers/:id/price).
      offerId: offerMap[o._id.toString()]?.id || null,
      offeredPrice: offerMap[o._id.toString()]?.price || 0,
      offeredTime: offerMap[o._id.toString()]?.estimatedTime || 0,
    }));
    res.json(masked);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.post('/orders/:orderId/reject', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.orderId)) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const order = await Order.findOne({
      _id: req.params.orderId,
      status: { $in: ['pending', 'offered'] },
    }).select(lifecycle.RESPONDER_FIELDS).lean();

    if (!order) {
      return res.status(409).json({ error: 'Order is no longer available' });
    }

    const provider = await User.findById(
      req.userId,
      'area governorate governorateLevel demoKitId vehicleType outsideBan',
    ).lean();
    if (!provider || !canProviderSeeOrder(provider, order)) {
      return res.status(403).json({ error: 'Order is outside your area' });
    }

    const hasOffer = await Offer.exists({
      orderId: order._id,
      providerId: req.userId,
      // An offer closed when the order was resent does not count.
      rejectionReason: { $ne: 'order_reset' },
    });

    if (hasOffer) {
      return res.status(409).json({ error: 'You have already submitted an offer for this order' });
    }

    // The team took him off it already (services/orderDrivers.js) and his
    // screen is old: not his refusal, and it must not become one.
    if (await RejectedOrder.exists({ providerId: req.userId, orderId: order._id, reason: 'released_by_team' })) {
      return res.json({ success: true, message: 'تم رفض الطلب' });
    }

    try {
      await RejectedOrder.updateOne(
        { providerId: req.userId, orderId: order._id },
        {
          $set: { reason: 'driver_rejected' },
          $setOnInsert: { createdAt: new Date() },
        },
        { upsert: true },
      );
    } catch (error) {
      if (error?.code !== 11000) {
        throw error;
      }
    }

    await recordActivity({
      type: 'order_rejected_by_driver',
      by: 'driver',
      orderId: order._id,
      customerId: order.customerId,
      providerId: req.userId,
    });

    // The last driver who could take it: the customer is told now.
    if (await lifecycle.suspendIfUnanswered(order)) {
      await notifyOrdersWithoutDrivers({ io: req.app.get('io'), orderId: order._id }).catch(() => {});
    }

    return res.json({ success: true, message: 'تم رفض الطلب' });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver takes back a price offer the customer has not answered yet.
// The order returns to the driver's open orders, where they may offer again.
router.post('/orders/:orderId/withdraw-offer', async (req, res) => {
  try {
    const result = await lifecycle.withdrawOffer({ orderId: req.params.orderId, providerId: req.userId });
    const io = req.app.get('io');
    if (io) {
      io.to(`user:${result.customerId}`).emit('offer_withdrawn', {
        orderId: result.orderId,
        offerId: result.offerId,
        orderStatus: result.orderStatus,
      });
    }
    return res.json({ success: true, orderStatus: result.orderStatus });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) return res.status(409).json(lifecycle.conflictResponse(err));
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    return sendInternalServerError(res, err);
  }
});

// Whether the driver may still say "I cannot deliver" this week (the app
// hides the button once the limit is used).
router.get('/cannot-deliver-status', async (req, res) => {
  try {
    const { allowed, used, limit, days } = await deliveryReturns.returnAllowance(req.userId);
    res.json({ allowed, used, limit, days });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/rejected-orders', async (req, res) => {
  try {
    const [rejections, deliveredOrders, notSelectedOffers] = await Promise.all([
      RejectedOrder.find({
        providerId: req.userId,
        createdAt: { $lte: new Date() },
        // Taken off it by the team: not his refusal.
        reason: { $ne: 'released_by_team' },
      })
        .sort({ createdAt: -1 })
        .lean(),
      Order.find({ providerId: req.userId, status: 'completed' })
        .populate('customerId', 'fullName publicId accountVerified')
        .lean(),
      Offer.find({
        providerId: req.userId,
        status: 'rejected',
        rejectionReason: 'another_driver_selected',
      })
        .sort({ rejectedAt: -1, createdAt: -1 })
        .lean(),
    ]);

    const notSelectedOrderIds = notSelectedOffers.map(o => o.orderId.toString());
    const orderIds = [
      ...new Set([
        ...rejections.map(r => r.orderId.toString()),
        ...notSelectedOrderIds,
      ]),
    ];
    const orders = await Order.find({ _id: { $in: orderIds } })
      .populate('customerId', 'fullName publicId accountVerified')
      .lean();

    const orderMap = new Map(orders.map(o => [o._id.toString(), o]));

    const rejected = rejections
      .map(r => {
        const order = orderMap.get(r.orderId.toString());
        if (!order) return null;
        return maskedOrder({
          ...order,
          recordType: 'rejected',
          reason: r.reason || 'driver_rejected',
          reportAt: r.createdAt,
        });
      })
      .filter(Boolean);

    const givenRatings = await CustomerRating.find({
      providerId: req.userId,
      orderId: { $in: deliveredOrders.map(o => o._id) },
    }).select('orderId rating').lean();
    const givenByOrder = new Map(
      givenRatings.map(r => [r.orderId.toString(), r.rating]),
    );

    const delivered = deliveredOrders.map(o => ({
      ...o,
      recordType: 'delivered',
      reportAt: o.completedAt || o.createdAt,
      // The driver's own rating of this customer, or null if not rated yet.
      customerRating: givenByOrder.get(o._id.toString()) ?? null,
    }));

    const notSelectedByOrder = new Map();
    for (const offer of notSelectedOffers) {
      const orderId = offer.orderId.toString();
      if (notSelectedByOrder.has(orderId)) continue;

      const order = orderMap.get(orderId);
      if (!order) continue;

      notSelectedByOrder.set(orderId, maskedOrder({
        ...order,
        recordType: 'offer_not_selected',
        offeredPrice: offer.price,
        acceptedPrice: offer.competingPrice || 0,
        reason: 'another_driver_selected',
        reportAt: offer.rejectedAt || offer.createdAt,
      }));
    }

    const report = [...rejected, ...delivered, ...notSelectedByOrder.values()]
      .sort((a, b) => new Date(b.reportAt) - new Date(a.reportAt));

    res.json(report);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver's orders under way (the "active orders" screen): accepted or
// being delivered. Finished and cancelled ones are in the orders report.
router.get('/orders', async (req, res) => {
  try {
    const orders = await Order.find({
      providerId: req.userId,
      status: { $in: ['accepted', 'fulfilling'] },
    }).sort({ createdAt: -1 })
      // Their own orders: with the exact places the customer set.
      .select('+dropoff +pickupPoint')
      .populate('customerId', 'fullName publicId accountVerified')
      .lean();
    await attachStoreContacts(orders);
    attachPriceChanges(orders);
    // A report after the pick-up: the wait, then the return (store orders).
    for (const order of orders) {
      const issue = await returnStateOf(order, req.userId);
      if (issue) order.deliveryIssue = issue;
    }
    // A store order the customer refused, under the team's review: the
    // driver can say the store would not take the goods back.
    const storeOrderIds = orders.filter((order) => order.storeOrderId).map((order) => order._id);
    if (storeOrderIds.length > 0) {
      const cases = await InsuranceCase.find({ orderId: { $in: storeOrderIds }, providerId: req.userId, status: 'open' })
        .select('orderId goodsKeptByDriver').lean();
      const byOrder = new Map(cases.map((c) => [String(c.orderId), c]));
      for (const order of orders) {
        const insuranceCase = byOrder.get(String(order._id));
        if (insuranceCase) order.insuranceCase = { open: true, goodsKept: insuranceCase.goodsKeptByDriver === true };
      }
    }
    res.json(orders);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

module.exports = router;