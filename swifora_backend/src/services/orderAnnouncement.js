const User = require('../models/User');
const Order = require('../models/Order');
const mongoose = require('mongoose');
const RejectedOrder = require('../models/RejectedOrder');
const { orderResponderFilter } = require('./orderVisibility');
const { arabicAreaName } = require('./locationCatalog');
const { governorateKey } = require('./registrationLocation');
const { townFilter, townRooms } = require('./samePlace');
const { pushNotice } = require('./noticePush');
const { recordActivity } = require('./accountActivity');
const { stoppedDriverIds } = require('./driverStops');
const { reachableDriversFilter } = require('./driverReach');
const { excludedDriverFilter } = require('./vehicleMatch');
const { heldOutside } = require('./outsideRule');
const orderRings = require('./orderRings');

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
  await pushOrderToDrivers(io, value);
}

/** What the drivers' apps get of an order they may price. */
function orderPayload(value) {
  return {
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
    vehicleKind: value.vehicleKind ?? null,
    goodsSize: value.goodsSize ?? null,
    loadingHelp: value.loadingHelp ?? null,
    shopName: value.shopName || '',
    status: value.status,
    createdAt: value.createdAt,
    phoneMasked: maskedPhone(value.phone),
    // A store ordering for itself: who it is from (2026-12-17).
    byStore: value.byStore ? { name: value.byStore.name, sectionName: value.byStore.sectionName } : null,
  };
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
      ...orderPayload(value),
    };
    const areaRooms = townRooms(value);
    const inTown = () => areaRooms.reduce((target, room) => target.to(room), io);
    const governorate = governorateKey(value);
    // A people order: the cars the customer did not ask for never hear of it
    // (services/vehicleMatch.js); their own rooms are left out.
    const excluded = [
      ...(value.type === 'people' ? await vehicleExcludedRooms(value) : []),
      // An edit only makes the apps read their lists again, which leave the
      // order out for these drivers already.
      ...(edited ? [] : (await releasedDriverIds(value._id)).map((id) => `user:${id}`)),
      // Nor for these: a licence that ran out, papers overdue (services/driverStops.js).
      ...(edited ? [] : (await stoppedDriverIds()).map((id) => `user:${id}`)),
      // Nor these: the team forbids them to work outside their governorate.
      ...(value.crossGovernorate === true ? await heldOutsideRooms(value) : []),
    ];
    if (value.demoKitId) {
      const drivers = await User.find({ demoKitId: value.demoKitId, role: 'provider' }).select('_id').lean();
      for (const driver of drivers) {
        if (excluded.includes(`user:${driver._id}`)) continue;
        io.to(`user:${driver._id}`).emit('new_order', payload);
      }
    } else if (value.crossGovernorate === true) {
      for (const driverId of value.targetProviderIds || []) {
        if (excluded.includes(`user:${driverId}`)) continue;
        io.to(`user:${driverId}`).emit('new_order', payload);
      }
    } else if (governorate) {
      // Governorate-level drivers sit in the governorate room; reach them
      // too, without sending the same-village drivers a duplicate.
      const governorateRoom = `governorate:${governorate}`;
      if (areaRooms.length > 0) {
        inTown().except(excluded.length > 0 ? [governorateRoom, ...excluded] : governorateRoom).emit('new_order', payload);
      }
      const governorateDrivers = io.to(governorateRoom);
      (excluded.length > 0 ? governorateDrivers.except(excluded) : governorateDrivers).emit('new_order', payload);
    } else if (areaRooms.length > 0) {
      const areaDrivers = inTown();
      (excluded.length > 0 ? areaDrivers.except(excluded) : areaDrivers).emit('new_order', payload);
    }
  }
}

/**
 * Drivers the team took off this order (services/orderDrivers.js): it is not
 * sent to them again. When this cannot be read the order still goes out:
 * everyone else hearing of it matters more.
 */
async function releasedDriverIds(orderId) {
  if (mongoose.connection.readyState !== 1) return [];
  try {
    const ids = await RejectedOrder.find({ orderId, reason: 'released_by_team' }).distinct('providerId');
    return ids.map(String);
  } catch (error) {
    console.error('Released drivers could not be read:', error.message);
    return [];
  }
}

