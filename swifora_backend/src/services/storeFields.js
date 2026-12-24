// Checks shared by the store's sign-up (app) and the dashboard.

const STORE_NAME_MAX = 60;
const STORE_DESCRIPTION_MAX = 300;
const SECTION_NAME_MAX = 40;

/**
 * Text on one line: control characters and repeated spaces become one
 * space; null when it is not text or longer than [max].
 */
function storeText(value, max) {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : null;
}

// Palestine (the West Bank and Gaza) with a margin: a point outside is a
// mistake (0,0 from a failed GPS read, swapped latitude and longitude...).
const BOUNDS = Object.freeze({ minLat: 31.0, maxLat: 32.8, minLng: 34.0, maxLng: 35.8 });

/** Whether [lat], [lng] lie in Palestine (with the margin above). */
function inPalestine(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= BOUNDS.minLat && latitude <= BOUNDS.maxLat
    && longitude >= BOUNDS.minLng && longitude <= BOUNDS.maxLng;
}

/** { lat, lng } rounded to about 1 m, or null when outside Palestine. */
function storeLocation(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude < BOUNDS.minLat || latitude > BOUNDS.maxLat) return null;
  if (longitude < BOUNDS.minLng || longitude > BOUNDS.maxLng) return null;
  const round = (value) => Math.round(value * 1e5) / 1e5;
  return { lat: round(latitude), lng: round(longitude) };
}

/**
 * The exact delivery place a customer sent with an order: undefined when
 * none was sent, the point, or null when it is not a usable point inside
 * Palestine.
 */
function dropoffPoint(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  return storeLocation(value.lat, value.lng);
}

/**
 * The store's place from what the dashboard pastes: "31.90, 35.20", or a
 * Google Maps / OpenStreetMap link that carries the point (the place's own
 * point first, then the map's centre). Null when none is found or it is
 * outside Palestine. A short link (maps.app.goo.gl) carries no point.
 */
function storeLocationFromText(value) {
  if (typeof value !== 'string') return null;
  let text = value.trim().slice(0, 2000);
  try { text = decodeURIComponent(text); } catch (_) { /* kept as it is */ }
  const patterns = [
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
    /mlat=(-?\d{1,2}(?:\.\d+)?)&mlon=(-?\d{1,3}(?:\.\d+)?)/,
    /(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return storeLocation(match[1], match[2]);
  }
  return null;
}

// The short link the phone shares (WhatsApp, the Google Maps app). It carries
// no point, and it is never opened from here: the server fetches no address
// someone pasted.
const SHORT_MAP_LINK = /(?:^|[\s/])(?:maps\.app\.goo\.gl|goo\.gl|g\.co|maps\.apple)\//i;

/** Why the dashboard cannot take [value] as a store's place, and what to do. */
function storePlaceProblem(value) {
  if (SHORT_MAP_LINK.test(String(value || '').slice(0, 2000))) {
    return 'هذا رابط قصير (مثل الذي يصل على الواتساب) لا يحمل إحداثيات المكان. الأسهل: اضغط «حدّد على الخريطة» وضع الدبوس على المتجر. أو افتح الرابط في المتصفح، وانتظر حتى تفتح الخريطة، ثم انسخ الرابط الطويل من شريط العنوان والصقه هنا.';
  }
  return 'موقع المتجر غير مفهوم. الصق رابط المكان من خرائط Google (الرابط الطويل)، أو الإحداثيات مثل: 31.90, 35.20 (داخل فلسطين).';
}

module.exports = {
  BOUNDS,
  inPalestine,
  storePlaceProblem,
  storeLocationFromText,
  SECTION_NAME_MAX,
  dropoffPoint,
  STORE_DESCRIPTION_MAX,
  STORE_NAME_MAX,
  storeLocation,
  storeText,
};
