// The driver's photo and plate for the customer (services/driverIdentity.js):
// who may see them and when, which photo is shown, how the plate is kept.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  COMPLETED_IDENTITY_WINDOW_MS,
  customerSeesDriverIdentity,
  driverIdentityFor,
  driverPhotoDocument,
  normalizeVehiclePlate,
} = require('../src/services/driverIdentity');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const CUSTOMER = '64b000000000000000000001';
const DRIVER = '64b000000000000000000002';
const NOW = new Date('2026-12-12T12:00:00Z');
const order = (fields) => ({ customerId: CUSTOMER, providerId: DRIVER, ...fields });
const key = (n) => `0000000${n}-0000-4000-8000-000000000000.jpg`;

test('only the order customer, after accepting, sees the driver identity', () => {
  for (const status of ['accepted', 'fulfilling']) {
    assert.equal(customerSeesDriverIdentity(order({ status }), CUSTOMER, NOW), true, status);
  }
  for (const status of ['pending', 'offered', 'cancelled', 'expired']) {
    assert.equal(customerSeesDriverIdentity(order({ status }), CUSTOMER, NOW), false, status);
  }
  // Another account, no driver, no customer.
  assert.equal(customerSeesDriverIdentity(order({ status: 'accepted' }), DRIVER, NOW), false);
  assert.equal(customerSeesDriverIdentity(order({ status: 'accepted', providerId: null }), CUSTOMER, NOW), false);
  assert.equal(customerSeesDriverIdentity(order({ status: 'accepted' }), '', NOW), false);
  // A populated customer (GET /api/orders/:id) counts the same.
  assert.equal(customerSeesDriverIdentity(order({ status: 'accepted', customerId: { _id: CUSTOMER } }), CUSTOMER, NOW), true);
});

test('a delivered order keeps the identity for 24 hours', () => {
  assert.equal(COMPLETED_IDENTITY_WINDOW_MS, 24 * 60 * 60 * 1000);
  const at = (hours) => new Date(NOW.getTime() - hours * 3600 * 1000);
  assert.equal(customerSeesDriverIdentity(order({ status: 'completed', completedAt: at(1) }), CUSTOMER, NOW), true);
  assert.equal(customerSeesDriverIdentity(order({ status: 'completed', completedAt: at(24) }), CUSTOMER, NOW), true);
  assert.equal(customerSeesDriverIdentity(order({ status: 'completed', completedAt: at(24.01) }), CUSTOMER, NOW), false);
  assert.equal(customerSeesDriverIdentity(order({ status: 'completed', completedAt: null }), CUSTOMER, NOW), false);
});

test('the newest personal photo that is a picture is the one shown', () => {
  assert.equal(driverPhotoDocument(undefined), null);
  assert.equal(driverPhotoDocument([{ kind: 'driver_license', storageKey: key(1), contentType: 'image/jpeg' }]), null);
  // A PDF uploaded as "personal photo" is never shown.
  assert.equal(driverPhotoDocument([{ kind: 'personal_photo', storageKey: key(1).replace('.jpg', '.pdf'), contentType: 'application/pdf' }]), null);
  const old = { kind: 'personal_photo', storageKey: key(1), contentType: 'image/jpeg', uploadedAt: new Date('2026-01-01') };
  const newer = { kind: 'personal_photo', storageKey: key(2), contentType: 'image/png', uploadedAt: new Date('2026-06-01') };
  assert.equal(driverPhotoDocument([newer, old]), newer);
  assert.equal(driverPhotoDocument([old, newer]), newer);
});

test('the plate is trimmed, at most 20 characters, without control characters', () => {
  assert.equal(normalizeVehiclePlate('  12 - 345   67 '), '12 - 345 67');
  assert.equal(normalizeVehiclePlate(undefined), '');
  assert.equal(normalizeVehiclePlate(''), '');
  assert.equal(normalizeVehiclePlate(1234567), '1234567');
  assert.equal(normalizeVehiclePlate('x'.repeat(20)), 'x'.repeat(20));
  assert.equal(normalizeVehiclePlate('x'.repeat(21)), null);
  assert.equal(normalizeVehiclePlate('12\u0000'), null);
  assert.equal(normalizeVehiclePlate({}), null);
});

test('identity fields only for the accepted driver under the rule', () => {
  const driver = { _id: DRIVER, vehiclePlate: '12-345-67', providerDocuments: [{ kind: 'personal_photo', storageKey: key(1), contentType: 'image/jpeg' }] };
  assert.deepEqual(driverIdentityFor(order({ status: 'accepted' }), CUSTOMER, driver, NOW), { vehiclePlate: '12-345-67', hasPhoto: true });
  assert.deepEqual(driverIdentityFor(order({ status: 'offered' }), CUSTOMER, driver, NOW), {});
  assert.deepEqual(driverIdentityFor(order({ status: 'accepted', providerId: '64b000000000000000000009' }), CUSTOMER, driver, NOW), {});
  assert.deepEqual(driverIdentityFor(order({ status: 'accepted' }), CUSTOMER, { _id: DRIVER }, NOW), { vehiclePlate: '', hasPhoto: false });
});

test('the photo route is for customers, no-store, and the plate is a team field', () => {
  const orders = read('src/routes/orders.js');
  assert.match(orders, /router\.get\('\/:id\/driver-photo', auth, requireRole\(\.\.\.ORDER_OWNER_ROLES\)/);
  const route = orders.slice(orders.indexOf("router.get('/:id/driver-photo'"));
  assert.match(route, /customerSeesDriverIdentity\(order, req\.userId\)/);
  assert.match(route, /'Cache-Control': 'private, no-store, max-age=0'/);
  // The model keeps it short; the dashboard form edits it; the log names it.
  const User = require('../src/models/User');
  assert.equal(User.schema.path('vehiclePlate').options.maxlength, 20);
  assert.match(read('src/routes/adminDrivers.js'), /normalizeVehiclePlate\(body\.vehiclePlate\)/);
  assert.match(read('src/public/js/main.js'), /inlineDriverVehiclePlate/);
  assert.equal(require('../src/services/staffActivity').FIELD_LABELS.vehiclePlate, 'رقم المركبة');
  // The privacy policy says the customer may see them.
  assert.match(read('../docs/legal/privacy.txt'), /وصورته الشخصية ورقم مركبته/);
});
