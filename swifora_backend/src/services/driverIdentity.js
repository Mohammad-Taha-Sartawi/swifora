// What the customer sees of the driver who took their order, besides the
// name and number: the driver's personal photo (sent with the sign-up
// documents, routes/auth.js) and the vehicle plate (entered by the team in
// the dashboard, routes/adminDrivers.js).
//
// The rule (the owner, 2026-12-12): only the customer of the order, and
// only once they accepted that driver's offer: while the order is accepted
// or on its way, and for 24 hours after it was delivered (to recognise the
// driver or report a problem). Never before, never to other customers,
// drivers or the store of a store order. The photo is served only through
// GET /api/orders/:id/driver-photo, with the customer's session and
// no-store caching; there is no public link to it.
const fs = require('fs/promises');
const {
  providerDocumentId,
  providerDocumentPath,
} = require('./providerDocumentStorage');

const DRIVER_IDENTITY_STATUSES = Object.freeze(['accepted', 'fulfilling']);
const COMPLETED_IDENTITY_WINDOW_MS = 24 * 60 * 60 * 1000;
const PHOTO_CONTENT_TYPES = Object.freeze(['image/jpeg', 'image/png']);
const MAX_VEHICLE_PLATE_LENGTH = 20;

function idOf(value) {
  if (!value) return '';
  return String(value._id || value);
}

/** Whether [customerId] may see the photo and plate of [order]'s driver. */
function customerSeesDriverIdentity(order, customerId, now = new Date()) {
  if (!order || !order.providerId || !customerId) return false;
  if (idOf(order.customerId) !== String(customerId)) return false;
  if (DRIVER_IDENTITY_STATUSES.includes(order.status)) return true;
  if (order.status !== 'completed' || !order.completedAt) return false;
  const completedAt = new Date(order.completedAt).getTime();
  if (!Number.isFinite(completedAt)) return false;
  return now.getTime() - completedAt <= COMPLETED_IDENTITY_WINDOW_MS;
}

/** The driver's newest personal photo that is a picture, or null. */
function driverPhotoDocument(documents) {
  if (!Array.isArray(documents)) return null;
  let newest = null;
  for (const document of documents) {
    if (
      document?.kind !== 'personal_photo'
      // Sent by himself (services/driverPapers.js): not before the team says so.
      || (document.byDriver === true && document.shown !== true)
      || !PHOTO_CONTENT_TYPES.includes(document.contentType)
      || !providerDocumentId(document)
    ) continue;
    const at = new Date(document.uploadedAt || 0).getTime() || 0;
    const newestAt = newest ? new Date(newest.uploadedAt || 0).getTime() || 0 : -1;
    if (at >= newestAt) newest = document;
  }
  return newest;
}

/**
 * The plate as the team typed it: spaces trimmed and joined, at most
 * [MAX_VEHICLE_PLATE_LENGTH] characters, no control characters. Returns
 * null when it is not acceptable.
 */
function normalizeVehiclePlate(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const plate = String(value).replace(/\s+/g, ' ').trim();
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(plate)) return null;
  if (plate.length > MAX_VEHICLE_PLATE_LENGTH) return null;
  return plate;
}

/**
 * The driver's identity fields for the customer of [order] ([driver] holds
 * vehiclePlate and +providerDocuments), or an empty object when the rule
 * does not allow them.
 */
function driverIdentityFor(order, customerId, driver, now = new Date()) {
  if (!driver || !customerSeesDriverIdentity(order, customerId, now)) return {};
  if (idOf(driver) !== idOf(order.providerId)) return {};
  return {
    vehiclePlate: typeof driver.vehiclePlate === 'string' ? driver.vehiclePlate : '',
    hasPhoto: Boolean(driverPhotoDocument(driver.providerDocuments)),
  };
}

/** The photo file of [driver], or null when there is none on disk. */
async function driverPhotoFile(driver) {
  const document = driverPhotoDocument(driver?.providerDocuments);
  if (!document) return null;
  try {
    const filePath = providerDocumentPath(document.storageKey);
    await fs.access(filePath);
    return { filePath, contentType: document.contentType };
  } catch (_) {
    return null;
  }
}

module.exports = {
  COMPLETED_IDENTITY_WINDOW_MS,
  DRIVER_IDENTITY_STATUSES,
  MAX_VEHICLE_PLATE_LENGTH,
  customerSeesDriverIdentity,
  driverIdentityFor,
  driverPhotoDocument,
  driverPhotoFile,
  normalizeVehiclePlate,
};
