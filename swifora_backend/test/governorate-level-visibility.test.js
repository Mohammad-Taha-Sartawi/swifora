const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  providerVisibilityFilter,
  canProviderSeeOrder,
  orderResponderFilter,
  customerProviderVisibilityFilter,
} = require('../src/services/orderVisibility');

const backendRoot = path.resolve(__dirname, '..');

function source(file) {
  return fs.readFileSync(path.join(backendRoot, file), 'utf8');
}

const provider = {
  area: 'Beit Jala',
  governorate: 'بيت لحم',
  governorateLevel: true,
};

const sameAreaOrder = {
  area: 'Beit Jala',
  governorate: 'بيت لحم',
  governorateLevel: false,
};

const crossAreaOrder = {
  area: 'Bethlehem',
  governorate: 'بيت لحم',
  governorateLevel: true,
};

test('governorate scope is the driver\'s choice alone', () => {
  assert.equal(canProviderSeeOrder(provider, sameAreaOrder), true);
  assert.equal(canProviderSeeOrder(provider, crossAreaOrder), true);

  // The customer side no longer matters: an order without the flag still
  // reaches a governorate-level driver in the same governorate.
  assert.equal(
    canProviderSeeOrder(provider, { ...crossAreaOrder, governorateLevel: false }),
    true,
  );

  // A village-only driver sees only their own village.
  assert.equal(
    canProviderSeeOrder({ ...provider, governorateLevel: false }, crossAreaOrder),
    false,
  );

  // Never across governorates.
  assert.equal(
    canProviderSeeOrder(provider, { ...crossAreaOrder, governorate: 'الخليل' }),
    false,
  );

  // An order sent wider (a store order nobody offered on in time) reaches
  // village-only drivers of its governorate too, never others.
  const villageOnly = { ...provider, governorateLevel: false };
  assert.equal(canProviderSeeOrder(villageOnly, { ...crossAreaOrder, sentWider: true }), true);
  assert.equal(
    canProviderSeeOrder(villageOnly, { ...crossAreaOrder, sentWider: true, governorate: 'الخليل' }),
    false,
  );
});

test('provider feed exposes the governorate clause only when the driver enabled it', () => {
  // $or[0]: the regular orders (not from another governorate).
  const enabled = providerVisibilityFilter(provider).$or[0];
  assert.deepEqual(enabled.crossGovernorate, { $ne: true });
  assert.deepEqual(enabled.$or[0], { area: 'Beit Jala' });
  assert.deepEqual(enabled.$or[1], { governorate: 'بيت لحم' });
  // Older orders without a stored governorate match by village name.
  assert.ok(enabled.$or[2].area.$in.includes('Bethlehem'));

  const disabled = providerVisibilityFilter({
    ...provider,
    governorateLevel: false,
  });
  assert.deepEqual(disabled.$or[0].$or, [
    { area: 'Beit Jala' },
    // Only orders sent wider come from the rest of the governorate.
    { sentWider: true, governorate: 'بيت لحم' },
  ]);
});

test('an order from another governorate is seen only by its chosen drivers', () => {
  const driverId = 'driver-7';
  const filter = providerVisibilityFilter({ ...provider, _id: driverId });
  assert.deepEqual(filter.$or[1], { crossGovernorate: true, targetProviderIds: driverId, demoKitId: null });
  // Without an id (no driver to match) only the regular orders.
  assert.equal(providerVisibilityFilter(provider).$or.length, 1);

  const order = {
    area: 'نابلس',
    governorate: 'نابلس',
    crossGovernorate: true,
    targetProviderIds: ['driver-7'],
  };
  assert.equal(canProviderSeeOrder({ ...provider, _id: 'driver-7' }, order), true);
  // A driver who works in that governorate is not sent it.
  assert.equal(
    canProviderSeeOrder({ _id: 'driver-8', area: 'نابلس', governorate: 'نابلس', governorateLevel: true }, order),
    false,
  );
  // Not a driver the team forbids to work outside his governorate, unless it
  // is picked up in his own (services/outsideRule.js, the owner 2026-12-24).
  assert.deepEqual(orderResponderFilter(order), {
    $or: [{
      _id: { $in: ['driver-7'] },
      demoKitId: null,
      $or: [{ 'outsideBan.at': null }, { governorate: { $in: ['نابلس', 'Nablus'] } }],
    }],
  });
  const outsideBan = { at: new Date() };
  assert.equal(canProviderSeeOrder({ ...provider, _id: 'driver-7', outsideBan }, order), false);
  assert.equal(canProviderSeeOrder({ area: 'نابلس', governorate: 'نابلس', _id: 'driver-7', outsideBan }, order), true);
  assert.equal(providerVisibilityFilter({ ...provider, _id: driverId, outsideBan }).$or[1].governorate, provider.governorate);
});

