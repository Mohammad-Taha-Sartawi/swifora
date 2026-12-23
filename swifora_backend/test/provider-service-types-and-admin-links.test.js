const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const backendRoot = path.resolve(__dirname, '..');

function source(file) {
  return fs.readFileSync(path.join(backendRoot, file), 'utf8');
}

// The owner (2026-12-10): a driver is a driver, whatever he carries. No
// service types or driver category; every order reaches every driver.
test('no service types anywhere: every order reaches every driver', () => {
  assert.equal(fs.existsSync(path.join(backendRoot, 'src/services/providerServiceTypes.js')), false);
  for (const file of [
    'src/routes/provider.js',
    'src/services/orderLifecycle.js',
    'src/services/orderAnnouncement.js',
    'src/services/crossGovernorate.js',
    'src/routes/auth.js',
    'src/routes/offers.js',
    'src/routes/adminDrivers.js',
    'src/services/mobileSession.js',
  ]) {
    const text = source(file);
    assert.doesNotMatch(text, /serviceTypes|providerCategory|providerServiceTypes/, file);
  }
  const main = source('src/public/js/main.js');
  assert.doesNotMatch(main, /driverServiceType|driverLicenseType|providerServiceTypesLabel/);
  assert.match(main, /driverNoLicense/);
  const index = source('src/views/admin/index.ejs');
  assert.match(index, /name="driverNoLicense"/);
  assert.doesNotMatch(index, /driverServiceType|driverLicenseType/);
});

test('dashboard exposes orders, driver availability and driver reports', () => {
  const index = source('src/index.js');
  const adminDrivers = source('src/routes/adminDrivers.js');
  const adminOrders = source('src/routes/adminOrders.js');
  const adminApi = source('src/services/dashboardStats.js');

  assert.match(
    index,
    /app\.use\('\/admin\/orders', requireAdminSession, adminCsrfProtection, requireAdminPermission, adminOrderRoutes\)/,
  );

  assert.match(adminDrivers, /router\.put\('\/:id\/availability'/);
  assert.match(adminDrivers, /router\.get\('\/:id\/reports'/);
  assert.match(adminDrivers, /phone: primaryPhoneOf\(driver\)/);

  assert.match(adminOrders, /router\.post\('\/:id\/cancel'/);
  assert.match(adminOrders, /router\.post\('\/:id\/resend'/);
  assert.match(adminOrders, /router\.post\('\/:id\/end-suspension'/);
  assert.match(adminOrders, /router\.post\('\/:id\/offers\/:offerId\/reject'/);
  assert.match(adminOrders, /populate\('customerId'/);
  assert.match(adminOrders, /populate\('providerId'/);

  // Availability is now represented by the existing active/inactive driver
  // cards; a separate "available drivers" card was removed.
  assert.match(adminApi, /inactiveDrivers/);
  assert.match(adminApi, /isAvailable: false/);
  assert.match(adminApi, /isAvailable: \{ \$ne: false \}/);
  assert.doesNotMatch(adminApi, /availableDrivers/);
});

test('admin user search maps stored phone numbers', () => {
  const adminUsers = source('src/routes/adminUsers.js');

  assert.match(adminUsers, /phone: primaryPhoneOf\(user\)/);
});

// Cleanup 2026-12-04 (16): ten copies of "the registered phone" drifted
// apart and three forgot the old `phone` field. primaryPhoneOf is the one
// place that picks it.
test('the registered phone is picked in one place only', () => {
  const copies = [];
  for (const dir of ['src/routes', 'src/services', 'src/sockets', 'src/utils']) {
    const full = path.join(__dirname, '..', dir);
    if (!fs.existsSync(full)) continue;
    for (const name of fs.readdirSync(full)) {
      if (!name.endsWith('.js') || name === 'phoneNumbers.js') continue;
      const text = fs.readFileSync(path.join(full, name), 'utf8');
      if (/=>\s*\w+\??\.primary\b/.test(text)) copies.push(`${dir}/${name}`);
    }
  }
  assert.deepEqual(copies, []);
});
