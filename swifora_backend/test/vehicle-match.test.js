const test = require('node:test');
const assert = require('node:assert/strict');

const {
  vehicleAllows,
  orderVehicleFilter,
  driverVehicleFilter,
  excludedDriverFilter,
  normalizeVehicleKind,
  normalizeVehicleType,
} = require('../src/services/vehicleMatch');
const {
  canProviderSeeOrder,
  providerVisibilityFilter,
  orderResponderFilter,
} = require('../src/services/orderVisibility');

const people = (vehicleKind) => ({ type: 'people', vehicleKind, area: 'سلفيت' });

test('products reach every vehicle; goods every one but the bikes (the owner, 2026-12-25)', () => {
  for (const vehicle of ['', 'ebike', 'motorcycle', 'private_car', 'public_car', 'delivery']) {
    assert.equal(vehicleAllows(vehicle, { type: 'product' }), true, vehicle);
    assert.equal(vehicleAllows(vehicle, { type: 'goods' }), !['ebike', 'motorcycle'].includes(vehicle), vehicle);
  }
  assert.equal(driverVehicleFilter({ type: 'product' }), null);
  assert.equal(excludedDriverFilter({ type: 'product' }), null);
  assert.deepEqual(driverVehicleFilter({ type: 'goods' }), { vehicleType: { $nin: ['motorcycle', 'ebike'] } });
  assert.deepEqual(excludedDriverFilter({ type: 'goods' }), { vehicleType: { $in: ['motorcycle', 'ebike'] } });
});

test('a people order reaches only the licensed cars the customer asked for', () => {
  assert.equal(vehicleAllows('public_car', people('public')), true);
  assert.equal(vehicleAllows('private_car', people('public')), false);
  assert.equal(vehicleAllows('private_car', people('private')), true);
  assert.equal(vehicleAllows('public_car', people('private')), false);
  assert.equal(vehicleAllows('public_car', people('any')), true);
  assert.equal(vehicleAllows('private_car', people('any')), true);
  // An older order (no choice) reads as both.
  assert.equal(vehicleAllows('private_car', people(null)), true);
  for (const vehicle of ['ebike', 'motorcycle', 'delivery']) {
    for (const kind of ['public', 'private', 'any', null]) {
      assert.equal(vehicleAllows(vehicle, people(kind)), false, `${vehicle} ${kind}`);
    }
  }
});

test('a driver whose vehicle is not set yet keeps the old feed', () => {
  assert.equal(vehicleAllows('', people('public')), true);
  assert.equal(vehicleAllows(undefined, people('private')), true);
  assert.equal(orderVehicleFilter(''), null);
  assert.deepEqual(driverVehicleFilter(people('public')), { vehicleType: { $in: [null, '', 'public_car'] } });
  assert.deepEqual(excludedDriverFilter(people('private')), { vehicleType: { $nin: [null, '', 'private_car'] } });
  assert.deepEqual(driverVehicleFilter(people('any')).vehicleType.$in, [null, '', 'public_car', 'private_car']);
});

test('the driver feed filter leaves out the orders a vehicle may not take', () => {
  for (const bike of ['ebike', 'motorcycle']) assert.deepEqual(orderVehicleFilter(bike), { type: { $nin: ['people', 'goods'] } });
  assert.deepEqual(orderVehicleFilter('delivery'), { type: { $ne: 'people' } });
  assert.deepEqual(orderVehicleFilter('public_car'), {
    $or: [{ type: { $ne: 'people' } }, { vehicleKind: { $ne: 'private' } }],
  });
  assert.deepEqual(orderVehicleFilter('private_car'), {
    $or: [{ type: { $ne: 'people' } }, { vehicleKind: { $ne: 'public' } }],
  });
});

test('only known values are kept', () => {
  assert.equal(normalizeVehicleKind('public'), 'public');
  assert.equal(normalizeVehicleKind('taxi'), null);
  assert.equal(normalizeVehicleKind(undefined), null);
  assert.equal(normalizeVehicleType('motorcycle'), 'motorcycle');
  assert.equal(normalizeVehicleType('truck'), '');
});

test('the visibility filters carry the vehicle in every option', () => {
  const driver = { _id: 'd1', area: 'سلفيت', vehicleType: 'motorcycle' };
  const feed = providerVisibilityFilter(driver);
  assert.equal(feed.$or.length, 2);
  for (const option of feed.$or) assert.deepEqual(option.$and, [{ type: { $nin: ['people', 'goods'] } }]);
  // No vehicle set: no extra condition.
  for (const option of providerVisibilityFilter({ ...driver, vehicleType: '' }).$or) {
    assert.equal(option.$and, undefined);
  }

  const responders = orderResponderFilter(people('public'));
  for (const option of responders.$or) {
    assert.deepEqual(option.$and, [{ vehicleType: { $in: [null, '', 'public_car'] } }]);
  }
  const cross = orderResponderFilter({ ...people('private'), crossGovernorate: true, targetProviderIds: ['d1'] });
  assert.deepEqual(cross.$or[0].$and, [{ vehicleType: { $in: [null, '', 'private_car'] } }]);
  for (const option of orderResponderFilter({ type: 'product', area: 'سلفيت' }).$or) {
    assert.equal(option.$and, undefined);
  }

  assert.equal(canProviderSeeOrder({ area: 'سلفيت', vehicleType: 'ebike' }, people('any')), false);
  assert.equal(canProviderSeeOrder({ area: 'سلفيت', vehicleType: 'public_car' }, people('any')), true);
  assert.equal(canProviderSeeOrder({ area: 'سلفيت', vehicleType: 'ebike' }, { type: 'product', area: 'سلفيت' }), true);
});
