// Orders from stores, for the app (docs/stores/requirements.md, "Flow of a
// store order"). The customer's side: order from an open store, see the
// store's price, agree or cancel, follow it. The store's side (under
// /store): its orders, accept with a price or refuse, "جاهز للتسليم".
// The steps themselves are in services/storeOrders.js.
const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const { FIRST_PHONE_IN_USE, claimFirstPhone } = require('../services/accountIdentity');
const requireRole = require('../middleware/requireRole');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const Order = require('../models/Order');
const { orderCreateLimiter, orderCreateIpLimiter } = require('../security/actionRateLimit');
const { boundedTrimmedString, optionalBoundedTrimmedString } = require('../security/requestInput');
const { INVALID_PHONE_MESSAGE, isValidPhoneNumber, normalizePhoneNumber } = require('../services/phoneNumbers');
const { canonicalArea, canonicalGovernorate, isValidAreaForGovernorate } = require('../services/registrationLocation');
const { newOrderRefusal } = require('../services/orderGate');
const { consentRefusal, storesWaiting } = require('../services/legalConsent');
const { sendInternalServerError } = require('../security/errorResponse');
const storeOrders = require('../services/storeOrders');
const { customerMinutesOf, prepMinutesOf, storeMinutesOf, storeOrderTimes } = require('../services/storeOrderTimes');
const orderRings = require('../services/orderRings');
const storeCart = require('../services/storeCart');
const storeRatings = require('../services/storeRatings');
const { driversOfOrders } = require('../services/storeContacts');
const storeBatch = require('../services/storeBatch');
const storeHandover = require('../services/storeHandover');
const storeReturns = require('../services/storeReturns');
const storePickup = require('../services/storePickup');
const storePickupFlow = require('../services/storePickupFlow');
const { ownDeliveryRate } = require('../services/storeBilling');
const deliveryCodes = require('../services/deliveryCode');
const { lastMonthPeriod, reportPeriod } = require('../services/commissionReport');

const { dropoffPoint } = require('../services/storeFields');
const { InsuranceError, debtForNewOrder } = require('../services/insurance');
const { refuseWhenOff } = require('../services/featureSwitches');
const { refuseStopped } = require('../services/partialStops');
const { SOLD_STORE_ORDER } = require('../services/storeOrderSales');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);
router.use(auth);

const NOT_FOUND = { error: 'الطلب غير موجود.', code: 'STORE_ORDER_NOT_FOUND' };
// The answer when a step no longer applies: the other side (or a second
// tap) changed the order first. The app reloads it.
const MOVED_ON = { error: 'تغيّرت حالة الطلب، حدّث الصفحة.', code: 'STORE_ORDER_STATE_CHANGED' };
const RECENT_LIMIT = 30;

function clientRequestIdOf(value) {
  return typeof value === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value) ? value : null;
}

async function badPrepMinutes(res) {
  const { prepChoices } = await storeOrderTimes();
  return res.status(400).json({
    error: `اختار وقت التحضير: ${prepChoices.join('، ')} دقيقة.`,
    code: 'INVALID_PREP_MINUTES',
  });
}

