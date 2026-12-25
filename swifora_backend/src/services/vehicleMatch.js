/**
 * نوع مركبة السائق ونوع المركبة اللي بدّه ياها الزبون (the owner, 2026-12-21).
 *
 * The driver chooses his vehicle and sends its papers, and it is his once the
 * team accepts them (services/paperReviews.js); the team may set it too.
 * A product order reaches every driver. Goods do not fit a bike (the owner,
 * 2026-12-25): every other vehicle. A people order carries the customer's
 * required choice — public, private or both — and reaches only licensed cars
 * of that kind; bikes and delivery cars never get one. A driver with no
 * vehicle yet ('' or missing) keeps the old feed: nothing changes for him
 * until he has one.
 *
 * What is his already stays, whatever his vehicle becomes: an order he works
 * on, and an offer he sent (routes/orders.js, orderLifecycle.acceptOffer).
 */

const VEHICLE_TYPES = ['ebike', 'motorcycle', 'private_car', 'public_car', 'delivery'];

const VEHICLE_TYPE_LABELS = {
  ebike: 'دراجة كهربائية',
  motorcycle: 'دراجة نارية مرخّصة',
  private_car: 'مركبة خصوصي مرخّصة',
  public_car: 'مركبة عمومي مرخّصة',
  delivery: 'ديلفري',
};

// What a driver may choose himself; «ديلفري» is the team's, from before.
const CHOSEN_VEHICLE_TYPES = Object.freeze(['public_car', 'private_car', 'motorcycle', 'ebike']);
const BIKES = Object.freeze(['motorcycle', 'ebike']);

const VEHICLE_KINDS = ['public', 'private', 'any'];

function normalizeVehicleType(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return VEHICLE_TYPES.includes(text) ? text : '';
}

function normalizeVehicleKind(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return VEHICLE_KINDS.includes(text) ? text : null;
}

/** The vehicles a people order of [kind] reaches (an old order: both). */
function carsForKind(kind) {
  if (kind === 'public') return ['public_car'];
  if (kind === 'private') return ['private_car'];
  return ['public_car', 'private_car'];
}

/** Whether a driver with [vehicleType] may see and price [order]. */
function vehicleAllows(vehicleType, order = {}) {
  const type = normalizeVehicleType(vehicleType);
  if (!type) return true;
  if (order?.type === 'goods') return !BIKES.includes(type);
  if (order?.type !== 'people') return true;
  return carsForKind(normalizeVehicleKind(order.vehicleKind)).includes(type);
}

/**
 * The order-side condition for a driver's feed (Order filter): null when
 * the driver sees every type.
 */
function orderVehicleFilter(vehicleType) {
  const type = normalizeVehicleType(vehicleType);
  if (!type) return null;
  if (type === 'public_car') {
    return { $or: [{ type: { $ne: 'people' } }, { vehicleKind: { $ne: 'private' } }] };
  }
  if (type === 'private_car') {
    return { $or: [{ type: { $ne: 'people' } }, { vehicleKind: { $ne: 'public' } }] };
  }
  return { type: BIKES.includes(type) ? { $nin: ['people', 'goods'] } : { $ne: 'people' } };
}

/**
 * The driver-side condition for an order (User filter): null when every
 * driver may take it. Drivers with no vehicle set yet stay included.
 */
function driverVehicleFilter(order = {}) {
  if (order?.type === 'goods') return { vehicleType: { $nin: [...BIKES] } };
  if (order?.type !== 'people') return null;
  return { vehicleType: { $in: [null, '', ...carsForKind(normalizeVehicleKind(order.vehicleKind))] } };
}

/** The opposite: drivers that must not get [order] (null: none). */
function excludedDriverFilter(order = {}) {
  if (order?.type === 'goods') return { vehicleType: { $in: [...BIKES] } };
  if (order?.type !== 'people') return null;
  return { vehicleType: { $nin: [null, '', ...carsForKind(normalizeVehicleKind(order.vehicleKind))] } };
}

module.exports = {
  BIKES,
  CHOSEN_VEHICLE_TYPES,
  VEHICLE_TYPES,
  VEHICLE_TYPE_LABELS,
  VEHICLE_KINDS,
  normalizeVehicleType,
  normalizeVehicleKind,
  vehicleAllows,
  orderVehicleFilter,
  driverVehicleFilter,
  excludedDriverFilter,
};
