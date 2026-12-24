// «شيل السائق» and «عيّن سائق» in the dashboard's order window.
//
//  * Taking a driver off, before he picked the goods up: the order is open
//    again exactly as when the customer takes an acceptance back
//    (orderLifecycle.revokeAcceptanceTransaction: the price, commission and
//    his hold are gone), and he does not get this order again by himself.
//    Not a "cannot deliver" of his (deliveryReturns.js): it does not count
//    against him and the customer is not asked whether the order arrived.
//  * Giving the order to a driver, with none or in place of one: an offer in
//    his name is made and accepted in the same transaction, so the order is
//    what it would be had he offered and the customer accepted.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const User = require('../models/User');
const RejectedOrder = require('../models/RejectedOrder');
const AccountActivity = require('../models/AccountActivity');
const lifecycle = require('./orderLifecycle');
const storeBatch = require('./storeBatch');
const codeRequired = require('./codeRequired');
const { executeTransaction } = require('./transaction');
const { recordActivity } = require('./accountActivity');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { announceOrderToDrivers } = require('./orderAnnouncement');
const { storeDeliveryEvent } = require('./storeHandover');
const { notifyLeftOut } = require('./acceptanceNotices');
const { getCommissionConfig, getPlanSettings } = require('./commissionSettings');
const { feeForOrder } = require('./insurance');
const { MAX_OFFER_PRICE, offerPricing } = require('./offerPricing');
const { canProviderSeeOrder, orderResponderFilter, sameKit } = require('./orderVisibility');
const { isForbidden } = require('./outsideRule');
const { vehicleAllows, VEHICLE_TYPE_LABELS } = require('./vehicleMatch');
const { SEEN_WINDOW_MS } = require('./driverPresence');
const { dayText, licenceExpired } = require('./driverLicence');
const { papersFrozen } = require('./driverStops');
const { reachableDriversFilter } = require('./driverReach');
const { reasonTextsForAdmin } = require('./moneyVisibility');
const { findAccounts } = require('./accountSearch');
const { arabicAreaName } = require('./locationCatalog');
const { governorateKey } = require('./registrationLocation');
const { primaryPhoneOf } = require('./phoneNumbers');
const { OrderActionError, saveOrderEvent } = require('./orderEvents');
const { priceChangeDropped } = require('./orderPriceHistory');
const { minutesFrom, orderTimes } = require('./orderTimes');

const DRIVERS_SHOWN = 15;
const MAX_MINUTES = 1440;
const OPEN_STATUSES = lifecycle.ACCEPTABLE_ORDER_STATUSES;

const priceText = (value) => Number(value).toFixed(2);

/** " «what the order is for»", or nothing. */
function what(order) {
  return order.description ? ` «${String(order.description).replace(/\s+/g, ' ').slice(0, 80)}»` : '';
}

function movedOn() {
  return new OrderActionError(409, 'ORDER_CHANGED', 'تغيّر الطلب للتو. حدّثنا النافذة: شوف حالته وجرّب مرة ثانية.');
}

/** Refuses an order whose driver can no longer be changed. */
function assertChangeable(order) {
  if (!order) throw new OrderActionError(404, 'ORDER_NOT_FOUND', 'الطلب غير موجود');
  if (order.status === 'fulfilling') {
    throw new OrderActionError(
      409,
      'GOODS_WITH_DRIVER',
      'السائق استلم الطلب وبلّش التوصيل، فالأغراض معه وما بينفع تغيّر السائق. احكِ معه، أو الغِ الطلب أو كمّله.',
    );
  }
  if (order.status !== 'accepted' && !OPEN_STATUSES.includes(order.status)) {
    throw new OrderActionError(409, 'ORDER_CLOSED', 'الطلب خلص (مكتمل أو ملغي أو منتهي)، فما بينفع تغيّر سائقه.');
  }
}

/**
 * What stands between [driver] and [order]: `blockers` the team cannot go
 * past, and `warnings` it can ({ code, text } each).
 */
