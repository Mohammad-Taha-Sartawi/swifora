const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const backendRoot = path.resolve(__dirname, '..');

function source(file) {
  return fs.readFileSync(path.join(backendRoot, file), 'utf8');
}

test('admin can update every driver profile field', () => {
  const route = source('src/routes/adminDrivers.js');

  assert.match(route, /router\.put\('\/:id\/profile'/);
  assert.match(route, /fullName/);
  assert.match(route, /normalizeMobileEmail/);
  // The edited number becomes the primary one; other numbers are kept.
  assert.match(route, /: replacePrimaryPhone\(driver\.phoneNumbers, phone\)/);
  // The team may set its other numbers and its «مواعيد دوامي» too.
  assert.match(route, /otherPhonesFrom\(body\.otherPhones, phone\)/);
  assert.match(route, /normalizeHours\(body\.workHours\?\.hours \?\? null\)/);
  assert.match(route, /isValidPhoneNumber\(phone\)/);
  assert.match(route, /isValidAreaForGovernorate/);
  assert.doesNotMatch(route, /normalizeServiceTypes/);
  assert.match(route, /isValidAdminPublicId/);
  assert.match(route, /driverCustomId/);
  assert.match(route, /commissionDue/);
  assert.match(route, /commissionAdjustment/);
  assert.match(route, /licenseNotAvailable/);
  assert.match(route, /governorateLevel/);
  assert.doesNotMatch(route, /serviceTypes/);
  assert.match(route, /sessionVersion:\s*1/);
});

test('admin profile updates synchronize socket rooms and notify the app', () => {
  const route = source('src/routes/adminDrivers.js');

  assert.match(route, /fetchSockets\(\)/);
  assert.match(route, /socket\.leave\(room\)/);
  // The rooms of his town and governorate (services/driverRooms.js).
  assert.match(route, /driverOrderRooms\(updated\)\) socket\.join\(room\)/);
  assert.match(route, /provider_profile_updated/);
  assert.match(route, /publicMobileUser\(updated\)/);
});

test('inline driver editor exposes editable fields and save flow', () => {
  const modal = source('src/views/admin/partials/modals.ejs');
  const script = source('src/public/js/main.js');

  // The old modal editor was unreachable and is gone; editing is inline.
  assert.doesNotMatch(modal, /driverEditModal/);
  assert.doesNotMatch(script, /openEditDriver|saveDriverEdits|driverEdit[A-Z]/);
  assert.match(script, /inlineDriverName/);
  assert.match(script, /inlineDriverStatus/);
  assert.match(script, /inlineDriverCommissionDue/);
  // With the status it was opened with, so an old form never undoes a freeze's end.
  assert.match(script, /id="inlineDriverSeenStatus" value="\$\{status\}"/);
  assert.match(script, /seenStatus: document\.getElementById\('inlineDriverSeenStatus'\)\.value/);
  assert.match(script, /\/profile/);
  assert.match(script, /openInlineDriverEdit/);
  assert.match(script, /inlineDriverForm/);
  assert.match(script, /inlineDriverPublicId/);
  assert.match(script, /driver-inline-editor/);
});
