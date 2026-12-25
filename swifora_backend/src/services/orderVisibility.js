const { governorateKey } = require('./registrationLocation');
const { placesOfGovernorate, sameTown, townFilter } = require('./samePlace');
const { heldOutside, mayTakeOutside, outsideOrdersOf } = require('./outsideRule');
const {
  vehicleAllows,
  orderVehicleFilter,
  driverVehicleFilter,
} = require('./vehicleMatch');

// «حساب عرض» (services/demoKits.js): a kit's orders and drivers meet only
// each other; every real order and driver has no kit (null).
function kitOf(value = {}) {
  return value?.demoKitId || null;
}

function sameKit(a = {}, b = {}) {
  return String(kitOf(a) || '') === String(kitOf(b) || '');
}

function normalizeArea(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The order scope is the driver's choice alone. A provider can see:
 *  - orders from their own village/city, always;
 *  - orders from every other village/city in their governorate when the
 *    provider enabled governorate-level mode.
 * Customers only send orders; they have no scope setting.
 */
function providerVisibilityConditions(provider = {}) {
  const area = normalizeArea(provider.area);
  if (!area) {
    // Legacy accounts without a registered area keep the old unrestricted feed.
    return [];
  }

  const conditions = [townFilter(provider)];
  const governorate = governorateKey(provider);

  if (governorate && provider.governorateLevel === true) {
    conditions.push({ governorate });
    // Older orders may lack a stored governorate; match their village.
    conditions.push(...placesOfGovernorate(governorate));
  } else if (governorate) {
    // An order sent wider (a store order nobody offered on in time)
    // reaches every driver of its governorate.
    conditions.push({ sentWider: true, governorate });
  }

  return conditions;
}

function providerVisibilityFilter(provider = {}) {
  const conditions = providerVisibilityConditions(provider);
  // Orders from another governorate go only to the drivers chosen for them.
  const kit = kitOf(provider);
  const regular = { crossGovernorate: { $ne: true }, demoKitId: kit };
  if (conditions.length > 0) regular.$or = conditions;
  const options = [regular];
  if (provider._id) {
    options.push({ crossGovernorate: true, targetProviderIds: provider._id, demoKitId: kit, ...outsideOrdersOf(provider) });
  }
  // The driver's vehicle (services/vehicleMatch.js): inside every option, so
  // callers that take only `.$or` keep it.
  const vehicle = orderVehicleFilter(provider.vehicleType);
  return { $or: vehicle ? options.map((option) => ({ ...option, $and: [vehicle] })) : options };
}

function isCrossGovernorateTarget(provider = {}, order = {}) {
  const id = String(provider._id || provider.id || '');
  return Boolean(id)
    && Array.isArray(order.targetProviderIds)
    && order.targetProviderIds.some((target) => String(target) === id);
}

function canProviderSeeOrder(provider = {}, order = {}) {
  if (!sameKit(provider, order)) return false;
  if (!vehicleAllows(provider.vehicleType, order)) return false;
  if (order.crossGovernorate === true) {
    return isCrossGovernorateTarget(provider, order) && !heldOutside(provider, order);
  }

  const providerArea = normalizeArea(provider.area);
  const orderArea = normalizeArea(order.area);

  if (!providerArea) return true;
  if (!orderArea || sameTown(provider, order)) return true;

  if (provider.governorateLevel !== true && order.sentWider !== true) {
    return false;
  }

  const providerGovernorate = governorateKey(provider);
  const orderGovernorate = governorateKey(order);

  return Boolean(providerGovernorate)
    && providerGovernorate === orderGovernorate;
}

/**
 * Providers who should receive an order. Same-village providers always do;
 * providers elsewhere in the governorate do when they enabled governorate
 * mode.
 */
function orderResponderConditions(order = {}) {
  const area = normalizeArea(order.area);
  if (!area) return [];

  const conditions = [townFilter(order)];
  const governorate = governorateKey(order);

  if (governorate && order.sentWider === true) {
    // Sent wider: every driver of the governorate.
    conditions.push({ governorate });
    conditions.push(...placesOfGovernorate(governorate));
  } else if (governorate) {
    conditions.push({
      governorateLevel: true,
      $or: [
        { governorate },
        ...placesOfGovernorate(governorate),
      ],
    });
  }

  return conditions;
}

function orderResponderFilter(order = {}) {
  const kit = kitOf(order);
  // A people order: only the cars the customer asked for (vehicleMatch.js).
  const vehicle = driverVehicleFilter(order);
  const withVehicle = (option) => (vehicle ? { ...option, $and: [vehicle] } : option);
  if (order.crossGovernorate === true) {
    return { $or: [withVehicle({ _id: { $in: order.targetProviderIds || [] }, demoKitId: kit, ...mayTakeOutside(order) })] };
  }
  const conditions = orderResponderConditions(order).map((condition) => withVehicle({ ...condition, demoKitId: kit }));
  // No area: every driver of the same kit (real drivers for a real order).
  return { $or: conditions.length > 0 ? conditions : [withVehicle({ demoKitId: kit })] };
}

/**
 * Drivers who would receive an order from this customer: drivers in the
 * customer's village, plus governorate-level drivers in the governorate.
 */
function customerProviderVisibilityFilter(customer = {}) {
  const kit = kitOf(customer);
  const area = normalizeArea(customer.area);
  if (!area) return { $or: [{ demoKitId: kit }] };

  const conditions = [{ ...townFilter(customer), demoKitId: kit }];
  const governorate = governorateKey(customer);

  if (governorate) {
    conditions.push({
      governorateLevel: true,
      demoKitId: kit,
      $or: [
        { governorate },
        ...placesOfGovernorate(governorate),
      ],
    });
  }

  return { $or: conditions };
}

module.exports = {
  providerVisibilityConditions,
  providerVisibilityFilter,
  canProviderSeeOrder,
  orderResponderConditions,
  orderResponderFilter,
  customerProviderVisibilityFilter,
  sameKit,
};