async function driverFit(order, driver, { session = null, now = new Date() } = {}) {
  const blockers = [];
  const warnings = [];
  const block = (code, text) => blockers.push({ code, text });
  const warn = (code, text) => warnings.push({ code, text });

  if (driver.deleted === true || driver.status !== 'active') block('NOT_ACTIVE', 'حسابه مجمّد أو مش مفعّل');
  if (driver.commissionBilling?.frozenAt) block('FROZEN', 'خدمته مجمّدة لأنه ما دفع المستحق عليه');
  if (licenceExpired(driver, now)) block('LICENCE_EXPIRED', `رخصته خلصت يوم ${dayText(driver.licenseExpiresOn)}. سجّل تاريخ الرخصة الجديدة بملفه أول`);
  if (papersFrozen(driver)) block('PAPERS_MISSING', 'ناقصه وثائق مطلوبة وخلص موعدها. ارفعوها بملفه أو غيّروا موعدها أول');
  if (!sameKit(driver, order)) block('OTHER_KIT', 'حساب العرض إله طلباته وسائقه بس');
  if (!vehicleAllows(driver.vehicleType, order)) block('WRONG_VEHICLE', 'مركبته مش من النوع اللي طلبه الزبون');

  // An app that knows several orders of one store at once said so on its
  // last offer (services/storeBatch.js).
  const lastOffer = await Offer.findOne({ providerId: driver._id })
    .sort({ createdAt: -1 }).select('multiOrder').session(session).lean();
  const multiOrder = lastOffer?.multiOrder === true;
  if (driver.blockedUntil && new Date(driver.blockedUntil) > now) {
    const batch = multiOrder ? await storeBatch.joinableBatch(driver._id, order, session) : null;
    if (!batch) block('BUSY', 'معه طلب ثاني هلأ');
  }
  if (await codeRequired.mustUpdateFirst(driver._id, { now })) {
    block('OLD_APP', 'تطبيقه قديم وما فيه خانة رمز الاستلام. لازم يحدّثه أول');
  }

  if (driver.isAvailable === false) warn('UNAVAILABLE', 'مسكّر استقبال الطلبات');
  if (!driver.lastSeenAt || now - new Date(driver.lastSeenAt) > SEEN_WINDOW_MS) {
    warn('NOT_SEEN', 'ما فتح التطبيق من أكثر من 24 ساعة');
  }
  // Its area only: the vehicle and the kit were looked at above.
  if (!canProviderSeeOrder({ ...driver, vehicleType: '' }, order) && sameKit(driver, order)) {
    warn('OUT_OF_AREA', 'الطلب برّا منطقة شغله');
  }
  if (isForbidden(driver) && governorateKey(driver) !== governorateKey(order)) {
    const reason = driver.outsideBan.reason;
    warn('OUTSIDE_FORBIDDEN', `ممنوع يشتغل برّا محافظته${reason ? `: ${reason}` : ''}`);
  }
  if (Array.isArray(driver.serviceTypes) && driver.serviceTypes.length > 0 && !driver.serviceTypes.includes(order.type)) {
    warn('OTHER_SERVICE', 'ما بيشتغل بهالنوع من الطلبات حسب ملفه');
  }
  const refused = await RejectedOrder.findOne({ providerId: driver._id, orderId: order._id, ...lifecycle.BLOCKING_REJECTION })
    .select('reason').session(session).lean();
  if (refused) {
    warn('REFUSED_BEFORE', refused.reason === 'released_by_team' ? 'شلتوه عن هالطلب قبل هيك' : 'رفض هالطلب قبل هيك');
  }
  return { blockers, warnings, multiOrder };
}

/** The last price a driver was accepted at on this order, or null. */
async function lastAcceptedPrice(order) {
  if (order.status === 'accepted' && Number(order.price) > 0) return Number(order.price);
  const last = await AccountActivity.findOne({ orderId: order._id, type: 'offer_accepted' })
    .sort({ at: -1 }).select('amount').lean();
  return Number(last?.amount) > 0 ? Number(last.amount) : null;
}

/**
 * The drivers to choose from: those found by [q] (name, phone or ID), or,
 * with nothing typed, the ones who can take the order now. [adminUser]: who asks.
 */