/** A store order as the app shows it, to the customer or to the store. */
function storeOrderView(storeOrder, {
  store = null, customer = null, order = null, rating, driver, forStore = false, legacyStoreApp = false,
  ownDeliveryOffered = false, ownDeliveryCommission = null,
} = {}) {
  const stage = storeHandover.deliveryStage(storeOrder, order);
  // «استلام من المحل» (services/storePickup.js): no delivery, so no stage.
  const pickup = storePickup.isPickup(storeOrder);
  // «بوصّلها أنا»: the store delivers it itself; no driver either.
  const own = storePickup.isStoreDelivery(storeOrder);
  const customerPhone = forStore ? storePickup.customerPhoneForStore(storeOrder) : '';
  // A store app from before pickups reads only [delivery]: without one it
  // would show a handed-over order as "sent to the drivers".
  const legacyHandedOver = pickup && legacyStoreApp && forStore
    && storePickup.pickupStage(storeOrder) === 'handed_over';
  return {
    id: String(storeOrder._id),
    status: storeOrder.status,
    description: storeOrder.description,
    // From an official store's list (owner 2026-12-15): its lines, the
    // lines' total now and the one the customer sent, the store's discount.
    kind: storeOrder.kind || 'text',
    ...(storeOrder.kind === 'cart' ? {
      items: (storeOrder.items || []).map((line) => ({
        itemId: String(line.itemId),
        name: line.name,
        unit: line.unit || '',
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        // Ordered for an amount («بمبلغ», 2026-12-19), or null.
        amount: line.amount > 0 ? line.amount : null,
        sellBy: line.sellBy === 'weight' ? 'weight' : 'piece',
        options: (line.options || []).map((option) => ({ group: option.group, name: option.name, price: option.price })),
        note: line.note || '',
        lineTotal: line.lineTotal,
      })),
      cartNote: storeOrder.cartNote || '',
      listTotal: storeOrder.listTotal ?? null,
      customerTotal: storeOrder.customerTotal ?? null,
      discount: Number(storeOrder.discount) || 0,
      confirmedAt: storeOrder.confirmedAt || null,
      editedAt: storeOrder.editedAt || null,
      // The three round amounts offered as a discount when it confirms.
      ...(forStore && storeOrder.status === 'pending' ? { discountOptions: storeCart.discountOptions(storeOrder.listTotal) } : {}),
    } : {}),
    location: storeOrder.location,
    // The store's own delivery: where to take it, once the customer agreed.
    ...(forStore && own && storeOrder.agreedAt && storeOrder.dropoff ? {
      dropoff: { lat: storeOrder.dropoff.lat, lng: storeOrder.dropoff.lng },
    } : {}),
    // «عدّل الطلب» (2026-12-20): the customer changed it before an answer.
    customerEditedAt: storeOrder.customerEditedAt || null,
    goodsPrice: storeOrder.goodsPrice ?? null,
    // «وقت التحضير» (the owner, 2026-12-18): what the store said, and when
    // it should be ready while it is being prepared.
    prepMinutes: storeOrder.prepMinutes ?? null,
    agreedAt: storeOrder.agreedAt || null,
    readyBy: storeOrders.readyBy(storeOrder),
    // On top of the goods price, and a part of an earlier debt paid with
    // this order (services/insurance.js).
    insuranceFee: Number(storeOrder.insuranceFee) || 0,
    debtCharge: Number(storeOrder.debtCharge) || 0,
    // The price before the store's last change, and what it wrote it was
    // for; a new price still waiting for the customer's yes.
    previousGoodsPrice: storeOrder.previousGoodsPrice ?? null,
    priceNote: storeOrder.priceNote || '',
    priceChange: storeOrders.pendingPriceChange(storeOrder),
    refuseReason: storeOrder.refuseReason || '',
    cancelledBy: storeOrder.cancelledBy || null,
    cancelReason: storeOrder.cancelReason || '',
    orderId: storeOrder.orderId ? String(storeOrder.orderId) : null,
    // The delivery order's status once the store pressed ready.
    orderStatus: order?.status || null,
    fulfillment: pickup ? 'pickup' : (own ? 'store' : 'delivery'),
    // «استلام من المحل»: where it stands; null for a delivery.
    pickup: pickup ? storePickup.pickupView(storeOrder) : null,
    // «بوصّلها أنا» (the owner, 2026-12-25): the store's own delivery price
    // and where it stands (stage waiting_customer = on its way); null else.
    storeDeliveryFee: own ? Number(storeOrder.storeDeliveryFee) || 0 : null,
    ownDelivery: own ? storePickup.pickupView(storeOrder) : null,
    // The store may price this new order as «بوصّلها أنا» (store only).
    ...(forStore && storeOrder.status === 'pending' ? { ownDeliveryAvailable: ownDeliveryOffered === true } : {}),
    // And what it will owe the platform for it: { type, value, vatPercent }.
    ...(ownDeliveryOffered && ownDeliveryCommission ? { ownDeliveryCommission } : {}),
    createdAt: storeOrder.createdAt,
    pricedAt: storeOrder.pricedAt,
    agreedAt: storeOrder.agreedAt,
    readyAt: storeOrder.readyAt,
    refusedAt: storeOrder.refusedAt,
    cancelledAt: storeOrder.cancelledAt,
    expiredAt: storeOrder.expiredAt || null,
    expiredWaitingFor: storeOrder.expiredWaitingFor || null,
    // How long each side had to answer (services/storeOrderTimes.js).
    storeAnswerMinutes: storeMinutesOf(storeOrder),
    customerAnswerMinutes: customerMinutesOf(storeOrder),
    // Where the delivery stands once ready (storeHandover.DELIVERY_STAGES).
    // The store also sees the hand-over code until the goods are picked up.
    delivery: stage ? {
      stage,
      pickedUpAt: storeOrder.pickedUpAt || null,
      deliveredAt: storeOrder.deliveredAt || null,
      cancelledAt: storeOrder.deliveryCancelledAt || null,
      noDriverAlertAt: storeOrder.noDriverAlertAt || null,
      returnStartedAt: storeOrder.returnStartedAt || null,
      returnedAt: storeOrder.returnedAt || null,
      // The customer's code to give the driver once they have the goods
      // (also if they turn up while the goods are on their way back).
      ...(!forStore && ['picked_up', 'returning'].includes(stage) && order?.status === 'fulfilling' ? {
        deliveryCode: order.deliveryCode || null,
      } : {}),
      returnRefusedAt: storeOrder.returnRefusedAt || null,
      ...(forStore ? {
        handoverCode: ['waiting_driver', 'driver_on_way'].includes(stage) ? storeOrder.handoverCode || null : null,
        // The code the store gives the driver once it took the goods back.
        returnCode: stage === 'returning' ? storeOrder.returnCode || null : null,
        cancelReason: storeOrder.deliveryCancelReason || '',
      } : {}),
    } : (legacyHandedOver ? {
      stage: 'delivered',
      pickedUpAt: storeOrder.handedOverAt || null,
      deliveredAt: storeOrder.deliveredAt || null,
      cancelledAt: null,
      noDriverAlertAt: null,
      returnStartedAt: null,
      returnedAt: null,
      returnRefusedAt: null,
      handoverCode: null,
      returnCode: null,
      cancelReason: '',
    } : null),
    // Until when the store (a new order) or the customer (the price) can
    // answer; then the order ends as "expired".
    answerBy: storeOrders.answerDeadline(storeOrder),
    // The customer's rating of the store for this order (customer only).
    ...(rating !== undefined ? {
      myRating: rating ? { rating: rating.rating, comment: rating.comment || '', createdAt: rating.createdAt } : null,
      canRate: !rating && storeRatings.canRateStoreOrder(storeOrder, order),
    } : {}),
    // The number the customer gave, to fill in their next order.
    ...(!forStore ? { phone: storeOrder.phone || '' } : {}),
    ...(store ? {
      store: {
        id: String(store._id),
        name: store.name,
        governorate: store.governorate,
        area: store.area,
        publicId: store.publicId || '',
        verified: store.verified === true,
        // A pickup: where the customer goes, to open it on the map.
        ...(pickup && store.location ? {
          location: { lat: store.location.lat, lng: store.location.lng },
        } : {}),
      },
    } : {}),
    // The store sees the customer's first name and the delivery place to
    // prepare the order; the phone goes to the driver, not to the store
    // (but on a pickup, once agreed: storePickup.customerPhoneForStore).
    // The store sees the driver who delivers it (name and number, to
    // hand the goods over) once the customer accepted an offer.
    ...(driver !== undefined ? { driver: driver || null } : {}),
    ...(customer ? {
      customer: {
        name: String(customer.fullName || '').trim().split(/\s+/)[0] || '',
        area: customer.area || '',
        governorate: customer.governorate || '',
        // For a report about the customer ("إبلاغ" on the store's order).
        publicId: customer.publicId || '',
        ...(customerPhone ? { phone: customerPhone } : {}),
      },
    } : {}),
  };
}

