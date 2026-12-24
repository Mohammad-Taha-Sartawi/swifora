const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const RejectedOrder = require('../models/RejectedOrder');
const Rating = require('../models/Rating');
const CustomerRating = require('../models/CustomerRating');
const User = require('../models/User');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const { routeThrough } = require('../services/orderRoute');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const lifecycle = require('../services/orderLifecycle');
const { minutesText, orderTimes } = require('../services/orderTimes');
const storeBatch = require('../services/storeBatch');
const { recordActivity } = require('../services/accountActivity');
const {
  ownerOrderCreateLimiter,
  orderCreateIpLimiter,
  priceChangeLimiter,
  codeEntryLimiter,
} = require('../security/actionRateLimit');
const { ORDER_OWNER_ROLES, storeRequesterFor } = require('../services/storeRequester');
const {
  boundedFiniteNumber,
  boundedTrimmedString,
  optionalBoundedTrimmedString,
} = require('../security/requestInput');
const { MAX_OFFER_PRICE, offerPricing } = require('../services/offerPricing');
const priceChange = require('../services/orderPriceChange');
const {
  PRIMARY_GOVERNORATES,
  canonicalArea,
  canonicalGovernorate,
  governorateKey,
  isValidAreaForGovernorate,
  resolveRegistrationLocation,
} = require('../services/registrationLocation');
const {
  canProviderSeeOrder,
} = require('../services/orderVisibility');
const { attachCustomerRatings } = require('../services/customerRatings');
const { attachStoreContacts } = require('../services/storeContacts');
const storeHandover = require('../services/storeHandover');
const deliveryCodes = require('../services/deliveryCode');
const { attachOrderSummary } = require('../services/customerOrderSummary');
const codeRequired = require('../services/codeRequired');
const {
  createUserNotification,
} = require('../services/mobileNotifications');
const { announceOrderEdit, announceOrderToDrivers } = require('../services/orderAnnouncement');
const deliveryReturns = require('../services/deliveryReturns');
const storeReturns = require('../services/storeReturns');
const {
  customerSeesDriverIdentity,
  driverIdentityFor,
  driverPhotoFile,
} = require('../services/driverIdentity');

const {
  INVALID_PHONE_MESSAGE,
  isValidPhoneNumber,
  normalizePhoneNumber,
} = require('../services/phoneNumbers');
const { FIRST_PHONE_IN_USE, claimFirstPhone } = require('../services/accountIdentity');

const MAX_ORDER_DESCRIPTION = 2000;
const MAX_ORDER_LOCATION = 500;

const { notificationExpiry } = require('../services/notificationWindow');
const { dropoffPoint, inPalestine } = require('../services/storeFields');
const { InsuranceError, debtForNewOrder } = require('../services/insurance');
const { normalizeVehicleKind } = require('../services/vehicleMatch');
const { newOrderRefusal } = require('../services/orderGate');
const { consentRefusal } = require('../services/legalConsent');
const { refuseWhenOff } = require('../services/featureSwitches');
const { refuseStopped } = require('../services/partialStops');
const { directOrderRefusal } = require('../services/storeDirectOrders');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

// The app's id for one new order (a UUID); anything else is ignored.
function clientRequestIdOf(value) {
  return typeof value === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value) ? value : null;
}

const GOODS_SIZES = ['small', 'medium', 'large'];

/**
 * The new order form's fields (the owner, 2026-12-18), checked for the
 * order's type: { fields } to save, or { error, code }. Nothing when the app
 * sent none of them (an older app).
 */
function orderFormFields(body) {
  const type = body?.type;
  if (body?.details === undefined) return { fields: {} };
  const bad = (error, code = 'INVALID_ORDER_INPUT') => ({ error, code });
  const details = optionalBoundedTrimmedString(body.details, MAX_ORDER_DESCRIPTION);
  if (details === null) return bad(`الوصف أطول من ${MAX_ORDER_DESCRIPTION} حرف.`, 'DESCRIPTION_TOO_LONG');
  const fields = { details };
  if (type === 'people' || type === 'goods') {
    const pickup = optionalBoundedTrimmedString(body.pickup, MAX_ORDER_LOCATION);
    if (!pickup) return bad('اكتب من وين.', 'PICKUP_REQUIRED');
    const pickupPoint = dropoffPoint(body.pickupPoint);
    if (pickupPoint === null) return bad('المكان على الخريطة غير صالح. اختر المكان داخل فلسطين.', 'INVALID_PICKUP');
    Object.assign(fields, { pickup, pickupPoint: pickupPoint || null });
  }
  if (type === 'people') {
    const passengers = Number(body.passengers);
    if (!Number.isInteger(passengers) || passengers < 1 || passengers > 4) return bad('اختار كم راكب.', 'PASSENGERS_REQUIRED');
    fields.passengers = passengers;
    // Required: public, private or both (services/vehicleMatch.js).
    const vehicleKind = normalizeVehicleKind(body.vehicleKind);
    if (!vehicleKind) return bad('اختار نوع المركبة.', 'VEHICLE_KIND_REQUIRED');
    fields.vehicleKind = vehicleKind;
  }
  if (type === 'goods') {
    if (!details) return bad('اكتب شو البضاعة.', 'DESCRIPTION_REQUIRED');
    if (!GOODS_SIZES.includes(body.goodsSize)) return bad('اختار حجم البضاعة.', 'GOODS_SIZE_REQUIRED');
    fields.goodsSize = body.goodsSize;
    fields.loadingHelp = body.loadingHelp === true;
  }
  if (type === 'product') {
    if (!details) return bad('اكتب شو بدك نجيبلك.', 'DESCRIPTION_REQUIRED');
    const shopName = optionalBoundedTrimmedString(body.shopName, 100);
    if (shopName === null) return bad('اسم المحل طويل.', 'INVALID_ORDER_INPUT');
    fields.shopName = shopName;
  }
  return { fields };
}