async function driversForOrder({ orderId, q = '', adminUser = null }) {
  const order = await Order.findById(orderId).lean();
  assertChangeable(order);
  const scope = { role: 'provider', deleted: { $ne: true }, demoKitId: order.demoKitId || null };
  let found;
  let more = false;
  if (String(q).trim()) {
    ({ accounts: found, more } = await findAccounts(User, scope, q, { limit: DRIVERS_SHOWN }));
  } else {
    found = await User.find({
      ...reachableDriversFilter(new Date(), [orderResponderFilter({ ...order, sentWider: true })]),
      ...scope,
    }).sort({ lastSeenAt: -1 }).limit(DRIVERS_SHOWN).lean();
  }
  const current = order.status === 'accepted' ? String(order.providerId || '') : '';
  const drivers = await Promise.all(found
    .filter((driver) => String(driver._id) !== current)
    .map(async (driver) => {
      const { blockers, warnings } = await driverFit(order, driver);
      return {
        id: String(driver._id),
        name: driver.fullName || driver.name || '',
        publicId: driver.publicId || '',
        phone: primaryPhoneOf(driver),
        area: await arabicAreaName(driver.area, { governorate: governorateKey(driver) }),
        vehicle: VEHICLE_TYPE_LABELS[driver.vehicleType] || '',
        lastSeenAt: driver.lastSeenAt || null,
        blockers: reasonTextsForAdmin(adminUser, blockers),
        warnings: warnings.map((item) => item.text),
      };
    }));
  const [last, { minPrice }] = await Promise.all([lastAcceptedPrice(order), offerPricing()]);
  drivers.sort((a, b) => a.blockers.length - b.blockers.length || a.warnings.length - b.warnings.length);
  return {
    drivers,
    more,
    currentDriverId: current,
    // The owner may have raised the lowest price since the order was accepted.
    price: { suggested: last === null ? null : Math.max(last, minPrice), min: minPrice, max: MAX_OFFER_PRICE },
  };
}

function inTransaction(work) {
  return executeTransaction({ startSession: () => mongoose.startSession(), work });
}

/** Inside [session]: the order leaves its driver, who does not get it again. */
async function releaseInSession(order, session) {
  const released = await lifecycle.revokeAcceptanceTransaction({
    orderId: order._id,
    customerId: order.customerId,
    byTeam: { session, providerId: order.providerId },
  });
  await RejectedOrder.updateOne(
    { providerId: order.providerId, orderId: order._id },
    { $set: { reason: 'released_by_team' }, $setOnInsert: { createdAt: new Date() } },
    { upsert: true, session },
  );
  return released;
}

/** The movement on both statements, and what the driver's phone hears. */
async function afterRelease({ io, order, released, actor, reasonShown = '', replaced = false }) {
  await priceChangeDropped({ kind: 'order', subject: order._id, askedBy: released.providerId });
  await recordActivity({
    type: 'driver_removed_by_team',
    by: 'admin',
    adminId: actor.adminId,
    orderId: order._id,
    customerId: order.customerId,
    providerId: released.providerId,
    amount: released.price,
    commission: released.platformCommission,
  });
  const room = `user:${released.providerId}`;
  if (io) {
    io.to(room).emit('order_status_changed', { orderId: order._id, status: 'pending' });
    io.to(room).emit('earnings_changed', {});
    // His home reads its lists again. Not 'acceptance_revoked': the app
    // would say the customer did it.
    io.to(room).emit('provider_profile_updated', {});
  }
  await createUserNotification({
    io,
    userId: released.providerId,
    orderId: order._id,
    type: 'acceptance_revoked',
    title: 'الطلب ما عاد معك',
    body: `${replaced ? 'أعطى فريق سويفورا الطلب لسائق ثاني' : 'شالك فريق سويفورا عن الطلب'}${what(order)} قبل الاستلام.${reasonShown ? ` السبب: ${reasonShown}.` : ''} لا تروح تستلمه، وما عليك عمولة عنه.`,
    expireAt: notificationExpiry(),
  }).catch(() => {});
}

/** Conflicts of the shared acceptance code, in the team's words. */
function teamError(error) {
  if (!(error instanceof lifecycle.LifecycleConflict)) return error;
  if (error.code === 'PROVIDER_BUSY' || error.code === 'PROVIDER_TAKEN') {
    return new OrderActionError(409, 'DRIVER_CHANGED', 'السائق انشغل للتو أو تغيّر حسابه. اختار سائق ثاني.');
  }
  return movedOn();
}