/** The `user:<id>` rooms of the drivers chosen for [value] who may not work outside (services/outsideRule.js). */
async function heldOutsideRooms(value) {
  const chosen = await User.find({ _id: { $in: value.targetProviderIds || [] }, 'outsideBan.at': { $exists: true } })
    .select('governorate area outsideBan').lean();
  return chosen.filter((driver) => heldOutside(driver, value)).map((driver) => `user:${driver._id}`);
}

/** The `user:<id>` rooms of drivers whose vehicle may not take [value]. */
async function vehicleExcludedRooms(value) {
  const excluded = excludedDriverFilter(value);
  if (!excluded) return [];
  const or = [];
  if (value.area) or.push(townFilter(value));
  if (value.governorate) or.push({ governorate: value.governorate });
  if (value.crossGovernorate === true) or.push({ _id: { $in: value.targetProviderIds || [] } });
  const drivers = await User.find({
    role: 'provider',
    demoKitId: value.demoKitId || null,
    ...excluded,
    ...(or.length > 0 ? { $or: or } : {}),
  }).select('_id').lean();
  return drivers.map((driver) => `user:${driver._id}`);
}

async function pushOrderToDrivers(io, value) {
  const eligibleDrivers = await User.find(reachableDriversFilter(new Date(), [orderResponderFilter(value)]))
    .select('_id')
    .lean();
  const released = new Set(await releasedDriverIds(value._id));
  // A store order: drivers waiting at that store with fewer than 3 of its
  // orders, none picked up, are told too (services/storeBatch.js).
  if (value.storeOrderId && !value.demoKitId) {
    const storeBatch = require('./storeBatch');
    const storeId = await storeBatch.storeIdOfStoreOrder(value.storeOrderId).catch(() => null);
    const waiting = storeId ? await storeBatch.driversWaitingAtStore(storeId).catch(() => []) : [];
    const known = new Set(eligibleDrivers.map((driver) => String(driver._id)));
    for (const driverId of waiting) {
      if (known.has(driverId) || released.has(driverId)) continue;
      known.add(driverId);
      eligibleDrivers.push({ _id: driverId });
      if (io) io.to(`user:${driverId}`).emit('new_order', { _id: value._id, type: value.type, status: value.status });
    }
  }

  await pushToDrivers(value, eligibleDrivers.filter((driver) => !released.has(String(driver._id))));
}

/** The push about [value], and its line on each driver's statement. */
async function pushToDrivers(value, eligibleDrivers) {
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

  const driverIds = eligibleDrivers.map((driver) => driver._id);
  const sent = await pushNotice(
    driverIds,
    {
      notice: value.byStore?.name ? 'new_order_from_store' : 'new_order',
      parts: {
        المتجر: value.byStore?.name || '',
        الطلبية: value.description || 'طلب جديد',
        المكان: await arabicAreaName(value.area, { governorate: governorateKey(value) }) ?? '',
      },
      collapseKey: orderRings.collapseKey('order', value._id),
      data: {
        type: 'new_order',
        orderId: value._id.toString(),
      },
    },
  );
  // A notice that did not ring does not ring again either.
  if (!sent) return;
  // Again every 15 seconds until each driver opens it, in the same words
  // (services/orderRings.js).
  await orderRings.startRings({ kind: 'order', refId: value._id, userIds: driverIds, title: sent.title, body: sent.body })
    .catch((err) => console.error('Order rings failed to start:', String(err?.message || err).split('\n')[0]));
}

/** [order] to [drivers] ({ _id }) alone: live in the app and by push. */
async function announceOrderTo(io, order, drivers) {
  if (io) {
    const payload = orderPayload(order);
    for (const driver of drivers) io.to(`user:${driver._id}`).emit('new_order', payload);
  }
  await pushToDrivers(order, drivers);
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
  announceOrderTo,
  announceOrderToDrivers,
  maskedPhone,
};