async function withStores(rows) {
  const stores = await Store.find({ _id: { $in: [...new Set(rows.map((row) => String(row.storeId)))] } })
    .select('name governorate area userId location').lean();
  const owners = await User.find({ _id: { $in: stores.map((store) => store.userId) } })
    .select('publicId accountVerified').lean();
  const ownerMap = new Map(owners.map((owner) => [String(owner._id), owner]));
  const storeMap = new Map(stores.map((store) => {
    const owner = ownerMap.get(String(store.userId));
    return [String(store._id), { ...store, publicId: owner?.publicId || '', verified: owner?.accountVerified === true }];
  }));
  const orderIds = rows.map((row) => row.orderId).filter(Boolean);
  const orders = orderIds.length
    ? await Order.find({ _id: { $in: orderIds } }).select('status customerId deliveryCodeRequired').lean()
    : [];
  // The customer's delivery code while the driver brings the goods.
  for (const order of orders) await deliveryCodes.attachDeliveryCodes([order], order.customerId);
  const orderMap = new Map(orders.map((order) => [String(order._id), order]));
  const ratings = await storeRatings.ratingsOfOrders(rows.map((row) => row._id));
  return rows.map((row) => storeOrderView(row, {
    store: storeMap.get(String(row.storeId)) || { _id: row.storeId, name: '' },
    order: row.orderId ? orderMap.get(String(row.orderId)) : null,
    rating: ratings.get(String(row._id)) || null,
  }));
}

// [legacyStoreApp]: the store's app did not say it knows «استلام من المحل».
// [ownDeliveryOn]: the store may be offered «بوصّلها أنا» (the switch is on
// and its app knows it); each new order then says whether it may.
async function withCustomers(rows, { legacyStoreApp = false, ownDeliveryOn = null } = {}) {
  let ownOn = ownDeliveryOn;
  let ownRate = null;
  if (ownOn === null && rows.some((row) => row.status === 'pending')) {
    const store = await Store.findById(rows[0].storeId).select('ownDeliveryApp billing').lean();
    ownOn = await storePickup.ownDeliveryAvailableFor(store, { fulfillment: 'delivery', storeDeliveryOk: true });
    if (ownOn) ownRate = await ownDeliveryRate(store);
  }
  const customers = await User.find({ _id: { $in: [...new Set(rows.map((row) => String(row.customerId)))] } })
    .select('fullName area governorate publicId').lean();
  const customerMap = new Map(customers.map((customer) => [String(customer._id), customer]));
  const orderIds = rows.map((row) => row.orderId).filter(Boolean);
  const orders = orderIds.length
    ? await Order.find({ _id: { $in: orderIds } }).select('status providerId').lean()
    : [];
  const orderMap = new Map(orders.map((order) => [String(order._id), order]));
  const drivers = await driversOfOrders(orders);
  // How many of the store's orders each driver carries now (up to 3,
  // services/storeBatch.js): the store labels the bags.
  const storeIds = [...new Set(rows.map((row) => String(row.storeId)))];
  const countsByStore = new Map();
  for (const storeId of storeIds) {
    countsByStore.set(storeId, await storeBatch.activeCountsAtStore(orders.map((order) => order.providerId), storeId));
  }
  for (const order of orders) {
    const driver = drivers.get(String(order._id));
    const row = rows.find((item) => String(item.orderId) === String(order._id));
    if (!driver || !row) continue;
    const count = countsByStore.get(String(row.storeId))?.get(String(order.providerId)) || 0;
    if (count > 1) drivers.set(String(order._id), { ...driver, ordersHere: count });
  }
  return rows.map((row) => storeOrderView(row, {
    forStore: true,
    legacyStoreApp,
    ownDeliveryOffered: ownOn === true && row.storeDeliveryOk === true
      && (!row.fulfillment || row.fulfillment === 'delivery'),
    ownDeliveryCommission: ownRate,
    customer: customerMap.get(String(row.customerId)) || {},
    order: row.orderId ? orderMap.get(String(row.orderId)) : null,
    driver: row.orderId ? drivers.get(String(row.orderId)) || null : null,
  }));
}

// ------------------------------------------------------------------
// The store's side
// ------------------------------------------------------------------