/**
 * «شيل السائق». [expectedDriverId]: the driver on the staff member's
 * screen, so a press on an old screen changes nothing.
 */
async function removeDriver({ io, orderId, expectedDriverId, reason, showReason = false, actor }) {
  const { order, released } = await inTransaction(async (session) => {
    const current = await Order.findById(orderId).session(session).lean();
    assertChangeable(current);
    if (current.status !== 'accepted') {
      throw new OrderActionError(409, 'NO_DRIVER', 'ما في سائق على هالطلب هلأ. حدّث النافذة.');
    }
    if (String(current.providerId) !== String(expectedDriverId || '')) throw movedOn();
    const result = await releaseInSession(current, session);
    await saveOrderEvent({
      kind: 'order',
      subject: current._id,
      customerId: current.customerId,
      type: 'driver_removed',
      ...actor,
      providerId: current.providerId,
      price: current.price,
      reason,
    }, { session });
    return { order: current, released: result };
  }).catch((error) => { throw teamError(error); });

  await afterRelease({ io, order, released, actor, reasonShown: showReason ? reason : '' });
  if (io) io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: order._id, status: 'pending' });
  await storeDeliveryEvent(io, order._id, 'team_released');
  await createUserNotification({
    io,
    userId: order.customerId,
    orderId: order._id,
    // Opens the customer's open orders, as when a driver gives one back.
    type: 'delivery_returned',
    title: 'بندوّر لطلبك على سائق ثاني',
    body: `شال فريق سويفورا السائق عن طلبك${what(order)} قبل ما يستلمه.${showReason ? ` السبب: ${reason}.` : ''} طلبك رجع للسائقين وبتوصلك عروض أسعار جديدة.`,
    expireAt: notificationExpiry(),
  }).catch(() => {});
  announceOrderToDrivers(io, released.order).catch(() => {});
}

/** The owner's lowest delivery price holds for the team too. */
async function checkedPrice(value) {
  const { minPrice } = await offerPricing();
  const price = typeof value === 'string' && value.trim() ? Number(value) : value;
  if (typeof price !== 'number' || !Number.isFinite(price) || price > MAX_OFFER_PRICE) {
    throw new OrderActionError(400, 'INVALID_PRICE', `اكتب سعر توصيل صحيح بين ${minPrice} و ${MAX_OFFER_PRICE} ₪.`);
  }
  if (price < minPrice) {
    throw new OrderActionError(400, 'PRICE_TOO_LOW', `أقل سعر مسموح للتوصيل هو ${minPrice} ₪.`);
  }
  return Math.round(price * 100) / 100;
}

function checkedMinutes(value) {
  if (value === undefined || value === null || value === '') return 0;
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > MAX_MINUTES) {
    throw new OrderActionError(400, 'INVALID_ESTIMATED_TIME', `اكتب وقت التوصيل بالدقائق، لحد ${MAX_MINUTES}، أو اتركه فاضي.`);
  }
  return Math.round(minutes);
}

/**
 * «عيّن سائق» or «بدّل السائق»: [driverId] gets the order at [price].
 * [force]: the staff member saw the warnings and goes on.
 */