router.post('/', auth, requireRole(...ORDER_OWNER_ROLES), ownerOrderCreateLimiter, orderCreateIpLimiter, async (req, res) => {
  try {
    const type = boundedTrimmedString(req.body?.type, 20);
    const description = boundedTrimmedString(req.body?.description, MAX_ORDER_DESCRIPTION);
    // The driver calls this number: it must be a real mobile number, stored
    // in one form whatever way it was typed (spaces, ٠٥٩..., +970...).
    const phone = typeof req.body?.phone === 'string'
      ? normalizePhoneNumber(req.body.phone)
      : '';
    const sentArea = optionalBoundedTrimmedString(req.body?.area, 100);
    // Sent once by a customer who has not chosen a place yet (a Google
    // sign-up): the governorate and the city/village, saved on the account.
    const chosenGovernorate = optionalBoundedTrimmedString(req.body?.governorate, 100);
    const area = sentArea === null ? null : canonicalArea(chosenGovernorate, sentArea);
    const requestedLocation = optionalBoundedTrimmedString(req.body?.location, MAX_ORDER_LOCATION);
    // An order from another governorate than the customer's own (sent only
    // to drivers of the customer's governorate who are there right now).
    const requestedPickupGovernorate = optionalBoundedTrimmedString(req.body?.pickupGovernorate, 100);
    // The exact place on the map, when the customer set it.
    const dropoff = dropoffPoint(req.body?.dropoff);
    // The new form's fields, per type (the owner, 2026-12-18): sent only by
    // apps that have it; older apps send the description alone.
    const form = orderFormFields(req.body);

    const invalid = (error, code) => res.status(400).json({ error, code });
    if (dropoff === null) {
      return invalid('موقع التسليم على الخريطة غير صالح. اختر المكان داخل فلسطين.', 'INVALID_DROPOFF');
    }
    if (form.error) return invalid(form.error, form.code);
    if (
      !type
      || !['product', 'people', 'goods'].includes(type)
      || area === null
      || chosenGovernorate === null
      || requestedPickupGovernorate === null
    ) {
      return invalid('بيانات الطلب غير صالحة.', 'INVALID_ORDER_INPUT');
    }
    if (!description) {
      return typeof req.body?.description === 'string' && req.body.description.trim()
        ? invalid(`وصف الطلب أطول من ${MAX_ORDER_DESCRIPTION} حرف.`, 'DESCRIPTION_TOO_LONG')
        : invalid('اكتب وصف الطلب.', 'DESCRIPTION_REQUIRED');
    }
    if (!isValidPhoneNumber(phone)) {
      return invalid(INVALID_PHONE_MESSAGE, 'INVALID_PHONE');
    }
    if (requestedLocation === null) {
      return invalid(`عنوان الطلب أطول من ${MAX_ORDER_LOCATION} حرف.`, 'LOCATION_TOO_LONG');
    }

    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (user.status === 'blocked' || user.deleted) {
      return res.status(403).json({ error: 'تم تجميد حسابك. يرجى التواصل مع الدعم.' });
    }

    // The same order sent again (the app retried after a lost answer): the
    // order already made, not a second one.
    const clientRequestId = clientRequestIdOf(req.body?.requestId);
    if (clientRequestId) {
      const existing = await Order.findOne({ customerId: req.userId, clientRequestId }).lean();
      if (existing) return res.status(200).json(existing);
    }

    // The owner asked for a new acceptance of the terms.
    const notAccepted = await consentRefusal(req);
    if (notAccepted) return res.status(notAccepted.status).json(notAccepted.body);

    // A store ordering a driver for itself (the owner, 2026-12-17): its
    // store's place sends the order, and drivers see the store.
    let requester = null;
    if (user.role === 'store') {
      requester = await storeRequesterFor(user._id);
      if (!requester) {
        return res.status(403).json({ error: 'لا يوجد متجر لهذا الحساب.', code: 'STORE_NOT_FOUND' });
      }
      // This store alone was stopped by the team.
      const blocked = directOrderRefusal(requester.store);
      if (blocked) return res.status(blocked.status).json(blocked.body);
    }

    // Stopped by the owner: new orders, this kind of them, or the place of this one.
    const refused = await newOrderRefusal({
      type,
      places: [
        requester ? requester.store : {
          governorate: user.governorate || chosenGovernorate,
          area: user.area || area,
        },
        { governorate: requestedPickupGovernorate },
      ],
      points: [form.fields.pickupPoint, dropoff],
    });
    if (refused) return res.status(refused.status).json(refused.body);

    // A debt from the insurance (services/insurance.js): no new order before
    // agreeing to pay a part of it (at least 2 shekels) with this one.
    let debtCharge = 0;
    try {
      ({ charge: debtCharge } = await debtForNewOrder(req.userId, req.body?.insuranceDebtPayment));
    } catch (error) {
      if (!(error instanceof InsuranceError)) throw error;
      return res.status(error.status).json({
        error: error.message, code: error.code, debt: error.debt, minPayment: error.minPayment, reasons: error.reasons,
      });
    }

    // The place this customer chose now, when the account has none yet.
    const hasChosenPlace = Boolean(String(user.governorate || '').trim());
    if (!requester && !hasChosenPlace && chosenGovernorate) {
      if (!isValidAreaForGovernorate(chosenGovernorate, area)) {
        return invalid('اختر المحافظة والمدينة أو القرية.', 'LOCATION_REQUIRED');
      }
      user.governorate = canonicalGovernorate(chosenGovernorate) || chosenGovernorate;
      user.area = area;
    }

    // Registered area is authoritative; GPS-detected area is a fallback only
    const orderArea = requester ? requester.store.area : (user.area || area || '');
    if (!orderArea) {
      // No driver room to send it to: the app asks for the place first.
      return invalid('اختر المحافظة والمدينة أو القرية.', 'LOCATION_REQUIRED');
    }
    const orderGovernorate = governorateKey(requester ? requester.store : user);
    let pickupGovernorate = '';
    if (requestedPickupGovernorate) {
      pickupGovernorate = canonicalGovernorate(requestedPickupGovernorate);
      if (!pickupGovernorate || !PRIMARY_GOVERNORATES.includes(pickupGovernorate)) {
        return invalid('المحافظة المختارة غير صالحة.', 'INVALID_PICKUP_GOVERNORATE');
      }
    }
    // «حساب عرض» (services/demoKits.js): its orders stay with its driver,
    // never sent to another governorate's drivers.
    const crossGovernorate = !user.demoKitId && Boolean(
      pickupGovernorate && orderGovernorate && pickupGovernorate !== orderGovernorate,
    );

    // The first number a customer gives becomes the account's number. One
    // that another account has is refused: one number, one account
    // (services/accountIdentity.js).
    const hasPhone = Array.isArray(user.phoneNumbers)
      && user.phoneNumbers.some((entry) => entry?.number);
    if (!hasPhone && !await claimFirstPhone(user, phone)) {
      return res.status(409).json(FIRST_PHONE_IN_USE);
    }
    if (user.isModified()) await user.save();
    // Scope is the driver's choice; customers no longer have a governorate
    // setting, so new orders never carry one.
    const orderGovernorateLevel = false;

    let order;
    try {
      order = await Order.create({
        customerId: req.userId,
        demoKitId: user.demoKitId || null,
        byStore: requester ? requester.byStore : null,
        debtCharge,
        type,
        description,
        phone,
        area: crossGovernorate ? pickupGovernorate : orderArea,
        governorate: crossGovernorate ? pickupGovernorate : orderGovernorate,
        governorateLevel: orderGovernorateLevel,
        location: requestedLocation,
        dropoff: dropoff || null,
        ...form.fields,
        crossGovernorate,
        customerGovernorate: orderGovernorate,
        clientRequestId,
      });
    } catch (error) {
      // Both copies arrived at once: the other one made it.
      if (error?.code === 11000 && clientRequestId) {
        const existing = await Order.findOne({ customerId: req.userId, clientRequestId }).lean();
        if (existing) return res.status(200).json(existing);
      }
      throw error;
    }
    await recordActivity({
      type: 'order_created',
      at: order.createdAt,
      by: 'customer',
      orderId: order._id,
      customerId: req.userId,
      meta: {
        orderType: type,
        area: order.area,
        governorate: order.governorate,
        ...(requester ? { byStore: requester.byStore.name } : {}),
      },
    });

    // Live event for open apps and a push for closed ones.
    announceOrderToDrivers(req.app.get('io'), order).catch(() => {});

    const { clientRequestId: _requestId, ...created } = order.toObject();
    res.status(201).json(created);
  } catch (err) {
    console.error('Create order error:', err.message);
    sendInternalServerError(res, err);
  }
});