// The store's orders. ?tab=new (waiting for its price, or for the
// customer to agree), preparing, with_driver (ready, not picked up yet, or
// goods coming back), pickup (ready «استلام من المحل», waiting for the
// customer), own_delivery («بوصّلها أنا», on its way with the store), or
// past (the rest: the latest 30). ?pickup=1: the app knows pickup orders,
// ?ownDelivery=1 the store's own delivery (services/storePickup.js,
// noteStoreApp).
router.get('/store', requireRole('store'), async (req, res) => {
  try {
    const tab = typeof req.query.tab === 'string' ? req.query.tab : 'new';
    const withDriver = storeHandover.withDriverFilter();
    const pickupOpen = storePickup.openPickupFilter('pickup');
    const ownOpen = storePickup.openPickupFilter('store');
    const filter = {
      new: { status: { $in: ['pending', 'priced'] } },
      preparing: { status: 'preparing' },
      with_driver: withDriver,
      pickup: pickupOpen,
      own_delivery: ownOpen,
      past: { status: { $in: ['ready', 'refused', 'cancelled', 'expired'] }, $nor: [withDriver, pickupOpen, ownOpen] },
    }[tab];
    if (!filter) return res.status(400).json({ error: 'قيمة غير صحيحة', code: 'INVALID_TAB' });
    await storePickup.noteStoreApp(req);
    await storePickup.noteStoreApp(req, { capable: req.query.ownDelivery === '1', field: 'ownDeliveryApp' });
    const legacyStoreApp = req.query.pickup !== '1';
    await storeHandover.syncDeliveryStages(req.userId);
    const query = StoreOrder.find({ storeUserId: req.userId, ...filter })
      .sort({ createdAt: tab === 'past' ? -1 : 1 });
    if (tab === 'past') query.limit(RECENT_LIMIT);
    const rows = await query.lean();
    const storeUserId = new mongoose.Types.ObjectId(req.userId);
    // Today (Palestine day): the orders customers agreed to, and their
    // goods prices, without those cancelled or brought back (the owner,
    // 2026-12-08: the store sees its day at a glance).
    const today = reportPeriod('today');
    const [counts, withDriverCount, pickupCount, ownCount, todayRows, month] = await Promise.all([
      StoreOrder.aggregate([
        { $match: { storeUserId, status: { $in: ['pending', 'priced', 'preparing'] } } },
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
      StoreOrder.countDocuments({ storeUserId, ...withDriver }),
      StoreOrder.countDocuments({ storeUserId, ...pickupOpen }),
      StoreOrder.countDocuments({ storeUserId, ...ownOpen }),
      StoreOrder.aggregate([
        { $match: {
          storeUserId,
          agreedAt: { $gte: today.from, $lt: today.to },
          ...SOLD_STORE_ORDER,
        } },
        { $group: { _id: null, n: { $sum: 1 }, sales: { $sum: { $ifNull: ['$goodsPrice', 0] } } } },
      ]),
      // This month too, and its items ordered most (owner 2026-12-15).
      storeCart.monthFigures(storeUserId, reportPeriod('month')),
    ]);
    const count = (status) => counts.find((row) => row._id === status)?.n || 0;
    return res.json({
      orders: await withCustomers(rows, { legacyStoreApp }),
      counts: {
        pending: count('pending'),
        priced: count('priced'),
        preparing: count('preparing'),
        withDriver: withDriverCount,
        pickup: pickupCount,
        ownDelivery: ownCount,
        todayOrders: todayRows[0]?.n || 0,
        todaySales: Math.round((todayRows[0]?.sales || 0) * 100) / 100,
        monthOrders: month.monthOrders,
        monthSales: month.monthSales,
      },
      topItems: month.topItems,
      // The owner's times now: the choices of «وقت التحضير», and the minutes
      // a new order and a new price wait for their answer.
      times: await storeOrderTimes(),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «مبيعاتي» (the owner, 2026-12-18): today, this month and last month in
// Palestine time: orders, sales (the agreed goods prices, without delivery),
// the ones that did not go through, and the items ordered most.
router.get('/store/sales', requireRole('store'), async (req, res) => {
  try {
    const storeUserId = new mongoose.Types.ObjectId(req.userId);
    const now = new Date();
    const [today, month, lastMonth] = await Promise.all([
      storeCart.salesFigures(storeUserId, reportPeriod('today', now)),
      storeCart.salesFigures(storeUserId, reportPeriod('month', now)),
      storeCart.salesFigures(storeUserId, lastMonthPeriod(now)),
    ]);
    return res.json({ today, month, lastMonth });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

/**
 * «بوصّلها أنا» sent with a price ({ ownDelivery: true, storeDeliveryFee }):
 * the fee when the store may deliver this order itself, null when it was
 * not asked for, or undefined once it answered why not.
 */
async function ownDeliveryOf(req, res) {
  if (req.body?.ownDelivery !== true) return null;
  const fee = storePickup.storeDeliveryFeeInput(req.body?.storeDeliveryFee);
  if (fee.error) {
    res.status(400).json({ error: fee.error, code: 'INVALID_STORE_DELIVERY_FEE' });
    return undefined;
  }
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(404).json(NOT_FOUND);
    return undefined;
  }
  const storeOrder = await StoreOrder.findOne({ _id: req.params.id, storeUserId: req.userId })
    .select('storeId fulfillment storeDeliveryOk').lean();
  if (!storeOrder) {
    res.status(404).json(NOT_FOUND);
    return undefined;
  }
  const store = await Store.findById(storeOrder.storeId).select('ownDeliveryApp').lean();
  if (!await storePickup.ownDeliveryAvailableFor(store, storeOrder)) {
    res.status(409).json({
      error: 'ما بتقدر توصّل هالطلب بنفسك: اختار «سائق سويفورا».',
      code: 'OWN_DELIVERY_UNAVAILABLE',
    });
    return undefined;
  }
  return fee.value;
}

router.put('/store/:id/price', requireRole('store'), async (req, res) => {
  try {
    const goodsPrice = storeOrders.goodsPriceOf(req.body?.goodsPrice);
    if (goodsPrice === null) {
      return res.status(400).json({
        error: `اكتب ثمن البضاعة بالشيكل (أكبر من 0 وحتى ${storeOrders.MAX_GOODS_PRICE}).`,
        code: 'INVALID_GOODS_PRICE',
      });
    }
    const prepMinutes = await prepMinutesOf(req.body?.prepMinutes);
    if (prepMinutes === undefined) return badPrepMinutes(res);
    const own = await ownDeliveryOf(req, res);
    if (own === undefined) return undefined;
    const updated = await storeOrders.priceStoreOrder({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      goodsPrice,
      prepMinutes,
      storeDeliveryFee: own,
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.put('/store/:id/refuse', requireRole('store'), async (req, res) => {
  try {
    const reason = optionalBoundedTrimmedString(req.body?.reason, storeOrders.MAX_REFUSE_REASON);
    if (reason === null) {
      return res.status(400).json({
        error: `السبب ${storeOrders.MAX_REFUSE_REASON} حرفاً على الأكثر.`,
        code: 'INVALID_REASON',
      });
    }
    const updated = await storeOrders.refuseStoreOrder({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      reason: reason || '',
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The store cannot finish an order it is preparing: it cancels it and
// says why (required, the customer reads it).
router.put('/store/:id/cancel', requireRole('store'), async (req, res) => {
  try {
    const reason = boundedTrimmedString(req.body?.reason, storeOrders.MAX_REFUSE_REASON);
    if (!reason || reason.length < 3) {
      return res.status(400).json({
        error: `اكتب سبب الإلغاء للزبون (من 3 إلى ${storeOrders.MAX_REFUSE_REASON} حرف).`,
        code: 'INVALID_REASON',
      });
    }
    const updated = await storeOrders.storeCancelStoreOrder({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      reason,
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// An order from the store's list: the store confirms it (owner 2026-12-15),
// at its total or less ([goodsPrice]: the discount it chose). [seenTotal]:
// the total on its screen.
router.put('/store/:id/confirm', requireRole('store'), async (req, res) => {
  try {
    const goodsPrice = storeOrders.goodsPriceOf(req.body?.goodsPrice);
    if (goodsPrice === null) {
      return res.status(400).json({ error: 'اكتب المبلغ بالشيكل.', code: 'INVALID_GOODS_PRICE' });
    }
    const seenTotal = req.body?.seenTotal == null ? null : storeOrders.goodsPriceOf(req.body.seenTotal);
    const prepMinutes = await prepMinutesOf(req.body?.prepMinutes);
    if (prepMinutes === undefined) return badPrepMinutes(res);
    const own = await ownDeliveryOf(req, res);
    if (own === undefined) return undefined;
    const updated = await storeCart.confirmCartOrder({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      goodsPrice,
      seenTotal,
      prepMinutes,
      storeDeliveryFee: own,
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    if (storeCart.sendCartError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

// «تعديل الطلب» before confirming: [keep] the lines it keeps ({ index,
// quantity }), [add] items from its list (as a cart). The customer is told.
router.put('/store/:id/items', requireRole('store'), async (req, res) => {
  try {
    const seenTotal = req.body?.seenTotal == null ? null : storeOrders.goodsPriceOf(req.body.seenTotal);
    const updated = await storeCart.editCartOrder({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      keep: req.body?.keep,
      add: req.body?.add,
      seenTotal,
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    if (storeCart.sendCartError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

// The store changes its price, until it presses "جاهز للتسليم" (the owner,
// 2026-12-08): before the customer agreed it replaces the old one, after
// it waits for the customer's yes. [note] says what changed ("٢ بيبسي").
router.put('/store/:id/price-change', requireRole('store'), async (req, res) => {
  try {
    const goodsPrice = storeOrders.goodsPriceOf(req.body?.goodsPrice);
    if (goodsPrice === null) {
      return res.status(400).json({
        error: `اكتب ثمن البضاعة بالشيكل (أكبر من 0 وحتى ${storeOrders.MAX_GOODS_PRICE}).`,
        code: 'INVALID_GOODS_PRICE',
      });
    }
    const note = optionalBoundedTrimmedString(req.body?.note, storeOrders.MAX_PRICE_NOTE);
    if (note === null) {
      return res.status(400).json({
        error: `السبب ${storeOrders.MAX_PRICE_NOTE} حرفاً على الأكثر.`,
        code: 'INVALID_PRICE_NOTE',
      });
    }
    const updated = await storeOrders.changeStoreOrderPrice({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      goodsPrice,
      note: note || '',
    });
    if (updated?.samePrice) {
      return res.status(400).json({ error: 'هذا هو السعر الحالي. اكتب السعر الجديد.', code: 'SAME_GOODS_PRICE' });
    }
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The app that knows «استلام من المحل» sends { pickup: true }; one from
// before it sends nothing, and cannot make a pickup ready: it would say
// "sent to the drivers" (services/storePickup.js).
// The same for «بوصّلها أنا» with { ownDelivery: true }.
router.put('/store/:id/ready', requireRole('store'), async (req, res) => {
  try {
    const pickupApp = req.body?.pickup === true;
    const ownDeliveryApp = req.body?.ownDelivery === true;
    // A «جاهز» from a build that does not send the flag: an old app is in
    // use on this phone. For any order, before anything else.
    if (!pickupApp) await storePickup.noteStoreApp(req, { capable: false });
    if (!ownDeliveryApp) await storePickup.noteStoreApp(req, { capable: false, field: 'ownDeliveryApp' });
    const result = await storeOrders.markStoreOrderReady({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      pickupApp,
      ownDeliveryApp,
    });
    if (result?.ownDeliveryAppRequired) {
      return res.status(409).json({
        error: 'هذا الطلب «بوصّلها أنا»: إنت بتوصّله بنفسك. حدّث التطبيق لآخر نسخة لتكمله.',
        code: 'OWN_DELIVERY_APP_UPDATE_REQUIRED',
      });
    }
    if (result?.priceChangePending) {
      return res.status(409).json({
        error: `الزبون لم يرد بعد على السعر الجديد. انتظر موافقته أو رفضه (${result.atMost} على الأكثر).`,
        code: 'PRICE_CHANGE_PENDING',
      });
    }
    if (result?.pickupAppRequired) {
      // The team is told, once per order: this pickup cannot be finished on
      // that phone.
      await storePickupFlow.alertPickupOnOldApp(req.params.id);
      return res.status(409).json({
        error: 'هذا الطلب «استلام من المحل»: الزبون سيأتي لاستلامه بنفسه. حدّث التطبيق لآخر نسخة لتكمله.',
        code: 'PICKUP_APP_UPDATE_REQUIRED',
      });
    }
    if (!result) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([result.storeOrder]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «تم التسليم» on a ready «استلام من المحل» (or on the store's own
// delivery): the customer took the order and paid the store. No code from
// the customer; final.
router.put('/store/:id/picked-up', requireRole('store'), async (req, res) => {
  try {
    const updated = await storePickupFlow.handOverPickup({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «الزبون ما إجا» on a ready «استلام من المحل», from an hour after it was
// ready (the server's clock): the order is cancelled, nothing is charged.
// «الزبون ما استلم» on the store's own delivery: at once, and the team
// decides about the customer's insurance (services/storePickupFlow.js).
router.put('/store/:id/no-show', requireRole('store'), async (req, res) => {
  try {
    const updated = await storePickupFlow.pickupNoShow({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
    });
    if (updated?.tooEarly) {
      return res.status(409).json({
        error: 'يمكنك الضغط على «الزبون ما إجا» بعد ساعة من جاهزية الطلب.',
        code: 'PICKUP_NO_SHOW_TOO_EARLY',
        allowedAt: updated.allowedAt,
      });
    }
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The store got back the goods a driver could not deliver after picking
// them up (and paid the driver back the goods price): the order is closed.
// The app that knows return codes sends { codes: true }; one from before
// them sends nothing and may still close a return that has a code (see
// confirmGoodsReturned).
router.put('/store/:id/returned', requireRole('store'), async (req, res) => {
  try {
    const oldStoreApp = !(req.body && typeof req.body === 'object' && req.body.codes === true);
    const updated = await storeHandover.confirmGoodsReturned({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
      oldStoreApp,
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    // A return with a code is confirmed by the driver typing it.
    if (err instanceof storeHandover.HandoverError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return sendInternalServerError(res, err);
  }
});

// «رفض الاسترجاع»: the store will not take the goods back; they stay
// with the driver (services/storeReturns.js).
router.put('/store/:id/refuse-return', requireRole('store'), async (req, res) => {
  try {
    const updated = await storeReturns.refuseReturn({
      io: req.app.get('io'),
      storeUserId: req.userId,
      storeOrderId: req.params.id,
    });
    if (!updated) return answerMissing(res, { storeUserId: req.userId, id: req.params.id });
    return res.json({ order: (await withCustomers([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// ------------------------------------------------------------------
// The customer's side
// ------------------------------------------------------------------

// A new order from an open store: what the customer wants (free text), the
// number the driver will call and where to deliver. A customer who has not
// chosen their place yet (a Google sign-up) sends it once, as for orders.
// [fulfillment] 'pickup' («استلام من المحل», services/storePickup.js): the
// customer takes it at the store, so no address and no place are asked.
router.post('/', requireRole('customer'), orderCreateLimiter, orderCreateIpLimiter, async (req, res) => {
  const invalid = (error, code) => res.status(400).json({ error, code });
  try {
    const storeId = typeof req.body?.storeId === 'string' ? req.body.storeId : '';
    if (!mongoose.isValidObjectId(storeId)) return invalid('المتجر غير موجود.', 'STORE_NOT_FOUND');
    // Absent (older apps) or 'delivery': a delivery.
    const rawFulfillment = req.body?.fulfillment;
    if (rawFulfillment !== undefined && rawFulfillment !== null
        && rawFulfillment !== 'delivery' && rawFulfillment !== 'pickup') {
      return invalid('طريقة استلام الطلب غير صحيحة.', 'INVALID_FULFILLMENT');
    }
    const pickup = rawFulfillment === 'pickup';
    // The customer's app can show a store's own delivery («بوصّلها أنا»).
    const storeDeliveryOk = !pickup && req.body?.storeDeliveryOk === true;

    // From the store's list (owner 2026-12-15): [items] instead of free text.
    const isCart = Array.isArray(req.body?.items);
    let cartNote = '';
    if (isCart) {
      try {
        cartNote = storeCart.cartNoteOf(req.body?.note);
      } catch (error) {
        if (storeCart.sendCartError(res, error)) return undefined;
        throw error;
      }
    }
    const description = isCart ? 'cart' : boundedTrimmedString(req.body?.description, storeOrders.MAX_DESCRIPTION);
    if (!description) {
      return typeof req.body?.description === 'string' && req.body.description.trim()
        ? invalid(`الطلب أطول من ${storeOrders.MAX_DESCRIPTION} حرف.`, 'DESCRIPTION_TOO_LONG')
        : invalid('اكتب ما تريد طلبه من المتجر.', 'DESCRIPTION_REQUIRED');
    }
    const phone = typeof req.body?.phone === 'string' ? normalizePhoneNumber(req.body.phone) : '';
    if (!isValidPhoneNumber(phone)) return invalid(INVALID_PHONE_MESSAGE, 'INVALID_PHONE');
    // A pickup has no delivery address: whatever was sent is not read.
    const location = pickup
      ? storePickup.PICKUP_LOCATION_TEXT
      : boundedTrimmedString(req.body?.location, storeOrders.MAX_LOCATION);
    if (!location) {
      return typeof req.body?.location === 'string' && req.body.location.trim()
        ? invalid(`العنوان أطول من ${storeOrders.MAX_LOCATION} حرف.`, 'LOCATION_TOO_LONG')
        : invalid('اكتب عنوان التوصيل.', 'LOCATION_REQUIRED');
    }
    const chosenGovernorate = optionalBoundedTrimmedString(req.body?.governorate, 100);
    const sentArea = optionalBoundedTrimmedString(req.body?.area, 100);
    const chosenArea = sentArea === null ? null : canonicalArea(chosenGovernorate, sentArea);
    if (chosenGovernorate === null || chosenArea === null) return invalid('بيانات الطلب غير صالحة.', 'INVALID_ORDER_INPUT');
    const dropoff = pickup ? undefined : dropoffPoint(req.body?.dropoff);
    if (dropoff === null) {
      return invalid('موقع التسليم على الخريطة غير صالح. اختر المكان داخل فلسطين.', 'INVALID_DROPOFF');
    }

    const customer = await User.findById(req.userId);
    if (!customer) return res.status(404).json({ error: 'User not found' });
    if (customer.status === 'blocked' || customer.deleted) {
      return res.status(403).json({ error: 'تم تجميد حسابك. يرجى التواصل مع الدعم.' });
    }

    const clientRequestId = clientRequestIdOf(req.body?.requestId);
    if (clientRequestId) {
      const existing = await StoreOrder.findOne({ customerId: req.userId, clientRequestId }).lean();
      if (existing) return res.status(200).json({ order: (await withStores([existing]))[0] });
    }

    // The owner asked for a new acceptance of the terms.
    const notAccepted = await consentRefusal(req);
    if (notAccepted) return res.status(notAccepted.status).json(notAccepted.body);

    const store = await Store.findById(storeId).lean();
    // «حساب عرض» (services/demoKits.js): a kit's customer orders only from
    // its kit's store, and a real customer never from a kit's store.
    const owner = store
      ? await User.findOne({
        _id: store.userId, status: 'active', deleted: { $ne: true }, demoKitId: req.authUser?.demoKitId || null,
      }).select('_id').lean()
      : null;
    // Stopped by the owner: the stores, new orders, or a place of this one.
    const refused = await newOrderRefusal({
      fromStore: true,
      places: [
        { governorate: customer.governorate || chosenGovernorate, area: customer.area || chosenArea },
        owner && { governorate: store.governorate, area: store.area },
      ],
      points: [dropoff],
    });
    if (refused) return res.status(refused.status).json(refused.body);

    // Closed too while its owner did not accept the new terms.
    const waitsForTerms = Boolean(store) && (await storesWaiting()).has(String(store.userId));

    // Answers when the store cannot take the order; true when it did.
    const storeRefused = () => {
      if (!store || !owner) {
        res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
        return true;
      }
      if (store.open !== true || store.billing?.frozenAt || waitsForTerms) {
        res.status(409).json({ error: 'المتجر مغلق الآن ولا يستقبل طلبات.', code: 'STORE_CLOSED' });
        return true;
      }
      return false;
    };
    // A pickup: the store and whether it offers pickup, before the debt (a
    // customer must not agree to a debt part for a way that is not there).
    if (pickup) {
      if (storeRefused()) return undefined;
      if (!await storePickup.pickupAvailableFor(store)) {
        return res.status(409).json({
          error: 'هذا المتجر لا يوفّر الاستلام من المحل الآن. اختر التوصيل وأرسل الطلب من جديد.',
          code: 'PICKUP_UNAVAILABLE',
        });
      }
    }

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

    // A delivery is answered about its debt first, as always.
    if (!pickup && storeRefused()) return undefined;
    // One open order per store (the owner, 2026-12-08): a forgotten item
    // goes in that order's chat, and one driver brings it all.
    const open = await storeOrders.openStoreOrderOf(req.userId, store._id, { io: req.app.get('io') });
    if (open) {
      return res.status(409).json({
        error: storePickup.isPickup(open)
          ? 'لديك طلب مفتوح من هذا المتجر بانتظار استلامك. إن نسيت شيئاً فاكتبه للمتجر في محادثة الطلب، ويمكنك الطلب من جديد بعد استلامه.'
          : 'لديك طلب مفتوح من هذا المتجر. إن نسيت شيئاً فاكتبه للمتجر في محادثة الطلب، ويمكنك الطلب من جديد بعد توصيله.',
        code: 'STORE_ORDER_OPEN',
        storeOrderId: String(open._id),
      });
    }

    // The cart priced from the store's list now; a total other than the
    // one on the customer's screen ([seenTotal]) is not ordered: the app
    // shows the new prices.
    let cart = null;
    if (isCart) {
      try {
        const lines = await storeCart.linesFromCart(store._id, req.body.items);
        const total = storeCart.totalOf(lines);
        const seenTotal = req.body?.seenTotal == null ? null : storeOrders.goodsPriceOf(req.body.seenTotal);
        if (seenTotal !== null && seenTotal !== total) {
          return res.status(409).json({
            error: 'تغيّرت أسعار بعض الأصناف. راجع السلة وأرسلها من جديد.',
            code: 'PRICES_CHANGED',
            total,
          });
        }
        cart = { lines, total };
      } catch (error) {
        if (storeCart.sendCartError(res, error)) return undefined;
        throw error;
      }
    }

    // The customer's place: the drivers who deliver it are chosen by it. A
    // pickup has no driver: the place is saved when sent, never asked for.
    if (!String(customer.area || '').trim()) {
      const placeSent = Boolean(chosenGovernorate) && isValidAreaForGovernorate(chosenGovernorate, chosenArea);
      if (!placeSent && !pickup) {
        return invalid('اختر المحافظة والمدينة أو القرية.', 'LOCATION_REQUIRED_PLACE');
      }
      if (placeSent) {
        customer.governorate = canonicalGovernorate(chosenGovernorate) || chosenGovernorate;
        customer.area = chosenArea;
      }
    }
    const hasPhone = Array.isArray(customer.phoneNumbers) && customer.phoneNumbers.some((entry) => entry?.number);
    // It becomes the account's number, or is refused when another account
    // has it (as for a normal order in routes/orders.js).
    if (!hasPhone && !await claimFirstPhone(customer, phone)) {
      return res.status(409).json(FIRST_PHONE_IN_USE);
    }
    if (customer.isModified()) await customer.save();

    const { storeMinutes } = await storeOrderTimes();
    let created;
    try {
      created = await StoreOrder.create({
        storeId: store._id,
        storeUserId: store.userId,
        customerId: req.userId,
        debtCharge,
        storeAnswerMinutes: storeMinutes,
        description: cart ? storeCart.describeCart(cart.lines, cartNote) : description,
        ...(cart ? {
          kind: 'cart',
          items: cart.lines,
          cartNote,
          listTotal: cart.total,
          customerTotal: cart.total,
        } : {}),
        phone,
        fulfillment: pickup ? 'pickup' : 'delivery',
        ...(storeDeliveryOk ? { storeDeliveryOk: true } : {}),
        location,
        dropoff: pickup ? null : (dropoff || null),
        clientRequestId,
      });
    } catch (error) {
      if (error?.code === 11000 && clientRequestId) {
        const existing = await StoreOrder.findOne({ customerId: req.userId, clientRequestId }).lean();
        if (existing) return res.status(200).json({ order: (await withStores([existing]))[0] });
      }
      throw error;
    }

    const io = req.app.get('io');
    storeOrders.emitChanged(io, created, { isNew: true });
    const notice = pickup
      ? (cart ? 'store_new_order_list_pickup' : 'store_new_order_pickup')
      : (cart ? 'store_new_order_list' : 'store_new_order');
    const parts = { المبلغ: cart ? storeOrders.priceText(cart.total) : '', الطلبية: created.description };
    storeOrders.notify(io, {
      userId: store.userId,
      storeOrder: created,
      type: 'store_new_order',
      notice,
      parts,
    });
    // Again every 15 seconds until the store opens it (services/orderRings.js).
    orderRings.startNoticeRings({
      kind: 'store_order', refId: created._id, userIds: [store.userId], notice, parts,
    }).catch((err) => console.error('Store order rings failed to start:', String(err?.message || err).split('\n')[0]));
    return res.status(201).json({ order: (await withStores([created.toObject()]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The customer's store orders: those still with the store (a ready pickup
// waiting for the customer too), then the latest others (30 in all).
router.get('/', requireRole('customer'), async (req, res) => {
  try {
    const rows = await StoreOrder.find({ customerId: req.userId })
      .sort({ createdAt: -1 })
      .limit(RECENT_LIMIT)
      .lean();
    const active = { pending: 0, priced: 1, preparing: 2 };
    rows.sort((a, b) => {
      const rank = (row) => (row.status in active
        || (row.status === 'ready' && storePickup.closedByStore(row) && !row.deliveryClosedAt) ? 0 : 1);
      return rank(a) - rank(b) || b.createdAt - a.createdAt;
    });
    return res.json({ orders: await withStores(rows) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.get('/:id', requireRole('customer'), async (req, res) => {
  try {
    const row = await StoreOrder.findOne({ _id: req.params.id, customerId: req.userId }).lean();
    if (!row) return res.status(404).json(NOT_FOUND);
    return res.json({ order: (await withStores([row]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

/** The price the app showed (sent by newer apps); null when not sent. */
function seenPriceOf(body) {
  if (body?.goodsPrice === undefined || body?.goodsPrice === null) return null;
  const price = Number(body.goodsPrice);
  return Number.isFinite(price) ? price : NaN;
}

/** The store changed the price after the one the customer saw. */
async function priceChangedReply(res, order) {
  return res.status(409).json({
    error: 'غيّر المتجر السعر. راجع السعر الجديد قبل الموافقة.',
    code: 'PRICE_CHANGED',
    order: (await withStores([order]))[0],
  });
}

router.put('/:id/agree', requireRole('customer'), async (req, res) => {
  try {
    const seenPrice = seenPriceOf(req.body);
    if (Number.isNaN(seenPrice)) return res.status(400).json({ error: 'Invalid price' });
    const updated = await storeOrders.agreeToStoreOrder({
      io: req.app.get('io'),
      customerId: req.userId,
      storeOrderId: req.params.id,
      seenPrice,
    });
    if (!updated) return answerMissing(res, { customerId: req.userId, id: req.params.id });
    if (updated.priceChanged) return priceChangedReply(res, updated.order);
    return res.json({ order: (await withStores([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The customer answers the store's new price (written after they agreed):
// accept takes it, refuse keeps the agreed one (older apps), cancel ends
// the order.
for (const [path, accept] of [['accept', true], ['refuse', false]]) {
  router.put(`/:id/price-change/${path}`, requireRole('customer'), async (req, res) => {
    try {
      const seenPrice = seenPriceOf(req.body);
      if (Number.isNaN(seenPrice)) return res.status(400).json({ error: 'Invalid price' });
      const updated = await storeOrders.answerStoreOrderPriceChange({
        io: req.app.get('io'),
        customerId: req.userId,
        storeOrderId: req.params.id,
        accept,
        seenPrice,
      });
      if (!updated) return answerMissing(res, { customerId: req.userId, id: req.params.id });
      if (updated.priceChanged) return priceChangedReply(res, updated.order);
      return res.json({ order: (await withStores([updated]))[0] });
    } catch (err) {
      return sendInternalServerError(res, err);
    }
  });
}

router.put('/:id/price-change/cancel', requireRole('customer'), async (req, res) => {
  try {
    const updated = await storeOrders.cancelStoreOrderOverPriceChange({
      io: req.app.get('io'),
      customerId: req.userId,
      storeOrderId: req.params.id,
    });
    if (!updated) return answerMissing(res, { customerId: req.userId, id: req.params.id });
    return res.json({ order: (await withStores([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.put('/:id/cancel', requireRole('customer'), async (req, res) => {
  try {
    const updated = await storeOrders.cancelStoreOrder({
      io: req.app.get('io'),
      customerId: req.userId,
      storeOrderId: req.params.id,
    });
    if (!updated) return answerMissing(res, { customerId: req.userId, id: req.params.id });
    return res.json({ order: (await withStores([updated]))[0] });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «عدّل الطلب» (the owner, 2026-12-20): until the store answers (still
// «pending»), the customer changes the order: a written order's words, or
// a list order's lines as the store edits them ([keep] { index, quantity },
// [add] from its list). The store is told; its answer then goes by the new
// order.
router.put('/:id/content', requireRole('customer'), refuseWhenOff('orderEdit'), async (req, res) => {
  const notEditable = () => res.status(409).json({
    error: 'المتجر ردّ على طلبك، فما عاد بتقدر تعدّله. إذا في غلط ألغِه واطلب من جديد.',
    code: 'ORDER_NOT_EDITABLE',
  });
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return answerMissing(res, { customerId: req.userId, id: req.params.id });
    const io = req.app.get('io');
    await storeOrders.expireStoreOrders({ io, match: { _id: req.params.id } });
    const current = await StoreOrder.findOne({ _id: req.params.id, customerId: req.userId }).lean();
    if (!current) return answerMissing(res, { customerId: req.userId, id: req.params.id });
    if (current.status !== 'pending') return notEditable();

    let updated;
    if (current.kind === 'cart') {
      const seenTotal = req.body?.seenTotal == null ? null : storeOrders.goodsPriceOf(req.body.seenTotal);
      updated = await storeCart.editCartOrder({
        io,
        customerId: req.userId,
        storeOrderId: current._id,
        keep: req.body?.keep,
        add: req.body?.add,
        seenTotal,
        note: req.body?.note,
      });
    } else {
      const description = boundedTrimmedString(req.body?.description, storeOrders.MAX_DESCRIPTION);
      if (!description) {
        return res.status(400).json({
          error: typeof req.body?.description === 'string' && req.body.description.trim()
            ? `الطلب أطول من ${storeOrders.MAX_DESCRIPTION} حرف.`
            : 'اكتب شو بدك من المتجر.',
          code: 'DESCRIPTION_REQUIRED',
        });
      }
      updated = await StoreOrder.findOneAndUpdate(
        { _id: current._id, customerId: req.userId, status: 'pending' },
        { $set: { description, customerEditedAt: new Date() } },
        { returnDocument: 'after' },
      ).lean();
      if (updated) {
        storeOrders.emitChanged(io, updated);
        storeOrders.notify(io, {
          userId: updated.storeUserId,
          storeOrder: updated,
          type: 'store_order_customer_edited',
          notice: 'store_order_customer_edited',
          parts: { الطلبية: description },
        });
      }
    }
    if (!updated) return notEditable();
    return res.json({ order: (await withStores([updated]))[0] });
  } catch (err) {
    if (storeCart.sendCartError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

// The customer rates the store: 1-5 stars and an optional comment, once
// the order is ready (also after delivery); once per order.
router.post('/:id/rating', requireRole('customer'), refuseStopped('rating'), refuseWhenOff('ratings'), async (req, res) => {
  try {
    await storeRatings.rateStore({
      io: req.app.get('io'),
      customerId: req.userId,
      storeOrderId: req.params.id,
      rating: req.body?.rating,
      comment: req.body?.comment,
    });
    const row = await StoreOrder.findById(req.params.id).lean();
    return res.status(201).json({ order: (await withStores([row]))[0] });
  } catch (err) {
    if (err instanceof storeRatings.StoreRatingError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return sendInternalServerError(res, err);
  }
});

/** 404 when the order is not this account's, 409 when it moved on. */
async function answerMissing(res, { id, customerId, storeUserId }) {
  const owner = customerId ? { customerId } : { storeUserId };
  const exists = await StoreOrder.exists({ _id: id, ...owner });
  return exists ? res.status(409).json(MOVED_ON) : res.status(404).json(NOT_FOUND);
}

module.exports = router;