async function assignDriver({
  io, orderId, driverId, price: askedPrice, estimatedTime: askedMinutes, expectedDriverId, reason = '', force = false, actor, adminUser = null,
}) {
  if (!mongoose.isValidObjectId(driverId)) throw new OrderActionError(400, 'DRIVER_REQUIRED', 'اختار السائق أول.');
  const price = await checkedPrice(askedPrice);
  const estimatedTime = checkedMinutes(askedMinutes);
  // Read before the transaction: the same figures an acceptance uses.
  const [commissionConfig, { vatPercent }, insurance, { offerMinutes }] = await Promise.all([
    getCommissionConfig(),
    getPlanSettings(),
    Order.findById(orderId).select('customerId storeOrderId').lean().then(feeForOrder),
    orderTimes(),
  ]);

  const done = await inTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session).lean();
    assertChangeable(order);
    const previousId = order.status === 'accepted' ? order.providerId : null;
    if (String(previousId || '') !== String(expectedDriverId || '')) throw movedOn();
    if (previousId && String(previousId) === String(driverId)) {
      throw new OrderActionError(400, 'SAME_DRIVER', 'هاد هو نفسه السائق اللي معه الطلب.');
    }
    const driver = await User.findOne({ _id: driverId, role: 'provider' }).session(session).lean();
    if (!driver) throw new OrderActionError(404, 'DRIVER_NOT_FOUND', 'السائق غير موجود');
    const { blockers, warnings, multiOrder } = await driverFit(order, driver, { session });
    if (blockers.length > 0) {
      throw new OrderActionError(409, 'DRIVER_CANNOT', `ما بينفع تعطيه الطلب: ${reasonTextsForAdmin(adminUser, blockers).join('، ')}.`);
    }
    if (warnings.length > 0 && !force) {
      throw new OrderActionError(409, 'DRIVER_WARNINGS', 'انتبه قبل ما تعطيه الطلب.', { warnings: warnings.map((item) => item.text) });
    }

    const released = previousId ? await releaseInSession(order, session) : null;
    // Whatever he did on this order before gives way to the team's choice.
    await Offer.deleteMany({ orderId: order._id, providerId: driver._id }, { session });
    await RejectedOrder.deleteOne({ orderId: order._id, providerId: driver._id }, { session });
    const [offer] = await Offer.create([{
      orderId: order._id,
      providerId: driver._id,
      price,
      estimatedTime,
      expiresAt: minutesFrom(new Date(), offerMinutes),
      multiOrder,
    }], { session });
    const accepted = await lifecycle.acceptOffer({
      offerId: offer._id,
      customerId: order.customerId,
      commissionConfig,
      vatPercent,
      insuranceFee: insurance.fee,
      insuranceExempt: insurance.exempt,
      byTeam: { session },
    });
    await saveOrderEvent({
      kind: 'order',
      subject: order._id,
      customerId: order.customerId,
      type: 'driver_assigned',
      ...actor,
      providerId: driver._id,
      previousProviderId: previousId,
      price,
      previousPrice: previousId ? order.price : null,
      reason,
    }, { session });
    return { order, released, accepted, driver };
  }).catch((error) => { throw teamError(error); });

  const { order, released, accepted, driver } = done;
  if (released) await afterRelease({ io, order, released, actor, replaced: true });
  await recordActivity({
    type: 'offer_sent',
    by: 'admin',
    adminId: actor.adminId,
    orderId: order._id,
    offerId: accepted.offerId,
    customerId: order.customerId,
    providerId: driver._id,
    amount: price,
    estimatedTime,
  });
  await lifecycle.afterAcceptance(accepted, { by: 'admin', adminId: actor.adminId });

  if (io) {
    io.to(`user:${driver._id}`).emit('offer_accepted', { orderId: order._id, price });
    io.to(`user:${order.customerId}`).emit('order_status_changed', { orderId: order._id, status: 'accepted' });
  }
  await storeDeliveryEvent(io, order._id, 'team_assigned');
  await createUserNotification({
    io,
    userId: driver._id,
    orderId: order._id,
    type: 'offer_accepted',
    title: 'أعطاك فريق سويفورا طلباً',
    body: `عليك طلب توصيل${what(order)} بسعر ${priceText(price)} ₪. افتحه وشوف التفاصيل وبلّش.`,
    expireAt: notificationExpiry(),
  }).catch(() => {});
  await createUserNotification({
    io,
    userId: order.customerId,
    orderId: order._id,
    // Opens the customer's orders in progress.
    type: 'order_pending',
    title: released ? 'تغيّر سائق طلبك' : 'صار لطلبك سائق',
    body: `عيّن فريق سويفورا السائق ${driver.fullName || ''} لطلبك${what(order)}. أجرة التوصيل ${priceText(price)} ₪${insurance.fee > 0 ? ` وتأمين ${priceText(insurance.fee)} ₪` : ''}. إذا ما ناسبك بتقدر تلغي القبول قبل ما يبدأ التوصيل.`,
    expireAt: notificationExpiry(),
  }).catch(() => {});
  await notifyLeftOut(io, accepted);
  return { driverName: driver.fullName || '', replaced: Boolean(released) };
}

module.exports = {
  assignDriver,
  driverFit,
  driversForOrder,
  removeDriver,
};