test('legacy provider area still matches orders across the governorate', () => {
  const legacyProvider = {
    area: 'بيت لحم',
    governorateLevel: true,
  };
  const order = {
    area: 'Al-Dawha',
    governorate: 'بيت لحم',
    governorateLevel: false,
  };

  assert.equal(canProviderSeeOrder(legacyProvider, order), true);
  assert.deepEqual(providerVisibilityFilter(legacyProvider).$or[0].$or[1], {
    governorate: 'بيت لحم',
  });

  const responders = orderResponderFilter(order);
  assert.ok(responders.$or[1].$or[1].area.$in.includes('بيت لحم'));
  assert.ok(responders.$or[1].$or[1].area.$in.includes('Al-Dawha'));
});

test('every order reaches governorate-level drivers; customers have no setting', () => {
  const responderFilter = orderResponderFilter({
    ...crossAreaOrder,
    governorateLevel: false,
  });
  // The main city by either of its names (test/same-place.test.js).
  assert.deepEqual(responderFilter.$or[0], { area: { $in: ['بيت لحم', 'Bethlehem'] }, demoKitId: null });
  assert.equal(responderFilter.$or[1].governorateLevel, true);
  assert.deepEqual(responderFilter.$or[1].$or[0], {
    governorate: 'بيت لحم',
  });

  // The "available drivers" count for a customer includes governorate-level
  // drivers whatever the customer's (now unused) flag says.
  for (const flag of [true, false]) {
    const customerFilter = customerProviderVisibilityFilter({
      area: 'Bethlehem',
      governorate: 'بيت لحم',
      governorateLevel: flag,
    });
    assert.deepEqual(customerFilter.$or[0], { area: { $in: ['بيت لحم', 'Bethlehem'] }, demoKitId: null });
    assert.equal(customerFilter.$or[1].governorateLevel, true);
  }
});

test('orders store governorate scope and socket rooms follow the setting', () => {
  const orderModel = source('src/models/Order.js');
  const ordersRoute = source('src/routes/orders.js');
  const userModel = source('src/models/User.js');
  const usersRoute = source('src/routes/users.js');
  const authMiddleware = source('src/middleware/auth.js');
  const index = source('src/index.js');
  const lifecycle = source('src/services/orderLifecycle.js');

  assert.match(orderModel, /governorate:\s*\{ type: String/);
  assert.match(orderModel, /governorateLevel:\s*\{ type: Boolean/);
  assert.match(ordersRoute, /governorate:\s*crossGovernorate \? pickupGovernorate : orderGovernorate/);
  assert.match(ordersRoute, /governorateLevel:\s*orderGovernorateLevel/);
  assert.match(ordersRoute, /canProviderSeeOrder\(req\.authUser, order\)/);
  // New and resent orders are announced by one shared function.
  const announcement = source('src/services/orderAnnouncement.js');
  assert.match(ordersRoute, /announceOrderToDrivers\(req\.app\.get\('io'\), order\)/);
  // Governorate drivers are left out of the area room (plus, for a people
  // order, the cars the customer did not ask for: services/vehicleMatch.js).
  assert.match(announcement, /except\(excluded\.length > 0 \? \[governorateRoom, \.\.\.excluded\] : governorateRoom\)/);
  assert.match(announcement, /orderResponderFilter\(value\)/);
  assert.match(lifecycle, /providerVisibilityFilter\(provider\)/);
  assert.match(lifecycle, /orderResponderFilter\(order\)/);

  assert.match(userModel, /governorateLevel:\s*\{ type: Boolean/);
  assert.match(usersRoute, /router\.put\('\/governorate-level'/);
  assert.match(usersRoute, /PROVIDER_ONLY/);
  assert.match(ordersRoute, /orderGovernorateLevel = false/);
  assert.match(authMiddleware, /governorate governorateLevel/);
  assert.match(index, /driverOrderRooms\(u \|\| \{\}\)/);
  assert.match(source('src/services/driverRooms.js'), /user\.governorateLevel === true\) rooms\.push\(`governorate:/);

  const auth = source('src/routes/auth.js');
  const adminDrivers = source('src/routes/adminDrivers.js');
  const userModelSource = source('src/models/User.js');
  assert.match(userModelSource, /governorateLevel:[^\n]*default:\s*false/);
  assert.match(auth, /governorateLevel:\s*false/);
  assert.equal(
    (adminDrivers.match(/governorateLevel:\s*false/g) || []).length,
    2,
  );
});

test('only the driver app exposes the governorate option', () => {
  const customerHome = source('../lib/screens/home_screen.dart');
  const providerHome = source('../lib/screens/provider_home_screen.dart');
  const createOrder = source('../lib/screens/create_order_screen.dart');
  const pendingOrders = source('../lib/screens/pending_orders_screen.dart');

  assert.doesNotMatch(customerHome, /GovernorateScopeCard/);
  assert.match(providerHome, /GovernorateScopeCard/);
  assert.doesNotMatch(createOrder, /showGovernorateScopeWarning/);
  assert.doesNotMatch(createOrder, /governorateLevel/);
  assert.match(pendingOrders, /showGovernorateScopeWarning/);
  assert.match(pendingOrders, /_isOutsideArea/);
});