// «عدّل الطلب» (the owner, 2026-12-20): until a driver answers (no live
// offer, still «pending»), the customer changes what the order asks for:
// its words, and per type the shop, how many ride, the goods' size and the
// loading help. Never where it goes, nor an order a store prepared. The
// drivers who see it read it again (no new push).
const NOT_EDITABLE = {
  error: 'وصل عرض سعر على طلبك، فما عاد بتقدر تعدّله. إذا في غلط ألغِه واطلب من جديد.',
  code: 'ORDER_NOT_EDITABLE',
};

router.put('/:id/content', auth, requireRole(...ORDER_OWNER_ROLES), refuseWhenOff('orderEdit'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Order not found' });
    const current = await Order.findOne({ _id: req.params.id, customerId: req.userId }).lean();
    if (!current) return res.status(404).json({ error: 'Order not found' });
    if (current.status !== 'pending' || current.storeOrderId) return res.status(409).json(NOT_EDITABLE);
    if (await Offer.exists({ orderId: current._id, status: { $in: ['pending', 'accepted'] } })) {
      return res.status(409).json(NOT_EDITABLE);
    }

    const invalid = (error, code) => res.status(400).json({ error, code });
    const description = boundedTrimmedString(req.body?.description, MAX_ORDER_DESCRIPTION);
    if (!description) {
      return typeof req.body?.description === 'string' && req.body.description.trim()
        ? invalid(`وصف الطلب أطول من ${MAX_ORDER_DESCRIPTION} حرف.`, 'DESCRIPTION_TOO_LONG')
        : invalid('اكتب وصف الطلب.', 'DESCRIPTION_REQUIRED');
    }
    // The new form's answers, checked as on ordering; the way stays.
    let content = {};
    if (req.body?.details !== undefined) {
      const form = orderFormFields({ ...req.body, type: current.type, pickup: current.pickup, pickupPoint: undefined });
      if (form.error) return invalid(form.error, form.code);
      const { pickup: _pickup, pickupPoint: _pickupPoint, ...rest } = form.fields;
      content = rest;
    }

    const updated = await Order.findOneAndUpdate(
      { _id: current._id, customerId: req.userId, status: 'pending', storeOrderId: null },
      { $set: { description, ...content, contentEditedAt: new Date() } },
      { returnDocument: 'after' },
    ).lean();
    if (!updated) return res.status(409).json(NOT_EDITABLE);
    announceOrderEdit(req.app.get('io'), updated).catch(() => {});
    const { clientRequestId: _requestId, ...shown } = updated;
    return res.json(shown);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.get('/', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    await lifecycle.expireStaleOffers();
    await lifecycle.finalizeExpiredOrders();

    // Cancelled orders are listed too: the app shows them under «لم تتم»,
    // where the customer can order them again.
    const orders = await Order.find({ customerId: req.userId }).sort({ createdAt: -1 }).lean();

    for (const order of orders) {
      if (
        order.status === 'pending'
        && !order.offerSuspendedUntil
        && !order.offerWindowExpiredAt
      ) {
        const suspended = await lifecycle.suspendIfUnanswered(order);

        if (suspended) {
          order.offerWindowExpiredAt = suspended.offerWindowExpiredAt;
          order.offerSuspendedUntil = suspended.offerSuspendedUntil;
        }
      }
    }

    if (orders.length > 0) {
      const ratings = await Rating.find({
        customerId: req.userId,
        orderId: { $in: orders.map((order) => order._id) },
      })
        .select('orderId rating comment createdAt')
        .lean();
      const ratingMap = new Map(
        ratings.map((rating) => [rating.orderId.toString(), rating]),
      );

      for (const order of orders) {
        const rating = ratingMap.get(order._id.toString());
        order.myRating = rating
          ? {
              rating: rating.rating,
              comment: rating.comment || '',
              createdAt: rating.createdAt,
            }
          : null;
      }
    }

    // A driver returned the order: the customer is asked whether it arrived.
    const questions = await deliveryReturns.openQuestionsFor(
      req.userId,
      orders.map((order) => order._id),
    );
    for (const order of orders) {
      order.deliveryReturnQuestion = questions.get(order._id.toString()) || null;
    }
    // The driver reported a problem after starting: the team is following.
    const issues = await deliveryReturns.deliveryIssuesFor(req.userId, orders);
    for (const order of orders) {
      order.deliveryIssue = issues.get(order._id.toString()) || null;
    }
    // The customer's own delivery codes, while the driver is on the way.
    await deliveryCodes.attachDeliveryCodes(orders, req.userId);
    // The prices waiting and the driver's name, for the customer's home.
    await attachOrderSummary(orders);

    // A driver's new price waiting for the customer's answer.
    priceChange.attachPriceChanges(orders);
    res.json(orders);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver's way on the streets and the time of arrival (the owner,
// 2026-12-18), for the map of an order a driver took (accepted or on its
// way):
// - the customer: the driver to them (through the store first while the
//   goods are not picked up yet); a store that ordered a driver itself is
//   the customer, and sees the driver to it until the pick-up;
// - the store of a customer's store order: the driver to the store, until
//   the pick-up only;
// - the driver: the same way as the customer.
// { route: null } when a place is not known (the driver's position, or
// the delivery place the customer did not set).
const DRIVER_POSITION_STALE_MS = 5 * 60 * 1000;

router.get('/:id/route', auth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'Order not found' });
    }
    const order = await Order.findById(req.params.id)
      .select('+dropoff customerId providerId status byStore storeOrderId')
      .lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const isCustomer = ORDER_OWNER_ROLES.includes(req.userRole) && String(order.customerId) === req.userId;
    const isDriver = req.userRole === 'provider' && String(order.providerId || '') === req.userId;
    let storeId = order.byStore?.storeId || null;
    if (!storeId && order.storeOrderId) {
      storeId = (await StoreOrder.findById(order.storeOrderId).select('storeId').lean())?.storeId || null;
    }
    const store = storeId ? await Store.findById(storeId).select('userId location').lean() : null;
    const isStore = req.userRole === 'store' && store && String(store.userId) === req.userId;
    if (!isCustomer && !isDriver && !isStore) {
      return res.status(403).json({ error: 'Order not available' });
    }
    if (!['accepted', 'fulfilling'].includes(order.status) || !order.providerId) {
      return res.json({ route: null, reason: 'NO_DRIVER_ON_WAY' });
    }

    const driver = await User.findById(order.providerId)
      .select('lastLatitude lastLongitude lastLocationUpdate').lean();
    // A place kept before outside places were refused is no position.
    if (!driver || !inPalestine(driver.lastLatitude, driver.lastLongitude)) {
      return res.json({ route: null, reason: 'NO_DRIVER_POSITION' });
    }
    const from = { lat: driver.lastLatitude, lng: driver.lastLongitude };
    // A store's goods are picked up with the hand-over code, which starts
    // the delivery: until then the driver goes to the store first.
    const pickup = store?.location && Number.isFinite(store.location.lat) && order.status === 'accepted'
      ? { lat: store.location.lat, lng: store.location.lng }
      : null;
    const dropoff = order.dropoff && Number.isFinite(order.dropoff.lat) ? order.dropoff : null;

    let stops;
    let target;
    if (isStore && !isCustomer) {
      // A customer's store order: the store sees the way to itself only.
      if (!pickup) return res.json({ route: null, reason: 'PICKED_UP' });
      stops = [pickup];
      target = 'store';
    } else if (order.byStore && pickup) {
      // The store's own order: the driver comes to it first.
      stops = [pickup];
      target = 'store';
    } else if (dropoff) {
      stops = pickup ? [pickup, dropoff] : [dropoff];
      target = 'dropoff';
    } else if (pickup) {
      stops = [pickup];
      target = 'store';
    } else {
      return res.json({ route: null, reason: 'NO_DROPOFF' });
    }

    const route = await routeThrough([from, ...stops]);
    const updatedAt = driver.lastLocationUpdate ? new Date(driver.lastLocationUpdate) : null;
    return res.json({
      route: {
        ...route,
        etaAt: new Date(Date.now() + route.durationSeconds * 1000).toISOString(),
        target,
        driver: { lat: from.lat, lng: from.lng, updatedAt },
        stale: !updatedAt || Date.now() - updatedAt.getTime() > DRIVER_POSITION_STALE_MS,
        store: pickup,
        // The delivery place: the customer's own and the driver's only.
        dropoff: (isCustomer || isDriver) && target === 'dropoff' ? dropoff : null,
      },
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.get('/:id', auth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'Order not found' });
    }

    await lifecycle.expireStaleOffers({ orderId: req.params.id });
    await lifecycle.finalizeExpiredOrders({ orderId: req.params.id });

    const order = await Order.findById(req.params.id)
      .select('+dropoff +pickupPoint')
      .populate('customerId', 'fullName publicId accountVerified')
      .lean();

    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const customerId = order.customerId?._id?.toString()
      || order.customerId?.toString();
    const isCustomer = ORDER_OWNER_ROLES.includes(req.userRole) && customerId === req.userId;
    const isAssignedProvider = req.userRole === 'provider'
      && order.providerId?.toString() === req.userId;
    const isAvailableProvider = req.userRole === 'provider'
      && ['pending', 'offered'].includes(order.status)
      && canProviderSeeOrder(req.authUser, order);

    if (!isCustomer && !isAssignedProvider && !isAvailableProvider) {
      return res.status(403).json({ error: 'Order not available' });
    }
    // The exact place: the customer's own, and the driver's once the order
    // is theirs; drivers still pricing it see the written address only.
    if (!isCustomer && !isAssignedProvider) {
      delete order.dropoff;
      delete order.pickupPoint;
      // Nor who else has it, or the customer's debt (as in their list).
      delete order.targetProviderIds;
      delete order.debtCharge;
    }

    if (
      isCustomer
      && order.status === 'pending'
      && !order.offerSuspendedUntil
      && !order.offerWindowExpiredAt
    ) {
      const suspended = await lifecycle.suspendIfUnanswered(order);

      if (suspended) {
        order.offerWindowExpiredAt = suspended.offerWindowExpiredAt;
        order.offerSuspendedUntil = suspended.offerSuspendedUntil;
      }
    }

    if (req.userRole === 'provider') {
      const providerLocation =
        resolveRegistrationLocation(req.authUser);
      order.outsideArea = Boolean(
        order.area
        && req.authUser.area
        && order.area !== req.authUser.area,
      );
      order.providerArea = req.authUser.area || '';
      order.providerCity = providerLocation.city;
      order.providerGovernorate = providerLocation.governorate;

      if (!isAssignedProvider) {
        order.phone = order.phone ? order.phone.slice(0, -3) + '***' : '';
      }

      const [offer, rejected] = await Promise.all([
        Offer.findOne({ orderId: order._id, providerId: req.userId })
          .select('price estimatedTime status')
          .lean(),
        RejectedOrder.exists({ orderId: order._id, providerId: req.userId, ...lifecycle.BLOCKING_REJECTION }),
      ]);

      order.myOffer = offer || null;
      order.rejected = Boolean(rejected);
      // How other drivers rated this customer (as on the new-orders list).
      await attachCustomerRatings([order]);
      // A store order: the store's number, whether or not this driver
      // has the order yet (the store has nothing to keep private).
      await attachStoreContacts([order]);
      order.offerCooldownUntil =
        req.authUser.offerCooldownUntil
        && req.authUser.offerCooldownUntil > new Date()
          ? req.authUser.offerCooldownUntil
          : null;
    }

    if (isCustomer) {
      order.rejectedByDriversCount = await RejectedOrder.countDocuments({
        orderId: order._id,
        $or: [
          { reason: 'driver_rejected' },
          { reason: { $exists: false } },
          { reason: null },
        ],
      });
      const rating = await Rating.findOne({
        orderId: order._id,
        customerId: req.userId,
      })
        .select('rating comment createdAt')
        .lean();
      order.myRating = rating || null;
      await deliveryCodes.attachDeliveryCodes([order], req.userId);

      if (
        ['accepted', 'fulfilling'].includes(order.status)
        && order.providerId
      ) {
        const provider = await User.findById(
          order.providerId,
          'fullName accountVerified lastLatitude lastLongitude lastLocationUpdate',
        ).lean();
        order.providerName = provider?.fullName || '';
        order.providerAccountVerified = provider?.accountVerified === true;
        if (
          provider
          && Number.isFinite(provider.lastLatitude)
          && Number.isFinite(provider.lastLongitude)
        ) {
          order.providerLocation = {
            latitude: provider.lastLatitude,
            longitude: provider.lastLongitude,
            updatedAt: provider.lastLocationUpdate || null,
          };
        } else {
          order.providerLocation = null;
        }
      }

      // The driver's plate and whether a photo can be shown, once the
      // customer accepted the driver (services/driverIdentity.js).
      if (customerSeesDriverIdentity(order, req.userId)) {
        const driver = await User.findOne({ _id: order.providerId, role: 'provider' })
          .select('vehiclePlate +providerDocuments')
          .lean();
        const identity = driverIdentityFor(order, req.userId, driver);
        order.providerVehiclePlate = identity.vehiclePlate || '';
        order.providerHasPhoto = identity.hasPhoto === true;
      }
    }

    order.priceChange = priceChange.pendingOrderPriceChange(order);
    res.json(order);
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The photo of the driver who took the order, for the order's customer
// only and only under the rule of services/driverIdentity.js (accepted or
// on the way, or delivered in the last 24 hours). Never cached; there is
// no public link to it. Other customers, drivers and stores are refused.
router.get('/:id/driver-photo', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    const order = await Order.findById(req.params.id)
      .select('customerId providerId status completedAt')
      .lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (String(order.customerId) !== String(req.userId)) {
      return res.status(403).json({ error: 'Order not available' });
    }
    if (!customerSeesDriverIdentity(order, req.userId)) {
      return res.status(403).json({
        error: 'Driver photo not available',
        code: 'DRIVER_PHOTO_NOT_AVAILABLE',
      });
    }

    const driver = await User.findOne({ _id: order.providerId, role: 'provider' })
      .select('+providerDocuments')
      .lean();
    const file = await driverPhotoFile(driver);
    if (!file) {
      return res.status(404).json({
        error: 'Driver photo not found',
        code: 'DRIVER_PHOTO_NOT_FOUND',
      });
    }

    res.set({
      'Cache-Control': 'private, no-store, max-age=0',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Type': file.contentType,
      'Content-Disposition': `inline; filename="driver-photo.${file.contentType === 'image/png' ? 'png' : 'jpg'}"`,
    });
    return res.sendFile(file.filePath);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/:id/rating', auth, requireRole(...ORDER_OWNER_ROLES), refuseStopped('rating'), refuseWhenOff('ratings'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const rating = Number(req.body?.rating);

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({
        error: 'Rating must be an integer from 1 to 5',
        code: 'INVALID_RATING',
      });
    }

    const comment =
      typeof req.body?.comment === 'string'
        ? req.body.comment.trim().slice(0, 500)
        : '';

    const order = await Order.findOne({
      _id: req.params.id,
      customerId: req.userId,
      status: 'completed',
    }).lean();

    if (!order) {
      return res.status(409).json({
        error: 'Only completed orders can be rated',
        code: 'ORDER_NOT_RATEABLE',
      });
    }

    if (!order.providerId) {
      return res.status(409).json({
        error: 'Order has no assigned provider',
        code: 'ORDER_NOT_RATEABLE',
      });
    }

    let created;
    try {
      created = await Rating.create({
        orderId: order._id,
        customerId: req.userId,
        providerId: order.providerId,
        rating,
        comment,
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({
          error: 'Order has already been rated',
          code: 'RATING_EXISTS',
        });
      }
      throw error;
    }

    const io = req.app.get('io');

    if (io) {
      io.to(`user:${order.providerId}`).emit('rating_received', {
        orderId: order._id,
        rating,
      });
    }

    await createUserNotification({
      io,
      userId: order.providerId,
      orderId: order._id,
      type: 'new_rating',
      title: 'تقييم جديد',
      body: `قيّم الزبون خدمتك بـ ${rating} من 5.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.status(201).json({
      rating: created.rating,
      comment: created.comment,
      createdAt: created.createdAt,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver rates the customer once the order is completed (the mirror of
// POST /:id/rating, where the customer rates the driver).
router.post('/:id/customer-rating', auth, requireRole('provider'), refuseStopped('rating'), refuseWhenOff('ratings'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const rating = Number(req.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({
        error: 'Rating must be an integer from 1 to 5',
        code: 'INVALID_RATING',
      });
    }

    const comment = typeof req.body?.comment === 'string'
      ? req.body.comment.trim().slice(0, 500)
      : '';

    const order = await Order.findOne({
      _id: req.params.id,
      providerId: req.userId,
      status: 'completed',
    }).lean();

    if (!order) {
      return res.status(409).json({
        error: 'يمكن تقييم الزبون بعد اكتمال الطلب فقط.',
        code: 'ORDER_NOT_RATEABLE',
      });
    }

    let created;
    try {
      created = await CustomerRating.create({
        orderId: order._id,
        customerId: order.customerId,
        providerId: req.userId,
        rating,
        comment,
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({
          error: 'لقد قيّمت هذا الزبون على هذا الطلب مسبقاً.',
          code: 'RATING_EXISTS',
        });
      }
      throw error;
    }

    await createUserNotification({
      io: req.app.get('io'),
      userId: order.customerId,
      orderId: order._id,
      // The customer's own type: new_rating opens the driver's order screen.
      type: 'customer_rated',
      title: 'تقييم جديد',
      body: `قيّمك السائق بـ ${rating} من 5 على طلبك.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.status(201).json({
      rating: created.rating,
      comment: created.comment,
      createdAt: created.createdAt,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The driver changes the delivery price after the customer accepted it,
// until "بدء التوصيل" (the owner, 2026-12-08): it waits for the customer's
// yes. [note] says why ("الطريق أبعد", "زاد الحمل").
router.put('/:id/price-change', auth, requireRole('provider'), priceChangeLimiter, async (req, res) => {
  try {
    const { minPrice } = await offerPricing();
    const price = boundedFiniteNumber(req.body?.price, { min: minPrice, max: MAX_OFFER_PRICE });
    if (price === null) {
      return res.status(400).json({
        error: `أدخل سعراً صحيحاً بالأرقام بين ${minPrice} و ${MAX_OFFER_PRICE} ₪.`,
        code: 'INVALID_OFFER_INPUT',
      });
    }
    const note = optionalBoundedTrimmedString(req.body?.note, priceChange.MAX_PRICE_NOTE);
    if (note === null) {
      return res.status(400).json({
        error: `السبب ${priceChange.MAX_PRICE_NOTE} حرفاً على الأكثر.`,
        code: 'INVALID_PRICE_NOTE',
      });
    }
    const result = await priceChange.requestOrderPriceChange({
      io: req.app.get('io'),
      providerId: req.userId,
      orderId: req.params.id,
      price: Math.round(price * 100) / 100,
      note: note || '',
    });
    if (result?.samePrice) {
      return res.status(400).json({ error: 'هذا هو السعر الحالي. اكتب السعر الجديد.', code: 'SAME_PRICE' });
    }
    if (result?.commissionSettled) {
      return res.status(409).json({
        error: 'دُفعت عمولة هذا الطلب، فلا يتغير سعره.',
        code: 'ORDER_COMMISSION_SETTLED',
      });
    }
    if (!result) {
      return res.status(409).json({
        error: 'لا يمكن تعديل السعر الآن: الطلب ليس بانتظار بدء التوصيل.',
        code: 'ORDER_STATE_CHANGED',
      });
    }
    return res.json(priceChange.attachPriceChanges([result])[0]);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The customer answers the driver's new price: accept takes it, refuse
// keeps the accepted one.
for (const [path, accept] of [['accept', true], ['refuse', false]]) {
  router.put(`/:id/price-change/${path}`, auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
    try {
      let seenPrice = null;
      if (accept && req.body?.price !== undefined && req.body?.price !== null) {
        seenPrice = Number(req.body.price);
        if (!Number.isFinite(seenPrice)) return res.status(400).json({ error: 'Invalid price' });
      }
      const updated = await priceChange.answerOrderPriceChange({
        io: req.app.get('io'),
        customerId: req.userId,
        orderId: req.params.id,
        accept,
        seenPrice,
      });
      if (!updated) {
        return res.status(409).json({
          error: 'لم يعد هناك سعر جديد بانتظار ردك.',
          code: 'ORDER_STATE_CHANGED',
        });
      }
      if (updated.priceChanged) {
        return res.status(409).json({
          error: 'غيّر السائق السعر مرة أخرى. راجع السعر الجديد قبل الموافقة.',
          code: 'PRICE_CHANGED',
        });
      }
      return res.json(priceChange.attachPriceChanges([updated])[0]);
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  });
}

router.put('/:id/fulfilling', auth, requireRole('provider'), codeEntryLimiter, async (req, res) => {
  try {
    // A new price is waiting for the customer: the delivery starts after
    // their answer (or its 30 minutes).
    const waiting = await Order.findOne({ _id: req.params.id, providerId: req.userId }).lean();
    if (priceChange.pendingOrderPriceChange(waiting)) {
      return res.status(409).json({
        error: 'الزبون لم يرد بعد على السعر الجديد. انتظر موافقته أو رفضه (30 دقيقة على الأكثر).',
        code: 'PRICE_CHANGE_PENDING',
      });
    }
    // A store order starts only with the hand-over code the store gives
    // the driver at pick-up. A driver app from before codes (the build on
    // Google Play and the App Store, 2026-12-16) sends no code at all and has
    // no box to type one: it starts as before codes, so it is not stuck. The
    // new app always sends the code for a store order.
    const oldApp = !req.body || typeof req.body !== 'object' || req.body.code === undefined;
    if (!oldApp) {
      await storeHandover.checkPickupCode({ orderId: req.params.id, providerId: req.userId, code: req.body.code });
    }
    const order = await lifecycle.transitionOrder({ orderId: req.params.id, providerId: req.userId, from: 'accepted', to: 'fulfilling' });
    // The customer's delivery code (not passengers): theirs only.
    const deliveryCode = await deliveryCodes.issueDeliveryCode(order);
    // Picked up: no more orders of the store with them (services/storeBatch.js).
    for (const openOrderId of await storeBatch.closeOffersAfterPickup(req.userId).catch(() => [])) {
      await lifecycle.reopenIfNoLiveOffer(openOrderId).catch(() => {});
    }

    const io = req.app.get('io');
    if (io) io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: order._id, status: 'fulfilling' });
    if (order.storeOrderId) await storeHandover.storeDeliveryEvent(io, order, 'picked_up');

    await createUserNotification({
      io,
      userId: order.customerId,
      orderId: order._id,
      type: 'order_pending',
      title: deliveryCode ? 'السائق في الطريق إليك' : 'طلبك قيد التنفيذ',
      body: deliveryCode
        ? `رمز الاستلام: ${deliveryCode}. أعطِه للسائق فقط بعد ما تستلم طلبك وتتأكد منه.`
        : 'بدأ السائق العمل على طلبك.',
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.json({ ...order, deliveryCodeRequired: Boolean(deliveryCode) });
  } catch (err) {
    if (err instanceof storeHandover.HandoverError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    }
    if (err instanceof lifecycle.LifecycleConflict) return res.status(409).json(lifecycle.conflictResponse(err));
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    sendInternalServerError(res, err);
  }
});

// The driver finishes the delivery. An order with a delivery code needs
// the customer's code ({ code }): it completes at once. Without it
// ({ withoutCode: true }) the customer confirms, or the team completes it
// (services/codeRequired.js). An order with no code: the customer is asked
// to confirm (completed after 15 minutes with no answer).
router.put('/:id/complete', auth, requireRole('provider'), codeEntryLimiter, async (req, res) => {
  try {
    // A driver app from before delivery codes (the build on Google Play and
    // the App Store, 2026-12-16) sends neither a code nor «الزبون ما معه
    // الرمز» and has no box to type one: it is finished as before codes
    // (the customer confirms, or it completes after 15 minutes) until the
    // grace ends, so those drivers are not stuck. The new app always sends
    // one of the two, and is remembered: going back to an old app does not
    // get around the code.
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const oldApp = body.code === undefined && body.withoutCode === undefined;
    if (!oldApp) await codeRequired.noteCodeApp(req.userId);
    const how = await deliveryCodes.checkDeliveryCode({
      orderId: req.params.id,
      providerId: req.userId,
      code: body.code,
      withoutCode: body.withoutCode === true || oldApp,
    });
    const io = req.app.get('io');

    if (how === 'code') {
      const order = await lifecycle.completeWithDeliveryCode({ orderId: req.params.id, providerId: req.userId });
      if (io) {
        io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: order._id, status: 'completed' });
        io.to(`user:${order.providerId}`).emit('order_status_changed', { orderId: order._id, status: 'completed' });
        io.to(`user:${order.providerId}`).emit('earnings_changed', {});
      }
      if (order.storeOrderId) await storeHandover.storeDeliveryEvent(io, order, 'delivered');
      await createUserNotification({
        io,
        userId: order.customerId,
        orderId: order._id,
        type: 'order_completed',
        title: 'اكتمل طلبك',
        body: 'سلّمك السائق الطلب وأكّده برمز الاستلام. شكراً لك!',
        expireAt: notificationExpiry(),
      }).catch(() => {});
      return res.json(order);
    }

    const withoutCode = how === 'without_code';
    const mustConfirm = withoutCode && await codeRequired.mustBeConfirmed({
      order: await Order.findOne({ _id: req.params.id, providerId: req.userId }).select('fulfillingAt').lean(),
      providerId: req.userId,
      saidWithoutCode: !oldApp,
    });
    const order = await lifecycle.requestDeliveryConfirmation({
      orderId: req.params.id, providerId: req.userId, withoutCode, mustConfirm,
    });

    if (io) {
      io.to(`user:${order.customerId}`).emit('delivery_confirmation_requested', {
        orderId: order._id,
      });
    }

    const minutes = minutesText((await orderTimes()).confirmMinutes);
    await createUserNotification({
      io,
      userId: order.customerId,
      orderId: order._id,
      type: 'delivery_confirmation',
      title: 'السائق يطلب تأكيد التسليم',
      body: mustConfirm
        ? 'قال السائق إنه سلّمك الطلب بدون رمز الاستلام. أكّد الاستلام أو اعترض عليه. الطلب ما بيكتمل بدون تأكيدك.'
        : withoutCode
        ? `قال السائق إنه سلّمك الطلب بدون رمز الاستلام. أكّد الاستلام أو اعترض عليه. إذا لم تردّ خلال ${minutes} يكتمل الطلب تلقائياً.`
        : `يرجى تأكيد استلام الطلب أو عدم الموافقة على التسليم. إذا لم تردّ خلال ${minutes} يكتمل الطلب تلقائياً.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.json(order);
  } catch (err) {
    if (err instanceof deliveryCodes.DeliveryCodeError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    }
    if (err instanceof lifecycle.LifecycleConflict) return res.status(409).json(lifecycle.conflictResponse(err));
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    sendInternalServerError(res, err);
  }
});

router.put('/:id/confirm-delivery', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    const order = await lifecycle.confirmDelivery({
      orderId: req.params.id,
      customerId: req.userId,
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${order.providerId}`).emit('delivery_confirmation_result', {
        orderId: order._id,
        approved: true,
      });
      io.to(`user:${order.customerId}`).emit('order_status_changed', {
        orderId: order._id,
        status: 'completed',
      });
    }
    if (order.storeOrderId) await storeHandover.storeDeliveryEvent(io, order, 'delivered');

    await createUserNotification({
      io,
      userId: order.providerId,
      orderId: order._id,
      type: 'delivery_confirmed',
      title: 'تم تأكيد التسليم',
      body: 'أكد الزبون استلام الطلب وتم إكماله بنجاح.',
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.json(order);
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) return res.status(409).json(lifecycle.conflictResponse(err));
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    sendInternalServerError(res, err);
  }
});

router.put('/:id/reject-delivery', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    const order = await lifecycle.rejectDelivery({
      orderId: req.params.id,
      customerId: req.userId,
      reason: req.body?.reason,
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${order.providerId}`).emit('delivery_confirmation_result', {
        orderId: order._id,
        approved: false,
        reason: order.deliveryRejectionReason || '',
      });
    }

    await createUserNotification({
      io,
      userId: order.providerId,
      orderId: order._id,
      type: 'delivery_rejected',
      title: 'الزبون لم يوافق على التسليم',
      body: order.deliveryRejectionReason
        ? `سبب الرفض: ${order.deliveryRejectionReason}`
        : 'يرجى التواصل مع الزبون وإعادة تأكيد التسليم.',
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.json(order);
  } catch (err) {
    if (err instanceof lifecycle.LifecycleConflict) return res.status(409).json(lifecycle.conflictResponse(err));
    if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
    sendInternalServerError(res, err);
  }
});

// «استرجاع»: after the wait, the driver takes a store order's goods back;
// the store gets the return code (services/storeReturns.js).
router.post('/:id/start-return', auth, requireRole('provider'), async (req, res) => {
  try {
    await storeReturns.startReturn({ io: req.app.get('io'), orderId: req.params.id, providerId: req.userId });
    res.json({ success: true, message: 'رمز الاسترجاع عند المتجر الذي استلمت منه. أعد له البضاعة، فيعيد لك ثمنها ويعطيك الرمز.' });
  } catch (err) {
    if (err instanceof storeHandover.HandoverError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    }
    sendInternalServerError(res, err);
  }
});

// The return code the store gave the driver: the goods are back and the
// order is closed.
router.post('/:id/confirm-return', auth, requireRole('provider'), async (req, res) => {
  try {
    await storeReturns.confirmReturnCode({
      io: req.app.get('io'),
      orderId: req.params.id,
      providerId: req.userId,
      code: req.body?.code,
    });
    res.json({ success: true, message: 'تم تأكيد الاسترجاع وأُغلق الطلب. يمكنك استقبال طلبات جديدة.' });
  } catch (err) {
    if (err instanceof storeHandover.HandoverError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    }
    sendInternalServerError(res, err);
  }
});

function sendDeliveryReturnError(res, err) {
  if (err instanceof deliveryReturns.DeliveryReturnError) {
    return res.status(err.status).json({ conflict: err.status === 409, code: err.code, message: err.message });
  }
  if (lifecycle.isTransactionUnavailable(err)) return res.status(503).json({ error: 'Order service is temporarily unavailable' });
  return sendInternalServerError(res, err);
}

// The driver cannot deliver an order they have, with a reason. Before the
// start the order goes back to the customer for new offers; after it the
// team gets a report. Limited per week (services/deliveryReturns.js).
router.post('/:id/cannot-deliver', auth, requireRole('provider'), async (req, res) => {
  try {
    const result = await deliveryReturns.cannotDeliver({
      io: req.app.get('io'),
      orderId: req.params.id,
      providerId: req.userId,
      reason: req.body?.reason,
      // «سبب آخر»: what the driver wrote.
      reasonNote: req.body?.reasonNote,
      // Sent by the app that knows the wait and the return code.
      returnFlow: req.body?.returnFlow === 2,
    });
    res.json({
      success: true,
      stage: result.stage,
      cannotDeliverAllowed: !result.limitReached,
      message: result.stage === 'before_start'
        ? 'أُعيد الطلب للزبون ليختار سائقاً آخر. لم يعد الطلب مسنداً إليك.'
        : result.waitUntil
          ? 'انتظر 10 دقائق، وحاول الاتصال بالزبون أو مراسلته. إن ردّ سلّمه الطلب كالمعتاد.'
          : result.withReturnCode
            ? 'اضغط «استرجاع» وأعد البضاعة للمتجر، فيعيد لك ثمنها ويعطيك رمز الاسترجاع.'
            : result.order.storeOrderId
          ? 'أعد البضاعة إلى المتجر، فيعيد لك ثمنها ويؤكد استلامها، فيُغلق الطلب. أبلغنا الإدارة أيضاً.'
          : 'وصل بلاغك للإدارة وستتواصل معك ومع الزبون. الطلب ما زال قيد التوصيل حتى تقرر الإدارة.',
    });
  } catch (err) {
    sendDeliveryReturnError(res, err);
  }
});

// The customer answers "did the order arrive?" after a driver returned it.
router.put('/:id/delivery-return', auth, requireRole(...ORDER_OWNER_ROLES), async (req, res) => {
  try {
    if (typeof req.body?.received !== 'boolean') {
      return res.status(400).json({ code: 'ANSWER_REQUIRED', message: 'اختر: وصلني الطلب أو لم يصلني.' });
    }
    const result = await deliveryReturns.answerReturn({
      io: req.app.get('io'),
      orderId: req.params.id,
      customerId: req.userId,
      received: req.body.received,
    });
    res.json({
      success: true,
      completed: result.completed,
      message: req.body.received
        ? (result.completed
          ? 'شكراً لك. اكتمل الطلب وأُبلغت الإدارة.'
          : 'شكراً لك. أُبلغت الإدارة لمراجعة الطلب.')
        : 'شكراً لك. طلبك مفتوح لعروض جديدة.',
    });
  } catch (err) {
    sendDeliveryReturnError(res, err);
  }
});

module.exports = router;
