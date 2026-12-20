const User = require('../models/User');
const Order = require('../models/Order');
const { orderResponderFilter } = require('./orderVisibility');
const { arabicAreaName } = require('./locationCatalog');
const { sendPushToUsers } = require('./pushNotifications');
const { recordActivity } = require('./accountActivity');
const { recentlySeenFilter } = require('./driverPresence');

function maskedPhone(phone) {
  const value = String(phone || '');

  return value.length > 3
    ? `${value.slice(0, -3)}***`
    : '***';
}

/**
 * Tells the drivers who can take [order] about it: a live `new_order` event
 * for open apps and a push notification for closed or background ones. Used
 * for a new order and for an order sent out again (by the customer or from
 * the dashboard). The full customer phone is never included.
 */
async function announceOrderToDrivers(io, order, { targetsReady = false } = {}) {
  const value = { ...(typeof order?.toObject === 'function' ? order.toObject() : order) };
  if (!value?._id) return;
  // «حساب عرض» (services/demoKits.js): never guess whose order it is.
  if (value.demoKitId === undefined) {
    const stored = await Order.findById(value._id).select('demoKitId').lean();
    value.demoKitId = stored?.demoKitId || null;
  }
  // A kit's order: its own driver only, never the area's real drivers.
  if (value.demoKitId) value.crossGovernorate = false;

  // An order from another governorate: its drivers are chosen first, from
  // fresh locations, then this runs again for them only.
  if (value.crossGovernorate === true && !targetsReady) {
    const { dispatchCrossGovernorateOrder } = require('./crossGovernorate');
    await dispatchCrossGovernorateOrder(io, value);
    return;
  }

  await emitOrderToDrivers(io, value);
  await pushOrderToDrivers(value);
}

/**
 * The live `new_order` event for the drivers who can see [value] (their
 * apps read their open orders again); [edited] when the customer changed
 * what the order asks for (the owner, 2026-12-20): no push, no sound.
 */
async function emitOrderToDrivers(io, value, { edited = false } = {}) {
  if (io) {
    const payload = {
      ...(edited ? { edited: true } : {}),
      _id: value._id,
      type: value.type,
      description: value.description,
      area: value.area,
      governorate: value.governorate,
      governorateLevel: value.governorateLevel,
      location: value.location,
      // The new form's answers (2026-12-18); never the exact points.
      details: value.details ?? null,
      pickup: value.pickup || '',
      passengers: value.passengers ?? null,
      goodsSize: value.goodsSize ?? null,
      loadingHelp: value.loadingHelp ?? null,
      shopName: value.shopName || '',
      status: value.status,
      createdAt: value.createdAt,
      phoneMasked: maskedPhone(value.phone),
      // A store ordering for itself: who it is from (2026-12-17).
      byStore: value.byStore ? { name: value.byStore.name, sectionName: value.byStore.sectionName } : null,
    };
    const areaRoom = `area:${value.area || ''}`;
    if (value.demoKitId) {
      const drivers = await User.find({ demoKitId: value.demoKitId, role: 'provider' }).select('_id').lean();
      for (const driver of drivers) {
        io.to(`user:${driver._id}`).emit('new_order', payload);
      }
    } else if (value.crossGovernorate === true) {
      for (const driverId of value.targetProviderIds || []) {
        io.to(`user:${driverId}`).emit('new_order', payload);
      }
    } else if (value.governorate) {
      // Governorate-level drivers sit in the governorate room; reach them
      // too, without sending the same-village drivers a duplicate.
      const governorateRoom = `governorate:${value.governorate}`;
      io.to(areaRoom).except(governorateRoom).emit('new_order', payload);
      io.to(governorateRoom).emit('new_order', payload);
    } else {
      io.to(areaRoom).emit('new_order', payload);
    }
  }
}

async function pushOrderToDrivers(value) {

  const pushAnd = [
    {
      $or: [
        { blockedUntil: null },
        { blockedUntil: { $exists: false } },
        { blockedUntil: { $lte: new Date() } },
      ],
    },
  ];
  const responderVisibility = orderResponderFilter(value);
  if (responderVisibility) {
    pushAnd.push(responderVisibility);
  }
  const eligibleDrivers = await User.find({
    role: 'provider',
    status: 'active',
    deleted: { $ne: true },
    isAvailable: { $ne: false },
    // Not drivers who have not used the app for 24 hours.
    ...recentlySeenFilter(),
    'commissionBilling.frozenAt': null,
    $and: pushAnd,
  })
    .select('_id')
    .lean();
  // A store order: drivers waiting at that store with fewer than 3 of its
  // orders, none picked up, are told too (services/storeBatch.js).
  if (value.storeOrderId && !value.demoKitId) {
    const storeBatch = require('./storeBatch');
    const storeId = await storeBatch.storeIdOfStoreOrder(value.storeOrderId).catch(() => null);
    const waiting = storeId ? await storeBatch.driversWaitingAtStore(storeId).catch(() => []) : [];
    const known = new Set(eligibleDrivers.map((driver) => String(driver._id)));
    for (const driverId of waiting) {
      if (known.has(driverId)) continue;
      known.add(driverId);
      eligibleDrivers.push({ _id: driverId });
      if (io) io.to(`user:${driverId}`).emit('new_order', { _id: value._id, type: value.type, status: value.status });
    }
  }

  // The order reached these drivers (counted on their statements and invoices).
  const receivedAt = new Date();
  await recordActivity(eligibleDrivers.map((driver) => ({
    type: 'order_received',
    at: receivedAt,
    by: 'system',
    orderId: value._id,
    customerId: value.customerId,
    providerId: driver._id,
  })));

  await sendPushToUsers(
    eligibleDrivers.map((driver) => driver._id),
    {
      title: value.byStore?.name ? `طلب جديد من متجر ${value.byStore.name}` : 'طلب جديد',
      body: `${value.description || 'طلب جديد'} — ${await arabicAreaName(value.area)}`.trim(),
      data: {
        type: 'new_order',
        orderId: value._id.toString(),
      },
    },
  );
}

/**
 * The customer changed what [order] asks for before any offer (the owner,
 * 2026-12-20): the drivers who see it read it again, without a new push.
 */
async function announceOrderEdit(io, order) {
  const value = { ...(typeof order?.toObject === 'function' ? order.toObject() : order) };
  if (!value?._id) return;
  if (value.demoKitId === undefined || (value.crossGovernorate && !value.targetProviderIds)) {
    const stored = await Order.findById(value._id).select('demoKitId targetProviderIds').lean();
    value.demoKitId = stored?.demoKitId || null;
    value.targetProviderIds = stored?.targetProviderIds || [];
  }
  if (value.demoKitId) value.crossGovernorate = false;
  await emitOrderToDrivers(io, value, { edited: true });
}

module.exports = {
  announceOrderEdit,
  announceOrderToDrivers,
  maskedPhone,
};
